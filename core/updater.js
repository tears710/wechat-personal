'use strict';
/*
 * 软件更新。两条通道：
 *   release —— GitHub Releases 产物分发：读 release-manifest.json，Ed25519 校验签名，
 *              预下载后需人确认「立即升级」才替换；不静默换二进制。
 *   source  —— 源码级更新：git fetch/pull 指定分支，报告变更，需人确认才重建重启。
 * 纪律：检查只读；下载与安装分离；签名不过一律拒绝；任何替换前先备份。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const paths = require('../wxkey/paths');

const FILE = path.join(paths.DATA, 'update.json');
const STAGE = path.join(paths.WORK, 'updates');

const DEFAULTS = {
  enabled: true,
  channel: 'stable',
  repo: '',                 // owner/name
  manifestUrl: '',          // 留空则用 repo 的 latest release 资产
  autoDownload: false,      // 默认只检查不下载
  intervalHours: 24,
  startupCheck: true,
  startupDelaySec: 30,
  publicKey: '',            // Ed25519 公钥（base64 DER 或 raw hex），留空则拒绝安装
  mode: 'release',          // release | source
  branch: 'main',
  proxy: '',
};

function load() { return Object.assign({}, DEFAULTS, paths.readJson(FILE, {})); }
function save(c) { paths.writeJsonPrivate(FILE, c); return c; }
function configure(patch) {
  const c = load();
  const next = Object.assign({}, c);
  for (const k of Object.keys(DEFAULTS)) if (patch && patch[k] !== undefined) next[k] = patch[k];
  next.intervalHours = Math.max(1, Math.min(720, Number(next.intervalHours) || 24));
  if (!['release', 'source'].includes(next.mode)) next.mode = 'release';
  return save(next);
}

function manifestUrl(c) {
  if (c.manifestUrl) return c.manifestUrl;
  if (!c.repo) return '';
  return `https://github.com/${c.repo}/releases/latest/download/release-manifest.json`;
}

/** curl 认 HTTPS_PROXY/ALL_PROXY，Node fetch 不认；国内网络下 fetch 失败就退回 curl */
function curlBytes(url, timeoutMs) {
  const proxy = load().proxy || process.env.HTTPS_PROXY || process.env.https_proxy || process.env.ALL_PROXY || '';
  const args = ['-fsSL', '--max-time', String(Math.ceil(timeoutMs / 1000)), '-A', 'wechat-personal-updater'];
  if (proxy) args.push('--proxy', proxy);
  const r = spawnSync('curl', args.concat(url), { encoding: 'buffer', maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new Error('curl 退出 ' + r.status + '：' + (r.stderr || '').toString().slice(0, 160));
  return r.stdout;
}

async function fetchBytes(url, timeoutMs = 20000) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), headers: { 'User-Agent': 'wechat-personal-updater' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return Buffer.from(await r.arrayBuffer());
  } catch (e) {
    if (/^HTTP /.test(e.message)) throw e;
    return curlBytes(url, timeoutMs);
  }
}

async function fetchJson(url, timeoutMs = 20000) {
  const buf = await fetchBytes(url, timeoutMs);
  try { return JSON.parse(buf.toString('utf8')); }
  catch (e) { throw new Error('清单不是 JSON：' + buf.toString('utf8').slice(0, 120)); }
}

function cmpVer(a, b) {
  const pa = String(a).replace(/^v/, '').split('.').map(Number);
  const pb = String(b).replace(/^v/, '').split('.').map(Number);
  for (let i = 0; i < 3; i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d > 0 ? 1 : -1; }
  return 0;
}

function currentVersion() {
  try { return JSON.parse(fs.readFileSync(path.join(paths.PROJECT, 'package.json'), 'utf8')).version || '0.0.0'; }
  catch (e) { return '0.0.0'; }
}

/** 签名载荷：递归按 key 排序，剔除 signature / publicKey 两个非载荷字段 */
function canonical(obj) {
  if (obj === null || typeof obj !== 'object') return JSON.stringify(obj);
  if (Array.isArray(obj)) return '[' + obj.map(canonical).join(',') + ']';
  return '{' + Object.keys(obj).sort().filter(k => k !== 'signature' && k !== 'publicKey')
    .map(k => JSON.stringify(k) + ':' + canonical(obj[k])).join(',') + '}';
}

