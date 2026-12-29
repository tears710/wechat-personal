'use strict';
/*
 * 定位微信 4.x 的本地存储：容器 → 账号目录 → db_storage。
 * 只做只读探测，不修改任何微信文件。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const HOME = os.homedir();
const CONTAINER = path.join(HOME, 'Library/Containers/com.tencent.xinWeChat');
const DOCS = path.join(CONTAINER, 'Data/Documents');
const MAC_FILES_ROOT = path.join(DOCS, 'xwechat_files');
const APP = '/Applications/WeChat.app';
const PROJECT = path.join(__dirname, '..');

// 活动账号指针：data-active / work-active 是符号链接，切换账号=重指链接，进程/端口不动。
// 模块加载时冻结的路径常量都带这两个前缀，每次 fs 调用经链接解析到当前账号。
const DATA = process.env.WX_DATA || path.join(PROJECT, 'data-active');
const WORK = process.env.WX_WORK || path.join(HOME, '.wechat-personal-active');
const PRIVATE = path.join(WORK, 'private');
// 全局根：不随账号切换（账号注册表、共享登录态）
const GLOBAL = process.env.WX_GLOBAL || path.join(PROJECT, 'data-global');

function linkActive(link, target) {
  try {
    const cur = fs.readlinkSync(link);
    if (cur === target) return;
    fs.unlinkSync(link);
  } catch (e) { /* 不存在或非链接 */ }
  try { fs.rmSync(link, { recursive: true, force: true }); } catch (e) {}
  fs.symlinkSync(target, link);
}
// 首次运行：活动链接不存在时才默认指向 Mac 主账号。
// 已存在的链接归 core/active.js 管（热切换/启动恢复）；任何进程加载都重指会劫持运行中服务的活动账号。
function ensureLink(link, target) {
  try { fs.lstatSync(link); } catch (e) { linkActive(link, target); }
}
if (!process.env.WX_DATA) ensureLink(DATA, path.join(PROJECT, 'data'));
if (!process.env.WX_WORK) ensureLink(WORK, path.join(HOME, '.wechat-personal'));

// FILES_ROOT 动态读 env：切换账号后 sync/media/decrypt 当次调用即跟随
function filesRoot() { return process.env.WX_FILES_ROOT || MAC_FILES_ROOT; }

function listAccounts() {
  const root = filesRoot();
  let names = [];
  try { names = fs.readdirSync(root); } catch (e) { return []; }
  const out = [];
  for (const name of names) {
    const dir = path.join(root, name);
    const db = path.join(dir, 'db_storage');
    if (!name.startsWith('wxid_')) continue;
    if (!fs.existsSync(db)) continue;
    out.push({ account: name, dir, dbStorage: db });
  }
  // 多账号时取 db_storage 最大的那个（最近使用）
  out.sort((a, b) => dirSize(b.dbStorage) - dirSize(a.dbStorage));
  return out;
}

function dirSize(p) {
  try {
    const st = fs.statSync(p);
    if (!st.isDirectory()) return st.size;
    let total = 0;
    for (const n of fs.readdirSync(p)) total += dirSize(path.join(p, n));
    return total;
  } catch (e) { return 0; }
}

function currentAccount(explicit) {
  const list = listAccounts();
  if (!list.length) throw new Error('未找到微信账号目录：' + filesRoot());
  const want = explicit || process.env.WX_ACCOUNT || '';
  if (want) {
    const hit = list.find(a => a.account === want || a.account.startsWith(want));
    if (!hit) throw new Error('账号不存在：' + want);
    return hit;
  }
  return list[0];
}

function findDbs(dbStorage) {
  const out = [];
  const walk = (dir) => {
    let names = [];
    try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const ent of names) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) { walk(p); continue; }
      if (!ent.name.endsWith('.db')) continue;
      if (ent.name.endsWith('-wal') || ent.name.endsWith('-shm')) continue;
      out.push({ group: path.basename(dir), name: ent.name, path: p });
    }
  };
  walk(dbStorage);
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

function headState(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const b = Buffer.alloc(16);
    const n = fs.readSync(fd, b, 0, 16, 0);
    if (n < 16) return 'short';
    if (b.slice(0, 15).toString('latin1') === 'SQLite format 3') return 'plain';
    return 'encrypted';
  } catch (e) {
    return 'error';
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch (e) {}
  }
}

function ensureDir(dir, mode) {
  fs.mkdirSync(dir, { recursive: true, mode: mode || 0o700 });
  try { fs.chmodSync(dir, mode || 0o700); } catch (e) {}
  return dir;
}

function readJson(file, dflt) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return dflt; }
}

function writeJsonPrivate(file, obj) {
  // 目标可能是 symlink（共享登录态）：rename 会替换链接本身，必须先解析到真实文件
  let target = file;
  try { target = fs.realpathSync(file); } catch (e) {
    try { target = path.join(fs.realpathSync(path.dirname(file)), path.basename(file)); } catch (e2) {}
  }
  ensureDir(path.dirname(target));
  const tmp = target + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, target);
}

module.exports = {
  HOME, CONTAINER, DOCS, APP, WORK, PRIVATE, PROJECT, DATA, GLOBAL,
  get FILES_ROOT() { return filesRoot(); },
  listAccounts, currentAccount, findDbs, headState, dirSize,
  ensureDir, readJson, writeJsonPrivate, linkActive,
};
