'use strict';
/*
 * 半自动 / 自动回复的发送闸门。
 *
 * 红线：
 *   · 默认关闭；开启后默认「需人工确认」，全自动只对白名单会话生效
 *   · 脱敏模式开启时一律不发（草稿已被改写，发出去就是假内容）
 *   · 发送前重新核对会话状态：对方又说了新话就放弃这一条
 *   · 打开会话必须通过标题校验，校验不过不输入、不发送
 *   · 每次发送留截图 + 审计日志；一键急停清空队列
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const paths = require('../wxkey/paths');
const config = require('../core/config');
const uiauto = require('./uiauto');
const replyconfig = require('../core/replyconfig');

const QUEUE = path.join(paths.DATA, 'send-queue.json');
const AUDIT = path.join(paths.DATA, 'sends.jsonl');

function loadQueue() { return paths.readJson(QUEUE, { items: [] }); }
function saveQueue(q) { paths.writeJsonPrivate(QUEUE, q); return q; }
const sleepMs = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function audit(ev) {
  paths.ensureDir(paths.DATA);
  fs.appendFileSync(AUDIT, JSON.stringify(Object.assign({ at: new Date().toISOString() }, ev)) + '\n', { mode: 0o600 });
}

function chatInfo(username) {
  const db = new DatabaseSync(path.join(paths.DATA, 'wechat.sqlite'), { readOnly: true });
  try {
    const chat = db.prepare('SELECT * FROM chat WHERE username = ?').get(username);
    const last = db.prepare('SELECT ts, sender, text FROM msg WHERE chat = ? ORDER BY ts DESC LIMIT 1').get(username);
    return { chat, last };
  } finally { db.close(); }
}

function effFor(username, chatName) {
  const info = chatInfo(username);
  const c = info.chat || {};
  return replyconfig.effective(username, chatName || c.name || '', c.my_alias || '');
}

/** 聚合窗口内、对方发出且我还没回的消息 —— 这些要合并成一次回复 */
function pendingIncoming(username, windowSec, maxMsgs) {
  const db = new DatabaseSync(path.join(paths.DATA, 'wechat.sqlite'), { readOnly: true });
  try {
    const meta = {};
    for (const r of db.prepare('SELECT k, v FROM meta').all()) meta[r.k] = r.v;
    const self = meta.selfWxid;
    const since = Math.floor(Date.now() / 1000) - windowSec;
    const rows = db.prepare(`SELECT ts, sender, text FROM msg
      WHERE chat = ? AND ts >= ? AND kind IN ('text','quote') ORDER BY ts DESC LIMIT ?`).all(username, since, maxMsgs * 4);
    const out = [];
    for (const r of rows) {
      if (r.sender === self) break;         // 我已经回过，之前的不算
      out.push({ ts: r.ts, text: r.text });
      if (out.length >= maxMsgs) break;
    }
    return out.reverse();
  } finally { db.close(); }
}

function todayCount() {
  const q = loadQueue();
  const day = new Date().toISOString().slice(0, 10);
  return q.items.filter(i => i.status === 'sent' && (i.sentAt || '').slice(0, 10) === day).length;
}

function lastSentAt() {
  const q = loadQueue();
  const sent = q.items.filter(i => i.status === 'sent' && i.sentAt).sort((a, b) => b.sentAt.localeCompare(a.sentAt));
  return sent.length ? new Date(sent[0].sentAt).getTime() : 0;
}

