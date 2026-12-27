'use strict';
/*
 * 本机鉴权。对齐成熟开源实现（GitLab PAT / GitHub PAT / Gitea）的几条硬约定：
 *   · 令牌带固定前缀 + 定长随机体 + 校验和：可离线判真伪，也便于密钥扫描器识别
 *   · 明文只在创建时返回一次，服务端只存哈希
 *   · 必须有过期时间，且有最长寿命上限；到期即失效，不靠人记得吊销
 *   · 支持轮换（新令牌继承作用域，旧令牌进入宽限期）与吊销（保留审计痕迹）
 *   · 记录最近使用时间与来源，便于发现僵尸令牌
 *   · 登录失败限流并指数退避锁定；会话可逐个吊销
 * 凭据只落 data/auth.json（0600）。
 */
const crypto = require('crypto');
const path = require('path');
const paths = require('../wxkey/paths');
const scopeDefs = require('./scopes');
const { bad } = require('./errors');

const FILE = path.join(paths.DATA, 'auth.json');
const SESSIONS = path.join(paths.DATA, 'sessions.json');
const SESSION_TTL = 12 * 3600 * 1000;      // 12 小时
const IDLE_TTL = 30 * 60 * 1000;           // 空闲 30 分钟

const TOKEN_PREFIX = 'wxp_';
const TOKEN_BODY = 32;                     // base62 随机体
const TOKEN_CHECK = 6;                     // base62 校验和
const TOKEN_RE = /^wxp_([0-9A-Za-z]{32})([0-9A-Za-z]{6})$/;
const DEFAULT_TTL_DAYS = 90;
const MAX_TTL_DAYS = 365;
const MIN_PASSWORD = 10;
const LOCK_AFTER = 5;
const LOCK_BASE_MS = 60 * 1000;
const LOCK_MAX_MS = 15 * 60 * 1000;
const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

// 常见弱口令，直接拒；不做完整字典，只挡最蠢的那批
const WEAK = new Set(['password', 'password1', '12345678', '123456789', '1234567890', 'qwertyuiop', 'iloveyou', 'admin12345', 'wechat12345', 'passw0rd']);

function load() {
  const a = paths.readJson(FILE, null) || {};
  return { password: a.password || null, tokens: Array.isArray(a.tokens) ? a.tokens : [], createdAt: a.createdAt || null, login: a.login || { fails: 0, lockedUntil: 0 } };
}
function save(a) { paths.writeJsonPrivate(FILE, a); return a; }

