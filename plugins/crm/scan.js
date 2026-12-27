'use strict';
/*
 * CRM 的「消息流翻译器」。哲学：用户零输入——线索、金额、档期、收款、案例
 * 全部从微信消息流自动长出来，人工只否决（回退/删除/修正）。
 * 默认本地启发式（零外传、可解释、带证据）；配置模型才升级为模型判断。
 *
 * - scanRecent(days)：扫消息 → 线索（宁错杀）+ 高置信自动转商机
 * - autoAdvance()：按聊天证据推进阶段；「定了」证据带日期时自动建档期（谈价→定了→待拍双跳）
 * - parseTransfers()：转账消息 → 自动核销应收 / 记一笔收入 / 推进结账
 * - detectPublishLinks()：发布链接消息 → 自动建案例 + 推进已发
 * - parseCoord()：地图分享链接 / lat,lng 文本 → 坐标
 */
const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');
const paths = require('../../wxkey/paths');
const models = require('../../core/models');
const store = require('./db');

const WX = path.join(paths.DATA, 'wechat.sqlite');

const STAGES = ['聊着', '谈价', '定了', '待拍', '已发', '结账'];

/* 信号词：预算 / 意向 / 档期，命中越多置信越高 */
const SIG = {
  budget: /(预算|报价|多少钱|价格|费用|合作费|一口价|稿费|打包价|开个价)/,
  intent: /(探店|拍摄|拍一条|视频|图文|推广|宣传|合作|商单|直播|专场|带货|种草|投放)/,
  schedule: /(档期|排期|什么时候|下个月|下周|月底|元旦|新年|跨年|年前|近期)/,
};
const NEG = /(哈哈|周末去哪|吃饭了吗|在吗|新年快乐|生日|晚安|早安)/;

function wxdb() { return new DatabaseSync(WX, { readOnly: true }); }

function selfWxid() {
  try {
    const db = wxdb();
    try { const r = db.prepare('SELECT v FROM meta WHERE k = ?').get('selfWxid'); return r ? r.v : null; }
    finally { db.close(); }
  } catch (e) { return null; }
}

function chatNameMap(db) {
  const m = new Map(db.prepare('SELECT username, name FROM contact').all().map(r => [r.username, r.name]));
  for (const r of db.prepare('SELECT username, name FROM chat').all()) if (r.name) m.set(r.username, r.name);
  return m;
}

/* ---------------- 日期解析（定档证据用） ---------------- */
const fmtDay = (dt) => dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');

function parseDate(text, now) {
  const t = String(text || '');
  const today = new Date(now * 1000);
  const mk = (y, m, d) => {
    const dt = new Date(y, m - 1, d);
    let y2 = dt.getFullYear();
    if (dt < today) y2 += 1;                       // 过去了就当明年
    return fmtDay(new Date(y2, m - 1, d));
  };
  let m = /(\d{1,2})月(\d{1,2})[日号]?/.exec(t);
  if (m) return mk(today.getFullYear(), +m[1], +m[2]);
  m = /(\d{1,2})-(\d{1,2})/.exec(t);
  if (m && +m[1] <= 12 && +m[2] <= 31) return mk(today.getFullYear(), +m[1], +m[2]);
  m = /(下?本?)周([一二三四五六日天])/.exec(t);
  if (m) {
    const add = m[1] === '下' ? 7 : 0;
    const dow = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0 }[m[2]];
    const cur = today.getDay();
    let delta = (dow - cur + 7) % 7 || 7;
    return fmtDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() + delta + add));
  }
  if (/后天/.test(t)) return fmtDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 2));
  if (/明天/.test(t)) return fmtDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1));
  if (/跨年/.test(t)) return mk(today.getFullYear(), 12, 31);
  if (/元旦/.test(t)) return mk(today.getFullYear() + (today.getMonth() >= 6 ? 1 : 0), 1, 1);
  if (/月底/.test(t)) return fmtDay(new Date(today.getFullYear(), today.getMonth() + 1, 0));
  return null;
}

/* ---------------- 坐标解析（地图分享链接 / lat,lng） ---------------- */
function parseCoord(input) {
  const s = String(input || '').trim();
  let m = /^(-?\d{1,3}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)$/.exec(s);
  if (m) return { lat: +m[1], lng: +m[2], via: '坐标' };
  m = /position=(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)/.exec(s);        // 高德 uri：lng,lat
  if (m) return { lat: +m[2], lng: +m[1], via: '高德链接' };
  m = /coord=(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)/.exec(s);            // 腾讯：lat,lng
  if (m) return { lat: +m[1], lng: +m[2], via: '腾讯链接' };
  m = /(?:location|center)=(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)/.exec(s); // 百度：lat,lng
  if (m) return { lat: +m[1], lng: +m[2], via: '百度链接' };
  return null;
}

