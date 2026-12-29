'use strict';
/*
 * 微信 macOS 侧取密钥与解密编排（可回滚）。
 *
 * 背景：微信 4.x 是 Hardened Runtime + 沙盒，SIP 开启下任何非 Apple 签名的调试器都无法附加
 *   （task_for_pid 被拒）。因此取密钥只能：把微信副本改为 ad-hoc 重签（去 runtime、加
 *   get-task-allow），让 lldb 能附加，在 WCDB 派生密钥时断点采集。
 *
 * 数据保护设计：
 *   原容器整份 mv 到 *.sabak，再用 APFS clonefile 复制一份回原位；
 *   被改签名的客户端只跑在这份克隆上，原始聊天数据全程不被篡改客户端读写；
 *   /Applications/WeChat.app 永不修改，只复制副本。
 *
 * 顺序：doctor → prepare → capture → verify → decrypt → restore
 *
 * 用法：
 *   node wxkey/wxmac.js doctor
 *   node wxkey/wxmac.js prepare [--yes]
 *   node wxkey/wxmac.js capture [--seconds 180]
 *   node wxkey/wxmac.js verify
 *   node wxkey/wxmac.js decrypt [--only message,contact]
 *   node wxkey/wxmac.js restore [--relaunch]
 *   node wxkey/wxmac.js status
 */
const fs = require('fs');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const paths = require('./paths');
const sc4 = require('./sqlcipher4');
const capture = require('./capture');

const CONTAINER = paths.CONTAINER;
const BACKUP = CONTAINER + '.sabak';
const CLONE_APP = path.join(paths.WORK, 'WeChat-clone.app');
const CLONE_EXE = path.join(CLONE_APP, 'Contents/MacOS/WeChat');
const STATE_FILE = path.join(paths.WORK, 'state.json');
const KEYS_FILE = path.join(paths.WORK, 'private', 'keys.json');
const ENT_FILE = path.join(paths.WORK, 'clone.entitlements');
const MARKER = path.join(CONTAINER, '.wechat-personal-clone');
const WECHAT_PROC_PATTERN = 'WeChat.app/Contents/MacOS/WeChat';

/* ---------------------------------- 工具 ---------------------------------- */
function sh(cmd, args, opts) {
  return spawnSync(cmd, args, Object.assign({ encoding: 'utf8' }, opts || {}));
}
function log(...a) { console.log(...a); }
function fail(msg) { const e = new Error(msg); e.fatal = true; throw e; }
function readState() { return paths.readJson(STATE_FILE, { phase: 'idle' }); }
function writeState(patch) {
  const s = Object.assign(readState(), patch, { updatedAt: new Date().toISOString() });
  paths.writeJsonPrivate(STATE_FILE, s);
  return s;
}
function human(bytes) {
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0, n = bytes;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return n.toFixed(n < 10 && i > 0 ? 1 : 0) + u[i];
}

function wechatPids() {
  const r = sh('pgrep', ['-f', WECHAT_PROC_PATTERN]);
  return (r.stdout || '').split('\n').map(s => s.trim()).filter(Boolean).map(Number);
}

function appInfo() {
  const plist = '/Applications/WeChat.app/Contents/Info.plist';
  const ver = sh('/usr/libexec/PlistBuddy', ['-c', 'Print CFBundleShortVersionString', plist]).stdout?.trim();
  const cs = sh('codesign', ['-dvvv', paths.APP]);
  const flags = (cs.stderr.match(/flags=([^\s]+)/) || [])[1] || '';
  return { version: ver, hardened: flags.includes('runtime'), flags };
}

