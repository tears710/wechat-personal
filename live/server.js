'use strict';
/*
 * 本地桥：只绑定 127.0.0.1。
 * 管理（会话/搜索/导出）+ 实时感知（SSE）+ 半自动回复（建议与状态机）。
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const { DatabaseSync } = require('node:sqlite');
const paths = require('../wxkey/paths');
const sync = require('./sync');
const manage = require('../core/manage');
const config = require('../core/config');
const redact = require('../core/redact');
const sender = require('./sender');
const auth = require('../core/auth');
const setup = require('../core/setup');
const mcp = require('./mcp');
const relations = require('../core/relations');
const insights = require('../core/insights');
const persona = require('../core/persona');
const media = require('../core/media');
const summarize = require('../core/summarize');
const models = require('../core/models');
const audit = require('../core/audit');
const scopes = require('../core/scopes');
const promptfiles = require('../core/promptfiles');
const replyconfig = require('../core/replyconfig');
const updater = require('../core/updater');
const channel = require('../core/channel');
const agents = require('../core/agents');
const plugins = require('../core/plugins');

const PORT = Number(process.env.WX_PORT || 8788);
const HOST = '127.0.0.1';
const LIVE_INTERVAL = Number(process.env.WX_LIVE_INTERVAL || 60);
// 演示实例必须关掉后台感知：它会从真实解密库重建，把虚构数据覆盖掉
const LIVE_OFF = process.env.WX_LIVE === '0';
const WEB = path.join(paths.PROJECT, 'web');
const DATA = paths.DATA;

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
};

function store() {
  return new DatabaseSync(path.join(DATA, 'wechat.sqlite'), { readOnly: true });
}

function json(res, obj, code) {
  const level = config.load().redact;
  const body = JSON.stringify(level === 'off' ? obj : redact.sanitize(obj, level));
  res.writeHead(code || 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

const sseClients = new Set();
function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    try { res.write(payload); } catch (e) { sseClients.delete(res); }
  }
}

/* ------------------------------- 路由实现 ------------------------------- */
function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function bearer(req) {
  const h = req.headers.authorization || '';
  if (h.startsWith('Bearer ')) return h.slice(7).trim();
  return req.headers['x-api-token'] || null;
}

/** 返回 {kind:'session'|'token', scopes} 或 null */
/** 人工管理层实时叠加到读路径：打标/改分类立刻可见，不必等下一次构建 */
function overlayManage(row) {
  if (!row) return row;
  const ov = manage.overrides('chat')[row.username];
  if (!ov) return row;
  const out = Object.assign({}, row);
  if (ov.tags) out.tags = ov.tags;
  if (ov.category) { out.category = ov.category; out.manual_category = 1; out.manualCategory = true; }
  if (ov.note !== undefined) out.note = ov.note;
  if (ov.status) out.status = ov.status;
  if (ov.pinned !== undefined) { out.pinned = ov.pinned ? 1 : 0; }
  if (ov.org) out.org = ov.org;
  if (ov.project) out.project = ov.project;
  return out;
}

/** 撤销人工分类后要露出 AI 判定，快照里存的是覆盖后的值，用 auto_category 回落 */
function overlayChat(row) {
  const out = overlayManage(row);
  if (!out) return out;
  const ov = manage.overrides('chat')[out.username];
  if ((!ov || !ov.category) && out.auto_category) {
    out.category = out.auto_category;
    out.manual_category = 0; out.manualCategory = false;
  }
  return out;
}

function clientIp(req) {
  return String(req.socket && req.socket.remoteAddress || '').replace(/^::ffff:/, '');
}

function identify(req) {
  const t = bearer(req);
  if (t) {
    const rec = auth.checkToken(t, clientIp(req));
    if (rec) return { kind: 'token', scopes: rec.scopes, name: rec.name, id: rec.id };
  }
  const c = parseCookies(req);
  if (c.wxs && auth.checkSession(c.wxs)) return { kind: 'session', scopes: ['read', 'write'], cookie: c.wxs };
  return null;
}

/** Cookie 身份下的写操作要求同源，挡跨站表单；令牌身份不受影响 */
function csrfOk(req) {
  const origin = req.headers.origin || '';
  if (!origin) return true;                       // 同源 fetch 之外的 CLI/curl 不带 Origin
  try {
    const u = new URL(origin);
    return u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]';
  } catch (e) { return false; }
}

/** 头像：直接读本机已解密的 head_image.db，不请求腾讯 CDN */
const AVATAR_DB = path.join(paths.PRIVATE, 'decrypted', 'head_image', 'head_image.db');
function avatarFor(username) {
  try {
    const db = new DatabaseSync(AVATAR_DB, { readOnly: true });
    try {
      const r = db.prepare('SELECT md5, image_buffer FROM head_image WHERE username = ?').get(username);
      if (!r || !r.image_buffer) return null;
      return { md5: r.md5, bytes: Buffer.from(r.image_buffer) };
    } finally { db.close(); }
  } catch (e) { return null; }
}

