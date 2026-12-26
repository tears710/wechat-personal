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
const FILES_ROOT = path.join(DOCS, 'xwechat_files');
const APP = '/Applications/WeChat.app';

const WORK = process.env.WX_WORK || path.join(HOME, '.wechat-personal');  // 密钥/候选/克隆等工作区，0700
const PRIVATE = path.join(WORK, 'private');        // 解密库落点，0700/0600
const PROJECT = path.join(__dirname, '..');
const DATA = process.env.WX_DATA || path.join(PROJECT, 'data');           // 派生快照，0600

function listAccounts() {
  let names = [];
  try { names = fs.readdirSync(FILES_ROOT); } catch (e) { return []; }
  const out = [];
  for (const name of names) {
    const dir = path.join(FILES_ROOT, name);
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
  if (!list.length) throw new Error('未找到微信账号目录：' + FILES_ROOT);
  if (explicit) {
    const hit = list.find(a => a.account === explicit || a.account.startsWith(explicit));
    if (!hit) throw new Error('账号不存在：' + explicit);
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
  ensureDir(path.dirname(file));
  const tmp = file + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

module.exports = {
  HOME, CONTAINER, DOCS, FILES_ROOT, APP, WORK, PRIVATE, PROJECT, DATA,
  listAccounts, currentAccount, findDbs, headState, dirSize,
  ensureDir, readJson, writeJsonPrivate,
};