/* ---------------- 线索扫描 + 高置信自动转商机 ---------------- */
function scanRecent(days = 30) {
  const out = { scanned: 0, added: 0, skipped: 0, autoConverted: 0, leads: [] };
  if (!fs.existsSync(WX)) return Object.assign(out, { error: '索引库不存在，请先构建' });
  const self = selfWxid();
  const names = {};
  let rows = [];
  const db = wxdb();
  try {
    const since = store.now() - days * 86400;
    // 只扫「人」的会话：公众号/小程序/系统/企微通知不是线索来源（宁错杀不包括机器号）
    rows = db.prepare(`SELECT m.chat, m.ts, m.sender, m.text FROM msg m
      JOIN chat c ON c.username = m.chat
      WHERE m.ts > ? AND m.kind IN ('text','quote')
        AND c.channel IN ('direct','group')
      ORDER BY m.ts DESC LIMIT 3000`).all(since);
    for (const [u, n] of chatNameMap(db)) names[u] = n;
  } finally { db.close(); }

  const cdb = store.open();
  try {
    const ignoredChats = new Set(cdb.prepare("SELECT chat FROM crm_leads WHERE status = 'ignored' AND ignore_rule LIKE 'chat:%'")
      .all().map(r => r.chat));
    const seen = new Set(cdb.prepare('SELECT chat, msg_ts FROM crm_leads').all().map(r => r.chat + ':' + r.msg_ts));
    /* 逐会话节流：同一会话 48h 内已有线索就不再加（宁错杀≠刷屏） */
    const recentByChat = new Map(cdb.prepare("SELECT chat, MAX(msg_ts) t FROM crm_leads WHERE status = 'pending' AND msg_ts > ? GROUP BY chat")
      .all(store.now() - 48 * 3600).map(r => [r.chat, r.t]));
    const insert = cdb.prepare(`INSERT INTO crm_leads (chat, msg_ts, sender, excerpt, signals_json, confidence, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`);
    for (const m of rows) {
      if (self && m.sender === self) continue;
      const text = String(m.text || '');
      if (!text || text.length < 8) continue;
      out.scanned++;
      const sigs = [];
      if (SIG.budget.test(text)) sigs.push('预算');
      if (SIG.intent.test(text)) sigs.push('意向');
      if (SIG.schedule.test(text)) sigs.push('档期');
      if (!sigs.length) continue;
      const isGroup = m.chat.endsWith('@chatroom');
      // 单信号：仅直聊且非纯档期词才收（群里的单信号太吵）；纯档期词直接跳过
      if (sigs.length === 1 && (sigs[0] === '档期' || isGroup)) continue;
      let conf = sigs.length >= 3 ? '高' : sigs.length === 2 ? '中' : '低';
      if (NEG.test(text) && conf !== '高') conf = '低';
      // 宁错杀不放过：忽略规则只压低置信会话的低置信线索，高置信仍然冒出来
      if (ignoredChats.has(m.chat) && conf !== '高') { out.skipped++; continue; }
      const key = m.chat + ':' + m.ts;
      if (seen.has(key)) continue;
      if (recentByChat.has(m.chat) && recentByChat.get(m.chat) >= m.ts - 48 * 3600) { out.skipped++; continue; }
      insert.run(m.chat, m.ts, m.sender, text.slice(0, 240), JSON.stringify(sigs), conf, store.now());
      seen.add(key);
      out.added++;
      // 高置信直聊：自动转商机（零点击）。已有进行中商机的会话不重复建。
      if (conf === '高' && !isGroup) {
        if (autoConvert(cdb, m.chat, text, names[m.chat])) { out.autoConverted++; out.added--; }
      }
      out.leads.push({ chat: m.chat, chatName: names[m.chat] || m.chat, ts: m.ts, confidence: conf, excerpt: text.slice(0, 120), signals: sigs });
    }
  } finally { cdb.close(); }
  return out;
}

