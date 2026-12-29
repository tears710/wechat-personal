'use strict';
/*
 * 回复建议（半自动）：不代发、不改写事实。
 *
 * 流程：待回复事件（@我 / 提问）→ 本地语料检索命中片段 → 三档证据强度 → 拼装草稿。
 * 可选 LLM 润色（默认关闭；开启前会明确提示「命中片段将外发」）。
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const paths = require('../wxkey/paths');

const QBANK = ['？', '?', '吗', '呢', '什么', '怎么', '为什么', '为啥', '是不是', '能否', '可不可以', '多少', '如何', '哪', '几时', '什么时候', '有没有', '要不要', '行不行'];
const ACK_RE = /^(好的|好|收到|可以|行|嗯|ok|OK|明白|了解|谢谢|感谢|辛苦|先这样|没问题)[呢啊呀吧哦~。！!]*$/;
const REQUEST_RE = /麻烦|帮我|帮忙|请(问|教|确认|查收|提供|发|给|安排|协调)|需要(你|您)|能不能|能否|可不可以|发我|给我|安排一下|安排下|支持一下|看一下|看下|处理一下|跟进/;
const CONFIRM_RE = /确认|是否|行不行|可以吗|对不对|妥否|收到请回复|请回复|请查收|签(字|收)|审批|过一下/;
const URGENT_RE = /急|尽快|马上|立刻|今天内|今天下班前|截止|之前(给|发|要)|加急|催|等(着|你)回复|超时/;

/** 事件分类：决定「需要我」页面怎么排、怎么标 */
function classifyNeed(text, mention) {
  const t = String(text || '');
  if (URGENT_RE.test(t)) return '催办';
  if (CONFIRM_RE.test(t)) return '待确认';
  if (REQUEST_RE.test(t)) return '请求';
  if (isQuestion(t)) return '提问';
  return mention ? '点名' : '其他';
}
function urgencyOf(text, ts, now) {
  const waited = now - ts;
  if (URGENT_RE.test(String(text || '')) || waited > 48 * 3600) return '高';
  if (waited > 12 * 3600) return '中';
  return '低';
}

function isQuestion(text) {
  const t = (text || '').trim();
  if (!t || t.length < 4) return false;
  if (ACK_RE.test(t)) return false;
  return QBANK.some(w => t.includes(w));
}

/* ------------------------------ 检索（BM25 轻量） ------------------------------ */
function tokenize(s) {
  const out = [];
  const norm = String(s || '').toLowerCase().replace(/https?:\/\/\S+/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ');
  for (const w of norm.split(/\s+/)) {
    if (!w) continue;
    if (/^[a-z0-9]+$/.test(w)) { if (w.length > 1) out.push(w); continue; }
    if (w.length <= 2) { out.push(w); continue; }
    for (let i = 0; i < w.length - 1; i++) out.push(w.slice(i, i + 2));
  }
  return out;
}

function buildRetriever(model) {
  const docs = [];
  for (const [chat, msgs] of model.msgs) {
    for (const m of msgs) {
      if (m.kind !== 'text' && m.kind !== 'quote') continue;
      if (!m.text || m.text.length < 6) continue;
      docs.push({ chat, ts: m.ts, sender: m.sender, text: m.text });
    }
  }
  const df = new Map();
  const postings = new Map();
  let totalLen = 0;
  for (let i = 0; i < docs.length; i++) {
    const toks = tokenize(docs[i].text);
    docs[i].len = toks.length;
    totalLen += toks.length;
    const seen = new Set();
    for (const t of toks) {
      if (!postings.has(t)) postings.set(t, []);
      postings.get(t).push(i);
      if (!seen.has(t)) { seen.add(t); df.set(t, (df.get(t) || 0) + 1); }
    }
  }
  const N = docs.length || 1;
  const avg = totalLen / N || 1;
  const k1 = 1.2, b = 0.75;

  function search(query, { k = 8, boostChat = null, excludeChat = null, exclude = null } = {}) {
    const toks = tokenize(query);
    if (!toks.length) return [];
    const scores = new Map();
    for (const t of new Set(toks)) {
      const idf = Math.log(1 + (N - (df.get(t) || 0) + 0.5) / ((df.get(t) || 0) + 0.5));
      for (const i of postings.get(t) || []) {
        const d = docs[i];
        if (excludeChat && d.chat === excludeChat) continue;
        if (exclude && d.chat === exclude.chat && d.ts >= exclude.from && d.ts <= exclude.to) continue;
        const tf = 1;
        const s = idf * (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (d.len / avg)));
        scores.set(i, (scores.get(i) || 0) + s);
      }
    }
    const arr = [...scores.entries()].map(([i, s]) => {
      const d = docs[i];
      let sc = s;
      if (boostChat && d.chat === boostChat) sc *= 1.25;
      return { chat: d.chat, ts: d.ts, sender: d.sender, text: d.text, score: sc };
    });
    arr.sort((a, b2) => b2.score - a.score);
    // 同一会话同一句话去重
    const seen = new Set();
    const out = [];
    for (const a of arr) {
      const key = a.text.slice(0, 40);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(a);
      if (out.length >= k) break;
    }
    return out;
  }
  return { search, size: docs.length };
}

