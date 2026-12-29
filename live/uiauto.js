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

// 容器账号实例（WX_CONTAINER=1）走 Linux 容器原语；OCR/行匹配/会话校验共享
const CT = () => process.env.WX_CONTAINER === '1' ? require('./uiauto-container') : null;

/** ComputerUse 走 macOS 的 screencapture / Vision / CGEvent，或 Linux 容器 xdotool；其他平台直接说清楚 */
function requireMacos() {
  if (CT() || process.platform === 'darwin') return;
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
  if (CT()) return CT().screenBounds();
  const s = osa('tell application "Finder" to get bounds of window of desktop');
  const [x1, y1, x2, y2] = s.split(',').map(n => Number(n.trim()));
  return { w: x2 - x1, h: y2 - y1 };
}

function wechatWindow() {
  if (CT()) return CT().wechatWindow();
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
  if (CT()) return CT().capture(tag, rect);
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

  // Linux 版群头像会被 OCR 成中文前缀（如「甜器」）；已在「群聊/联系人」分区内的行放宽前缀限制，
  // 分区上下文本身已消歧；分区外的行仍守严格规则防误配
  const looseMatch = (text, name) => {
    const t = squash(text), n = squash(name);
    return !!n && (t === n || (t.endsWith(n) && t.length - n.length <= 4));
  };
  const candidates = rows.filter(r =>
    (rowMatches(r.text, name) || (kindAt(r.y) === 'target' && looseMatch(r.text, name)))
    && inWindow(r) && (!win || r.y > win.y + 45));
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
  if (CT()) return CT().click(x, y);
  ensureFront();
  ensureBuilt(CLICK_BIN, 'click');
  const r = spawnSync(CLICK_BIN, [String(Math.round(x)), String(Math.round(y))], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('点击失败：' + (r.stderr || ''));
  sleep(120);
}

function press(key, modifiers) {
  if (CT()) return CT().press(key, modifiers);
  ensureFront();
  const mod = modifiers ? ` using {${modifiers.map(m => m + ' down').join(', ')}}` : '';
  osa(`tell application "System Events" to keystroke "${key}"${mod}`);
}

function keyCode(code) {
  if (CT()) return CT().keyCode(code);
  ensureFront();
  osa(`tell application "System Events" to key code ${code}`);
}

function setClipboard(text) {
  if (CT()) return CT().setClipboard(text);
  const p = spawnSync('pbcopy', { input: text });
  if (p.status !== 0) throw new Error('pbcopy 失败');
}
function getClipboard() {
  if (CT()) return CT().getClipboard();
  return spawnSync('pbpaste', { encoding: 'utf8' }).stdout || '';
}

function frontmost() {
  if (CT()) return CT().frontmost();
  return osa('tell application "System Events" to get name of first application process whose frontmost is true');
}

/** 按键必须发给微信：先确认它在最前，抢不回来就报错而不是乱发 */
function ensureFront(tries = 6) {
  if (CT()) return CT().ensureFront();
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
  if (CT()) return CT().activateWeChat();
  osa('tell application "WeChat" to activate');
  try { osa('tell application "System Events" to tell process "WeChat" to perform action "AXRaise" of window "微信"'); } catch (e) {}
  sleep(400);
  ensureFront();
}

/** 打开搜索并输入会话名（不回车，避免误触网页搜索） */
function searchFor(name) {
  if (CT()) return CT().searchFor(name);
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

/** 备选搜索词按 username 直取（重名时按显示名反查会拿错人）：alias/nick */
function altNames(username) {
  try {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(path.join(paths.DATA, 'wechat.sqlite'), { readOnly: true });
    try {
      const r = db.prepare('SELECT alias, nick FROM contact WHERE username = ?').get(username);
      if (!r) return [];
      return [r.alias, r.nick].filter(Boolean);
    } finally { db.close(); }
  } catch (e) { return []; }
}

function chatMeta(username) {
  try {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(path.join(paths.DATA, 'wechat.sqlite'), { readOnly: true });
    try {
      const c = db.prepare('SELECT name, members, is_group FROM chat WHERE username = ?').get(username);
      if (!c) return null;
      const ct = db.prepare('SELECT nick, alias FROM contact WHERE username = ?').get(username) || {};
      // 客户端标题可能显示备注/昵称/微信号任一（Linux 实测显示昵称），校验集取并集
      c.names = [c.name, ct.nick, ct.alias].filter(Boolean);
      return c;
    } finally { db.close(); }
  } catch (e) { return null; }
}

/** 标题里的成员数：群重名时靠它消歧（store.members 对照） */
function titleMembers(rows, win, band) {
  const t = rows.find(r => r.y >= win.y - 2 && r.y <= win.y + band && r.x > win.x + 250 && r.x < win.x + 700);
  if (!t) return null;
  const m = t.text.match(/[(（](\d+)[)）]/);
  return { text: t.text, n: m ? Number(m[1]) : null };
}

/** 搜索后本地分区异步出现：轮询截图直到谓词命中（最多 ~3s），返回最后一次 rows */
function searchRows(q, pred) {
  searchFor(q);
  const win = wechatWindow();
  let shot = capture('search', win);
  let rows = rowsOf(shot);
  for (let i = 0; i < 5 && !pred(rows); i++) {
    sleep(550);
    shot = capture('search-wait', win);
    rows = rowsOf(shot);
  }
  return { win, shot, rows };
}

/** 内容指纹校验：会话区 OCR 命中该 username 近期消息文本 → 身份确认（短名/重名时标题 OCR 不可靠） */
function contentMatches(username, rows, win) {
  try {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(path.join(paths.DATA, 'wechat.sqlite'), { readOnly: true });
    let probes = [];
    try {
      probes = db.prepare("SELECT text FROM msg WHERE chat = ? AND kind IN ('text','quote') AND text != '' ORDER BY ts DESC LIMIT 5").all(username)
        .map(r => Array.from(r.text.replace(/\s+/g, '')).slice(0, 12).join('')).filter(p => p.length >= 6);
    } finally { db.close(); }
    if (!probes.length) return false;
    const body = rows.filter(r => r.y > win.y + 80 && r.x > win.x + 280).map(r => r.text.replace(/\s+/g, '')).join('');
    return probes.some(p => body.includes(p));
  } catch (e) { return false; }
}

/** 会话列表内容指纹定位：列表行副标题=最后一条消息，与 store 近期消息匹配后点击。
    不依赖搜索索引/alias/群名，重名免疫。逐屏下翻直到命中或翻完。 */
function openBySessionList(username) {
  const meta = chatMeta(username);
  let probes = [];
  try {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(path.join(paths.DATA, 'wechat.sqlite'), { readOnly: true });
    try {
      probes = db.prepare("SELECT text FROM msg WHERE chat = ? AND kind IN ('text','quote') AND text != '' ORDER BY ts DESC LIMIT 3").all(username)
        .map(r => Array.from(r.text.replace(/\s+/g, '')).slice(0, 12).join('')).filter(p => p.length >= 6);
    } finally { db.close(); }
  } catch (e) {}
  if (!probes.length) return { ok: false, reason: 'no_probe' };
  if (process.env.WX_DEBUG) console.error('[list] probes', JSON.stringify(probes), 'data', paths.DATA);
  const win = wechatWindow();
  keyCode(53); sleep(200);
  let prevSig = '';
  for (let page = 0; page < 30; page++) {
    const shot = capture('list', win);
    const rows = rowsOf(shot).filter(r => r.x < win.x + 300 && r.y > win.y + 60);
    const sig = rows.map(r => r.text).join('|');
    if (process.env.WX_DEBUG) console.error('[list]', page, rows.slice(0, 6).map(r => r.text).join(' | '));
    for (const r of rows) {
      const t = r.text.replace(/\s+/g, '');
      if (probes.some(p => t.includes(p))) {
        if (process.env.WX_DEBUG) console.error('[list] hit', r.text, r.y);
        click(win.x + 160, r.y - 8);
        sleep(900);
        const shot2 = capture('opened-list', win);
        const rows2 = rowsOf(shot2);
        if (contentMatches(username, rows2, win)) return { ok: true, section: 'list', shot: shot.file, verifyShot: shot2.file };
        const tm = titleMembers(rows2, win, 60);
        const stripped = tm ? tm.text.replace(/[（(]\d+[)）]\s*$/, '') : '';
        if (tm && (meta ? meta.names : []).some(n => rowMatches(stripped, n))) return { ok: true, section: 'list', shot: shot.file, verifyShot: shot2.file };
      }
    }
    if (sig === prevSig) break;
    prevSig = sig;
    click(win.x + 160, win.y + 500);
    if (CT()) CT().wheel(3);
    else keyCode(121); // PageDown
    sleep(500);
  }
  return { ok: false, reason: 'row_not_found' };
}

/**
 * 容器确定性开会话：唯一键（微信号）搜索 → 分区标题锚定首行点击（不 OCR 会话名）→ 标题/成员数校验。
 * 群用群名搜索 + 成员数消歧重名；校验不过逐行下移重试，仍不过则中止（绝不盲发）。
 */
function openById(name, username) {
  const dbg = (...a) => { if (process.env.WX_DEBUG) console.error('[openById]', ...a); };
  const meta = chatMeta(username);
  dbg('meta', meta && meta.names, meta && meta.members);
  const isGroup = meta ? !!meta.is_group : /@chatroom$/.test(username);
  const alts = isGroup ? [name] : altNames(username);
  const queries = isGroup ? [name] : (alts.length ? alts : [name]);
  dbg('queries', queries);
  const band = 60;
  for (const q of queries) {
    closeSidePanel();
    const { win, shot, rows } = searchRows(q, rs => rs.some(r => /^(联系人|群聊|最常使用)$/.test(squash(r.text)) && r.y > 40));
    const header = rows.find(r => /^(联系人|群聊|最常使用)$/.test(squash(r.text)) && r.y > win.y + 40);
    dbg('q', q, 'header', header && header.y);
    if (!header) { dbg('rows', rows.filter(r => r.y < 200).map(r => r.text + '@' + Math.round(r.y)).join(' | ')); continue; }
    for (let step = 0; step < 4; step++) {
      const y = header.y + 53 + step * 54;
      click(win.x + 160, y);
      let tm = null, contentOk = false, shot2 = null, rows2 = [];
      for (let t = 0; t < 4; t++) {
        sleep(t ? 450 : 900);
        shot2 = capture('opened-id', win);
        rows2 = rowsOf(shot2);
        tm = titleMembers(rows2, win, band);
        contentOk = contentMatches(username, rows2, win);
        if (tm || contentOk) break;
      }
      const stripped = tm ? tm.text.replace(/[（(]\d+[)）]\s*$/, '') : '';
      const nameOk = tm && (meta ? meta.names : [name]).some(n => rowMatches(stripped, n));
      const membersOk = !isGroup || !meta || !meta.members || tm.n === null || tm.n === meta.members;
      dbg('step', step, 'title', tm && tm.text, 'nameOk', nameOk, 'contentOk', contentOk, 'membersOk', membersOk);
      if (contentOk || (nameOk && membersOk)) return { ok: true, section: 'id', shot: shot.file, verifyShot: shot2.file };
      if (nameOk && !membersOk) continue; // 重名群：下移一行再校验
      // 标题都不是目标：可早点下一行（首行锚定偶尔偏）
    }
    keyCode(53);
  }
  return { ok: false, reason: 'row_not_found' };
}

/** 打开会话：搜索 → OCR 定位分区内的行 → 点击 → 校验标题 */
function openChat(name, { verify = true, username } = {}) {
  if (CT() && username) {
    const byList = openBySessionList(username);
    if (byList.ok) return byList;
    const byId = openById(name, username);
    if (byId.ok || byId.reason !== 'row_not_found') return byId;
  }
  closeSidePanel();
  let { win, shot, rows } = searchRows(name, rs => !!findChatRow(rs, name, wechatWindow()));
  let hit = findChatRow(rows, name, win);
  // Linux 客户端搜索不索引备注：显示名搜不到时改用 alias/nick/wxid 重试（标题仍按显示名校验）
  if (!hit) {
    for (const alt of (username ? altNames(username) : [])) {
      const r2 = searchRows(alt, rs => !!findChatRow(rs, alt, wechatWindow()) || !!findChatRow(rs, name, wechatWindow()));
      win = r2.win; shot = r2.shot; rows = r2.rows;
      hit = findChatRow(rows, alt, win) || findChatRow(rows, name, win);
      if (hit) break;
    }
  }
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
  // Linux 版标题带成员数后缀「群名 (9)」，先剥掉再匹配；标题栏也比 Mac 略高
  const titleBand = CT() ? 60 : 42;
  const acceptNames = username ? ((chatMeta(username) || {}).names || [name]) : [name];
  const titleOk = rows2.some(r => acceptNames.some(n => rowMatches(r.text.replace(/[（(]\d+[)）]\s*$/, ''), n))
    && r.y >= win.y - 2 && r.y <= win.y + titleBand
    && r.x > win.x + 250 && r.x < win.x + 700)
    || (username && contentMatches(username, rows2, win));
  if (!titleOk) { keyCode(53); sleep(200); }
  return { ok: titleOk, section: hit.section, shot: shot.file, verifyShot: shot2.file, reason: titleOk ? null : 'title_mismatch' };
}

/** 在当前会话输入草稿（不发送） */
function typeDraft(text) {
  if (CT()) return CT().typeDraft(text);
  ensureFront();
  const safe = String(text).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  osa(`set the clipboard to "${safe}"`, 'tell application "System Events" to keystroke "v" using command down', 'delay 0.4');
}

/** 回车发送——只有 sender 的闸门放行后才会调用 */
function pressSend() {
  if (CT()) CT().dismissLogout();
  keyCode(36);
  sleep(500);
}

/** 打开会话并把草稿填进输入框，不发送——最后一下回车留给人 */
function openAndFill(name, text, opts) {
  requireMacos();
  const opened = openChat(name, opts);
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