/** 没有本地头像时生成首字母占位图，颜色由 id 决定，稳定不闪 */
function avatarPlaceholder(name, seed) {
  const palette = ['#3f6b4f', '#7a5a3a', '#4a5a7a', '#7a4a55', '#5a6b7a', '#6b5a7a'];
  let h = 0;
  for (const ch of String(seed || name || '?')) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  const bg = palette[h % palette.length];
  const ch = Array.from(String(name || '?').trim())[0] || '?';
  const esc1 = ch.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="${bg}"/>` +
    `<text x="32" y="41" font-family="-apple-system,PingFang SC,sans-serif" font-size="28" font-weight="600" fill="#fff" text-anchor="middle">${esc1}</text></svg>`;
}

function rebuildNow() {
  try {
    const { build } = require('../core/build');
    const r = build({ quiet: true });
    return { ok: true, ms: r.ms, stats: r.stats };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

function likeTag(tag) {
  return '%' + JSON.stringify(String(tag)) + '%';
}

const routes = {
  'GET /api/auth/status': (url, body, ctx) => ({
    initialized: auth.isInitialized(),
    authenticated: !!ctx.identity,
    via: ctx.identity ? ctx.identity.kind : null,
    hasData: setup.hasData(),
  }),

  'POST /api/auth/login': (url, body, ctx) => {
    if (!auth.isInitialized()) return { ok: false, error: '尚未设置密码，请先完成初始化' };
    const lock = auth.lockState();
    if (lock.locked) {
      audit.record({ actor: 'anonymous', action: 'auth.login.locked', ok: false });
      return { ok: false, error: '失败次数过多，' + Math.ceil(lock.lockedMs / 1000) + ' 秒后再试', lockedMs: lock.lockedMs };
    }
    if (!auth.verifyPassword(body && body.password)) {
      const r = auth.noteLogin(false);
      audit.record({ actor: 'anonymous', action: 'auth.login.fail', ok: false, fails: r.fails });
      return { ok: false, error: r.lockedMs ? '密码不正确，已临时锁定 ' + Math.ceil(r.lockedMs / 1000) + ' 秒' : '密码不正确', fails: r.fails, lockedMs: r.lockedMs };
    }
    auth.noteLogin(true);
    const s = auth.createSession({ ua: ctx.ua, ip: ctx.ip });
    audit.record({ actor: 'session', action: 'auth.login.ok', ok: true });
    return { ok: true, session: s };
  },

  'GET /api/auth/sessions': (url, body, ctx) => ({ sessions: auth.listSessions(ctx.cookie), ttlHours: auth.SESSION_TTL / 3600000, idleMinutes: auth.IDLE_TTL / 60000 }),

  'POST /api/auth/sessions/revoke': (url, body) => ({ ok: true, removed: auth.revokeSession(body && body.id) }),

  'POST /api/auth/sessions/revoke-others': (url, body, ctx) => ({ ok: true, removed: auth.revokeOtherSessions(ctx.cookie) }),

  'GET /api/auth/policy': () => ({
    minPassword: auth.MIN_PASSWORD, defaultTtlDays: auth.DEFAULT_TTL_DAYS, maxTtlDays: auth.MAX_TTL_DAYS,
    tokenPrefix: auth.TOKEN_PREFIX, lock: auth.lockState(),
    sessionTtlHours: auth.SESSION_TTL / 3600000, idleMinutes: auth.IDLE_TTL / 60000,
  }),

  'POST /api/auth/logout': (url, body, ctx) => { auth.destroySession(ctx.cookie); return { ok: true }; },

  'POST /api/auth/password': (url, body) => {
    auth.setPassword(body && body.password, body && body.prev);
    return { ok: true };
  },

  'GET /api/auth/tokens': () => ({ tokens: auth.listTokens() }),

  'POST /api/auth/tokens': (url, body) => auth.createToken(body && body.name, body && body.scopes, {
    description: body && body.description, expiresInDays: body && body.expiresInDays,
  }),

  'POST /api/auth/tokens/revoke': (url, body) => ({ ok: true, removed: auth.revokeToken(body && body.id, !!(body && body.purge)) }),

  'POST /api/auth/tokens/rotate': (url, body) => auth.rotateToken(body && body.id, {
    graceMinutes: body && body.graceMinutes, expiresInDays: body && body.expiresInDays,
  }),

  'GET /api/setup/status': () => setup.status(),

  'POST /api/setup/doctor': () => setup.doctor(),

  'POST /api/setup/run': (url, body) => ({ ok: true, job: setup.start(body && body.step) }),

  'GET /api/setup/job': () => ({ job: setup.readJob(), status: setup.status() }),

  'POST /api/setup/finish': (url, body) => setup.finish(body && body.password),

  'GET /api/config': () => config.load(),

  'POST /api/config': (url, body) => ({ ok: true, config: config.save(body || {}) }),

  'GET /api/send/queue': () => {
    const q = sender.loadQueue();
    return { items: q.items.slice(0, 50), today: sender.todayCount(), config: config.load().send };
  },

  'POST /api/send': (url, body) => {
    const item = sender.enqueue({ chat: body && body.chat, text: body && body.text, source: (body && body.source) || 'manual', expectTs: body && body.expectTs, raw: !!(body && body.raw), notice: !!(body && body.notice) });
    return { ok: true, item };
  },

  'POST /api/send/confirm': (url, body) => sender.execute(body && body.id),

  'POST /api/send/cancel': (url, body) => ({ ok: true, item: sender.setStatus(body && body.id, 'cancelled', { reason: '人工取消' }) }),

  'POST /api/send/kill': () => sender.kill(),

  'GET /api/send/log': () => ({ log: sender.log(60) }),

  'GET /api/status': () => {
    const st = require('../wxkey/wxmac').status();
    return Object.assign({}, st, {
      live: sync.readState(), config: config.load(),
      platform: process.platform,
      container: process.env.WX_CONTAINER_NAME || null,
      capabilities: { keyCapture: process.platform === 'darwin', computerUse: process.platform === 'darwin' || process.env.WX_CONTAINER === '1' },
      server: { startedAt: STARTED, port: PORT, liveInterval: LIVE_OFF ? 0 : LIVE_INTERVAL },
    });
  },

  'GET /api/overview': () => paths.readJson(path.join(DATA, 'wechat.json'), { empty: true }),

  'GET /api/chats': (url) => {
    const q = (url.searchParams.get('q') || '').trim();
    const cat = url.searchParams.get('cat') || '';
    const type = url.searchParams.get('type') || '';
    const tag = url.searchParams.get('tag') || '';
    const status = url.searchParams.get('status') || '';
    const ch = url.searchParams.get('channel') || '';
    const snap = paths.readJson(path.join(DATA, 'wechat.json'), { chats: [] });
    let list = snap.chats || [];
    const channels = {};
    for (const c of list) channels[c.channel || 'direct'] = (channels[c.channel || 'direct'] || 0) + 1;
    list = list.map(c => {
      const o = overlayManage(c);
      const ov = manage.overrides('chat')[c.username];
      if ((!ov || !ov.category) && c.autoCategory) return Object.assign({}, o, { category: c.autoCategory, manualCategory: false });
      return o;
    });
    if (q) list = list.filter(c => (c.name || '').includes(q) || (c.username || '').includes(q));
    if (cat) list = list.filter(c => c.category === cat);
    if (ch) list = list.filter(c => (c.channel || 'direct') === ch);
    if (type === 'group') list = list.filter(c => c.isGroup);
    if (type === 'direct') list = list.filter(c => !c.isGroup);
    if (tag) list = list.filter(c => (c.tags || []).includes(tag));
    if (status === 'archived' || status === 'ignored') list = list.filter(c => c.status === status);
    else if (status === 'active') list = list.filter(c => (c.status || 'active') === 'active');
    return { total: list.length, chats: list.slice(0, 2000), tags: (snap.tags || []), channels, channelList: channel.CHANNELS, categories: manage.categories() };
  },

  'GET /api/contacts': (url) => {
    const q = (url.searchParams.get('q') || '').trim();
    const tag = url.searchParams.get('tag') || '';
    const rel = url.searchParams.get('relation') || '';
    const limit = Math.min(Number(url.searchParams.get('limit') || 100), 500);
    const offset = Math.max(0, Number(url.searchParams.get('offset') || 0));
    const db = store();
    try {
      const where = [];
      const args = [];
      if (q) { where.push('(name LIKE ? OR nick LIKE ? OR alias LIKE ? OR username LIKE ?)'); for (let i = 0; i < 4; i++) args.push('%' + q + '%'); }
      if (tag) { where.push('tags LIKE ?'); args.push(likeTag(tag)); }
      if (rel) { where.push('relation = ?'); args.push(rel); }
      where.push('(msgs > 0 OR tags != \'[]\')');
      const w = 'WHERE ' + where.join(' AND ');
      const total = db.prepare(`SELECT COUNT(*) n FROM contact ${w}`).get(...args).n;
      const SORTS = { msgs: 'msgs', last: 'last_ts', name: 'name' };
      const sort = SORTS[url.searchParams.get('sort')] || 'msgs';
      const order = url.searchParams.get('order') === 'asc' ? 'ASC' : 'DESC';
      const rows = db.prepare(`SELECT * FROM contact ${w} ORDER BY pinned DESC, ${sort} ${order}, last_ts DESC LIMIT ? OFFSET ?`).all(...args, limit, offset);
      return {
        total, limit, offset, sort, order: order.toLowerCase(),
        contacts: rows.map(r => ({
          username: r.username, name: r.name, nick: r.nick, alias: r.alias,
          relation: r.relation, org: r.org, note: r.note, pinned: !!r.pinned,
          tags: JSON.parse(r.tags || '[]'), msgs: r.msgs, lastTs: r.last_ts,
          manualRelation: !!r.manual_relation,
        })),
      };
    } finally { db.close(); }
  },

  'GET /api/tags': () => ({ tags: manage.aggregate() }),

  'GET /api/replyconfig': () => replyconfig.list(),

  'POST /api/replyconfig': (url, body) => ({ ok: true, config: replyconfig.setGlobal(body || {}) }),

  'GET /api/replyconfig/effective': (url) => {
    const chat = url.searchParams.get('chat');
    const db = store();
    let row = null;
    try { row = db.prepare('SELECT name, my_alias, my_alias_votes FROM chat WHERE username = ?').get(chat); } finally { db.close(); }
    const eff = replyconfig.effective(chat, (row && row.name) || url.searchParams.get('name') || '', (row && row.my_alias) || '');
    return Object.assign(eff, { detectedAliasVotes: (row && row.my_alias_votes) || 0 });
  },

  'POST /api/replyconfig/chat': (url, body) => ({ ok: true, effective: replyconfig.setChat(body && body.chat, (body && body.patch) || {}) }),

  'POST /api/replyconfig/chat/remove': (url, body) => replyconfig.removeChat(body && body.chat),

  'GET /api/taxonomy': () => ({ categories: manage.categories(), tags: manage.tagList(), colors: manage.TAG_COLORS }),

  'POST /api/taxonomy/category': (url, body) => {
    const b = body || {};
    if (b.op === 'add') return { categories: manage.addCategory(b) };
    if (b.op === 'delete') return manage.deleteCategory(b.name, b.moveTo);
    return { categories: manage.updateCategory(b.name, { name: b.rename, patterns: b.patterns, note: b.note, order: b.order }) };
  },

  'POST /api/taxonomy/tag': (url, body) => {
    const b = body || {};
    if (b.op === 'add') return { tags: manage.createTag(b) };
    if (b.op === 'delete') return manage.deleteTag(b.name);
    return { tags: manage.updateTag(b.name, { name: b.rename, color: b.color, note: b.note }) };
  },

  'POST /api/chats/reset-category': (url, body) => manage.bulkResetCategory((body && body.keys) || []),

  'GET /api/agents': () => agents.publicView(),

  'POST /api/agents/config': (url, body) => ({ ok: true, config: agents.configure(body || {}), view: agents.publicView() }),

  'POST /api/agents/test': async (url, body) => await agents.test(body && body.id),

  'GET /api/providers': () => require('../core/providers').publicView(),

  'GET /api/update': () => ({ config: updater.load(), current: updater.currentVersion(), staged: updater.staged() }),

  'POST /api/update/config': (url, body) => ({ ok: true, config: updater.configure(body || {}) }),

  'POST /api/update/check': async () => await updater.check(),

  'POST /api/update/download': async (url, body) => await updater.download(body && body.result),

  'POST /api/update/apply-source': () => updater.applySource(),

  'GET /api/scopes': () => ({ groups: scopes.GROUPS.concat(scopes.pluginGroups()) }),

  'GET /api/audit': (url) => audit.query({
    action: url.searchParams.get('action') || '', actor: url.searchParams.get('actor') || '',
    q: url.searchParams.get('q') || '', limit: Math.min(Number(url.searchParams.get('limit') || 100), 500),
    offset: Number(url.searchParams.get('offset') || 0),
  }),

  'GET /api/audit/actions': () => ({ actions: audit.actions() }),

  'GET /api/models': () => models.publicView(),

  'POST /api/models': (url, body) => ({ ok: true, models: models.upsert(body || {}) }),

  'POST /api/models/remove': (url, body) => ({ ok: true, models: models.remove(body && body.id) }),

  'POST /api/models/active': (url, body) => ({ ok: true, models: models.setRoute('default', body && body.id, body && body.model) }),

  'POST /api/models/route': (url, body) => ({ ok: true, models: models.setRoute(body && body.purpose, body && body.provider, body && body.model) }),

  'POST /api/models/fallback': (url, body) => ({ ok: true, models: models.setFallback((body && body.ids) || []) }),
  'POST /api/models/clifallback': (url, body) => ({ ok: true, models: models.setCliFallback(body && body.on) }),

  'POST /api/models/discover': async (url, body) => await models.discover(body && body.id),

  'POST /api/models/test': async (url, body) => await models.test(body && body.id),

  'GET /api/media': (url) => media.resolve(url.searchParams.get('chat'), Number(url.searchParams.get('ts'))),
  'GET /api/msglink': (url) => {
    const raw = media.rawMessage(url.searchParams.get('chat'), Number(url.searchParams.get('ts')));
    if (!raw || !raw.xml) return { url: '', title: '' };
    const u = (raw.xml.match(/<url>([\s\S]*?)<\/url>/) || [])[1] || '';
    const t = (raw.xml.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '';
    const dec = (s) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
    return { url: dec(u), title: dec(t) };
  },

  'POST /api/summarize': async (url, body) => await summarize.summarize(body && body.chat, {
    days: Number(body && body.days) || 7, limit: Number(body && body.limit) || 400, useModel: !!(body && body.useModel),
  }),

  'GET /api/promptfiles': () => ({ files: promptfiles.list() }),

  'GET /api/promptfile': (url) => promptfiles.read(url.searchParams.get('name'), url.searchParams.get('version') || ''),

  'POST /api/promptfile': (url, body) => ({ ok: true, saved: promptfiles.save(body && body.name, (body && body.text) || '', body && body.note) }),

  'POST /api/promptfile/switch': (url, body) => ({ ok: true, switched: promptfiles.switchTo(body && body.name, body && body.version) }),

  'POST /api/promptfile/regenerate': (url, body) => ({ ok: true, result: promptfiles.regenerate(body && body.name) }),

  'GET /api/insights': () => insights.compute() || { empty: true },

  'GET /api/needme': (url) => {
    const rep = paths.readJson(path.join(DATA, 'replies.json'), { items: [], stats: {} });
    const status = url.searchParams.get('status') || 'pending';
    const cat = url.searchParams.get('category') || '';
    const now = Math.floor(Date.now() / 1000);
    const maxWait = config.load().need.maxWaitHours * 3600;
    let items = (rep.items || []).filter(i => status === 'all' ? true : i.status === status);
    // 超过跟进时限仍无响应的待处理项不再跟进；已处理/已忽略的历史保留
    items = items.filter(i => i.status !== 'pending' || now - i.ts <= maxWait);
    if (cat) items = items.filter(i => i.category === cat);
    const rank = { 高: 0, 中: 1, 低: 2 };
    items.sort((a, b) => (rank[a.urgency] - rank[b.urgency]) || (b.waited - a.waited));
    return { builtAt: rep.builtAt, total: items.length, items, redline: rep.redline };
  },

  'POST /api/assist/fill': (url, body) => sender.assistFill({ chat: body && body.chat, text: body && body.text }),

  'GET /api/persona': () => persona.evolve(),

  'POST /api/persona/evolve': () => persona.evolve({ force: true }),

  'POST /api/persona/style': (url, body) => ({ ok: true, persona: persona.setStyle(body && body.text) }),

  'POST /api/persona/fact': (url, body) => ({ ok: true, persona: persona.addFact(body && body.text, { pinned: body && body.pinned }) }),

  'POST /api/persona/fact/patch': (url, body) => ({ ok: true, persona: persona.patchFact(body && body.id, (body && body.patch) || {}) }),

  'POST /api/persona/fact/remove': (url, body) => ({ ok: true, persona: persona.removeFact(body && body.id) }),

  'POST /api/persona/export': (url, body) => persona.exportBundle((body && body.out) || path.join(paths.DATA, 'persona-pack')),

  'GET /api/persona/skill': () => ({ markdown: persona.skillDoc(persona.evolve()) }),

  'GET /api/relations': (url) => {
    const kind = url.searchParams.get('kind') || '';
    const q = (url.searchParams.get('q') || '').trim();
    const limit = Math.min(Number(url.searchParams.get('limit') || 100), 500);
    const d = relations.compute();
    const pick = (list) => {
      let l = list;
      if (q) l = l.filter(x => (x.name || '').includes(q));
      return { total: l.length, items: l.slice(0, limit) };
    };
    if (kind === 'group') return Object.assign({ self: d.self, builtAt: d.builtAt }, pick(d.groups));
    if (kind === 'person') return Object.assign({ self: d.self, builtAt: d.builtAt }, pick(d.people));
    return { self: d.self, builtAt: d.builtAt, groups: d.groups.slice(0, limit), people: d.people.slice(0, limit), totals: { groups: d.groups.length, people: d.people.length } };
  },

  'GET /api/relation': (url) => {
    const kind = url.searchParams.get('kind') === 'person' ? 'person' : 'group';
    const key = url.searchParams.get('key');
    return relations.one(kind, key) || { error: '没有这个对象的关系数据' };
  },

  'POST /api/relation': (url, body) => {
    const kind = body && body.kind === 'person' ? 'contact' : 'chat';
    const r = manage.patchOne(kind, body && body.key, {
      relation: body && body.relation,
      importance: body && body.importance,
      relationNote: body && body.note,
    });
    return { ok: true, saved: r, relation: relations.one(kind === 'contact' ? 'person' : 'group', body && body.key) };
  },

  'GET /api/manage': () => {
    const m = manage.load();
    return { updatedAt: m.updatedAt, chats: m.chats, contacts: m.contacts, tags: manage.aggregate() };
  },

  'POST /api/manage/chat': (url, body) => {
    const r = manage.patchOne('chat', body && body.username, body && body.patch);
    return { ok: true, saved: r, rebuild: rebuildNow() };
  },

  // 迁移只带消息不带群名：读该群近期消息让模型起候选中文名，人工确认后才落库
  'POST /api/chat/rename-suggest': async (url, body) => {
    const u = String((body && body.chat) || '');
    if (!u) return { error: '缺少会话' };
    const models = require('../core/models');
    if (!models.activeProvider()) return { error: '先在设置里配置一个模型，再让 AI 建议群名' };
    const db = store();
    let rows = [];
    try {
      rows = db.prepare("SELECT sender, text FROM msg WHERE chat = ? AND kind IN ('text','quote') AND text != '' ORDER BY ts DESC LIMIT 40").all(u);
    } finally { db.close(); }
    if (!rows.length) return { error: '这个会话还没有文本消息，AI 无从判断；可手动命名' };
    const sample = rows.reverse().map(r => r.text.slice(0, 120)).join('\n');
    const out = await models.chat([
      { role: 'system', content: '你是微信群命名助手。根据群内近期消息推断群的用途/成员构成，给出一个简洁准确的中文群名（不超过 20 字，不要引号不要解释）。只输出 JSON：{"name":"...","reason":"一句话依据"}' },
      { role: 'user', content: '群近期消息：\n' + sample },
    ], { purpose: 'summary', maxTokens: 200 });
    const txt = String((out && out.text) || out || '');
    const m = txt.match(/\{[\s\S]*\}/);
    try {
      const j = JSON.parse(m ? m[0] : txt);
      return { name: String(j.name || '').slice(0, 60), reason: String(j.reason || '').slice(0, 200) };
    } catch (e) {
      return { name: txt.replace(/["\n]/g, '').slice(0, 60), reason: '' };
    }
  },

  'POST /api/manage/contact': (url, body) => {
    const r = manage.patchOne('contact', body && body.username, body && body.patch);
    return { ok: true, saved: r, rebuild: rebuildNow() };
  },

  'POST /api/manage/bulk': (url, body) => {
    const kind = body && body.kind === 'contact' ? 'contact' : 'chat';
    const keys = (body && body.usernames) || [];
    let r;
    if (body && body.removeTags && body.removeTags.length) r = manage.bulkRemoveTags(kind, keys, body.removeTags);
    else r = manage.bulk(kind, keys, body && body.patch);
    return { ok: true, updated: r.updated, rebuild: rebuildNow() };
  },

  'GET /api/search/all': (url) => {
    const q = (url.searchParams.get('q') || '').trim();
    if (!q) return { q, chats: [], contacts: [], messages: [] };
    const snap = paths.readJson(path.join(DATA, 'wechat.json'), { chats: [] });
    const chats = (snap.chats || []).filter(c => (c.name || '').includes(q) || (c.username || '').includes(q)).slice(0, 8);
    const db = store();
    try {
      const contacts = db.prepare(`SELECT username, name, nick, relation, tags FROM contact
        WHERE (name LIKE ? OR nick LIKE ? OR alias LIKE ?) AND (msgs > 0 OR tags != '[]')
        ORDER BY msgs DESC LIMIT 8`).all('%' + q + '%', '%' + q + '%', '%' + q + '%')
        .map(r => ({ username: r.username, name: r.name, nick: r.nick, relation: r.relation, tags: JSON.parse(r.tags || '[]') }));
      const messages = db.prepare(`SELECT m.chat, c.name chat_name, m.ts, m.sender, m.kind, m.text
        FROM msg m LEFT JOIN chat c ON c.username = m.chat
        WHERE m.text LIKE ? ORDER BY m.ts DESC LIMIT 12`).all('%' + q + '%')
        .map(r => ({ chat: r.chat, chatName: r.chat_name || r.chat, ts: r.ts, sender: r.sender, kind: r.kind, text: r.text }));
      return { q, chats, contacts, messages };
    } finally { db.close(); }
  },

  'GET /api/search': (url) => {
    const q = (url.searchParams.get('q') || '').trim();
    if (!q) return { q, hits: [] };
    const db = store();
    try {
      const rows = db.prepare(`SELECT m.chat, c.name chat_name, m.ts, m.sender, m.kind, m.text
        FROM msg m LEFT JOIN chat c ON c.username = m.chat
        WHERE m.text LIKE ? ORDER BY m.ts DESC LIMIT 80`).all('%' + q + '%');
      return { q, hits: rows.map(r => ({ chat: r.chat, chatName: r.chat_name || r.chat, ts: r.ts, sender: r.sender, kind: r.kind, text: r.text })) };
    } finally { db.close(); }
  },

  'GET /api/chat': (url) => {
    const u = url.searchParams.get('username');
    const limit = Math.min(Number(url.searchParams.get('limit') || 200), 1000);
    const before = Number(url.searchParams.get('before') || 0);
    const q = (url.searchParams.get('q') || '').trim();
    if (!u) return { error: 'username required' };
    const db = store();
    try {
      const chat = overlayChat(db.prepare('SELECT * FROM chat WHERE username = ?').get(u));
      const where = ['chat = ?'];
      const args = [u];
      if (q) { where.push('text LIKE ?'); args.push('%' + q + '%'); }
      if (before) { where.push('ts < ?'); args.push(before); }
      const w = 'WHERE ' + where.join(' AND ');
      const total = db.prepare(`SELECT COUNT(*) n FROM msg ${w}`).get(...args).n;
      const rows = db.prepare(`SELECT ts, sender, kind, text, mention FROM msg ${w} ORDER BY ts DESC LIMIT ?`).all(...args, limit).reverse();
      const contacts = db.prepare('SELECT username, name, nick FROM contact').all();
      const names = {};
      for (const c of contacts) names[c.username] = c.name || c.nick || c.username;
      return {
        chat, q, total,
        hasMore: rows.length === limit && total > rows.length,
        msgs: rows.map(m => Object.assign({}, m, { senderName: names[m.sender] || m.sender })),
        names,
      };
    } finally { db.close(); }
  },

  'GET /api/mentions': () => {
    const snap = paths.readJson(path.join(DATA, 'wechat.json'), { mentions: [] });
    return { total: (snap.mentions || []).length, mentions: (snap.mentions || []).slice(0, 200) };
  },

  'GET /api/replies': (url) => {
    const conf = url.searchParams.get('confidence');
    const status = url.searchParams.get('status');
    const rep = paths.readJson(path.join(DATA, 'replies.json'), { items: [], stats: {} });
    let items = rep.items || [];
    if (conf) items = items.filter(i => i.confidence === conf);
    if (status) items = items.filter(i => i.status === status);
    return { builtAt: rep.builtAt, stats: rep.stats, redline: rep.redline, items };
  },

  'GET /api/graph': () => paths.readJson(path.join(DATA, 'graph.json'), { graph: { nodes: [], edges: [] } }),

  'GET /api/ontology': () => paths.readJson(path.join(DATA, 'ontology.json'), { ontology: { nodes: [], edges: [] } }),

  'GET /api/live': (url) => {
    const since = Number(url.searchParams.get('since') || 0);
    const st = sync.readState();
    let events = [];
    try {
      events = fs.readFileSync(path.join(DATA, 'live-events.jsonl'), 'utf8').trim().split('\n').filter(Boolean)
        .map(l => { try { return JSON.parse(l); } catch (e) { return null; } })
        .filter(e => e && e.seq > since).slice(-50);
    } catch (e) {}
    return { state: st, events };
  },

  'POST /api/live/check': () => { const out = sync.tick({ force: true }); emitIndexed(out); return out; },

  'POST /api/sync': () => { const out = sync.tick({ force: true }); emitIndexed(out); return out; },

  'POST /api/suggest': (url, body) => {
    const chat = body && body.chat;
    const text = (body && body.text) || '';
    if (!chat) return { error: 'chat required' };
    return sync.sessionSuggestion(chat, text) || { error: '暂无索引数据，请先构建' };
  },

  'POST /api/replies': (url, body) => {
    const id = body && body.id;
    const action = body && body.action;
    if (!id || !action) return { error: 'id/action required' };
    const file = path.join(DATA, 'replies.json');
    const rep = paths.readJson(file, { items: [] });
    const item = (rep.items || []).find(i => i.id === id);
    if (!item) return { error: 'not found' };
    if (action === 'approve') item.status = 'approved';
    else if (action === 'reject') item.status = 'rejected';
    else if (action === 'reset') item.status = 'pending';
    else if (action === 'edit') { item.draft = String(body.draft || ''); item.status = 'edited'; }
    else return { error: 'unknown action' };
    item.statusAt = new Date().toISOString();
    paths.writeJsonPrivate(file, rep);
    return { ok: true, item };
  },

  'GET /api/export': (url) => {
    const type = url.searchParams.get('type') || 'chats';
    const db = store();
    try {
      if (type === 'contacts') {
        return { csv: toCsv(db.prepare('SELECT * FROM contact').all()) };
      }
      if (type === 'messages') {
        const chat = url.searchParams.get('chat');
        return { csv: toCsv(db.prepare('SELECT ts, sender, kind, text FROM msg WHERE chat = ? ORDER BY ts').all(chat)) };
      }
      return { csv: toCsv(db.prepare('SELECT * FROM chat ORDER BY last_ts DESC').all()) };
    } finally { db.close(); }
  },

  /* -------- 插件管理（系统级，非插件自身路由） -------- */
  'GET /api/plugins': () => ({ plugins: plugins.list() }),

  'POST /api/plugins/toggle': (url, body) => plugins.setState(body && body.id, !!(body && body.on)),

  'GET /api/plugins/scripts': () => ({ length: plugins.uiScripts().length }),
};

/* 插件路由合并（键校验与 ctx.plugin 注入见 core/plugins.js） */
Object.assign(routes, plugins.routes());

/* 消息索引钩子：手动同步也触发，与后台感知同一条路 */
function emitIndexed(out) {
  if (out && out.changed) {
    try { plugins.emit('messages.indexed', out); } catch (e) {}
  }
}

function toCsv(rows) {
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]);
  const esc = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return '\uFEFF' + [cols.join(','), ...rows.map(r => cols.map(c => esc(r[c])).join(','))].join('\n');
}

/* --------------------------------- HTTP --------------------------------- */
const STARTED = new Date().toISOString();

function serveStatic(req, res, pathname) {
  let p = pathname.endsWith('/') ? pathname + 'index.html' : pathname;
  p = decodeURIComponent(p);
  const file = path.join(WEB, path.normalize(p).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(WEB)) { res.writeHead(403); res.end('forbidden'); return; }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}

function handleSse(req, res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no',
  });
  res.write('retry: 3000\n\n');
  const st = sync.readState();
  res.write(`event: hello\ndata: ${JSON.stringify({ seq: st.seq, startedAt: STARTED, liveInterval: LIVE_INTERVAL })}\n\n`);
  sseClients.add(res);
  const timer = setInterval(() => { try { res.write(': ping\n\n'); } catch (e) {} }, 25000);
  req.on('close', () => { clearInterval(timer); sseClients.delete(res); });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://' + (req.headers.host || HOST));
  const pathname = url.pathname;

  // MCP：令牌鉴权，JSON-RPC over HTTP
  if (pathname === '/mcp' && req.method === 'POST') {
    const t = bearer(req);
    const rec = t ? auth.checkToken(t) : null;
    if (!rec) { json(res, { jsonrpc: '2.0', id: null, error: { code: -32001, message: '需要有效的访问令牌' } }, 401); return; }
    let body = '';
    req.on('data', c => { body += c; if (body.length > 4e6) req.destroy(); });
    req.on('end', () => {
      let msg;
      try { msg = JSON.parse(body); } catch (e) { json(res, { jsonrpc: '2.0', id: null, error: { code: -32700, message: '解析错误' } }, 400); return; }
      const out = Array.isArray(msg) ? msg.map(m => mcp.handle(m, rec)).filter(Boolean) : mcp.handle(msg, rec);
      if (out === null) { res.writeHead(202); res.end(); return; }
      json(res, out);
    });
    return;
  }

  const identity = identify(req);
  req._identity = identity;
  if (pathname === '/api/media/file' && !identity) { res.writeHead(401); res.end(); return; }

  const PUBLIC_GET = new Set(['/api/auth/status', '/api/setup/status', '/api/setup/job']);
  const PUBLIC_POST = new Set(['/api/auth/login']);
  const isPublic = (req.method === 'GET' && PUBLIC_GET.has(pathname)) ||
    (req.method === 'POST' && PUBLIC_POST.has(pathname)) ||
    (pathname.startsWith('/api/setup/') && !auth.isInitialized());

  if (pathname.startsWith('/api/') && !isPublic && !identity) {
    json(res, { error: '未登录或令牌无效', code: 'unauthorized' }, 401);
    return;
  }
  if (pathname.startsWith('/api/') && identity && identity.kind === 'session' && req.method !== 'GET' && !csrfOk(req)) {
    audit.record({ actor: 'session', action: 'denied.csrf', target: pathname, ok: false });
    json(res, { error: '跨站请求被拒绝', code: 'csrf' }, 403);
    return;
  }
  if (pathname.startsWith('/api/') && identity && identity.kind === 'token' && !isPublic) {
    const need = scopes.forRoute(req.method, pathname);
    if (!scopes.has(identity.scopes, need)) {
      audit.record({ actor: 'token:' + identity.name, action: 'denied.scope', target: pathname, need });
      json(res, { error: '令牌缺少能力：' + need, code: 'forbidden', need }, 403);
      return;
    }
  }

  if (pathname === '/api/avatar' && req.method === 'GET') {
    const u = url.searchParams.get('u') || '';
    const name = url.searchParams.get('n') || u;
    const demo = config.load().redact === 'demo';
    const hit = demo ? null : avatarFor(u);
    if (hit) {
      const etag = '"' + hit.md5 + '"';
      if (req.headers['if-none-match'] === etag) { res.writeHead(304); res.end(); return; }
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400', ETag: etag });
      res.end(hit.bytes);
      return;
    }
    const svg = avatarPlaceholder(name, demo ? 'masked' : u);
    res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'private, max-age=3600' });
    res.end(svg);
    return;
  }

  if (pathname === '/api/media/file' && req.method === 'GET') {
    const info = media.resolve(url.searchParams.get('chat'), Number(url.searchParams.get('ts')));
    if (info.status !== 'ready' || !info.file) { json(res, { error: info.reason || '不可预览' }, 404); return; }
    const wantThumb = url.searchParams.get('thumb') === '1';
    const file = wantThumb && info.thumb ? info.thumb : info.file;
    const mime = wantThumb ? 'image/jpeg' : (info.mime || 'application/octet-stream');
    const st = fs.statSync(file);
    const range = req.headers.range;
    if (range) {
      const m = /bytes=(\d*)-(\d*)/.exec(range);
      const start = m && m[1] ? Number(m[1]) : 0;
      const end = m && m[2] ? Number(m[2]) : st.size - 1;
      res.writeHead(206, { 'Content-Type': mime, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, 'Cache-Control': 'private, max-age=3600' });
      fs.createReadStream(file, { start, end }).pipe(res);
      return;
    }
    res.writeHead(200, { 'Content-Type': mime, 'Content-Length': st.size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=3600' });
    fs.createReadStream(file).pipe(res);
    return;
  }

  if (pathname === '/api/live/stream') {
    if (!identity) { res.writeHead(401); res.end(); return; }
    return handleSse(req, res);
  }

  /* 插件：浏览器侧脚本拼接下发（与静态资源同等公开；不含数据） */
  if (req.method === 'GET' && pathname === '/plugins.js') {
    res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(plugins.uiScripts());
    return;
  }
  if (req.method === 'GET' && pathname.startsWith('/plugins/')) {
    const base = path.join(paths.PROJECT, 'plugins');
    const file = path.join(base, path.normalize(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/, ''));
    if (!file.startsWith(base)) { res.writeHead(403); res.end('forbidden'); return; }
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('not found'); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(buf);
    });
    return;
  }

  const key = req.method + ' ' + pathname;
  const handler = routes[key];
  if (handler) {
    let body = '';
    req.on('data', c => { body += c; if (body.length > 2e6) req.destroy(); });
    req.on('end', async () => {
      try {
        let parsed = null;
        if (body) { try { parsed = JSON.parse(body); } catch (e) {} }
        if (config.load().redact === 'demo') {
          for (const k of ['username', 'chat']) {
            if (url.searchParams.has(k)) url.searchParams.set(k, redact.resolveId(url.searchParams.get(k)));
          }
          if (parsed) {
            for (const k of ['username', 'chat']) if (parsed[k]) parsed[k] = redact.resolveId(parsed[k]);
            if (Array.isArray(parsed.usernames)) parsed.usernames = parsed.usernames.map(redact.resolveId);
          }
        }
        let out = handler(url, parsed, { identity: req._identity, cookie: parseCookies(req).wxs, ua: req.headers['user-agent'] || '', ip: clientIp(req), res });
        if (out && typeof out.then === 'function') out = await out;
        const sensitiveRead = pathname.startsWith('/api/export') || pathname.startsWith('/api/media') || pathname.startsWith('/api/audit');
        if (req.method !== 'GET' || sensitiveRead) {
          const idt = req._identity;
          audit.record({
            actor: idt ? (idt.kind === 'token' ? 'token:' + idt.name : 'session') : 'anonymous',
            action: pathname.replace(/^\/api\//, '').replace(/\//g, '.') + '.' + req.method.toLowerCase(),
            target: (parsed && (parsed.username || parsed.chat || parsed.key || parsed.id)) || url.searchParams.get('username') || url.searchParams.get('chat') || null,
            ok: !(out && out.error),
          });
        }
        if (key === 'POST /api/auth/login' && out && out.ok && out.session) {
          res.setHeader('Set-Cookie', `wxs=${out.session.token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${out.session.maxAge}`);
          delete out.session;
        }
        if (key === 'POST /api/auth/logout') {
          res.setHeader('Set-Cookie', 'wxs=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0');
        }
        if (key === 'POST /api/live/check' || key === 'POST /api/sync') broadcast('sync', out);
        json(res, out);
      } catch (e) {
        json(res, { error: e.message }, e.status || 500);
      }
    });
    return;
  }
  if (req.method === 'GET') return serveStatic(req, res, pathname);
  json(res, { error: 'not found' }, 404);
});

/* 后台感知 worker */
let timer = null;
function startWorker() {
  if (LIVE_OFF) return;
  const run = () => {
    try {
      const out = sync.tick({ quiet: true });
      try { sender.tickAuto(); } catch (e) { broadcast('error', { error: '自动发送：' + e.message }); }
      emitIndexed(out);
      if (out.changed) {
        broadcast('change', out);
        broadcast('stats', paths.readJson(path.join(DATA, 'wechat.json'), {}).stats || {});
      }
    } catch (e) {
      broadcast('error', { error: e.message });
    }
  };
  setTimeout(run, 3000);
  timer = setInterval(run, LIVE_INTERVAL * 1000);
  setInterval(() => { try { plugins.tick(); } catch (e) { /* 插件节拍失败不阻塞 */ } }, 10000);
}

function main() {
  // 主实例（无显式 WX_DATA）恢复活动账号；演示等显式数据目录的实例不参与热切换
  if (!process.env.WX_DATA) require('../core/active').init();
  server.listen(PORT, HOST, () => {
    console.log(JSON.stringify({ listening: `http://${HOST}:${PORT}`, liveInterval: LIVE_OFF ? 0 : LIVE_INTERVAL, web: WEB }));
    if (fs.existsSync(path.join(DATA, 'wechat.sqlite'))) startWorker();
  });
}

process.on('SIGINT', () => {
  if (timer) clearInterval(timer);
  for (const c of sseClients) { try { c.end(); } catch (e) {} }
  server.close(() => process.exit(0));
});

module.exports = { server, PORT, STARTED };
if (require.main === module) main();