/** 返回 null 表示放行，否则返回拒绝原因。闸门取「会话覆盖 > 全局」的生效值 */
function gate(username, { auto, text, manual } = {}) {
  const cfg = config.load();
  if (cfg.redact !== 'off') return '脱敏模式开启时不发送（草稿已被改写）';
  const info = chatInfo(username);
  const eff = replyconfig.effective(username, info.chat ? info.chat.name : '');
  const g = eff.guard;
  if (text && Array.from(String(text)).length > g.maxChars) return `草稿超过 ${g.maxChars} 字上限`;
  if (text && (g.blockPatterns || []).some(p => String(text).includes(p))) return '草稿命中敏感词硬门';
  const br = breakerState();
  if (br.open) return `连续失败已熔断，${Math.ceil(br.remainSec)}s 后恢复`;
  // 人工发送：人即闸门，只守上面的硬门；时段/限额/间隔/模式是防自动化的，不拦人
  if (manual || !auto) return null;
  if (eff.enabled === false) return '该会话已关闭自动回复';
  const mode = eff.mode;
  if (mode === 'off') return '自动回复已关闭';
  if (mode !== 'auto') return '该会话不是自动模式';
  if (cfg.send.allow.length && !cfg.send.allow.includes(username)) return '该会话不在自动发送白名单';
  const now = new Date();
  const hour = now.getHours();
  const [qs, qe] = g.quietHours || [23, 8];
  const inQuiet = qs > qe ? (hour >= qs || hour < qe) : (hour >= qs && hour < qe);
  if (inQuiet) return `静默时段（${qs}:00–${qe}:00）不发送`;
  if (todayCount() >= g.dailyLimit) return '已达今日发送上限';
  const gap = (Date.now() - lastSentAt()) / 1000;
  if (lastSentAt() && gap < g.minIntervalSeconds) return `距上次发送不足 ${g.minIntervalSeconds}s`;
  return null;
}

/** 连续失败熔断（参照 agent-twins failover.breaker） */
function breakerState() {
  const c = replyconfig.load();
  const q = loadQueue();
  const recent = q.items.filter(i => i.sentAt || i.finishedAt).slice(0, 10);
  let fails = 0;
  for (const i of recent) { if (i.status === 'failed') fails++; else break; }
  const last = recent.find(i => i.status === 'failed');
  const threshold = c.failover.breakerThreshold || 3;
  if (fails < threshold || !last) return { open: false, remainSec: 0 };
  const elapsed = (Date.now() - new Date(last.finishedAt || last.sentAt).getTime()) / 1000;
  const cool = c.failover.breakerCooldownSec || 300;
  return { open: elapsed < cool, remainSec: Math.max(0, cool - elapsed) };
}

/** 每次尝试前重验：取消 / 干跑 / 硬门 / 会话状态（参照 SendCheck） */
function sendCheck(item, opts = {}) {
  const cur = findItem(item.id);
  if (!cur || cur.status !== 'pending') return '这条已被取消或处理';
  const deny = gate(item.chat, { text: item.text, auto: opts.auto, manual: opts.manual });
  if (deny) return deny;
  // 通知不是回复：群里来了新消息不作废通知（notice 标记由群发等主动发送场景传入）
  if (!item.notice) {
    const info = chatInfo(item.chat);
    if (info.last && item.expectTs && info.last.ts > item.expectTs) return '会话已有新消息，草稿作废';
  }
  return null;
}

function enqueue({ chat, text, source, expectTs, raw, notice }) {
  const info = chatInfo(chat);
  if (!info.chat) throw new Error('会话不存在：' + chat);
  const eff = effFor(chat, info.chat.name);
  const win = Number(eff.guard.aggregateWindowSeconds) || 0;
  const maxN = Math.max(1, Number(eff.guard.aggregateMaxMsgs) || 1);

  // 窗口内的多条对方消息合并成一次回复；已有待处理条目在窗口内则并入，不新建
  // raw=人工回复框：逐字保留用户文本，不合并窗口消息、不被 AI 草稿替换
  const incoming = (win > 0 && !raw) ? pendingIncoming(chat, win, maxN) : [];
  const quotes = incoming.length ? incoming : [{ ts: expectTs || (info.last ? info.last.ts : 0), text: String(text || '') }];
  const combined = quotes.map(q => q.text).join('\n').slice(0, 1200);
  const latestTs = Math.max(...quotes.map(q => q.ts || 0));

  let draft = String(text || '').trim();
  let coversAll = quotes.length <= 1;
  if (quotes.length > 1 && !raw) {
    try {
      const s = sync.sessionSuggestion(chat, combined);
      if (s && s.draft) { draft = s.draft; coversAll = true; }
    } catch (e) {}
  }
  if (!draft) throw new Error('草稿为空');

  const q = loadQueue();
  const now = Date.now();
  const existing = win > 0 ? q.items.find(i => i.chat === chat && i.status === 'pending'
    && (now - new Date(i.createdAt).getTime()) <= win * 1000
    && (i.mergedCount || 1) < maxN) : null;

  if (existing) {
    existing.quotes = quotes;
    existing.mergedCount = quotes.length;
    existing.coversAll = coversAll;
    existing.text = draft;
    existing.expectTs = latestTs;
    existing.mergedAt = new Date().toISOString();
    saveQueue(q);
    audit({ event: 'merged', id: existing.id, chat, chatName: info.chat.name, mergedCount: quotes.length, windowSec: win, idempotencyKey: existing.id });
    return existing;
  }

  const item = {
    id: crypto.randomBytes(6).toString('hex'),
    chat, chatName: info.chat.name, text: draft,
    source: source || 'manual',
    notice: !!notice,
    expectTs: latestTs || expectTs || 0,
    quotes, mergedCount: quotes.length, windowSec: win, coversAll,
    status: 'pending',
    createdAt: new Date().toISOString(),
  };
  q.items.unshift(item);
  q.items = q.items.slice(0, 200);
  saveQueue(q);
  audit({ event: 'enqueue', id: item.id, chat, chatName: item.chatName, chars: draft.length,
    mergedCount: quotes.length, windowSec: win, source: item.source, idempotencyKey: item.id });
  return item;
}