/* --------------------------------- doctor --------------------------------- */
function doctor() {
  const out = { checks: [], warnings: [] };
  const add = (name, ok, detail) => { out.checks.push({ name, ok, detail }); return ok; };

  const sw = sh('sw_vers', ['-productVersion']).stdout.trim();
  add('macOS', true, sw);
  const sip = sh('csrutil', ['status']).stdout.trim();
  add('SIP', true, sip);

  const app = appInfo();
  add('微信 App', fs.existsSync(paths.APP), `v${app.version}${app.hardened ? ' · Hardened Runtime' : ''}`);
  add('lldb', fs.existsSync('/usr/bin/lldb'), '/usr/bin/lldb');
  add('clang', !!sh('which', ['clang']).stdout.trim(), 'clang（编译自测探针用）');
  add('node', true, process.version);

  let accounts = [];
  try { accounts = paths.listAccounts(); } catch (e) { accounts = []; }
  add('账号目录', accounts.length > 0, accounts.map(a => a.account).join(', ') || '未找到');

  let dbs = [];
  if (accounts.length) {
    dbs = paths.findDbs(accounts[0].dbStorage);
    const byState = {};
    for (const d of dbs) {
      d.state = paths.headState(d.path);
      d.size = fs.statSync(d.path).size;
      byState[d.state] = (byState[d.state] || 0) + 1;
    }
    add('数据库', byState.encrypted > 0, `${dbs.length} 个库 · ` +
      Object.entries(byState).map(([k, v]) => `${k} ${v}`).join(' / '));
  }

  paths.ensureDir(paths.WORK);
  const df = sh('df', ['-k', paths.WORK]).stdout.trim().split('\n').pop().split(/\s+/);
  const freeGb = Number(df[3]) / 1024 / 1024;
  add('工作区可写', fs.accessSync ? (fs.accessSync(paths.WORK, fs.constants.W_OK), true) : true,
    `${paths.WORK} · 剩余 ${freeGb.toFixed(0)}GB`);
  if (freeGb < 5) out.warnings.push('磁盘剩余不足 5GB，克隆微信容器可能失败');

  const running = wechatPids();
  out.wechat = { running: running.length > 0, pids: running };
  out.state = readState();
  out.accounts = accounts.map(a => a.account);
  out.dbs = dbs.map(d => ({ group: d.group, name: d.name, size: d.size, state: d.state }));
  out.ok = out.checks.every(c => c.ok);
  return out;
}

/* --------------------------------- prepare -------------------------------- */
function entitlementsPlist() {
  // 保留原始 entitlements，去掉 hardened runtime，追加调试与库校验豁免
  const r = sh('codesign', ['-d', '--entitlements', ':-', paths.APP]);
  const xml = r.stdout || r.stderr;
  const keep = [];
  const wanted = [
    'com.apple.security.app-sandbox',
    'com.apple.security.application-groups',
    'com.apple.security.cs.allow-jit',
    'com.apple.security.device.audio-input',
    'com.apple.security.device.camera',
    'com.apple.security.device.usb',
    'com.apple.security.files.bookmarks.app-scope',
    'com.apple.security.files.downloads.read-write',
    'com.apple.security.files.user-selected.read-write',
    'com.apple.security.network.client',
    'com.apple.security.network.server',
    'com.apple.security.personal-information.location',
    'com.apple.security.personal-information.photos-library',
    'com.apple.security.print',
    'com.apple.security.temporary-exception.mach-lookup.global-name',
    'com.apple.security.temporary-exception.sbpl',
  ];
  const entries = [];
  for (const key of wanted) {
    const re = new RegExp('<key>' + key.replace(/\./g, '\\.') + '</key>\\s*(<true/>|<string>[^<]*</string>|<array>[\\s\\S]*?</array>)');
    const m = xml.match(re);
    if (m) entries.push(`<key>${key}</key>${m[1]}`);
  }
  entries.push('<key>com.apple.security.get-task-allow</key><true/>');
  entries.push('<key>com.apple.security.cs.disable-library-validation</key><true/>');
  entries.push('<key>com.apple.security.cs.allow-unsigned-executable-memory</key><true/>');
  entries.push('<key>com.apple.security.cs.allow-dyld-environment-variables</key><true/>');
  return '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n' +
    '<plist version="1.0"><dict>' + entries.join('') + '</dict></plist>\n';
}

/** 容器内凡是解析到容器外的符号链接，换成容器内实体（目录建空目录，文件复制） */
function sealEscapeLinks(root) {
  const result = { total: 0, sealed: [], failed: [] };
  const walk = (dir) => {
    let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const ent of ents) {
      const p = path.join(dir, ent.name);
      let st;
      try { st = fs.lstatSync(p); } catch (e) { continue; }
      if (st.isSymbolicLink()) {
        result.total++;
        let real;
        try { real = fs.realpathSync(p); } catch (e) { real = ''; }
        const inside = real && (real + '/').startsWith(root + '/');
        if (inside) continue;
        try {
          let isDir = true;
          try { isDir = fs.statSync(p).isDirectory(); } catch (e) { isDir = false; }
          fs.unlinkSync(p);
          if (isDir && real && fs.existsSync(real) && fs.statSync(real).isDirectory()) {
            fs.mkdirSync(p, { mode: 0o700 });
          } else if (real && fs.existsSync(real) && !isDir) {
            fs.copyFileSync(real, p);
            fs.chmodSync(p, 0o600);
          } else {
            fs.mkdirSync(p, { mode: 0o700 });   // 悬空链接：留空目录，杜绝写穿到容器外
          }
          result.sealed.push(path.relative(root, p));
        } catch (e) {
          result.failed.push(path.relative(root, p) + ': ' + e.message);
        }
        continue;
      }
      if (st.isDirectory()) walk(p);
    }
  };
  walk(root);
  return result;
}

