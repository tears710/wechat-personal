'use strict';
/*
 * 会话近期总结。默认纯本地抽取式（零外传）；配置了自定义模型才走模型，且只发必要片段。
 */
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const paths = require('../wxkey/paths');
const models = require('./models');
const persona = require('./persona');

const STORE = path.join(paths.DATA, 'wechat.sqlite');
const DECIDE_RE = /定了|确认|安排|改成|取消|同意|不行|通过|驳回|签|批|决定|结论/;
const TIME_RE = /今天|明天|后天|周[一二三四五六日天]|\d{1,2}[点:：]|月底|本周|下周|截止|\d{1,2}月\d{1,2}日/;
const NUM_RE = /\d+(\.\d+)?\s*(万|元|块|个|条|台|套|%|小时|天)/;
const TODO_RE = /麻烦|帮我|请|需要|发我|给我|安排|跟进|处理|确认|能不能/;

function pick(chat, days, limit) {
  const db = new DatabaseSync(STORE, { readOnly: true });
  try {
    const meta = {};
    for (const r of db.prepare('SELECT k, v FROM meta').all()) meta[r.k] = r.v;
    const self = meta.selfWxid;
    const since = Math.floor(Date.now() / 1000) - days * 86400;
    const rows = db.prepare(`SELECT ts, sender, kind, text, mention FROM msg
      WHERE chat = ? AND ts > ? ORDER BY ts DESC LIMIT ?`).all(chat, since, limit).reverse();
    const info = db.prepare('SELECT * FROM chat WHERE username = ?').get(chat);
    const names = new Map(db.prepare('SELECT username, name FROM contact').all().map(r => [r.username, r.name]));
    return { self, info, rows, names };
  } finally { db.close(); }
}

function localSummary(chat, days, limit) {
  const { self, info, rows, names } = pick(chat, days, limit);
  if (!rows.length) return { empty: true, chatName: info ? info.name : chat };
  const text = rows.filter(r => r.kind === 'text' || r.kind === 'quote');
  const byWho = new Map();
  for (const r of text) byWho.set(r.sender, (byWho.get(r.sender) || 0) + 1);
  const participants = [...byWho.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5)
    .map(([u, n]) => ({ name: u === self ? '我' : (names.get(u) || u), n }));

  const score = (t) => (DECIDE_RE.test(t) ? 3 : 0) + (TIME_RE.test(t) ? 2 : 0) + (NUM_RE.test(t) ? 2 : 0) + (TODO_RE.test(t) ? 1 : 0);
  const key = text.map(r => ({ r, s: score(r.text) })).filter(x => x.s > 0)
    .sort((a, b) => b.s - a.s || b.r.ts - a.r.ts).slice(0, 8)
    .map(x => ({ ts: x.r.ts, who: x.r.sender === self ? '我' : (names.get(x.r.sender) || x.r.sender), text: x.r.text.slice(0, 160) }));

  const todos = text.filter(r => r.sender !== self && (r.mention || TODO_RE.test(r.text)))
    .filter(r => !text.some(x => x.sender === self && x.ts > r.ts))
    .slice(-5).map(r => ({ ts: r.ts, who: names.get(r.sender) || r.sender, text: r.text.slice(0, 140) }));

  const freq = new Map();
  for (const r of text) {
    for (const g of (r.text.match(/[\u4e00-\u9fff]{2,4}/g) || [])) freq.set(g, (freq.get(g) || 0) + 1);
  }
  const topics = [...freq.entries()].filter(([g, n]) => n >= 3 && !/的|了|是|我|你|这|那/.test(g))
    .sort((a, b) => b[1] - a[1]).slice(0, 8).map(([text, n]) => ({ text, n }));

  return {
    mode: 'local', chat, chatName: info ? info.name : chat,
    range: { from: rows[0].ts, to: rows[rows.length - 1].ts, days },
    counts: { messages: rows.length, text: text.length, mine: text.filter(r => r.sender === self).length },
    participants, topics, key, todos,
    note: '本地抽取式总结：按决定词 / 时间 / 数字 / 请求打分挑关键句，未经模型改写。',
  };
}

async function summarize(chat, { days = 7, limit = 400, useModel } = {}) {
  const base = localSummary(chat, days, limit);
  if (base.empty) return base;
  const p = models.activeProvider();
  if (!useModel || !p) return base;

  const { rows, names, self } = pick(chat, days, limit);
  const transcript = rows.filter(r => r.kind === 'text' || r.kind === 'quote').slice(-160)
    .map(r => `[${new Date(r.ts * 1000).toISOString().slice(5, 16).replace('T', ' ')}] ${r.sender === self ? '我' : (names.get(r.sender) || r.sender)}: ${r.text.slice(0, 200)}`)
    .join('\n');
  const per = persona.evolve();
  const sys = `你在为「我」总结一段微信会话。说话风格参照：${per.styleManual || per.styleAuto}
只依据给出的记录，不补事实、不猜结论。输出四段：要点 / 已定事项 / 待我处理 / 风险或歧义。每段最多 4 条，每条一行。`;
  try {
    const r = await models.chat([
      { role: 'system', content: sys },
      { role: 'user', content: `会话：${base.chatName}\n近 ${days} 天记录：\n${transcript}` },
    ], { maxTokens: 900 });
    return Object.assign(base, { mode: 'model', model: r.model, summary: r.text, usage: r.usage,
      note: '模型总结：只发送了本会话近期文本片段与你的人设风格约束。' });
  } catch (e) {
    return Object.assign(base, { modelError: e.message });
  }
}

module.exports = { summarize, localSummary };
