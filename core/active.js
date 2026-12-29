'use strict';
/*
 * 活动账号热切换：单进程单端口（8788）。
 * data-active / work-active 符号链接重指 + env 重设 + 内存缓存清空，不重启不起新进程。
 * 登录态（auth/sessions） symlink 到全局根，跨账号保持登录。
 * active.json 存完整描述符，进程重启后 init() 据此恢复 env 与链接。
 */
const fs = require('fs');
const path = require('path');
const paths = require('../wxkey/paths');

const ACTIVE_FILE = path.join(paths.GLOBAL, 'active.json');
const MAIN = {
  slug: 'mac', label: 'Mac 本机',
  dataOut: path.join(paths.PROJECT, 'data'),
  workDir: path.join(paths.HOME, '.wechat-personal'),
  filesRoot: null, wxid: null, container: null,
};

function ensureSymlink(link, target) {
  try {
    if (fs.readlinkSync(link) === target) return;
    fs.unlinkSync(link);
  } catch (e) {}
  try { fs.rmSync(link, { recursive: true, force: true }); } catch (e) {}
  paths.ensureDir(path.dirname(link));
  fs.symlinkSync(target, link);
}

/** 登录态全局共享：主账号的真实文件搬进全局根，各账号数据目录里放 symlink */
function sharedAuth() {
  paths.ensureDir(paths.GLOBAL);
  for (const name of ['auth.json', 'sessions.json']) {
    const g = path.join(paths.GLOBAL, name);
    const mainFile = path.join(MAIN.dataOut, name);
    if (!fs.existsSync(g)) {
      if (fs.existsSync(mainFile) && !fs.lstatSync(mainFile).isSymbolicLink()) fs.renameSync(mainFile, g);
      else paths.writeJsonPrivate(g, {});
    }
  }
  linkAccountAuth(MAIN.dataOut);
}

function linkAccountAuth(dataOut) {
  for (const name of ['auth.json', 'sessions.json']) {
    const link = path.join(dataOut, name);
    const g = path.join(paths.GLOBAL, name);
    // 历史 bug 可能把链接写成了真实文件：会话按键并回全局根，避免丢登录态
    try {
      if (fs.existsSync(link) && !fs.lstatSync(link).isSymbolicLink() && name === 'sessions.json') {
        const real = paths.readJson(link, {});
        const glob = paths.readJson(g, {});
        paths.writeJsonPrivate(g, Object.assign({}, glob, real));
      }
    } catch (e) {}
    ensureSymlink(link, g);
  }
}

function applyEnv(d) {
  if (d.container) {
    process.env.WX_FILES_ROOT = d.filesRoot;
    process.env.WX_ACCOUNT = d.wxid || '';
    process.env.WX_CONTAINER = '1';
    process.env.WX_CONTAINER_NAME = d.container;
  } else {
    delete process.env.WX_FILES_ROOT;
    delete process.env.WX_ACCOUNT;
    delete process.env.WX_CONTAINER;
    delete process.env.WX_CONTAINER_NAME;
  }
  if (d.dockerHost) process.env.DOCKER_HOST = d.dockerHost;
  else delete process.env.DOCKER_HOST;
}

function flushCaches() {
  try { require('./media').flush(); } catch (e) {}
  try { require('./plugins').reload(); } catch (e) {}
}

/** 账号切换后各插件自库要跟着迁移：迁移按账号独立，切到的账号可能从没跑过新版本 */
function migratePlugins() {
  try {
    for (const p of require('./plugins').enabled()) {
      try { if (p.mod && typeof p.mod.migrate === 'function') p.mod.migrate(); } catch (e) {}
    }
  } catch (e) {}
}

function current() {
  return paths.readJson(ACTIVE_FILE, null) || MAIN;
}

function switchTo(d) {
  paths.linkActive(paths.DATA, d.dataOut);
  paths.linkActive(paths.WORK, d.workDir);
  applyEnv(d);
  sharedAuth();
  linkAccountAuth(d.dataOut);
  paths.writeJsonPrivate(ACTIVE_FILE, Object.assign({ at: new Date().toISOString() }, d));
  flushCaches();
  migratePlugins();
  return current();
}

/** 进程启动时恢复活动账号（链接在磁盘上持久，env 需重设） */
function init() {
  sharedAuth();
  const d = current();
  paths.linkActive(paths.DATA, d.dataOut);
  paths.linkActive(paths.WORK, d.workDir);
  applyEnv(d);
  linkAccountAuth(d.dataOut);
  if (!fs.existsSync(ACTIVE_FILE)) paths.writeJsonPrivate(ACTIVE_FILE, MAIN);
  migratePlugins();
  return d;
}

module.exports = { MAIN, current, switchTo, init, sharedAuth, linkAccountAuth };