/** Ed25519 校验：manifest 里 signature 覆盖去掉 signature 字段后的规范化 JSON */
function verifyManifest(manifest, publicKeyB64) {
  if (!publicKeyB64) return { ok: false, reason: '未配置公钥，拒绝安装' };
  if (!manifest.signature) return { ok: false, reason: '清单没有签名' };
  const sig = Buffer.from(manifest.signature, 'base64');
  const payload = Buffer.from(canonical(manifest));
  try {
    let key;
    try { key = crypto.createPublicKey({ key: Buffer.from(publicKeyB64, 'base64'), format: 'der', type: 'spki' }); }
    catch (e) { key = crypto.createPublicKey({ key: Buffer.from(publicKeyB64, 'base64'), format: 'pem', type: 'spki' }); }
    const ok = crypto.verify(null, payload, key, sig);
    return { ok, reason: ok ? null : '签名校验失败' };
  } catch (e) { return { ok: false, reason: '公钥解析失败：' + e.message }; }
}

async function check() {
  const c = load();
  const out = { at: new Date().toISOString(), mode: c.mode, current: currentVersion(), enabled: c.enabled };
  if (!c.enabled) return Object.assign(out, { skipped: '更新已关闭' });
  if (c.mode === 'source') {
    const r = spawnSync('git', ['-C', paths.PROJECT, 'fetch', '--dry-run', 'origin', c.branch], { encoding: 'utf8', timeout: 30000 });
    const behind = spawnSync('git', ['-C', paths.PROJECT, 'rev-list', '--count', `HEAD..origin/${c.branch}`], { encoding: 'utf8' });
    out.behind = Number((behind.stdout || '0').trim()) || 0;
    out.available = out.behind > 0;
    out.fetchError = r.status === 0 ? null : (r.stderr || '').slice(0, 200);
    if (out.fetchError && /does not appear to be a git repository/.test(out.fetchError)) out.fetchError += '（本目录没有 origin 远端，源码通道需要先 git remote add origin）';
    return out;
  }
  const url = manifestUrl(c);
  if (!url) return Object.assign(out, { skipped: '未配置 repo 或 manifestUrl' });
  try {
    const m = await fetchJson(url);
    out.latest = m.version;
    out.notes = m.notes || '';
    out.assets = (m.assets || []).map(a => Object.assign({}, a, {
      url: a.url || (c.repo ? `https://github.com/${c.repo}/releases/download/v${String(m.version).replace(/^v/, '')}/${a.name}` : ''),
    }));
    out.available = cmpVer(m.version, out.current) > 0;
    out.verified = verifyManifest(m, c.publicKey);
    out.manifest = m;
  } catch (e) {
    out.error = /404/.test(e.message) ? '还没有发布 Release（或清单未上传）' : e.message;
  }
  return out;
}

/** 只下载到暂存区，不安装 */
async function download(checkResult) {
  const c = load();
  if (!checkResult || !checkResult.available) throw new Error('没有可用更新');
  if (c.mode === 'source') throw new Error('源码模式不需要下载产物');
  if (!checkResult.verified || !checkResult.verified.ok) throw new Error('签名未通过：' + ((checkResult.verified || {}).reason || ''));
  fs.mkdirSync(STAGE, { recursive: true });
  const saved = [];
  for (const a of (checkResult.assets || [])) {
    if (!a.url || !a.sha256) continue;
    if (!a.url) throw new Error(a.name + ' 没有下载地址（配置 repo 或在清单里写 url）');
    const buf = await fetchBytes(a.url, 120000);
    const hash = crypto.createHash('sha256').update(buf).digest('hex');
    if (hash !== a.sha256) throw new Error(a.name + ' 校验和不符');
    const p = path.join(STAGE, path.basename(a.name));
    fs.writeFileSync(p, buf, { mode: 0o600 });
    saved.push({ name: a.name, path: p, bytes: buf.length, sha256: hash });
  }
  const st = { at: new Date().toISOString(), version: checkResult.latest, files: saved };
  paths.writeJsonPrivate(path.join(STAGE, 'staged.json'), st);
  return st;
}

function staged() { return paths.readJson(path.join(STAGE, 'staged.json'), null); }

/** 源码级更新：需人确认；只 fast-forward，失败不破坏工作区 */
function applySource() {
  const c = load();
  const dirty = spawnSync('git', ['-C', paths.PROJECT, 'status', '--porcelain'], { encoding: 'utf8' });
  if ((dirty.stdout || '').trim()) throw new Error('工作区有未提交改动，先提交或暂存再更新');
  const pull = spawnSync('git', ['-C', paths.PROJECT, 'pull', '--ff-only', 'origin', c.branch], { encoding: 'utf8', timeout: 120000 });
  if (pull.status !== 0) throw new Error('git pull 失败：' + (pull.stderr || '').slice(0, 200));
  return { ok: true, output: (pull.stdout || '').slice(0, 400), needsRestart: true };
}

module.exports = { FILE, DEFAULTS, canonical, load, configure, check, download, staged, applySource, currentVersion, verifyManifest, manifestUrl };