function quitWeChat() {
  const pids = wechatPids();
  if (!pids.length) return { quit: 'not_running' };
  sh('osascript', ['-e', 'tell application "WeChat" to quit']);
  for (let i = 0; i < 20; i++) {
    if (!wechatPids().length) return { quit: 'graceful', waited: i * 0.5 };
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
  }
  for (const pid of wechatPids()) try { process.kill(pid, 'SIGTERM'); } catch (e) {}
  for (let i = 0; i < 10; i++) {
    if (!wechatPids().length) return { quit: 'sigterm' };
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
  }
  for (const pid of wechatPids()) try { process.kill(pid, 'SIGKILL'); } catch (e) {}
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
  if (wechatPids().length) fail('无法退出微信进程：' + wechatPids().join(','));
  return { quit: 'sigkill' };
}

function prepare() {
  const d = doctor();
  if (!d.ok) fail('doctor 未通过：' + d.checks.filter(c => !c.ok).map(c => c.name).join(', '));
  if (fs.existsSync(BACKUP)) {
    if (!fs.existsSync(MARKER)) {
      fail(`存在 ${BACKUP} 但当前容器不是本工具创建的克隆，请先人工确认（避免覆盖真实数据）`);
    }
    log('检测到上次未完成的 prepare：先回滚再重来');
    restore({ relaunch: false });
  }

  log('1/6 退出微信 …');
  const q = quitWeChat();
  log('    ' + JSON.stringify(q));

  log('2/6 移走原容器 → ' + path.basename(BACKUP));
  fs.renameSync(CONTAINER, BACKUP);
  const backupOk = fs.existsSync(path.join(BACKUP, 'Data/Documents')) && fs.existsSync(path.join(BACKUP, 'Data/Library'));
  if (!backupOk) {
    fs.renameSync(BACKUP, CONTAINER);
    fail('原容器结构异常，已回滚');
  }

  log('3/6 克隆回原位（ditto，失败再试 clonefile）…');
  let cp = sh('ditto', [BACKUP, CONTAINER]);
  if (cp.status !== 0) {
    fs.rmSync(CONTAINER, { recursive: true, force: true });
    cp = sh('cp', ['-c', '-R', BACKUP, CONTAINER]);
  }
  if (cp.status !== 0) {
    fs.rmSync(CONTAINER, { recursive: true, force: true });
    fs.renameSync(BACKUP, CONTAINER);
    fail('克隆失败，已回滚：' + (cp.stderr || cp.stdout));
  }
  fs.writeFileSync(MARKER, JSON.stringify({ createdAt: new Date().toISOString(), from: BACKUP }) + '\n');

  log('4/6 封堵容器内逃逸符号链接 …');
  const sealed = sealEscapeLinks(CONTAINER);
  log(`    共 ${sealed.total} 个链接，封堵 ${sealed.sealed.length} 个` + (sealed.failed.length ? `，失败 ${sealed.failed.length}` : ''));
  if (sealed.failed.length) sealed.failed.forEach(f => log('    ! ' + f));

  log('5/6 复制微信 App 到工作区并 ad-hoc 重签 …');
  if (fs.existsSync(CLONE_APP)) fs.rmSync(CLONE_APP, { recursive: true, force: true });
  let cp2 = sh('cp', ['-c', '-R', paths.APP, CLONE_APP]);
  if (cp2.status !== 0) { cp2 = sh('ditto', [paths.APP, CLONE_APP]); }
  if (cp2.status !== 0) {
    restore({ relaunch: true });
    fail('复制 App 失败，已回滚：' + cp2.stderr);
  }
  paths.ensureDir(paths.WORK);
  fs.writeFileSync(ENT_FILE, entitlementsPlist(), { mode: 0o600 });
  const sign = sh('codesign', ['--force', '--sign', '-', '--entitlements', ENT_FILE, CLONE_APP]);
  if (sign.status !== 0) {
    restore({ relaunch: false });
    fail('重签失败，已回滚：' + (sign.stderr || sign.stdout));
  }
  const v = sh('codesign', ['-dvvv', CLONE_APP]);
  const hasTask = sh('codesign', ['-d', '--entitlements', ':-', CLONE_APP]).stdout.includes('get-task-allow');

  log('6/6 记录状态');
  const st = writeState({
    phase: 'prepared',
    prepare: {
      at: new Date().toISOString(),
      containerBackup: BACKUP,
      cloneApp: CLONE_APP,
      version: appInfo().version,
      sealedLinks: sealed.sealed.length,
      signFlags: (v.stderr.match(/flags=([^\s]+)/) || [])[1] || '',
      getTaskAllow: hasTask,
    },
  });
  return { ok: true, sealed: sealed.sealed.length, cloneApp: CLONE_APP, getTaskAllow: hasTask, state: st.phase };
}