function findItem(id) {
  return loadQueue().items.find(i => i.id === id) || null;
}

function setStatus(id, status, extra) {
  const q = loadQueue();
  const it = q.items.find(i => i.id === id);
  if (!it) return null;
  Object.assign(it, { status }, extra || {});
  saveQueue(q);
  return it;
}

/** 真正执行发送：打开会话 → 校验 → 输入 → 回车 → 截图核对 */
function execute(id, { auto } = {}) {
  const started = Date.now();
  const item = findItem(id);
  if (!item) throw new Error('队列里没有这条：' + id);
  if (item.status !== 'pending') throw new Error('这条已处理：' + item.status);

  const deny = sendCheck(Object.assign({}, item, { auto }), { auto, manual: !auto });
  if (deny) {
    setStatus(id, 'failed', { reason: deny, finishedAt: new Date().toISOString() });
    audit({ event: 'denied', id, chat: item.chat, reason: deny, durationMs: Date.now() - started });
    return { ok: false, reason: deny };
  }
  const eff = effFor(item.chat, item.chatName);
  if (eff.dryRun) {
    setStatus(id, 'sent', { sentAt: new Date().toISOString(), dryRun: true, reason: '干跑：未真发' });
    audit({ event: 'dry_run', id, chat: item.chat, chatName: item.chatName, chars: item.text.length, durationMs: Date.now() - started, idempotencyKey: item.id });
    return { ok: true, dryRun: true, reason: '干跑：已记录但未真发' };
  }

  let opened;
  try {
    opened = uiauto.openChat(item.chatName, { username: item.chat });
  } catch (e) {
    setStatus(id, 'failed', { reason: e.message });
    audit({ event: 'error', id, chat: item.chat, reason: e.message });
    return { ok: false, reason: e.message };
  }
  if (!opened.ok) {
    const reason = '会话标题校验未通过（' + opened.reason + '），已中止';
    setStatus(id, 'failed', { reason, shot: opened.verifyShot || opened.shot });
    audit({ event: 'verify_failed', id, chat: item.chat, reason: opened.reason });
    return { ok: false, reason };
  }

  uiauto.typeDraft(item.text);
  uiauto.pressSend();
  const shot = uiauto.capture('sent', uiauto.wechatWindow());
  const rows = uiauto.rowsOf(shot);
  const probe = Array.from(item.text.replace(/\s+/g, '')).slice(0, 12).join('');
  const landed = rows.some(r => r.text.replace(/\s+/g, '').includes(probe));

  // 确定性读回：按 username 查库确认文本落在目标会话；落在别处=疑似发错，立即告警
  let readback = null;
  if (landed) {
    const since = Math.floor(started / 1000) - 5;
    for (let i = 0; i < 4 && !readback; i++) {
      try {
        const db = new DatabaseSync(path.join(paths.DATA, 'wechat.sqlite'), { readOnly: true });
        try {
          const hits = db.prepare('SELECT DISTINCT chat FROM msg WHERE ts >= ? AND text LIKE ?').all(since, '%' + item.text.slice(0, 12) + '%');
          if (hits.length) readback = hits.map(h => h.chat);
        } finally { db.close(); }
      } catch (e) {}
      if (!readback) sleepMs(1500);
    }
  }
  const misrouted = landed && readback && !readback.includes(item.chat);
  if (misrouted) {
    setStatus(id, 'failed', { finishedAt: new Date().toISOString(), reason: '读回发现文本落在其他会话（' + readback.join(',') + '），疑似发错，请人工核对', shot: shot.file });
    audit({ event: 'misroute_suspected', id, chat: item.chat, readback, durationMs: Date.now() - started });
    return { ok: false, reason: '疑似发错会话，已标记失败并告警' };
  }
  audit({ event: 'readback', id, chat: item.chat, chats: readback || [], ok: !readback || readback.includes(item.chat) });

  const sentAt = new Date().toISOString();
  const durationMs = Date.now() - started;
  setStatus(id, landed ? 'sent' : 'failed', {
    sentAt: landed ? sentAt : null, finishedAt: sentAt, durationMs,
    reason: landed ? null : '发送后未在会话里看到该文本',
    shot: shot.file,
  });
  audit({ event: landed ? 'sent' : 'unverified', id, chat: item.chat, chatName: item.chatName,
    chars: item.text.length, shot: shot.file, durationMs, idempotencyKey: item.id,
    groupType: eff.groupType, mode: eff.mode });
  return { ok: landed, durationMs, reason: landed ? null : '发送后未在会话里看到该文本', shot: shot.file };
}

