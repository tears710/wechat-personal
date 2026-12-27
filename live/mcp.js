'use strict';
/*
 * MCP Server（streamable-http）：把本地数据暴露给 Qoder / Claude Code 等宿主。
 * 只读工具需要 read 作用域；写工具需要 write。所有数据仍只在本机。
 */
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const paths = require('../wxkey/paths');
const manage = require('../core/manage');
const sync = require('./sync');
const relations = require('../core/relations');
const persona = require('../core/persona');
const insights = require('../core/insights');
const scopes = require('../core/scopes');
const summarize = require('../core/summarize');
const plugins = require('../core/plugins');

const PROTOCOL = '2025-06-18';
const DATA = paths.DATA;

function db() { return new DatabaseSync(path.join(DATA, 'wechat.sqlite'), { readOnly: true }); }
function snap() { return paths.readJson(path.join(DATA, 'wechat.json'), { chats: [], mentions: [], stats: {} }); }

const TOOLS = [
  {
    name: 'search_messages',
    description: '全文搜索本机微信消息，返回会话、时间、发送者与正文。',
    inputSchema: { type: 'object', properties: { q: { type: 'string' }, chat: { type: 'string' }, limit: { type: 'number' } }, required: ['q'] },
  },
  {
    name: 'list_chats',
    description: '列出会话（群/单聊），可按分类、标签、状态过滤。',
    inputSchema: { type: 'object', properties: { q: { type: 'string' }, type: { type: 'string', enum: ['group', 'direct'] }, tag: { type: 'string' }, category: { type: 'string' }, limit: { type: 'number' } } },
  },
  {
    name: 'get_thread',
    description: '读取某个会话的消息流，按时间正序。',
    inputSchema: { type: 'object', properties: { chat: { type: 'string' }, limit: { type: 'number' }, before: { type: 'number' } }, required: ['chat'] },
  },
  {
    name: 'list_contacts',
    description: '列出联系人，可按关系、标签、关键词过滤。',
    inputSchema: { type: 'object', properties: { q: { type: 'string' }, relation: { type: 'string' }, tag: { type: 'string' }, limit: { type: 'number' } } },
  },
  {
    name: 'get_mentions',
    description: '最近的 @我 消息。',
    inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
  },
  {
    name: 'suggest_reply',
    description: '为某个会话生成回复草稿（只由命中原文拼装，不代发）。',
    inputSchema: { type: 'object', properties: { chat: { type: 'string' }, text: { type: 'string' } }, required: ['chat'] },
  },
  {
    name: 'get_ontology',
    description: '个人本体摘要：实体统计与主要关系。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'summarize_chat',
    description: '总结某个会话近期内容：要点 / 已定事项 / 待我处理 / 风险。默认本地抽取，配置模型后可用模型。',
    inputSchema: { type: 'object', properties: { chat: { type: 'string' }, days: { type: 'number' }, useModel: { type: 'boolean' } }, required: ['chat'] },
  },
  {
    name: 'get_persona',
    description: '我的人设：说话风格画像、口头禅、常用表情、分场景语气、已确认事实。代拟回复前先读这个。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'recall_memory',
    description: '在人设事实记忆里检索（不传 query 返回已确认与锁定的条目）。',
    inputSchema: { type: 'object', properties: { query: { type: 'string' }, limit: { type: 'number' } } },
  },
  {
    name: 'add_persona_fact',
    description: '写入一条人设事实记忆（需要 write 作用域）。人工写入的条目不会被自动进化覆盖。',
    inputSchema: { type: 'object', properties: { text: { type: 'string' }, pinned: { type: 'boolean' } }, required: ['text'] },
    annotations: { readOnlyHint: false },
  },
  {
    name: 'list_needme',
    description: '需要我回复的内容：分类、紧急度、等待时长、建议草稿。',
    inputSchema: { type: 'object', properties: { status: { type: 'string' }, limit: { type: 'number' } } },
  },
  {
    name: 'get_insights',
    description: '概览洞察：谁在等我、我的注意力分布、关系升温降温、最佳回复时段。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_relations',
    description: '群↔我 / 联系人↔我 的关系强度与角色（由聊天记录算出，含人工标签与重要度）。',
    inputSchema: { type: 'object', properties: { kind: { type: 'string', enum: ['group', 'person'] }, limit: { type: 'number' } } },
  },
  {
    name: 'set_relation',
    description: '人工修改某个对象与我的关系标签 / 重要度 / 备注（需要 write 作用域）。',
    inputSchema: { type: 'object', properties: { kind: { type: 'string', enum: ['group', 'person'] }, key: { type: 'string' }, relation: { type: 'string' }, importance: { type: 'number' }, note: { type: 'string' } }, required: ['kind', 'key'] },
    annotations: { readOnlyHint: false },
  },
  {
    name: 'tag_chat',
    description: '给会话打标签 / 改分类 / 写备注（需要 write 作用域）。',
    inputSchema: { type: 'object', properties: { chat: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } }, category: { type: 'string' }, note: { type: 'string' } }, required: ['chat'] },
    annotations: { readOnlyHint: false },
  },
];

