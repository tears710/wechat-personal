'use strict';
/*
 * 本机鉴权：页面用密码 + 会话 Cookie；MCP / CLI 用独立访问令牌。
 * 凭据只落 data/auth.json（0600），口令用 scrypt 加盐，令牌只存哈希。
 */
const crypto = require('crypto');
const scopes = require('./scopes');
const path = require('path');
const paths = require('../wxkey/paths');

const FILE = path.join(paths.DATA, 'auth.json');
const SESSIONS = path.join(paths.DATA, 'sessions.json');
const SESSION_TTL = 12 * 3600 * 1000;      // 12 小时
const IDLE_TTL = 30 * 60 * 1000;           // 空闲 30 分钟

function load() {
  return paths.readJson(FILE, { password: null, tokens: [], createdAt: null });
}
function save(a) { paths.writeJsonPrivate(FILE, a); return a; }

function hashPassword(pw, salt) {
  const s = salt || crypto.randomBytes(16).toString('hex');
  const h = crypto.scryptSync(String(pw), s, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return { algo: 'scrypt', salt: s, hash: h };
}

function isInitialized() { return !!load().password; }

function setPassword(pw, prev) {
  const a = load();
  if (a.password) {
    if (!prev || !verifyPassword(prev)) throw new Error('原密码不正确');
  }
  if (String(pw || '').length < 8) throw new Error('密码至少 8 位');
  a.password = hashPassword(pw);
  a.createdAt = a.createdAt || new Date().toISOString();
  save(a);
  return true;
}

function verifyPassword(pw) {
  const a = load();
  if (!a.password) return false;
  const h = hashPassword(pw, a.password.salt).hash;
  const x = Buffer.from(h), y = Buffer.from(a.password.hash);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/* --------------------------------- 会话 --------------------------------- */
function loadSessions() { return paths.readJson(SESSIONS, {}); }
function saveSessions(s) { paths.writeJsonPrivate(SESSIONS, s); }

function createSession() {
  const token = crypto.randomBytes(32).toString('base64url');
  const s = loadSessions();
  const now = Date.now();
  for (const [k, v] of Object.entries(s)) if (v.expires < now) delete s[k];
  s[token] = { created: now, seen: now, expires: now + SESSION_TTL };
  saveSessions(s);
  return { token, maxAge: Math.floor(SESSION_TTL / 1000) };
}

function checkSession(token) {
  if (!token) return false;
  const s = loadSessions();
  const v = s[token];
  if (!v) return false;
  const now = Date.now();
  if (v.expires < now || now - v.seen > IDLE_TTL) { delete s[token]; saveSessions(s); return false; }
  v.seen = now;
  saveSessions(s);
  return true;
}

function destroySession(token) {
  const s = loadSessions();
  if (s[token]) { delete s[token]; saveSessions(s); }
}

/* --------------------------------- 令牌 --------------------------------- */
function tokenHash(raw) { return crypto.createHash('sha256').update(String(raw)).digest('hex'); }

function createToken(name, scopes) {
  const a = load();
  const raw = 'wxp_' + crypto.randomBytes(24).toString('base64url');
  const rec = {
    id: crypto.randomBytes(6).toString('hex'),
    name: String(name || 'default').slice(0, 40),
    scopes: Array.isArray(scopes) && scopes.length
      ? [...new Set(scopes.filter(s => scopes.ALL.includes(s) || ['read', 'write', '*'].includes(s)))]
      : ['chats.read', 'messages.read', 'contacts.read', 'mentions.read', 'insights.read', 'ontology.read', 'persona.read'],
    hash: tokenHash(raw),
    createdAt: new Date().toISOString(),
    lastUsed: null,
  };
  a.tokens.push(rec);
  save(a);
  return { token: raw, record: publicToken(rec) };
}

function publicToken(r) {
  return { id: r.id, name: r.name, scopes: r.scopes, createdAt: r.createdAt, lastUsed: r.lastUsed, prefix: 'wxp_' + r.hash.slice(0, 4) + '…' + r.hash.slice(-4) };
}

function listTokens() { return load().tokens.map(publicToken); }

function revokeToken(id) {
  const a = load();
  const n = a.tokens.length;
  a.tokens = a.tokens.filter(t => t.id !== id);
  save(a);
  return n - a.tokens.length;
}

function checkToken(raw) {
  if (!raw) return null;
  const h = tokenHash(raw);
  const a = load();
  const rec = a.tokens.find(t => t.hash === h);
  if (!rec) return null;
  rec.lastUsed = new Date().toISOString();
  save(a);
  return { id: rec.id, name: rec.name, scopes: rec.scopes };
}

module.exports = {
  FILE, isInitialized, setPassword, verifyPassword,
  createSession, checkSession, destroySession,
  createToken, listTokens, revokeToken, checkToken,
};
