'use strict';
/*
 * 微信 macOS 的 UI 自动化驱动（ComputerUse 路线）。
 *
 * 为什么不用无障碍树：微信 4.2 主窗口只暴露红绿灯按钮，聊天内容不进 AX 树。
 * 所以走「截图 → 本地 OCR（Vision）→ 文字坐标 → 点击」，全程本机、不联网。
 *
 * 安全：本模块只提供原子动作，不做任何发送决策；是否发送由 sender.js 的闸门决定。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const paths = require('../wxkey/paths');

/** ComputerUse 走 macOS 的 screencapture / Vision / CGEvent，其他平台直接说清楚 */
function requireMacos() {
  if (process.platform === 'darwin') return;
  throw new Error('自动填草稿依赖 macOS 辅助功能与 Vision OCR，当前平台 ' + process.platform + ' 不支持。回复建议仍可用，手动复制即可。');
}

const OCR_BIN = path.join(paths.PROJECT, 'tools', 'ocr');
const CLICK_BIN = path.join(paths.PROJECT, 'tools', 'click');

function ensureBuilt(bin, name) {
  requireMacos();
  if (fs.existsSync(bin)) return;
  const r = spawnSync('swiftc', ['-O', '-o', bin, bin + '.swift'], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('编译 ' + name + ' 失败（需要 Xcode Command Line Tools）：' + (r.stderr || '').slice(0, 200));
}
const SHOT_DIR = path.join(paths.DATA, 'shots');
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function osa(...lines) {
  const args = [];
  for (const l of lines) args.push('-e', l);
  const r = spawnSync('osascript', args, { encoding: 'utf8', timeout: 30000 });
  if (r.status !== 0) throw new Error('osascript: ' + (r.stderr || '').trim());
  return (r.stdout || '').trim();
}

function screenBounds() {
  const s = osa('tell application "Finder" to get bounds of window of desktop');
  const [x1, y1, x2, y2] = s.split(',').map(n => Number(n.trim()));
  return { w: x2 - x1, h: y2 - y1 };
}

function wechatWindow() {
  const s = osa('tell application "System Events" to tell process "WeChat" to get {position, size} of window "微信"');
  const [x, y, w, h] = s.split(',').map(n => Number(n.trim()));
  return { x, y, w, h };
}

/** 只截微信窗口区域：全屏截图会把别的应用（包括本工作台）拍进来，污染校验 */
/** 截图只留最近 200 张，避免磁盘无限长 */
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
  const args = ['-x', '-o'];
  if (rect) args.push('-R', `${Math.round(rect.x)},${Math.round(rect.y)},${Math.round(rect.w)},${Math.round(rect.h)}`);
  args.push(file);
  execFileSync('screencapture', args);
  pruneShots();
  const buf = fs.readFileSync(file);
  const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
  return { file, w, h, ox: rect ? rect.x : 0, oy: rect ? rect.y : 0, scale: rect ? w / rect.w : 1 };
}

/** OCR 结果换算回屏幕坐标 */
function rowsOf(shot) {
  return ocr(shot.file).map(r => Object.assign({}, r, { x: r.x + shot.ox, y: r.y + shot.oy }));
}