/* -------------------------------- 脱敏 -------------------------------- */
const SENSITIVE_RE = /密码|口令|验证码|身份证|银行卡|卡号|手机号|登录名/;
function redact(text) {
  let t = String(text || '');
  // 先按「关键词 + 紧随其后的值」整体隐去，再做通用掩码
  t = t.replace(/(密码|口令|验证码|身份证|银行卡|卡号|手机号|登录名)[^\s，。；;、]{0,40}/g, '$1[已隐去]');
  t = t.replace(/wxid_[0-9a-zA-Z]+/g, '[账号]');
  t = t.replace(/\b1[3-9]\d{9}\b/g, '[手机号]');
  t = t.replace(/\b\d{6,}\b/g, '[数字]');
  t = t.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[邮箱]');
  return t;
}

/* -------------------------------- 草稿拼装 -------------------------------- */
function short(s, n) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  const cp = Array.from(t);
  return cp.length > n ? cp.slice(0, n).join('') + '…' : t;
}

function trimPunct(s) {
  return String(s || '').replace(/[。．.!！?？,，;；:：、\s]+$/g, '');
}

/** 把提问压成一个短语（去掉 @、句末疑问词），用于草稿里指代「这件事」 */
function topicOf(quote) {
  let t = String(quote || '').replace(/@\S+/g, ' ').replace(/\s+/g, ' ').trim();
  t = t.replace(/[（(].*?[)）]/g, '').trim();
  t = trimPunct(t);
  const cp = Array.from(t);
  if (cp.length > 24) t = cp.slice(0, 24).join('') + '…';
  return t;
}

function composeDraft(event, evidence, confidence) {
  if (confidence === 'none') return '';
  const topic = topicOf(event.quote);
  const head = event.fromLabel ? `@${event.fromLabel} ` : '';
  const points = evidence.slice(0, 3).map(e => trimPunct(short(redact(e.text), 48))).filter(Boolean);
  if (!points.length) return '';
  const body = points.join('；');
  if (confidence === 'strong') {
    return `${head}关于「${topic}」：${body}。以上是历史沟通口径，确认后回复你。`;
  }
  return `${head}收到，「${topic}」我先核对一下：${body}。确认后给你准确答复。`;
}

function statusFile() { return path.join(paths.DATA, 'replies.json'); }