/* ------------------------------- 口令 ------------------------------- */
function hashPassword(pw, salt) {
  const s = salt || crypto.randomBytes(16).toString('hex');
  const h = crypto.scryptSync(String(pw), s, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return { algo: 'scrypt', salt: s, hash: h };
}

function isInitialized() { return !!load().password; }

function passwordProblem(pw) {
  const s = String(pw || '');
  if (s.length < MIN_PASSWORD) return '密码至少 ' + MIN_PASSWORD + ' 位';
  if (WEAK.has(s.toLowerCase())) return '这个密码太常见，换一个';
  if (/^(.)\1+$/.test(s)) return '不要用重复字符';
  if (/^(?:0123456789|1234567890|abcdefghij)/.test(s.toLowerCase())) return '不要用连续字符';
  if (/^(password|passwd|qwerty|admin|wechat|iloveyou|welcome|letmein)/i.test(s)) return '不要用常见词开头';
  const kinds = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter(re => re.test(s)).length;
  if (kinds < 2) return '至少混合两类字符（字母 / 数字 / 符号）';
  return '';
}

function setPassword(pw, prev) {
  const a = load();
  if (a.password && (!prev || !verifyPassword(prev))) throw bad('原密码不正确');
  const problem = passwordProblem(pw);
  if (problem) throw bad(problem);
  a.password = hashPassword(pw);
  a.createdAt = a.createdAt || new Date().toISOString();
  a.login = { fails: 0, lockedUntil: 0 };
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

/* --------------------------- 登录限流 --------------------------- */
function lockState() {
  const l = load().login || { fails: 0, lockedUntil: 0 };
  const left = Math.max(0, (l.lockedUntil || 0) - Date.now());
  return { fails: l.fails || 0, lockedUntil: l.lockedUntil || 0, lockedMs: left, locked: left > 0 };
}

/** 返回 {ok, lockedMs}；调用方据此决定是否继续校验 */
function noteLogin(success) {
  const a = load();
  const l = a.login || { fails: 0, lockedUntil: 0 };
  if (success) { a.login = { fails: 0, lockedUntil: 0, lastOk: new Date().toISOString() }; save(a); return { ok: true }; }
  l.fails = (l.fails || 0) + 1;
  if (l.fails >= LOCK_AFTER) {
    const step = Math.min(LOCK_MAX_MS, LOCK_BASE_MS * Math.pow(2, l.fails - LOCK_AFTER));
    l.lockedUntil = Date.now() + step;
  }
  l.lastFail = new Date().toISOString();
  a.login = l;
  save(a);
  return { ok: false, fails: l.fails, lockedMs: Math.max(0, (l.lockedUntil || 0) - Date.now()) };
}

/* ------------------------------- 会话 ------------------------------- */
function loadSessions() { return paths.readJson(SESSIONS, {}); }
function saveSessions(s) { paths.writeJsonPrivate(SESSIONS, s); }
function sessionKey(token) { return crypto.createHash('sha256').update(String(token)).digest('hex').slice(0, 32); }

function createSession(meta) {
  const token = crypto.randomBytes(32).toString('base64url');
  const s = loadSessions();
  const now = Date.now();
  for (const [k, v] of Object.entries(s)) if (v.expires < now) delete s[k];
  s[sessionKey(token)] = {
    created: now, seen: now, expires: now + SESSION_TTL,
    ua: String((meta && meta.ua) || '').slice(0, 200), ip: String((meta && meta.ip) || '').slice(0, 60),
  };
  saveSessions(s);
  return { token, maxAge: Math.floor(SESSION_TTL / 1000) };
}

function checkSession(token) {
  if (!token) return false;
  const s = loadSessions();
  // 旧版本用明文 token 作 key，升级后不该把已登录的页面踢下线
  const k = s[sessionKey(token)] ? sessionKey(token) : (s[token] ? token : sessionKey(token));
  const v = s[k];
  if (!v) return false;
  const now = Date.now();
  if (v.expires < now || now - v.seen > IDLE_TTL) { delete s[k]; saveSessions(s); return false; }
  v.seen = now;
  saveSessions(s);
  return true;
}

function destroySession(token) {
  const s = loadSessions();
  let n = 0;
  for (const k of [sessionKey(token), token]) if (s[k]) { delete s[k]; n++; }
  if (n) saveSessions(s);
  return n > 0;
}

function publicSession(k, v, currentKey) {
  return {
    id: k, current: k === currentKey,
    created: new Date(v.created).toISOString(), seen: new Date(v.seen).toISOString(),
    expires: new Date(v.expires).toISOString(),
    device: deviceLabel(v.ua), ua: v.ua || '', ip: v.ip || '',
    idleMs: Math.max(0, IDLE_TTL - (Date.now() - v.seen)),
  };
}

function deviceLabel(ua) {
  const s = String(ua || '');
  if (!s) return '未知客户端';
  const os = /Mac OS X|Macintosh/.test(s) ? 'macOS' : /Windows/.test(s) ? 'Windows' : /iPhone|iPad/.test(s) ? 'iOS' : /Android/.test(s) ? 'Android' : /Linux/.test(s) ? 'Linux' : '';
  const br = /Edg\//.test(s) ? 'Edge' : /Chrome\//.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : /Firefox\//.test(s) ? 'Firefox' : /node|curl|wget/.test(s) ? '脚本' : '';
  return [os, br].filter(Boolean).join(' · ') || '浏览器';
}

function listSessions(currentToken) {
  const s = loadSessions();
  const cur = currentToken ? sessionKey(currentToken) : '';
  const now = Date.now();
  return Object.entries(s).filter(([, v]) => v.expires > now).map(([k, v]) => publicSession(k, v, currentToken && (k === cur || k === currentToken) ? k : cur))
    .sort((a, b) => (b.current - a.current) || (new Date(b.seen) - new Date(a.seen)));
}

function revokeSession(id) {
  const s = loadSessions();
  if (!s[id]) return 0;
  delete s[id]; saveSessions(s);
  return 1;
}

function revokeOtherSessions(currentToken) {
  const s = loadSessions();
  const cur = currentToken ? sessionKey(currentToken) : '';
  let n = 0;
  for (const k of Object.keys(s)) if (k !== cur) { delete s[k]; n++; }
  saveSessions(s);
  return n;
}

/* ------------------------------- 令牌 ------------------------------- */
function tokenHash(raw) { return crypto.createHash('sha256').update(String(raw)).digest('hex'); }

function b62(buf) {
  let n = BigInt('0x' + buf.toString('hex'));
  let out = '';
  const base = BigInt(ALPHABET.length);
  while (n > 0n) { out = ALPHABET[Number(n % base)] + out; n /= base; }
  return out;
}
function randomBody(len) {
  let out = '';
  while (out.length < len) out += b62(crypto.randomBytes(24));
  return out.slice(0, len);
}
/** CRC32 → base62 定长，够用来判「这串是不是我们发的」，不承担防伪 */
function checksum(body) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < body.length; i++) {
    crc ^= body.charCodeAt(i);
    for (let j = 0; j < 8; j++) crc = (crc >>> 1) ^ (0xEDB88320 & -(crc & 1));
  }
  const buf = Buffer.alloc(4);
  buf.writeUInt32BE((crc ^ 0xFFFFFFFF) >>> 0);
  return b62(buf).padStart(TOKEN_CHECK, '0').slice(-TOKEN_CHECK);
}