/** 高置信线索 → 客户 + 商机（聊着）。返回 dealId 或 null */
function autoConvert(cdb, chat, text, chatName) {
  let contact = cdb.prepare('SELECT * FROM crm_contacts WHERE wechat_username = ?').get(chat);
  if (contact) {
    const open = cdb.prepare('SELECT COUNT(*) n FROM crm_deals WHERE contact_id = ? AND done = 0').get(contact.id);
    if (open.n > 0) return null;                     // 已有进行中商机，不重复
  } else {
    const org = chatName || chat;
    cdb.prepare('INSERT INTO crm_contacts (wechat_username, org, name, type, created_at, updated_at) VALUES (?,?,?,?,?,?)')
      .run(chat, org, null, '商家', store.now(), store.now());
    contact = cdb.prepare('SELECT * FROM crm_contacts WHERE wechat_username = ?').get(chat);
  }
  const amount = budgetOf(text) || 0;
  cdb.prepare("UPDATE crm_leads SET status = 'converted' WHERE chat = ? AND msg_ts = (SELECT MAX(msg_ts) FROM crm_leads WHERE chat = ? AND status = 'pending')")
    .run(chat, chat);
  cdb.prepare('INSERT INTO crm_deals (contact_id, title, stage, amount, next_step, ai_evidence, ai_moved_at, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(contact.id, '自动建档 · ' + String(text).slice(0, 24), '聊着', amount, '自动建档，待你顺手确认', String(text).slice(0, 200), store.now(), store.now(), store.now());
  const dealId = cdb.prepare('SELECT last_insert_rowid() id').get().id;
  cdb.prepare('INSERT INTO crm_activity (ts, actor, deal_id, org, from_stage, to_stage, evidence, confidence) VALUES (?,?,?,?,?,?,?,?)')
    .run(store.now(), 'ai', dealId, contact.org, '—', '聊着', '高置信线索自动建档：' + String(text).slice(0, 120), '高');
  return dealId;
}

/* ---------------- 商机自动推进（含定档日期 → 档期自动建档） ---------------- */
const TRANSITIONS = [
  { to: '谈价', strong: /(报价单|发你报价|正式报价|给您报价|报价如下|多少钱|预算大概|预算大概多少)/, weak: /(报价|价格|预算)/ },
  { to: '定了', strong: /(成交|定了|确认合作|合同发我|签了|就这么定|预付我转)/, weak: /(可以|行吧|好的没问题)/ },
  { to: '待拍', strong: /(档期[^。！？]{0,14}(留着|锁|定|占)|安排在)/, weak: /(档期|排期)/, wantsDate: true },
  { to: '已发', strong: /(已发布|链接发你|成片发|视频发你|发布链接|已发[^。！？]{0,8}链接)/, weak: /(发了|发你了)/ },
  { to: '结账', strong: /(尾款|结清|已转你|转账截图|结算明细|已收款)/, weak: /(转了|打款)/ },
];

function threadFor(wechatUsername, limit = 260) {
  if (!wechatUsername) return [];
  const db = wxdb();
  try {
    return db.prepare("SELECT ts, sender, kind, text FROM msg WHERE chat = ? AND kind IN ('text','quote') ORDER BY ts DESC LIMIT ?")
      .all(wechatUsername, limit).reverse();
  } catch (e) { return []; } finally { db.close(); }
}

function ensureSlot(cdb, date, org, dealId, evidence) {
  const dup = cdb.prepare('SELECT COUNT(*) n FROM crm_slots WHERE date = ? AND org = ?').get(date, org);
  if (dup.n > 0) return false;
  cdb.prepare('INSERT INTO crm_slots (date, org, note, state, deal_id, created_at) VALUES (?,?,?,?,?,?)')
    .run(date, org, '聊天自动建档 · ' + String(evidence).slice(0, 40), 'hold', dealId || null, store.now());
  return true;
}

/** 推进一个商机：返回 {moved, to, evidence, confidence} —— 未动返回 null */
function advanceOne(deal, contact, opts = {}) {
  const rows = threadFor(contact && contact.wechat_username);
  if (!rows.length) return null;
  const fromIdx = STAGES.indexOf(deal.stage);
  if (fromIdx < 0 || fromIdx >= STAGES.length - 1) return null;
  const target = TRANSITIONS[fromIdx];
  if (!target) return null;
  for (let i = rows.length - 1; i >= 0; i--) {
    const m = rows[i];
    const t = String(m.text || '');
    const strong = target.strong.test(t);
    const weak = !strong && target.weak.test(t);
    if (!strong && !weak) continue;
    if (weak && !opts.allowWeak) return { suggested: true, to: target.to, evidence: t.slice(0, 160), confidence: '低' };
    const cdb = store.open();
    try {
      let next = target.to;
      const moves = [];
      cdb.prepare('UPDATE crm_deals SET stage = ?, ai_evidence = ?, ai_moved_at = ?, updated_at = ? WHERE id = ?')
        .run(next, t.slice(0, 200), store.now(), store.now(), deal.id);
      cdb.prepare('INSERT INTO crm_activity (ts, actor, deal_id, org, from_stage, to_stage, evidence, confidence) VALUES (?,?,?,?,?,?,?,?)')
        .run(store.now(), 'ai', deal.id, contact ? contact.org : '', deal.stage, next, t.slice(0, 200), strong ? '高' : '中');
      moves.push({ from: deal.stage, to: next });
      // 「定了」证据带日期 → 直接再跳「待拍」并建档期（一句话里成交+档期是常态）
      if (next === '定了' || (target.wantsDate && strong)) {
        const date = parseDate(t, store.now());
        if (date && contact) {
          const stage = '待拍';
          cdb.prepare('UPDATE crm_deals SET stage = ?, next_step = ?, updated_at = ? WHERE id = ?')
            .run(stage, '已定档 ' + date + ' · 待拍摄', store.now(), deal.id);
          if (ensureSlot(cdb, date, contact.org, deal.id, t)) {
            cdb.prepare('INSERT INTO crm_activity (ts, actor, deal_id, org, from_stage, to_stage, evidence, confidence) VALUES (?,?,?,?,?,?,?,?)')
              .run(store.now(), 'ai', deal.id, contact.org, next, stage, '档期自动建档 ' + date + '：' + t.slice(0, 120), '高');
          }
          moves.push({ from: next, to: stage, date });
          next = stage;
        }
      }
      return { moved: true, to: next, evidence: t.slice(0, 160), confidence: strong ? '高' : '中', moves, date: (moves[1] || {}).date };
    } finally { cdb.close(); }
  }
  return null;
}

function autoAdvance() {
  const cdb = store.open();
  let deals = [];
  try {
    deals = cdb.prepare('SELECT * FROM crm_deals WHERE done = 0 AND auto_track = 1').all();
  } finally { cdb.close(); }
  const out = { checked: deals.length, moved: [], suggested: [] };
  for (const d of deals) {
    const contact = contactById(d.contact_id);
    const r = advanceOne(d, contact);
    if (!r) continue;
    if (r.moved) out.moved.push({ deal: d.id, org: contact ? contact.org : '', to: r.to, evidence: r.evidence, date: r.date });
    else if (r.suggested) out.suggested.push({ deal: d.id, org: contact ? contact.org : '', to: r.to, evidence: r.evidence });
  }
  return out;
}

function contactById(id) {
  if (!id) return null;
  const cdb = store.open();
  try { return cdb.prepare('SELECT * FROM crm_contacts WHERE id = ?').get(id) || null; }
  finally { cdb.close(); }
}

/* ---------------- 转账消息 → 自动核销 / 记收入 / 推进结账 ---------------- */
const AMOUNT_RE = [
  /<feedesc>[^<]*?(\d+(?:\.\d+)?)/,
  /(?:转账|已收[^\d]{0,8}|收款[^\d]{0,8})(\d+(?:\.\d+)?)/,
];

function parseTransfers() {
  const out = { parsed: 0, settled: 0, income: 0, skippedOut: 0 };
  if (!fs.existsSync(WX)) return Object.assign(out, { error: '索引库不存在' });
  const self = selfWxid();
  const cdb = store.open();
  try {
    const contacts = cdb.prepare('SELECT id, org, wechat_username FROM crm_contacts WHERE wechat_username IS NOT NULL AND type != ?').all('origin');
    const wm = Number(store.meta(cdb, 'wm_transfer') || store.now() - 30 * 86400);
    let maxTs = wm;
    const db = wxdb();
    try {
      for (const c of contacts) {
        const rows = db.prepare(`SELECT ts, sender, kind, text FROM msg
          WHERE chat = ? AND ts > ? AND kind IN ('app','system')
            AND (text LIKE '%wcpayinfo%' OR text LIKE '%转账%')
          ORDER BY ts ASC LIMIT 50`).all(c.wechat_username, wm);
        for (const m of rows) {
          if (m.ts > maxTs) maxTs = m.ts;
          const text = String(m.text || '');
          let amount = null;
          for (const re of AMOUNT_RE) { const x = re.exec(text); if (x) { amount = Number(x[1]); break; } }
          if (amount == null || amount < 1) continue;
          out.parsed++;
          if (self && m.sender === self) { out.skippedOut++; continue; }   // 我方转出（退款等）暂不处理
          // 1) 匹配未收应收 → 自动核销
          const hit = cdb.prepare(`SELECT * FROM crm_receivables WHERE org = ? AND level != 'success' AND ABS(amount - ?) <= 2 ORDER BY id LIMIT 1`).get(c.org, amount);
          if (hit) {
            cdb.prepare("UPDATE crm_receivables SET status = ?, level = 'success', evidence = ? WHERE id = ?")
              .run('已收 · 转账自动核销', '转账 ¥' + amount + ' · ' + (d => String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'))(new Date(m.ts * 1000)), hit.id);
            cdb.prepare('INSERT INTO crm_activity (ts, actor, deal_id, org, from_stage, to_stage, evidence, confidence) VALUES (?,?,?,?,?,?,?,?)')
              .run(store.now(), 'ai', hit.deal_id, c.org, '应收', '已收', '转账 ¥' + amount + ' 自动核销（匹配「' + hit.kind + '」）', '高');
            out.settled++;
          } else {
            // 2) 没匹配上 → 记一笔收入，推断流里人工归集
            cdb.prepare('INSERT INTO crm_receivables (deal_id, org, kind, amount, due, status, level, evidence, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
              .run(null, c.org, '转账收款', amount, '', '自动记账 · 未匹配应收', 'warning', '聊天转账 ¥' + amount + '，未匹配到应收，请在推断流里归集', store.now());
            cdb.prepare('INSERT INTO crm_activity (ts, actor, deal_id, org, from_stage, to_stage, evidence, confidence) VALUES (?,?,?,?,?,?,?,?)')
              .run(store.now(), 'ai', null, c.org, '—', '收入', '聊天转账 ¥' + amount + ' 已记账（未匹配应收）', '中');
            out.income++;
          }
          // 3) 已发阶段的商机收到等额转账 → 推进结账
          const deal = cdb.prepare("SELECT * FROM crm_deals WHERE contact_id = ? AND done = 0 AND stage = '已发' ORDER BY updated_at DESC LIMIT 1").get(c.id);
          if (deal && Math.abs(deal.amount - amount) <= 2) {
            cdb.prepare("UPDATE crm_deals SET stage = '结账', ai_evidence = ?, next_step = '收到转账 ¥' || ?, ai_moved_at = ?, updated_at = ? WHERE id = ?")
              .run('收到转账 ¥' + amount, amount, store.now(), store.now(), deal.id);
            cdb.prepare('INSERT INTO crm_activity (ts, actor, deal_id, org, from_stage, to_stage, evidence, confidence) VALUES (?,?,?,?,?,?,?,?)')
              .run(store.now(), 'ai', deal.id, c.org, '已发', '结账', '收到转账 ¥' + amount + ' 与商单等额', '高');
          }
        }
      }
    } finally { db.close(); }
    store.meta(cdb, 'wm_transfer', maxTs);
  } finally { cdb.close(); }
  return out;
}

/* ---------------- 发布链接 → 案例自动建档 + 推进已发 ---------------- */
const LINK_RE = /(v\.douyin\.com|xhslink\.com|xiaohongshu\.com|b23\.tv|mp\.weixin\.qq\.com\/s|已发布|发布链接|成片[^。！？]{0,6}链接)/;

function detectPublishLinks() {
  const out = { scanned: 0, cases: 0, advanced: 0 };
  if (!fs.existsSync(WX)) return Object.assign(out, { error: '索引库不存在' });
  const cdb = store.open();
  try {
    const deals = cdb.prepare("SELECT d.*, c.org org, c.wechat_username chat FROM crm_deals d LEFT JOIN crm_contacts c ON c.id = d.contact_id WHERE d.done = 0 AND d.stage IN ('待拍','已发')").all();
    const wm = Number(store.meta(cdb, 'wm_link') || store.now() - 30 * 86400);
    let maxTs = wm;
    const db = wxdb();
    try {
      for (const d of deals) {
        if (!d.chat) continue;
        const rows = db.prepare("SELECT ts, text FROM msg WHERE chat = ? AND ts > ? AND (text LIKE '%douyin%' OR text LIKE '%xhslink%' OR text LIKE '%xiaohongshu%' OR text LIKE '%已发布%' OR text LIKE '%发布链接%' OR text LIKE '%成片%') ORDER BY ts ASC LIMIT 20").all(d.chat, wm);
        for (const m of rows) {
          if (m.ts > maxTs) maxTs = m.ts;
          const text = String(m.text || '');
          if (!LINK_RE.test(text)) continue;
          out.scanned++;
          // 建案例（同月同商家不重复）
          const ym = (d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'))(new Date(m.ts * 1000));
          const dup = cdb.prepare('SELECT COUNT(*) n FROM crm_cases WHERE org = ? AND date = ?').get(d.org, ym);
          if (!dup.n) {
            const link = /(https?:\/\/[^\s<"]+)/.exec(text);
            cdb.prepare('INSERT INTO crm_cases (org, title, date, play, likes, conv, cps, note_path, tags_json, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
              .run(d.org, (d.title || '发布') + ' · ' + (link ? '链接已存' : '链接待补'), ym, '', '', '', '', '', '["#自动"]', store.now());
            cdb.prepare('INSERT INTO crm_activity (ts, actor, deal_id, org, from_stage, to_stage, evidence, confidence) VALUES (?,?,?,?,?,?,?,?)')
              .run(store.now(), 'ai', d.id, d.org, '—', '案例', '发布链接识别，案例自动建档：' + text.slice(0, 80), '中');
            out.cases++;
          }
          if (d.stage === '待拍') {
            cdb.prepare("UPDATE crm_deals SET stage = '已发', next_step = '已发布 · 数据回流后补案例', updated_at = ? WHERE id = ?").run(store.now(), d.id);
            cdb.prepare('INSERT INTO crm_activity (ts, actor, deal_id, org, from_stage, to_stage, evidence, confidence) VALUES (?,?,?,?,?,?,?,?)')
              .run(store.now(), 'ai', d.id, d.org, '待拍', '已发', '发布链接识别：' + text.slice(0, 80), '中');
            out.advanced++;
          }
          break; // 每个商机一条就够
        }
      }
    } finally { db.close(); }
    store.meta(cdb, 'wm_link', maxTs);
  } finally { cdb.close(); }
  return out;
}

/* ---------------- 建议类（本地启发式，模型可用则升级） ---------------- */
function budgetOf(text) {
  const m = /(\d{3,6})(\s*(左右|块|元|k|千))?/.exec(String(text || ''));
  return m ? Number(m[1]) * ((m[2] && /k|千/.test(m[2])) ? 1000 : 1) : null;
}

function localLeadAdvice(lead, accounts) {
  const b = budgetOf(lead.excerpt);
  const parts = [];
  const dy = accounts.find(a => a.platform === '抖音');
  if (b && dy) {
    const p = (JSON.parse(dy.price_json || '{}').video) || 3800;
    parts.push(b >= p ? `预算 ${b} 覆盖抖音视频刊例 ${p}，建议直接按刊例报价` : `预算 ${b} 低于抖音视频刊例 ${p}，建议引导转图文或加价补差`);
  }
  if (/直播|专场/.test(lead.excerpt)) parts.push('提到直播/专场：按坑位+CPS 结构报，预付 50%');
  if (/年框|打包|多条/.test(lead.excerpt)) parts.push('年框/打包：给阶梯折扣并锁定集中拍摄日，档期一并报');
  if (!parts.length) parts.push('标准询价：先报刊例 + 最近档期，附一条同品类案例数据');
  return parts.join('；') + '。';
}

async function leadAdvice(leadId) {
  const cdb = store.open();
  let lead = null, accounts = [];
  try {
    lead = cdb.prepare('SELECT * FROM crm_leads WHERE id = ?').get(leadId);
    accounts = cdb.prepare('SELECT * FROM crm_accounts').all();
  } finally { cdb.close(); }
  if (!lead) return { error: '线索不存在' };
  const local = localLeadAdvice(lead, accounts);
  let advice = local, source = 'local';
  if (models.activeProvider()) {
    try {
      const r = await models.chat([
        { role: 'system', content: '你是探店博主的商务助手。只依据给出的询价消息与刊例信息给一条不超过 80 字的跟进建议：报价策略或引导方向。不编造预算与档期。' },
        { role: 'user', content: `询价消息：${lead.excerpt}\n刊例：${accounts.map(a => a.platform + ' 视频' + (JSON.parse(a.price_json || '{}').video || '')).join('；')}` },
      ], { maxTokens: 200 });
      if (r && r.text) { advice = r.text.trim(); source = 'model'; }
    } catch (e) { /* 回退本地 */ }
  }
  const db2 = store.open();
  try {
    db2.prepare('UPDATE crm_leads SET advice = ?, advice_source = ? WHERE id = ?').run(advice, source, leadId);
  } finally { db2.close(); }
  return { ok: true, advice, source };
}

function extractQuote(deal) {
  const contact = contactById(deal.contact_id);
  const rows = threadFor(contact && contact.wechat_username, 120).slice(-30);
  const evidence = [];
  const items = [];
  for (const m of rows) {
    const t = String(m.text || '');
    if (/(抖音|短视频|拍一条|发一条|视频)/.test(t) && !items.some(i => i.t.includes('抖音'))) items.push({ t: '抖音探店视频', d: '出镜实拍 · 剪辑 · 发布 · 24h 置顶 · 保留 7 天', acct: '抖音', qty: 1, price: 3800, src: t.slice(0, 80) });
    if (/(小红书|图文|笔记)/.test(t) && !items.some(i => i.t.includes('小红书'))) items.push({ t: '加发小红书图文', d: '3 图 + 200 字 · 同步发布', acct: '小红书', qty: 1, price: 1200, src: t.slice(0, 80) });
    if (/(直播|专场)/.test(t) && !items.some(i => i.t.includes('直播'))) items.push({ t: '直播专场坑位', d: '专场 2 小时 · 坑位 + CPS', acct: '抖音', qty: 1, price: 2500, src: t.slice(0, 80) });
    if (SIG.budget.test(t) && /\d{3,5}/.test(t) && !evidence.some(e => e.dst.startsWith('预算'))) evidence.push({ src: t.slice(0, 80), dst: '预算线索：' + (budgetOf(t) || '见原文') });
    if (/定食|双人餐|套餐|跨年|酒单|烤鱼/.test(t) && evidence.length < 3) evidence.push({ src: t.slice(0, 80), dst: '拍摄内容：' + (t.match(/定食|双人餐|套餐|跨年|酒单|烤鱼/) || [''])[0] });
  }
  return { dealId: deal.id, items, evidence, source: 'local', note: items.length ? '从聊天提取的明细草稿，确认后保存为报价单' : '该商机关联会话里没找到可结构化的需求词' };
}

function localUrge(r) {
  const days = r.status && /逾期/.test(r.status) ? (r.status.match(/\d+/) || [''])[0] : '';
  return `${r.org} 您好，打扰一下：${r.kind}（¥${r.amount.toLocaleString()}）${days ? '已超约定 ' + days + ' 天' : '按合同该在本周内'}，方便的话今天安排一下；数据截图和结算明细我随时可以发您核对，谢谢～`;
}

async function urgeDraft(receivableId) {
  const cdb = store.open();
  let r = null;
  try { r = cdb.prepare('SELECT * FROM crm_receivables WHERE id = ?').get(receivableId); } finally { cdb.close(); }
  if (!r) return { error: '应收不存在' };
  let text = localUrge(r), source = 'local';
  if (models.activeProvider()) {
    try {
      const p = require('../../core/persona').evolve();
      const res = await models.chat([
        { role: 'system', content: `你在帮「我」给合作商家写一条催款微信。语气参照：${p.styleManual || p.styleAuto}。温和、给对方台阶、附核对动作，不超过 70 字。` },
        { role: 'user', content: `商家：${r.org}；款项：${r.kind} ¥${r.amount}；状态：${r.status}。` },
      ], { maxTokens: 180 });
      if (res && res.text) { text = res.text.trim(); source = 'model'; }
    } catch (e) { /* 回退本地 */ }
  }
  return { ok: true, draft: text, source };
}

/* ---------------- 路线规划（本地最近邻，不外呼地图 API） ---------------- */
function haversine(a, b) {
  const R = 6371, d = Math.PI / 180;
  const dLat = (b.lat - a.lat) * d, dLng = (b.lng - a.lng) * d;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * d) * Math.cos(b.lat * d) * Math.sin(dLng / 2) ** 2;
  return Math.round(R * 2 * Math.asin(Math.sqrt(s)) * 10) / 10;
}

function routePlan(date) {
  const cdb = store.open();
  let slots = [];
  try { slots = cdb.prepare('SELECT * FROM crm_slots WHERE date = ? ORDER BY id').all(date); } finally { cdb.close(); }
  if (slots.length < 2) return { error: '当天档期少于 2 个拍摄点，无需路线规划' };
  const pts = slots.map(s => ({ slot: s, contact: null }));
  const cdb2 = store.open();
  try {
    for (const p of pts) p.contact = cdb2.prepare('SELECT * FROM crm_contacts WHERE org = ?').get(p.slot.org);
  } finally { cdb2.close(); }
  const missing = pts.filter(p => !p.contact || p.contact.lat == null);
  if (missing.length) return { error: '这些拍摄点缺坐标（客户页粘贴地图分享链接即可）：' + missing.map(p => p.slot.org).join('、') };

  // 出发点：crm_contacts 里 type='origin' 的行，没有则用第一个点
  const cdb3 = store.open();
  let origin = null;
  try { origin = cdb3.prepare("SELECT * FROM crm_contacts WHERE type = 'origin'").get(); } finally { cdb3.close(); }
  const start = origin || pts[0].contact;

  const remaining = pts.slice();
  const order = [];
  let cur = start;
  while (remaining.length) {
    remaining.sort((a, b) => haversine(cur, a.contact) - haversine(cur, b.contact));
    const next = remaining.shift();
    order.push({ org: next.slot.org, note: next.slot.note, legKm: haversine(cur, next.contact), lat: next.contact.lat, lng: next.contact.lng });
    cur = next.contact;
  }
  const back = haversine(cur, start);
  const total = Math.round((order.reduce((a, s) => a + s.legKm, 0) + back) * 10) / 10;
  return {
    ok: true, date, origin: start.org,
    stops: order.map((s, i) => ({ no: i + 1, org: s.org, note: s.note, leg: s.legKm + ' km' })),
    returnLeg: back + ' km',
    total: total + ' km',
    note: '本地最近邻规划（按客户坐标）；外呼地图 API 做精确路程为后续增强',
  };
}

/* ---------------- Obsidian vault 对接（本地 markdown 读写，零 API） ---------------- */
function vaultPath(cdb) { return store.meta(cdb, 'obsidian_vault'); }

function caseFrontmatter(c) {
  return `---\norg: ${c.org}\ntitle: ${c.title}\ndate: ${c.date}\nplay: ${c.play || ''}\nlikes: ${c.likes || ''}\nconv: ${c.conv || ''}\ncps: ${c.cps || ''}\ntags: ${JSON.stringify(JSON.parse(c.tags_json || '[]'))}\n---\n`;
}

function syncCaseToVault(caseId) {
  const cdb = store.open();
  let c = null, vault = null;
  try { c = cdb.prepare('SELECT * FROM crm_cases WHERE id = ?').get(caseId); vault = vaultPath(cdb); } finally { cdb.close(); }
  if (!c) return { error: '案例不存在' };
  if (!vault) return { error: '未配置 Obsidian vault 路径（案例页顶部设置）' };
  const fs = require('fs');
  const path = require('path');
  const dir = path.join(vault, '案例');
  const file = path.join(dir, `${c.date} ${c.org}-${c.title}.md`);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, caseFrontmatter(c) + `\n# ${c.org} · ${c.title}\n\n- 播放 ${c.play || '—'} / 点赞 ${c.likes || '—'}\n- 转化：${c.conv || '—'}${c.cps && c.cps !== '—' ? '（佣金 ' + c.cps + '）' : ''}\n\n（由 CRM 插件写回；如需 obsidian://open 调起，用本文件相对路径。）\n`, { mode: 0o600 });
  } catch (e) { return { error: '写入失败：' + e.message } }
  const cdb2 = store.open();
  try { cdb2.prepare('UPDATE crm_cases SET note_path = ?, synced_at = ? WHERE id = ?').run(path.relative(vault, file), store.now(), caseId); } finally { cdb2.close(); }
  return { ok: true, file, notePath: path.relative(vault, file) };
}

function importFromVault() {
  const fs = require('fs');
  const path = require('path');
  const cdb = store.open();
  const vault = vaultPath(cdb);
  if (!vault) { cdb.close(); return { error: '未配置 Obsidian vault 路径' }; }
  const dir = path.join(vault, '案例');
  if (!fs.existsSync(dir)) { cdb.close(); return { imported: 0, files: [] }; }
  const found = [];
  for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.md'))) {
    const full = path.join(dir, f);
    const text = fs.readFileSync(full, 'utf8');
    const fm = /^---\n([\s\S]*?)\n---/.exec(text);
    if (!fm || !/org:/.test(fm[1])) { found.push({ file: f, skipped: '无案例 frontmatter' }); continue; }
    const get = (k) => { const m = new RegExp('^' + k + ':\\s*(.*)$', 'm').exec(fm[1]); return m ? m[1].trim() : ''; };
    const rel = '案例/' + f;
    const exists = cdb.prepare('SELECT id FROM crm_cases WHERE note_path = ?').get(rel);
    if (exists) { found.push({ file: f, skipped: '已存在' }); continue; }
    cdb.prepare('INSERT INTO crm_cases (org, title, date, play, likes, conv, cps, note_path, tags_json, synced_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .run(get('org') || f.replace(/\.md$/, ''), get('title') || '', get('date') || '', get('play'), get('likes'), get('conv'), get('cps'), rel, get('tags') || '[]', store.now(), store.now());
    found.push({ file: f, imported: true });
  }
  cdb.close();
  return { ok: true, files: found, imported: found.filter(x => x.imported).length };
}

/* messages.indexed 钩子入口：扫 → 核销 → 链接 → 推进，全链自动 */
async function onIndexed() {
  try { scanRecent(3); } catch (e) {}
  try { parseTransfers(); } catch (e) {}
  try { detectPublishLinks(); } catch (e) {}
  try { autoAdvance(); } catch (e) {}
}

module.exports = {
  STAGES, scanRecent, autoAdvance, advanceOne, parseTransfers, detectPublishLinks,
  parseDate, parseCoord, leadAdvice, extractQuote, urgeDraft, routePlan,
  syncCaseToVault, importFromVault, onIndexed, threadFor, contactById, ensureSlot,
};