/** 全自动轮询：只处理白名单内、且模式为 auto 的待发消息 */
function tickAuto() {
  const cfg = config.load();
  if (cfg.send.mode !== 'auto') return { ran: 0 };
  const q = loadQueue();
  const now = Date.now();
  const pending = q.items.filter(i => {
    if (i.status !== 'pending' || !cfg.send.allow.includes(i.chat)) return false;
    const e = effFor(i.chat, i.chatName);
    const win = Number(e.guard.aggregateWindowSeconds) || 0;
    const maxN = Math.max(1, Number(e.guard.aggregateMaxMsgs) || 1);
    const age = (now - new Date(i.createdAt).getTime()) / 1000;
    // 窗口未满且还没并满，先等，让后到的碎片并进来
    return age >= win || (i.mergedCount || 1) >= maxN;
  });
  let ran = 0;
  for (const it of pending.slice(0, 1)) {
    const r = execute(it.id, { auto: true });
    ran++;
    if (!r.ok) break;
  }
  return { ran };
}

/** 只填充不发送：仍需脱敏关闭 + 微信在跑；不涉及发送额度 */
function assistFill({ chat, text }) {
  const cfg = config.load();
  if (cfg.redact !== 'off') return { ok: false, reason: '脱敏模式下草稿已被改写，不填充' };
  const t = String(text || '').trim();
  if (!t) return { ok: false, reason: '草稿为空' };
  const info = chatInfo(chat);
  if (!info.chat) return { ok: false, reason: '会话不存在' };
  if (!uiauto.frontmost || false) { /* noop */ }
  let r;
  try { r = uiauto.openAndFill(info.chat.name, t, { username: chat }); }
  catch (e) { r = { ok: false, reason: e.message }; }
  audit({ event: r.ok ? 'assist_filled' : 'assist_failed', chat, chatName: info.chat.name, chars: t.length, reason: r.reason || null, shot: r.shot });
  return Object.assign({ chatName: info.chat.name }, r);
}

function kill() {
  config.save({ send: { mode: 'off' } });
  const q = loadQueue();
  let n = 0;
  for (const i of q.items) if (i.status === 'pending') { i.status = 'cancelled'; i.reason = '急停'; n++; }
  saveQueue(q);
  audit({ event: 'kill', cancelled: n });
  return { cancelled: n };
}

function log(limit = 50) {
  try {
    return fs.readFileSync(AUDIT, 'utf8').trim().split('\n').filter(Boolean).slice(-limit)
      .map(l => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean).reverse();
  } catch (e) { return []; }
}

module.exports = { enqueue, execute, tickAuto, kill, log, loadQueue, setStatus, gate, sendCheck, breakerState, todayCount, findItem, assistFill, QUEUE, AUDIT };