function wellFormed(raw) {
  const m = TOKEN_RE.exec(String(raw || ''));
  return !!m && checksum(m[1]) === m[2];
}

function expiryFrom(days) {
  const d = Math.max(1, Math.min(MAX_TTL_DAYS, Number(days) || DEFAULT_TTL_DAYS));
  return new Date(Date.now() + d * 86400000).toISOString();
}

function tokenState(r) {
  if (r.revokedAt) return 'revoked';
  if (r.expiresAt && new Date(r.expiresAt).getTime() < Date.now()) return 'expired';
  const left = r.expiresAt ? new Date(r.expiresAt).getTime() - Date.now() : Infinity;
  if (left < 7 * 86400000) return 'expiring';
  return 'active';
}

function publicToken(r) {
  return {
    id: r.id, name: r.name, description: r.description || '', scopes: r.scopes,
    createdAt: r.createdAt, expiresAt: r.expiresAt || null, lastUsed: r.lastUsed || null,
    lastUsedIp: r.lastUsedIp || '', revokedAt: r.revokedAt || null, rotatedFrom: r.rotatedFrom || null,
    state: tokenState(r), legacy: r.format !== 2,
    prefix: TOKEN_PREFIX + (r.bodyHead || r.hash.slice(0, 4)) + '…' + r.hash.slice(-4),
  };
}

const READ_PRESET = ['chats.read', 'messages.read', 'contacts.read', 'mentions.read', 'insights.read', 'ontology.read', 'persona.read'];
function normalizeScopes(list) {
  if (!Array.isArray(list) || !list.length) return READ_PRESET.slice();
  const expanded = scopeDefs.expand ? scopeDefs.expand(list) : list;
  const valid = [...new Set(expanded.filter(s => scopeDefs.known ? scopeDefs.known(s) : scopeDefs.ALL.includes(s)))];
  if (!valid.length) throw bad('至少要选一个能力');
  return valid;
}

