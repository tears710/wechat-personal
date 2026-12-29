'use strict';
/*
 * 微信 Linux 容器的 UI 自动化原语（xdotool/scrot/xclip，容器内执行）。
 * 与 Mac 后端同接口；OCR/行匹配/会话校验等共享逻辑留在 uiauto.js。
 * 容器有独立 X display：无焦点竞争，ensureFront 恒真。
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const paths = require('../wxkey/paths');

const CONTAINER = () => process.env.WX_CONTAINER_NAME;
const DISPLAY = process.env.WX_DISPLAY || ':0';
const SHOT_DIR = path.join(paths.DATA, 'shots');
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function dex(cmd, opts = {}) {
  const r = spawnSync('docker', ['exec', ...(opts.stdin ? ['-i'] : []), CONTAINER(), 'sh', '-c', `export DISPLAY=${DISPLAY}; ${cmd}`], {
    encoding: opts.binary ? null : 'utf8', input: opts.stdin, timeout: opts.timeout || 30000,
  });
  if (r.status !== 0) throw new Error('容器命令失败：' + ((r.stderr || '').toString().trim() || cmd).slice(0, 200));
  return r.stdout;
}

let WID = null, WID_FOR = null;
function wid() {
  if (WID && WID_FOR === CONTAINER()) return WID;
  const out = dex(`xdotool search --name '微信' | head -1`).trim();
  if (!out) throw new Error('容器里找不到微信窗口');
  WID = out; WID_FOR = CONTAINER();
  return WID;
}

function wechatWindow() {
  const out = dex(`xdotool getwindowgeometry --shell ${wid()}`);
  const g = {};
  for (const line of out.split('\n')) {
    const [k, v] = line.split('=');
    if (k && v) g[k.trim()] = Number(v);
  }
  return { x: g.X || 0, y: g.Y || 0, w: g.WIDTH || 1920, h: g.HEIGHT || 1080 };
}

function screenBounds() { return { w: 1920, h: 1080 }; }

function pruneShots(keep = 200) {
  let files = [];
  try { files = fs.readdirSync(SHOT_DIR).filter(f => f.endsWith('.png')).sort(); } catch (e) { return; }
  for (const f of files.slice(0, Math.max(0, files.length - keep))) {
    try { fs.unlinkSync(path.join(SHOT_DIR, f)); } catch (e) {}
  }
}

function capture(tag, rect) {
  paths.ensureDir(SHOT_DIR);
  const file = path.join(SHOT_DIR, `${Date.now()}-${tag || 'shot'}.png`);
  const area = rect ? `-a ${Math.round(rect.x)},${Math.round(rect.y)},${Math.round(rect.w)},${Math.round(rect.h)}` : '';
  dex(`scrot ${area} -o /tmp/wxl-shot.png`);
  const cp = spawnSync('docker', ['cp', CONTAINER() + ':/tmp/wxl-shot.png', file], { timeout: 30000 });
  if (cp.status !== 0) throw new Error('截图取回失败');
  pruneShots();
  const buf = fs.readFileSync(file);
  const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
  return { file, w, h, ox: rect ? rect.x : 0, oy: rect ? rect.y : 0, scale: 1 };
}

function click(x, y) {
  // 容器 X 上有 composite overlay 窗口挡在指针下：裸 click 会落在 overlay 上，
  // 必须 --window 直投微信窗口（实测裸 click 对 UI 完全无效）。
  dex(`xdotool mousemove --sync ${Math.round(x)} ${Math.round(y)} click --window $(xdotool search --name 微信 | head -1) 1`);
  sleep(120);
}

/** 滚轮下翻 n 格（会话列表翻页） */
function wheel(n) {
  dex(`xdotool click --window $(xdotool search --name 微信 | head -1) --repeat ${n} --delay 80 5`);
}

const KEYCODE = { 53: 'Escape', 36: 'Return', 51: 'BackSpace', 48: 'Tab' };
function keyCode(code) {
  const k = KEYCODE[code];
  if (!k) throw new Error('容器后端未映射的 keycode：' + code);
  dex(`xdotool key --clearmodifiers ${k}`);
}

function press(key, modifiers) {
  const mods = (modifiers || []).map(m => ({ command: 'ctrl', control: 'ctrl', shift: 'shift', option: 'alt' }[m] || m));
  dex(`xdotool key --clearmodifiers ${[...mods, key].join('+')}`);
}

function setClipboard(text) {
  dex('xclip -selection clipboard -i', { stdin: String(text) });
}
function getClipboard() {
  return dex('xclip -selection clipboard -o 2>/dev/null || true');
}

function frontmost() { return 'WeChat'; }
function ensureFront() {
  dex(`xdotool windowactivate --sync ${wid()} windowfocus --sync ${wid()}`);
  return true;
}
function activateWeChat() {
  ensureFront();
  sleep(300);
}

function searchFor(name) {
  activateWeChat();
  dismissLogout();
  const win = wechatWindow();
  // Linux 版 Ctrl+F 是退出登录快捷键（实测），搜索只能点搜索框
  click(win.x + 160, win.y + 57);
  sleep(400);
  setClipboard(name);
  dex('xdotool key --clearmodifiers ctrl+a');
  dex('xdotool key --clearmodifiers BackSpace');
  sleep(150);
  dex('xdotool key --clearmodifiers ctrl+v');
  sleep(950);
}

function typeDraft(text) {
  ensureFront();
  dismissLogout();
  setClipboard(text);
  dex('xdotool key --clearmodifiers ctrl+v');
  sleep(400);
}

const OCR_BIN = path.join(paths.PROJECT, 'tools', 'ocr');
/** 安全网：Linux 微信的退出登录确认框若挂着，任何回车都可能点「确定」。OCR 见到就点「取消」 */
function dismissLogout() {
  const shot = capture('guard');
  let rows = [];
  try {
    rows = JSON.parse(require('child_process').execFileSync(OCR_BIN, [shot.file], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }));
  } catch (e) { return false; }
  if (!rows.some(r => /退出登录/.test(r.text))) return false;
  const cancel = rows.find(r => r.text.trim() === '取消');
  if (!cancel) return false;
  click(cancel.x + cancel.w / 2, cancel.y + cancel.h / 2);
  sleep(500);
  return true;
}

module.exports = {
  wechatWindow, screenBounds, capture, click, wheel, keyCode, press,
  setClipboard, getClipboard, frontmost, ensureFront, activateWeChat, searchFor, typeDraft, dismissLogout,
};