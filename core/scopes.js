'use strict';
/* 令牌精细化授权：每个能力一个 scope；旧的 read/write 自动展开，保持兼容。
   插件 scope 由 core/plugins.js 在加载时注册（<插件id>.read/write/admin）。 */

const GROUPS = [
  { key: 'read', name: '读取', items: [
    { key: 'chats.read', name: '会话列表与属性' },
    { key: 'messages.read', name: '消息正文与搜索' },
    { key: 'contacts.read', name: '通讯录' },
    { key: 'mentions.read', name: '@我 与需要我' },
    { key: 'insights.read', name: '概览洞察' },
    { key: 'ontology.read', name: '本体与关系' },
    { key: 'persona.read', name: '人设与提示词' },
    { key: 'media.read', name: '图片视频等媒体' },
    { key: 'export.read', name: '导出 CSV' },
  ] },
  { key: 'write', name: '写入', items: [
    { key: 'manage.write', name: '打标 / 分类 / 备注 / 归档' },
    { key: 'relations.write', name: '关系人工判定' },
    { key: 'persona.write', name: '人设事实与提示词' },
    { key: 'replies.write', name: '回复状态与建议' },
  ] },
  { key: 'act', name: '动作', items: [
    { key: 'assist.fill', name: '把草稿填进微信（不发送）' },
    { key: 'send.execute', name: '真正发送消息' },
    { key: 'sync.run', name: '触发同步与重建' },
    { key: 'setup.run', name: '取密钥 / 解密导入' },
  ] },
  { key: 'admin', name: '管理', items: [
    { key: 'config.write', name: '改配置与策略' },
    { key: 'tokens.admin', name: '令牌增删' },
    { key: 'audit.read', name: '读审计日志' },
  ] },
];

const ALL = GROUPS.flatMap(g => g.items.map(i => i.key));
const READ = GROUPS.find(g => g.key === 'read').items.map(i => i.key);
const WRITE = [...GROUPS.find(g => g.key === 'write').items.map(i => i.key), 'assist.fill', 'sync.run'];

/* ---------- 插件 scope 注册（core/plugins.js 调用） ---------- */
const PLUGIN_GROUPS = [];
const PLUGIN_KEYS = new Set();
const PLUGIN_ROUTES = new Map(); // 插件id → { read, write }，供 /api/plugin/<id>/ 前缀派发
function registerPlugin(id, name, items) {
  const list = (items || []).map(i => ({ key: String(i.key), name: String(i.name || i.key) }));
  for (const i of list) PLUGIN_KEYS.add(i.key);
  PLUGIN_GROUPS.push({ key: 'plugin:' + id, name: name + '（插件）', items: list });
  PLUGIN_ROUTES.set(id, {
    read: (list.find(i => /\.read$/.test(i.key)) || {}).key,
    write: (list.find(i => /\.write$/.test(i.key)) || {}).key,
  });
}
function pluginGroups() { return PLUGIN_GROUPS; }

/** scope 是否已知（内置 + 已加载插件注册的） */
function known(s) { return ALL.includes(s) || PLUGIN_KEYS.has(s); }

/** 兼容旧令牌：read / write 展开成细粒度集合 */
function expand(scopes) {
  const out = new Set();
  for (const s of scopes || []) {
    if (s === 'read') READ.forEach(x => out.add(x));
    else if (s === 'write') WRITE.forEach(x => out.add(x));
    else if (s === '*') { ALL.forEach(x => out.add(x)); PLUGIN_KEYS.forEach(x => out.add(x)); }
    else if (ALL.includes(s)) out.add(s);
    else if (PLUGIN_KEYS.has(s)) out.add(s);
  }
  return [...out];
}

function has(scopes, need) {
  if (!need) return true;
  const set = new Set(expand(scopes));
  return set.has(need) || set.has('*');
}