function buildSuggestions(model, ontology, opts = {}) {
  const retriever = buildRetriever(model);
  const now = Math.floor(Date.now() / 1000);
  const self = model.self;
  const chatMeta = new Map(model.chats.map(c => [c.username, c]));
  const nameOf = (wxid) => {
    if (!wxid) return '';
    if (wxid === self.wxid) return self.name;
    const c = model.contacts.find(x => x.username === wxid);
    return c ? (c.remark || c.nick || wxid) : wxid;
  };

  const SPAM_NAME = /小助手|福利官|客服|服务号|通知|日报|早报|助手|会员|活动|优惠/;
  const MARKETING_RE = /您好[，,]?\s*我是|诚挚邀请|诚邀|到店赏|邀请您.{0,6}到店|专享|特惠|活动价|回访|福利群|邀您入群/;
  const events = [];
  for (const [chat, msgs] of model.msgs) {
    const meta = chatMeta.get(chat) || { name: chat, isGroup: chat.endsWith('@chatroom') };
    // 公众号 / 营销号不是「待回复」，不进队列
    if (meta.official) continue;
    if (!meta.isGroup && SPAM_NAME.test(meta.name || '')) continue;
    // 单聊：必须是我参与过、有来回的会话；一次性推送/模板外呼不算
    if (!meta.isGroup) {
      if (!msgs.some(m => m.sender === self.wxid)) continue;
      if (msgs.length < 6) continue;
    }
    for (let i = 0; i < msgs.length; i++) {
      const m = msgs[i];
      if (m.sender === self.wxid) continue;
      const after = msgs.slice(i + 1);
      const replied = after.some(x => x.sender === self.wxid);
      if (replied) continue;
      const mention = !!m.mention;
      const ask = isQuestion(m.text);
      const actionable = REQUEST_RE.test(m.text) || CONFIRM_RE.test(m.text) || URGENT_RE.test(m.text);
      // 群里只认 @我；单聊里提问、请求、待确认、催办都算
      if (!mention && (meta.isGroup || !(ask || actionable))) continue;
      // 门店/客服的外呼模板：长文 + 自我介绍，不做成待回复
      if (!meta.isGroup && MARKETING_RE.test(m.text)) continue;
      // 只保留近 30 天，避免历史噪音
      if (m.ts < now - (opts.windowDays || 90) * 86400) continue;
      // 超过跟进时限仍无响应：默认不再跟进
      if (now - m.ts > (opts.maxWaitHours || 120) * 3600) continue;
      events.push({
        chat, chatName: meta.name, isGroup: meta.isGroup,
        ts: m.ts, sender: m.sender, fromLabel: nameOf(m.sender) || m.senderHint || m.sender,
        quote: m.text.slice(0, 400), mention, question: ask,
        category: classifyNeed(m.text, mention),
        urgency: urgencyOf(m.text, m.ts, now),
        waited: now - m.ts,
      });
    }
  }
  events.sort((a, b) => b.ts - a.ts);

  const prevStatus = paths.readJson(statusFile(), { items: {} });
  const items = [];
  // 同一会话只留最近的状态：单聊 1 条、群 3 条；同一句话不重复出卡
  const perChat = new Map();
  const seenText = new Set();
  for (const e of events.slice(0, opts.max || 200)) {
    const cap = e.isGroup ? 3 : 1;
    const used = perChat.get(e.chat) || 0;
    if (used >= cap) continue;
    const tk = e.chat + '|' + e.quote.replace(/\s+/g, '').slice(0, 30);
    if (seenText.has(tk)) continue;
    seenText.add(tk);
    perChat.set(e.chat, used + 1);
    const q = e.quote.replace(/@\S+/g, ' ').slice(0, 120);
    if (q.replace(/\s+/g, '').length < 4) continue;
    const evidence = retriever.search(q, {
      k: 6, boostChat: e.chat,
      // 事件本身以及它之后同一会话的话不能当「已有依据」
      exclude: { chat: e.chat, from: e.ts - 5, to: e.ts + 86400 },
    });
    // 证据强度用「问题关键词被已读记录覆盖的比例」判，而不是绝对分数（语料越大分数越飘）
    const qToks = new Set(tokenize(q));
    const hit = new Set();
    for (const ev of evidence.slice(0, 4)) {
      for (const t of tokenize(ev.text)) if (qToks.has(t)) hit.add(t);
    }
    const coverage = qToks.size ? hit.size / qToks.size : 0;
    const confidence = !evidence.length ? 'none'
      : ((coverage >= 0.5 && evidence.length >= 2) || (coverage >= 0.35 && evidence.length >= 3)) ? 'strong'
      : 'weak';
    const id = crypto.createHash('md5').update(e.chat + '|' + e.ts + '|' + e.quote.slice(0, 40)).digest('hex');
    const prev = prevStatus.items ? prevStatus.items[id] : null;
    items.push({
      id,
      kind: e.mention ? (e.question ? 'mention+question' : 'mention') : 'question',
      chat: e.chat, chatName: e.chatName, isGroup: e.isGroup,
      ts: e.ts, from: e.sender, fromLabel: e.fromLabel,
      quote: e.quote, question: e.question,
      confidence,
      category: e.category, urgency: e.urgency, waited: e.waited,
      coverage: Math.round(coverage * 100) / 100,
      evidence: evidence.slice(0, 4).map(x => ({
        chatName: (chatMeta.get(x.chat) || {}).name || x.chat,
        ts: x.ts, text: short(redact(x.text), 160), score: Math.round(x.score * 10) / 10,
      })),
      draft: composeDraft(e, evidence, confidence),
      status: prev ? prev.status : 'pending',
      statusAt: prev ? prev.statusAt : null,
    });
  }

  const stats = { total: items.length, pending: items.filter(i => i.status === 'pending').length };
  for (const c of ['strong', 'weak', 'none']) stats[c] = items.filter(i => i.confidence === c).length;

  const out = {
    builtAt: new Date().toISOString(),
    corpus: retriever.size,
    stats,
    redline: '草稿只由命中原文拼装，不改写、不补事实；AI 只给建议，不代发。',
    items,
  };
  paths.writeJsonPrivate(statusFile(), out);
  return out;
}

/** 任意会话即时建议：给定会话最近若干轮，返回建议草稿 */
function suggestForSession(model, chatUser, lastText) {
  const retriever = buildRetriever(model);
  const q = String(lastText || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (q.replace(/\s+/g, '').length < 4) {
    return { chat: chatUser, confidence: 'none', evidence: [], draft: '', note: '这句话太短，检索没有意义；可以把要回复的问题写进输入框。' };
  }
  const evidence = retriever.search(q, { k: 5, boostChat: chatUser });
  const qToks = new Set(tokenize(q));
  const hit = new Set();
  for (const ev of evidence.slice(0, 4)) for (const t of tokenize(ev.text)) if (qToks.has(t)) hit.add(t);
  const coverage = qToks.size ? hit.size / qToks.size : 0;
  const confidence = !evidence.length ? 'none'
    : ((coverage >= 0.5 && evidence.length >= 2) || (coverage >= 0.35 && evidence.length >= 3)) ? 'strong' : 'weak';
  const chat = model.chats.find(c => c.username === chatUser);
  return {
    chat: chatUser, chatName: chat ? chat.name : chatUser,
    confidence,
    evidence: evidence.map(x => ({ text: short(redact(x.text), 160), ts: x.ts, score: Math.round(x.score * 10) / 10 })),
    draft: composeDraft({ quote: q }, evidence, confidence),
  };
}

module.exports = { buildSuggestions, suggestForSession, isQuestion, buildRetriever, tokenize, redact, classifyNeed, urgencyOf };