/* --------------------------------- capture -------------------------------- */
function runCapture(seconds) {
  const st = readState();
  if (!fs.existsSync(CLONE_APP)) fail('尚未 prepare：找不到重签副本');
  log(`启动重签副本并采集密钥（${seconds}s）…如果微信要求登录，请在窗口里扫码；采集会随进程继续。`);
  const res = capture.capture({ mode: 'launch', target: CLONE_EXE, seconds });
  log(`采集到 ${res.candidates} 个候选 → ${res.outFile}`);
  if (!res.candidates) {
    log(res.stdout.slice(-800));
    fail('没有采集到候选：确认重签副本能启动并打开数据库（可能需要扫码登录一次）');
  }
  writeState({ phase: 'captured', capturedAt: new Date().toISOString(), candidates: res.candidates });
  return res;
}

/* --------------------------------- verify --------------------------------- */
function loadDbs(account) {
  return paths.findDbs(account.dbStorage).map(d => {
    const buf = fs.readFileSync(d.path);
    return Object.assign(d, { salt: buf.slice(0, 16), head: buf });
  });
}

function verify() {
  const account = paths.currentAccount();
  const cands = capture.readCandidates(path.join(paths.WORK, 'candidates.jsonl'));
  if (!cands.length) fail('没有候选文件，先跑 capture');

  const dbs = loadDbs(account);
  const bySalt = new Map(dbs.map(d => [d.salt.toString('hex'), d]));
  const found = new Map(); // rel path -> { aesKey, via }
  let master = null, masterRounds = null;

  // 1) 直接派生：候选(password,salt,rounds) → aes_key
  for (const c of cands) {
    if (!(c.rounds >= 1000)) continue;
    const db = bySalt.get(c.salt_hex);
    if (!db) continue;
    const aesKey = sc4.deriveAesKey(Buffer.from(c.pw_hex, 'hex'), Buffer.from(c.salt_hex, 'hex'), c.rounds);
    if (sc4.verifyKey(db.head, aesKey).ok) {
      found.set(path.join(db.group, db.name), { aesKey, via: 'direct' });
      if (!master) { master = Buffer.from(c.pw_hex, 'hex'); masterRounds = c.rounds; }
    }
  }
  // 2) raw key 路径：候选 password 即 aes_key
  for (const c of cands) {
    if (c.rounds >= 1000) continue;
    const aesKey = Buffer.from(c.pw_hex, 'hex');
    if (aesKey.length !== 32) continue;
    for (const db of dbs) {
      const rel = path.join(db.group, db.name);
      if (found.has(rel)) continue;
      if (sc4.verifyKey(db.head, aesKey).ok) found.set(rel, { aesKey, via: 'raw' });
    }
  }
  // 3) 主口令推导其余库
  if (master) {
    for (const db of dbs) {
      const rel = path.join(db.group, db.name);
      if (found.has(rel)) continue;
      const aesKey = sc4.deriveAesKey(master, db.salt, masterRounds);
      if (sc4.verifyKey(db.head, aesKey).ok) found.set(rel, { aesKey, via: 'master' });
    }
  }

  const keys = { account: account.account, capturedAt: new Date().toISOString(), rounds: masterRounds, master: master ? master.toString('hex') : null, dbs: {} };
  for (const [rel, v] of found) {
    const db = dbs.find(d => path.join(d.group, d.name) === rel);
    keys.dbs[rel] = { salt: db.salt.toString('hex'), aesKey: v.aesKey.toString('hex'), via: v.via };
  }
  paths.writeJsonPrivate(KEYS_FILE, keys);

  const missing = dbs.filter(d => !found.has(path.join(d.group, d.name))).map(d => path.join(d.group, d.name));
  writeState({ phase: 'verified', verifiedAt: new Date().toISOString(), unlocked: found.size, total: dbs.length });
  return { matched: found.size, total: dbs.length, master: !!master, roundsOfMaster: masterRounds, missing, byVia: countBy([...found.values()].map(v => v.via)) };
}