/** MCP 工具 → 所需 scope */
const TOOL_SCOPE = {
  search_messages: 'messages.read',
  list_chats: 'chats.read',
  get_thread: 'messages.read',
  list_contacts: 'contacts.read',
  get_mentions: 'mentions.read',
  list_needme: 'mentions.read',
  suggest_reply: 'replies.write',
  get_ontology: 'ontology.read',
  get_relations: 'ontology.read',
  set_relation: 'relations.write',
  get_insights: 'insights.read',
  get_persona: 'persona.read',
  recall_memory: 'persona.read',
  add_persona_fact: 'persona.write',
  tag_chat: 'manage.write',
};

/** HTTP 路由 → 所需 scope（前缀匹配，写操作按方法区分） */
function forRoute(method, pathname) {
  if (pathname.startsWith('/api/plugin/')) {
    const id = (pathname.split('/')[3] || '').toLowerCase();
    const m = PLUGIN_ROUTES.get(id);
    if (method === 'GET') return (m && m.read) || (id + '.read');
    return (m && m.write) || (id + '.write');
  }
  if (pathname.startsWith('/api/avatar') || pathname.startsWith('/api/media')) return 'media.read';
  if (pathname.startsWith('/api/export')) return 'export.read';
  if (pathname.startsWith('/api/audit')) return 'audit.read';
  if (pathname.startsWith('/api/auth/tokens')) return 'tokens.admin';
  if (pathname.startsWith('/api/auth/sessions')) return 'tokens.admin';
  if (pathname.startsWith('/api/auth/policy')) return 'insights.read';
  if (pathname.startsWith('/api/taxonomy')) return method === 'GET' ? 'ontology.read' : 'manage.write';
  if (pathname.startsWith('/api/chats/reset-category')) return 'manage.write';
  if (pathname.startsWith('/api/agents')) return method === 'GET' ? 'insights.read' : 'config.write';
  if (pathname.startsWith('/api/providers')) return 'insights.read';
  if (pathname.startsWith('/api/update')) return method === 'GET' ? 'insights.read' : 'setup.run';
  if (pathname.startsWith('/api/replyconfig')) return method === 'GET' ? 'insights.read' : 'config.write';
  if (pathname.startsWith('/api/config')) return method === 'GET' ? 'insights.read' : 'config.write';
  if (pathname.startsWith('/api/setup')) return 'setup.run';
  if (pathname.startsWith('/api/assist')) return 'assist.fill';
  if (pathname.startsWith('/api/send')) return method === 'GET' ? 'mentions.read' : 'send.execute';
  if (pathname.startsWith('/api/manage')) return 'manage.write';
  if (pathname.startsWith('/api/relation')) return method === 'GET' ? 'ontology.read' : 'relations.write';
  if (pathname.startsWith('/api/persona')) return method === 'GET' ? 'persona.read' : 'persona.write';
  if (pathname.startsWith('/api/replies')) return method === 'GET' ? 'mentions.read' : 'replies.write';
  if (pathname.startsWith('/api/sync') || pathname.startsWith('/api/live/check')) return 'sync.run';
  if (pathname.startsWith('/api/summar')) return 'messages.read';
  if (pathname.startsWith('/api/models')) return 'config.write';
  if (method !== 'GET') return 'manage.write';
  if (pathname.startsWith('/api/contacts')) return 'contacts.read';
  if (pathname.startsWith('/api/chat')) return 'messages.read';
  if (pathname.startsWith('/api/search')) return 'messages.read';
  if (pathname.startsWith('/api/mentions') || pathname.startsWith('/api/needme')) return 'mentions.read';
  if (pathname.startsWith('/api/insights') || pathname.startsWith('/api/status')) return 'insights.read';
  if (pathname.startsWith('/api/graph') || pathname.startsWith('/api/ontology')) return 'ontology.read';
  return 'insights.read';
}

module.exports = { GROUPS, ALL, READ, WRITE, expand, has, known, TOOL_SCOPE, forRoute, registerPlugin, pluginGroups };