function createToken(name, scopes, opts) {
  const o = opts || {};
  const a = load();
  const body = randomBody(TOKEN_BODY);
  const raw = TOKEN_PREFIX + body + checksum(body);
  const rec = {
    id: crypto.randomBytes(6).toString('hex'),
    name: String(name || 'default').slice(0, 40),
    description: String(o.description || '').slice(0, 200),
    scopes: normalizeScopes(scopes),
    hash: tokenHash(raw),
    format: 2,
    bodyHead: body.slice(0, 4),
    createdAt: new Date().toISOString(),
    expiresAt: expiryFrom(o.expiresInDays),
    lastUsed: null, lastUsedIp: '', revokedAt: null,
    rotatedFrom: o.rotatedFrom || null,
  };
  a.tokens.push(rec);
  save(a);
  return { token: raw, record: publicToken(rec) };
}

function listTokens() { return load().tokens.map(publicToken).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)); }

/** 吊销保留记录（审计要能查到谁在什么时候被停），purge 才真删 */
function revokeToken(id, purge) {
  const a = load();
  const rec = a.tokens.find(t => t.id === id);
  if (!rec) return 0;
  if (purge) { a.tokens = a.tokens.filter(t => t.id !== id); save(a); return 1; }
  if (rec.revokedAt) return 0;
  rec.revokedAt = new Date().toISOString();
  save(a);
  return 1;
}

/** 轮换：新令牌继承名称/描述/作用域，旧令牌进入宽限期后自然失效 */
function rotateToken(id, opts) {
  const o = opts || {};
  const a = load();
  const old = a.tokens.find(t => t.id === id);
  if (!old) throw bad('没有这个令牌');
  if (old.revokedAt) throw bad('已吊销的令牌不能轮换');
  const created = createToken(old.name, old.scopes, { description: old.description, expiresInDays: o.expiresInDays, rotatedFrom: old.id });
  const grace = Math.max(0, Math.min(7 * 1440, Number(o.graceMinutes) == null ? 60 : Number(o.graceMinutes)));
  const cur = load();
  const prev = cur.tokens.find(t => t.id === id);
  prev.expiresAt = new Date(Date.now() + grace * 60000).toISOString();
  prev.rotatedTo = created.record.id;
  save(cur);
  return { token: created.token, record: created.record, previous: publicToken(prev), graceMinutes: grace };
}

function checkToken(raw, ip) {
  const h = tokenHash(raw);
  const a = load();
  const rec = a.tokens.find(t => t.hash === h);
  if (!rec) return null;
  // 老格式令牌继续可用（不能因为升级把用户的 CLI/MCP 打断），但标记出来提示轮换
  if (rec.format === 2 && !wellFormed(raw)) return null;
  if (tokenState(rec) === 'revoked' || tokenState(rec) === 'expired') return null;
  // 最近使用时间按分钟节流，避免每个请求都写盘
  const now = Date.now();
  if (!rec.lastUsed || now - new Date(rec.lastUsed).getTime() > 60000) {
    rec.lastUsed = new Date(now).toISOString();
    if (ip) rec.lastUsedIp = String(ip).slice(0, 60);
    save(a);
  }
  return { id: rec.id, name: rec.name, scopes: rec.scopes, expiresAt: rec.expiresAt };
}

module.exports = {
  FILE, TOKEN_PREFIX, TOKEN_RE, DEFAULT_TTL_DAYS, MAX_TTL_DAYS, MIN_PASSWORD,
  isInitialized, setPassword, verifyPassword, passwordProblem, lockState, noteLogin,
  createSession, checkSession, destroySession, listSessions, revokeSession, revokeOtherSessions,
  createToken, listTokens, revokeToken, rotateToken, checkToken, wellFormed, tokenState, publicToken,
  SESSION_TTL, IDLE_TTL,
};