function countBy(arr) {
  const o = {};
  for (const a of arr) o[a] = (o[a] || 0) + 1;
  return o;
}

/* --------------------------------- decrypt -------------------------------- */
function decrypt({ only } = {}) {
  // 账号以活动环境为准（WX_ACCOUNT/链接），不被 keys.json 的归属反向劫持：
  // 跨账号解密会把别的账号的库写进本账号 private/decrypted，整条媒体/消息链路错位。
  const account = paths.currentAccount();
  const keys = paths.readJson(KEYS_FILE, null);
  if (!keys) fail('没有 keys.json，先 verify');
  if (keys.account && keys.account !== account.account) {
    fail(`keys.json 属于账号 ${keys.account}，当前活动账号 ${account.account}：拒绝跨账号解密（切到对应账号或重新取密钥）`);
  }
  // 容器账号（WX_FILES_ROOT）：库文件经 bind-mount 直接可读，无备份/克隆映射
  const containerMode = !!process.env.WX_FILES_ROOT;
  const sourceRoot = containerMode ? null : (fs.existsSync(BACKUP) ? BACKUP : CONTAINER);
  const dbs = paths.findDbs(account.dbStorage).map(d => ({
    rel: path.join(d.group, d.name), group: d.group, name: d.name,
    src: containerMode ? d.path : path.join(sourceRoot, path.relative(CONTAINER, d.path)),
  }));
  const filters = only ? only.split(',').map(s => s.trim()) : null;

  const outRoot = path.join(paths.PRIVATE, 'decrypted');
  paths.ensureDir(outRoot);
  const report = { at: new Date().toISOString(), source: sourceRoot || account.dbStorage, decrypted: [], skipped: [], failed: [] };

  for (const d of dbs) {
    if (filters && !filters.some(f => d.group === f || d.rel.includes(f))) continue;
    const k = keys.dbs[d.rel];
    if (!k) { report.skipped.push({ db: d.rel, reason: 'no_key' }); continue; }
    if (!fs.existsSync(d.src)) { report.skipped.push({ db: d.rel, reason: 'missing' }); continue; }
    try {
      const buf = fs.readFileSync(d.src);
      const aesKey = Buffer.from(k.aesKey, 'hex');
      const v = sc4.verifyKey(buf, aesKey);
      if (!v.ok) { report.skipped.push({ db: d.rel, reason: 'verify_' + v.reason }); continue; }
      const outFile = path.join(outRoot, d.rel);
      paths.ensureDir(path.dirname(outFile));
      const r = sc4.decryptFile(d.src, outFile, aesKey);
      report.decrypted.push({ db: d.rel, bytes: r.bytes, pages: r.pages, wal: r.wal });
    } catch (e) {
      report.failed.push({ db: d.rel, error: e.message });
    }
  }
  report.totalBytes = report.decrypted.reduce((a, b) => a + b.bytes, 0);
  paths.writeJsonPrivate(path.join(paths.PRIVATE, 'decrypt-report.json'), report);
  writeState({ phase: 'decrypted', decryptedAt: report.at, decryptedDbs: report.decrypted.length });
  return report;
}

