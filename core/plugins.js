'use strict';
/*
 * 插件加载器（P0）：进程内加载 plugins/ 目录下的本地插件。
 *
 * 契约（详见 plugins/crm/plugin.json）：
 *   manifest: { id, name, version, description, scopes:[{key,name}], pages:[], hooks:[] }
 *   index.js 导出：
 *     migrations(db)   迁移（幂等，按版本表推进），操作自己的 sqlite
 *     routes{}         'GET/POST /api/plugin/<id>/<path>' → (url, body, ctx) => 结果
 *     mcpTools[]       { name, description, inputSchema, scope, handler(args) }
 *     hooks{}          { 'messages.indexed': (payload) => void }（同步/异步皆可，异常吞掉不阻塞管道）
 *     ui{}             浏览器侧注册（见各插件 ui.js，经 /plugins.js 拼接下发）
 *
 * 隔离与信任：
 *   - 插件数据在 data/plugins/<id>/<id>.sqlite —— 派生库 wechat.sqlite 只读且会被重建，不能放业务数据
 *   - 路由键强制以 /api/plugin/<id>/ 开头，scope 由 core/scopes.js 按前缀派发
 *   - 内置插件随源码分发视为已确认；外部插件将来走市场 Ed25519 验签安装（P3）
 *   - 启停状态在 data/plugins.json；切换需重启服务生效（进程内函数已注册）
 */
const fs = require('fs');
const path = require('path');
const paths = require('../wxkey/paths');
const scopes = require('./scopes');

const DIR = path.join(paths.PROJECT, 'plugins');
const STATE = path.join(paths.DATA, 'plugins.json');

const ID_RE = /^[a-z][a-z0-9-]{0,11}$/;
const VER_RE = /^\d+\.\d+\.\d+$/;

function readState() { return paths.readJson(STATE, { enabled: {} }); }
function writeState(st) { paths.writeJsonPrivate(STATE, st); }

function manifestDirs() {
  let entries = [];
  try { entries = fs.readdirSync(DIR, { withFileTypes: true }); } catch (e) { return []; }
  return entries.filter(d => d.isDirectory()).map(d => path.join(DIR, d.name))
    .filter(dir => fs.existsSync(path.join(dir, 'plugin.json')));
}

function validateManifest(m, dir) {
  if (!m || typeof m !== 'object') return 'manifest 不是对象';
  if (!ID_RE.test(m.id || '')) return 'id 不合法（小写字母开头，≤12 位 [a-z0-9-]）';
  if (!VER_RE.test(m.version || '')) return 'version 需为 x.y.z';
  if (!m.name || typeof m.name !== 'string') return '缺 name';
  if (!Array.isArray(m.scopes) || !m.scopes.every(s => s && ID_RE.test(String(s.key).split('.').pop() || '') && /^([a-z][a-z0-9-]{0,11})\.(read|write|admin)$/.test(String(s.key)))) return 'scopes 需为 <id>.read/write/admin 列表';
  return null;
}

let CACHE = null;

function load() {
  if (CACHE) return CACHE;
  const st = readState();
  const out = [];
  for (const dir of manifestDirs()) {
    const m = paths.readJson(path.join(dir, 'plugin.json'), null);
    const bad = validateManifest(m, dir);
    if (bad) { out.push({ id: (m && m.id) || path.basename(dir), name: (m && m.name) || path.basename(dir), version: '0', enabled: false, error: bad, dir }); continue; }
    const enabled = st.enabled[m.id] !== false;
    const rec = { id: m.id, name: m.name, version: m.version, description: m.description || '', scopes: m.scopes, pages: m.pages || [], hooks: m.hooks || [], enabled, dir, manifest: m };
    if (!enabled) { out.push(rec); continue; }
    try {
      const idx = path.join(dir, 'index.js');
      rec.mod = require(idx);
      scopes.registerPlugin(m.id, m.name, m.scopes);
      out.push(rec);
    } catch (e) {
      rec.error = '加载失败：' + e.message;
      out.push(rec);
    }
  }
  CACHE = out;
  return out;
}

function enabled() { return load().filter(p => p.enabled && !p.error && p.mod); }

/** 合并进 server 的 routes 表；强制路径前缀并把插件 id 附到 ctx */
function routes() {
  const out = {};
  for (const p of enabled()) {
    const rs = p.mod.routes || {};
    for (const key of Object.keys(rs)) {
      const okKey = key.startsWith('GET /api/plugin/' + p.id + '/') || key.startsWith('POST /api/plugin/' + p.id + '/');
      if (!okKey) {
        out[key] = () => ({ error: '插件路由键非法：' + key });
        continue;
      }
      const fn = rs[key];
      out[key] = (url, body, ctx) => {
        const c2 = Object.assign({}, ctx, { plugin: p.id });
        return fn(url, body, c2);
      };
    }
  }
  return out;
}

/** MCP 工具（live/mcp.js 合并调用；scope 检查在调用点做） */
function mcpTools() {
  return enabled().flatMap(p => (p.mod.mcpTools || []).map(t => Object.assign({}, t, { plugin: p.id })));
}

/** 钩子分发：异常吞掉，绝不阻塞消息管道 */
function emit(hook, payload) {
  for (const p of enabled()) {
    const fn = (p.mod.hooks || {})[hook];
    if (typeof fn !== 'function') continue;
    try {
      const r = fn(payload);
      if (r && typeof r.catch === 'function') r.catch(() => {});
    } catch (e) { /* 钩子失败不阻塞 */ }
  }
}

/** 后台节拍：server 每 10s 调一次，插件可选实现 tick()（如群通知顺序自动发）。异常吞掉。 */
function tick() {
  for (const p of enabled()) {
    if (typeof p.mod.tick !== 'function') continue;
    try { p.mod.tick(); } catch (e) { /* 插件节拍失败不阻塞 */ }
  }
}

/** 浏览器侧脚本：按启用顺序拼接各插件 ui.js（声明式注册，见 plugins/crm/ui.js 头注） */
function uiScripts() {
  let js = '/* plugins: ' + enabled().map(p => p.id + '@' + p.version).join(', ') + ' */\n';
  for (const p of enabled()) {
    const f = path.join(p.dir, 'ui.js');
    if (!fs.existsSync(f)) continue;
    js += '\n/* ===== plugin: ' + p.id + ' ===== */\n' + fs.readFileSync(f, 'utf8') + '\n';
  }
  return js;
}

/** 管理视图（不含插件私有数据） */
function list() {
  return load().map(p => ({
    id: p.id, name: p.name, version: p.version, description: p.description,
    enabled: !!p.enabled, error: p.error || null,
    scopes: (p.scopes || []).map(s => s.key),
    pages: p.pages || [], hooks: p.hooks || [],
    mcp: p.mod && p.mod.mcpTools ? p.mod.mcpTools.length : 0,
    builtin: true,
  }));
}

/** 启停切换：写状态并清缓存。已注册的路由/MCP 仍在进程内 → 需重启生效，如实返回。 */
function setState(id, on) {
  const st = readState();
  const exists = load().find(p => p.id === id);
  if (!exists) return { error: '没有这个插件：' + id };
  st.enabled[id] = !!on;
  writeState(st);
  const idx = exists.dir && path.join(exists.dir, 'index.js');
  if (idx && require.cache[require.resolve(idx)]) delete require.cache[require.resolve(idx)];
  CACHE = null;
  return { ok: true, restartRequired: true };
}

module.exports = { DIR, load, list, enabled, routes, mcpTools, uiScripts, emit, tick, setState, reload: () => { CACHE = null; } };