function ocr(file) {
  ensureBuilt(OCR_BIN, 'ocr');
  const out = execFileSync(OCR_BIN, [file], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  return JSON.parse(out);
}

/** OCR 会把图标识别成前缀字符，去掉行首非文字符号 */
function norm(s) {
  return String(s || '').replace(/^[\s\p{P}\p{S}]+/u, '').replace(/\s+/g, ' ').trim();
}

const SECTION_KIND = [
  { re: /搜索网络结果|搜案网络结果|网络结果/, kind: 'web' },
  { re: /聊天记录/, kind: 'history' },
  { re: /联系人|群聊|功能|最常使用/, kind: 'target' },
];

const squash = (s) => norm(s).replace(/\s+/g, '');

/** OCR 会把行首图标识别成 Q/口/• 之类；允许 ≤3 个非中文前缀 */
function rowMatches(text, name) {
  const t = squash(text), n = squash(name);
  if (!n) return false;
  if (t === n) return true;
  if (!t.endsWith(n)) return false;
  const prefix = t.slice(0, t.length - n.length);
  return prefix.length <= 3 && !/[\u4e00-\u9fff]/.test(prefix);
}

/**
 * 在搜索结果里定位目标会话行。
 * 分区顺序会变（功能有时在最上、有时在网络结果之后），所以按「最近的上文分区标题」判定，
 * 而不是按位置先后。标题 OCR 偶尔漏识别时，退回字号最大的同名行。
 */
function findChatRow(rows, name, win) {
  const headers = [];
  for (const r of rows) {
    const t = squash(r.text);
    if (t.length > 8) continue;
    for (const s of SECTION_KIND) {
      if (s.re.test(t)) { headers.push({ y: r.y, kind: s.kind }); break; }
    }
  }
  headers.sort((a, b) => a.y - b.y);
  const kindAt = (y) => {
    const above = headers.filter(h => h.y < y).pop();
    return above ? above.kind : null;
  };
  const inWindow = (r) => !win || (r.x >= win.x - 4 && r.x + r.w <= win.x + win.w + 4 && r.y >= win.y - 4 && r.y <= win.y + win.h + 4);

  const candidates = rows.filter(r => rowMatches(r.text, name) && inWindow(r) && (!win || r.y > win.y + 45));
  if (!candidates.length) return null;

  const good = candidates.filter(r => kindAt(r.y) !== 'web' && kindAt(r.y) !== 'history');
  const pool = good.length ? good : candidates.filter(r => kindAt(r.y) == null);
  if (!pool.length) return null;

  const targeted = pool.filter(r => kindAt(r.y) === 'target');
  const chosen = (targeted.length ? targeted : pool).sort((a, b) => b.h - a.h)[0];
  if (chosen.h < 15) return null;
  return { row: chosen, section: kindAt(chosen.y) || 'unknown' };
}

function click(x, y) {
  ensureFront();
  ensureBuilt(CLICK_BIN, 'click');
  const r = spawnSync(CLICK_BIN, [String(Math.round(x)), String(Math.round(y))], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('点击失败：' + (r.stderr || ''));
  sleep(120);
}

function press(key, modifiers) {
  ensureFront();
  const mod = modifiers ? ` using {${modifiers.map(m => m + ' down').join(', ')}}` : '';
  osa(`tell application "System Events" to keystroke "${key}"${mod}`);
}

function keyCode(code) {
  ensureFront();
  osa(`tell application "System Events" to key code ${code}`);
}

function setClipboard(text) {
  const p = spawnSync('pbcopy', { input: text });
  if (p.status !== 0) throw new Error('pbcopy 失败');
}
function getClipboard() {
  return spawnSync('pbpaste', { encoding: 'utf8' }).stdout || '';
}

function frontmost() {
  return osa('tell application "System Events" to get name of first application process whose frontmost is true');
}

/** 按键必须发给微信：先确认它在最前，抢不回来就报错而不是乱发 */
function ensureFront(tries = 6) {
  requireMacos();
  for (let i = 0; i < tries; i++) {
    if (frontmost() === 'WeChat') return true;
    osa('tell application "WeChat" to activate');
    try { osa('tell application "System Events" to set frontmost of process "WeChat" to true'); } catch (e) {}
    sleep(350);
  }
  if (frontmost() === 'WeChat') return true;
  throw new Error('无法把微信切到最前（当前：' + frontmost() + '），已中止发送');
}

function activateWeChat() {
  osa('tell application "WeChat" to activate');
  try { osa('tell application "System Events" to tell process "WeChat" to perform action "AXRaise" of window "微信"'); } catch (e) {}
  sleep(400);
  ensureFront();
}

/** 打开搜索并输入会话名（不回车，避免误触网页搜索） */
function searchFor(name) {
  activateWeChat();
  // 整段放进一个 osascript 进程：跨进程发键会被焦点切换打断
  const safe = String(name).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  osa(
    'tell application "System Events" to key code 53',            // Esc：收起上一次搜索
    'delay 0.2',
    'tell application "System Events" to keystroke "f" using command down',
    'delay 0.45',
    'tell application "System Events" to keystroke "a" using command down',
    'tell application "System Events" to key code 51',            // 清空旧关键词
    'delay 0.15',
    `set the clipboard to "${safe}"`,
    'tell application "System Events" to keystroke "v" using command down',
    'delay 0.95'
  );
}

/** 关掉可能挂着的「搜一搜」侧栏，避免它挤占聊天区 */
function closeSidePanel() {
  const win = wechatWindow();
  if (win.w <= 900) return false;
  const shot = capture('panel', win);
  const rows = rowsOf(shot);
  if (!rows.some(r => /搜一搜/.test(r.text))) return false;
  click(win.x + win.w - 22, win.y + 68);
  sleep(500);
  return true;
}

/** 打开会话：搜索 → OCR 定位分区内的行 → 点击 → 校验标题 */
function openChat(name, { verify = true } = {}) {
  closeSidePanel();
  searchFor(name);
  const win = wechatWindow();
  const shot = capture('search', win);
  const rows = rowsOf(shot);
  const hit = findChatRow(rows, name, win);
  if (!hit) {
    keyCode(53); // Esc 收起搜索
    return { ok: false, reason: 'row_not_found', shot: shot.file, candidates: rows.filter(r => norm(r.text).includes(norm(name))).map(r => norm(r.text)).slice(0, 8) };
  }
  const scale = shot.scale || 1;
  click((hit.row.x + hit.row.w / 2 - shot.ox) / scale + shot.ox,
        (hit.row.y + hit.row.h / 2 - shot.oy) / scale + shot.oy);
  sleep(900);
  if (!verify) return { ok: true, section: hit.section, shot: shot.file };

  const shot2 = capture('opened', win);
  const rows2 = rowsOf(shot2);
  // 会话标题只认「聊天区顶部窄条」：左侧是会话列表，右侧可能挂着搜一搜面板，都不算
  const titleOk = rows2.some(r => rowMatches(r.text, name)
    && r.y >= win.y - 2 && r.y <= win.y + 42
    && r.x > win.x + 250 && r.x < win.x + 700);
  if (!titleOk) { keyCode(53); sleep(200); }
  return { ok: titleOk, section: hit.section, shot: shot.file, verifyShot: shot2.file, reason: titleOk ? null : 'title_mismatch' };
}

/** 在当前会话输入草稿（不发送） */
function typeDraft(text) {
  ensureFront();
  const safe = String(text).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  osa(`set the clipboard to "${safe}"`, 'tell application "System Events" to keystroke "v" using command down', 'delay 0.4');
}

/** 回车发送——只有 sender 的闸门放行后才会调用 */
function pressSend() {
  keyCode(36);
  sleep(500);
}

/** 打开会话并把草稿填进输入框，不发送——最后一下回车留给人 */
function openAndFill(name, text) {
  requireMacos();
  const opened = openChat(name);
  if (!opened.ok) return { ok: false, reason: opened.reason || 'open_failed', shot: opened.verifyShot || opened.shot };
  typeDraft(text);
  const shot = capture('filled', wechatWindow());
  const rows = rowsOf(shot);
  const probe = Array.from(String(text).replace(/\s+/g, '')).slice(0, 10).join('');
  const filled = rows.some(r => r.text.replace(/\s+/g, '').includes(probe));
  return { ok: filled, reason: filled ? null : 'fill_unverified', shot: shot.file };
}

function cancelSearch() { keyCode(53); sleep(200); }

module.exports = {
  osa, capture, ocr, rowsOf, norm, rowMatches, findChatRow, click, press, keyCode,
  setClipboard, getClipboard, activateWeChat, searchFor, openChat, typeDraft, pressSend, cancelSearch,
  screenBounds, wechatWindow, frontmost, ensureFront, closeSidePanel, openAndFill, SHOT_DIR,
};