/* --------------------------------- restore -------------------------------- */
function restore({ relaunch } = {}) {
  const out = { restored: false, actions: [] };
  // 先收掉克隆进程
  const pids = sh('pgrep', ['-f', 'WeChat-clone.app']).stdout.split('\n').map(s => s.trim()).filter(Boolean);
  for (const p of pids) { try { process.kill(Number(p), 'SIGKILL'); } catch (e) {} out.actions.push('kill clone ' + p); }

  if (fs.existsSync(BACKUP)) {
    if (!fs.existsSync(MARKER)) fail('当前容器不是本工具创建的克隆，拒绝自动回滚（请人工确认后处理 ' + BACKUP + '）');
    out.actions.push('remove clone container');
    fs.rmSync(CONTAINER, { recursive: true, force: true });
    fs.renameSync(BACKUP, CONTAINER);
    out.actions.push('restore original container');
    out.restored = true;
  } else {
    out.actions.push('no backup (nothing to restore)');
  }
  if (fs.existsSync(CLONE_APP)) {
    fs.rmSync(CLONE_APP, { recursive: true, force: true });
    out.actions.push('remove clone app');
  }
  writeState({ phase: out.restored ? 'idle' : readState().phase, restoredAt: new Date().toISOString() });
  if (relaunch) { sh('open', ['-a', 'WeChat']); out.actions.push('relaunch WeChat'); }
  return out;
}

/* ---------------------------------- status -------------------------------- */
function status() {
  const st = readState();
  const keys = paths.readJson(KEYS_FILE, null);
  const rep = paths.readJson(path.join(paths.PRIVATE, 'decrypt-report.json'), null);
  const decRoot = path.join(paths.PRIVATE, 'decrypted');
  let decFiles = 0, decBytes = 0;
  const walk = (d) => {
    let ents = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    for (const e of ents) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else { decFiles++; decBytes += fs.statSync(p).size; }
    }
  };
  walk(decRoot);
  return {
    phase: st.phase || 'idle',
    containerCloned: fs.existsSync(MARKER),
    backupExists: fs.existsSync(BACKUP),
    cloneApp: fs.existsSync(CLONE_APP),
    keys: keys ? { account: keys.account, dbs: Object.keys(keys.dbs).length, rounds: keys.rounds, master: !!keys.master } : null,
    decrypted: { files: decFiles, bytes: decBytes, at: rep && rep.at },
    wechatRunning: wechatPids().length > 0,
    state: st,
  };
}

/* ----------------------------------- CLI ---------------------------------- */
module.exports = { doctor, prepare, runCapture, verify, decrypt, restore, status, entitlementsPlist, sealEscapeLinks };

/** 非 macOS 上给出明确边界，而不是抛一堆找不到路径的错 */
function requireMacos(action) {
  if (process.platform === 'darwin') return;
  const e = new Error(
    (action || '密钥捕获与解密') + ' 只支持 macOS：依赖 lldb 附加与微信 macOS 容器。' +
    '当前平台 ' + process.platform + '。Windows / Linux 上可用控制台、MCP / CLI 与已有数据的分析；' +
    '要导入数据，把 macOS 上产出的 ~/.wechat-personal/private/decrypted 拷到本机同路径后跑 node core/build.js。');
  e.fatal = true;
  throw e;
}

if (require.main === module) {
  const cmd = process.argv[2] || 'status';
  const has = (f) => process.argv.includes('--' + f);
  const val = (f, d) => { const i = process.argv.indexOf('--' + f); return i > 0 ? process.argv[i + 1] : d; };
  try {
    if (cmd === 'doctor') log(JSON.stringify(Object.assign({ platform: process.platform, supported: process.platform === 'darwin' }, process.platform === 'darwin' ? doctor() : { note: '密钥捕获与解密只支持 macOS；其余功能可用' }), null, 2));
    else if (cmd === 'prepare') { requireMacos('容器克隆与重签'); log(JSON.stringify(prepare(), null, 2)); }
    else if (cmd === 'capture') { requireMacos('lldb 密钥捕获'); log(JSON.stringify({ candidates: runCapture(Number(val('seconds', 180))).candidates }, null, 2)); }
    else if (cmd === 'verify') { requireMacos('密钥校验'); log(JSON.stringify(verify(), null, 2)); }
    else if (cmd === 'decrypt') { requireMacos('解密编排'); const r = decrypt({ only: val('only') }); log(JSON.stringify({ decrypted: r.decrypted.length, skipped: r.skipped, failed: r.failed, bytes: human(r.totalBytes) }, null, 2)); }
    else if (cmd === 'restore') { requireMacos('容器回滚'); log(JSON.stringify(restore({ relaunch: has('relaunch') }), null, 2)); }
    else log(JSON.stringify(status(), null, 2));
  } catch (e) {
    console.error(JSON.stringify({ error: e.message }, null, 2));
    if (!e.fatal) console.error(e.stack);
    process.exitCode = 1;
  }
}