const WRITE_TOOLS = new Set(['tag_chat', 'set_relation', 'add_persona_fact']);

function ok(id, result) { return { jsonrpc: '2.0', id, result }; }
function err(id, code, message) { return { jsonrpc: '2.0', id, error: { code, message } }; }

function textResult(obj) {
  return { content: [{ type: 'text', text: typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2) }] };
}

function callTool(name, args, granted) {
  const need = scopes.TOOL_SCOPE[name];
  if (!scopes.has(granted, need)) throw new Error('令牌缺少能力：' + need);
  const a = args || {};
  if (name === 'search_messages') {
    const d = db();
    try {
      const where = ['m.text LIKE ?']; const p = ['%' + a.q + '%'];
      if (a.chat) { where.push('m.chat = ?'); p.push(a.chat); }
      const rows = d.prepare(`SELECT m.chat, c.name chat_name, m.ts, m.sender, m.kind, m.text
        FROM msg m LEFT JOIN chat c ON c.username = m.chat
        WHERE ${where.join(' AND ')} ORDER BY m.ts DESC LIMIT ?`).all(...p, Math.min(Number(a.limit) || 30, 200));
      return { total: rows.length, hits: rows };
    } finally { d.close(); }
  }
  if (name === 'list_chats') {
    let list = snap().chats || [];
    if (a.q) list = list.filter(c => (c.name || '').includes(a.q));
    if (a.type === 'group') list = list.filter(c => c.isGroup);
    if (a.type === 'direct') list = list.filter(c => !c.isGroup);
    if (a.tag) list = list.filter(c => (c.tags || []).includes(a.tag));
    if (a.category) list = list.filter(c => c.category === a.category);
    return { total: list.length, chats: list.slice(0, Math.min(Number(a.limit) || 50, 500)) };
  }
  if (name === 'get_thread') {
    const d = db();
    try {
      const chat = d.prepare('SELECT * FROM chat WHERE username = ?').get(a.chat);
      const where = ['chat = ?']; const p = [a.chat];
      if (a.before) { where.push('ts < ?'); p.push(Number(a.before)); }
      const rows = d.prepare(`SELECT ts, sender, kind, text, mention FROM msg WHERE ${where.join(' AND ')} ORDER BY ts DESC LIMIT ?`)
        .all(...p, Math.min(Number(a.limit) || 100, 1000)).reverse();
      return { chat, msgs: rows };
    } finally { d.close(); }
  }
  if (name === 'list_contacts') {
    const d = db();
    try {
      const where = ['(msgs > 0 OR tags != \'[]\')']; const p = [];
      if (a.q) { where.push('(name LIKE ? OR nick LIKE ? OR alias LIKE ?)'); p.push('%' + a.q + '%', '%' + a.q + '%', '%' + a.q + '%'); }
      if (a.relation) { where.push('relation = ?'); p.push(a.relation); }
      if (a.tag) { where.push('tags LIKE ?'); p.push('%"' + a.tag + '"%'); }
      const rows = d.prepare(`SELECT username, name, nick, alias, relation, org, tags, msgs, last_ts
        FROM contact WHERE ${where.join(' AND ')} ORDER BY msgs DESC LIMIT ?`).all(...p, Math.min(Number(a.limit) || 50, 500));
      return { total: rows.length, contacts: rows.map(r => Object.assign(r, { tags: JSON.parse(r.tags || '[]') })) };
    } finally { d.close(); }
  }
  if (name === 'get_mentions') {
    const m = snap().mentions || [];
    return { total: m.length, mentions: m.slice(0, Math.min(Number(a.limit) || 30, 200)) };
  }
  if (name === 'suggest_reply') {
    return sync.sessionSuggestion(a.chat, a.text || '') || { error: '暂无索引数据' };
  }
  if (name === 'get_ontology') {
    const o = paths.readJson(path.join(DATA, 'ontology.json'), null);
    if (!o) return { error: '本体尚未构建' };
    return { stats: o.stats, self: o.self, rules: o.rules, sample: (o.ontology.nodes || []).slice(0, 20) };
  }
  if (name === 'summarize_chat') return summarize.localSummary(a.chat, Number(a.days) || 7, 400);
  if (name === 'get_persona') {
    const p = persona.evolve();
    return {
      version: p.version, generatedAt: p.generatedAt,
      style: p.styleManual || p.styleAuto,
      profile: p.profile, phrases: p.phrases, domains: p.domains,
      facts: p.facts.filter(f => f.pinned || f.confirmed),
      history: (p.history || []).slice(0, 5),
    };
  }
  if (name === 'recall_memory') return { facts: persona.recall(a.query, Number(a.limit) || 8) };
  if (name === 'add_persona_fact') { persona.addFact(a.text, { pinned: a.pinned }); return { ok: true }; }
  if (name === 'list_needme') {
    const rep = paths.readJson(path.join(DATA, 'replies.json'), { items: [] });
    const status = a.status || 'pending';
    const rank = { 高: 0, 中: 1, 低: 2 };
    const items = (rep.items || []).filter(i => status === 'all' ? true : i.status === status)
      .sort((x, y) => (rank[x.urgency] - rank[y.urgency]) || (y.waited - x.waited));
    return { total: items.length, items: items.slice(0, Math.min(Number(a.limit) || 20, 100)) };
  }
  if (name === 'get_insights') return insights.compute() || { error: '暂无数据' };
  if (name === 'get_relations') {
    const d = relations.compute();
    const list = a.kind === 'person' ? d.people : d.groups;
    return { total: list.length, items: list.slice(0, Math.min(Number(a.limit) || 30, 200)) };
  }
  if (name === 'set_relation') {
    const kind = a.kind === 'person' ? 'contact' : 'chat';
    manage.patchOne(kind, a.key, { relation: a.relation, importance: a.importance, relationNote: a.note });
    return { ok: true, relation: relations.one(a.kind === 'person' ? 'person' : 'group', a.key) };
  }
  if (name === 'tag_chat') {
    const patch = {};
    if (a.tags) patch.tags = a.tags;
    if (a.category !== undefined) patch.category = a.category;
    if (a.note !== undefined) patch.note = a.note;
    const r = manage.patchOne('chat', a.chat, patch);
    const { build } = require('../core/build');
    build({ quiet: true });
    return { ok: true, saved: r };
  }
  const pt = plugins.mcpTools().find(t => t.name === name);
  if (pt) {
    if (!scopes.has(granted, pt.scope)) throw new Error('令牌缺少能力：' + pt.scope);
    return pt.handler(a);
  }
  throw new Error('未知工具：' + name);
}

/** 处理一条 JSON-RPC 请求；auth = {scopes} */
function handle(msg, authInfo) {
  const { id, method, params } = msg || {};
  const scopes = (authInfo && authInfo.scopes) || ['read'];
  if (method === 'initialize') {
    return ok(id, {
      protocolVersion: PROTOCOL,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'wechat-personal', version: '0.1.0' },
      instructions: '本机微信数据台。只读工具默认可用；写工具需要 write 作用域。数据不出本机。',
    });
  }
  if (method === 'notifications/initialized' || method === 'initialized') return null;
  if (method === 'ping') return ok(id, {});
  if (method === 'tools/list') return ok(id, { tools: TOOLS.concat(plugins.mcpTools().map(t => ({
    name: t.name, description: t.description, inputSchema: t.inputSchema, annotations: t.annotations,
  }))) });
  if (method === 'tools/call') {
    try {
      const out = callTool(params && params.name, params && params.arguments, scopes);
      return ok(id, textResult(out));
    } catch (e) {
      return ok(id, { content: [{ type: 'text', text: '错误：' + e.message }], isError: true });
    }
  }
  return err(id, -32601, '未知方法：' + method);
}

module.exports = { handle, TOOLS, PROTOCOL };
