'use strict';
/*
 * 脱敏模式：服务端统一改写返回值，页面、导出、截图看到的都是脱敏数据。
 *
 *   off   原样
 *   light 只掩码敏感值：手机号 / 长数字 / 邮箱 / wxid / 口令类
 *   demo  在 light 基础上把人名、群名、正文换成稳定化名与截断文本（用于演示 / 截屏 / 对外分享）
 *
 * 化名映射落 data/redact-map.json（0600），只在本机；写操作会把化名 id 还原回真实 username。
 */
const path = require('path');
const crypto = require('crypto');
const paths = require('../wxkey/paths');

const MAP_FILE = path.join(paths.DATA, 'redact-map.json');

const NAME_KEYS = new Set(['name', 'nick', 'remark', 'label', 'chatName', 'fromLabel', 'chat_name', 'senderName', 'alias']);
const TEXT_KEYS = new Set(['text', 'quote', 'draft', 'summary', 'note', 'lastMentionText', 'desc']);
const ID_KEYS = new Set(['username', 'chat', 'from', 'sender', 'key', 'account', 'wxid', 'selfWxid']);

function loadMap() {
  return paths.readJson(MAP_FILE, { seq: { person: 0, chat: 0 }, person: {}, chat: {} });
}
function saveMap(m) { paths.writeJsonPrivate(MAP_FILE, m); }

function maskText(s) {
  let t = String(s == null ? '' : s);
  t = t.replace(/(密码|口令|验证码|身份证|银行卡|卡号|手机号|登录名)[^\s，。；;、]{0,40}/g, '$1[已隐去]');
  t = t.replace(/wxid_[0-9a-zA-Z]+/g, '[账号]');
  t = t.replace(/\b1[3-9]\d{9}\b/g, '[手机号]');
  t = t.replace(/\b\d{6,}\b/g, '[数字]');
  t = t.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[邮箱]');
  return t;
}

function aliasFor(kind, real, label) {
  const m = loadMap();
  const bucket = m[kind];
  if (bucket[real]) return bucket[real];
  m.seq[kind] = (m.seq[kind] || 0) + 1;
  const n = String(m.seq[kind]).padStart(2, '0');
  const alias = kind === 'chat' ? `会话${n}` : `联系人${n}`;
  bucket[real] = alias;
  saveMap(m);
  return alias;
}

function idAlias(real) {
  return 'u_' + crypto.createHash('sha1').update(String(real)).digest('hex').slice(0, 10);
}

/** 写操作把化名 id 还原成真实 username */
function resolveId(alias) {
  if (!alias || !String(alias).startsWith('u_')) return alias;
  const m = loadMap();
  for (const kind of ['chat', 'person']) {
    for (const real of Object.keys(m[kind])) {
      if (idAlias(real) === alias) return real;
    }
  }
  // 映射里没有时，回查索引库
  try {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(path.join(paths.DATA, 'wechat.sqlite'), { readOnly: true });
    try {
      const rows = db.prepare('SELECT username FROM chat UNION SELECT username FROM contact').all();
      for (const r of rows) if (idAlias(r.username) === alias) return r.username;
    } finally { db.close(); }
  } catch (e) {}
  return alias;
}

function walk(node, level, ctx) {
  if (node == null) return node;
  if (Array.isArray(node)) return node.map(n => walk(n, level, ctx));
  if (typeof node === 'string') return level === 'demo' ? maskText(node) : maskText(node);
  if (typeof node !== 'object') return node;

  const isChat = node.isGroup !== undefined || node.members !== undefined || node.msg_count !== undefined;
  const out = {};
  for (const [k, v] of Object.entries(node)) {
    if (v == null) { out[k] = v; continue; }
    if (typeof v === 'object') { out[k] = walk(v, level, ctx); continue; }
    if (typeof v !== 'string') { out[k] = v; continue; }

    if (level === 'demo' && ID_KEYS.has(k)) { out[k] = idAlias(v); continue; }
    if (level === 'demo' && NAME_KEYS.has(k)) {
      const kind = (isChat || (ctx && ctx.chatKeys && ctx.chatKeys.has(k))) ? 'chat' : 'person';
      out[k] = aliasFor(kind, v, v);
      continue;
    }
    if (TEXT_KEYS.has(k)) {
      let t = maskText(v);
      if (level === 'demo') {
        const cp = Array.from(t);
        if (cp.length > 48) t = cp.slice(0, 48).join('') + '…';
      }
      out[k] = t;
      continue;
    }
    out[k] = maskText(v);
  }
  return out;
}

/** 入口：按当前配置改写任意 JSON 返回值 */
function sanitize(obj, level, opts) {
  if (!level || level === 'off') return obj;
  const ctx = { chatKeys: new Set(['chatName', 'chat_name']) };
  return walk(obj, level, Object.assign(ctx, opts || {}));
}

module.exports = { sanitize, maskText, resolveId, idAlias, aliasFor, loadMap, MAP_FILE };
