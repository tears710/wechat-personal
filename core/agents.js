'use strict';
/*
 * 智能体后端。没有配置自定义模型渠道时，AI 能力（会话总结 / 回复草稿 / 人设进化）
 * 走本机已登录的编码智能体 CLI —— 它们各自带账号与额度，不需要本项目再存一份密钥。
 *
 * 约定与业界一致：无头一次性调用（prompt 进、文本出），显式超时，不落地会话状态。
 * 每个后端只声明「怎么调」和「怎么取文本」，检测靠 PATH，不猜安装路径。
 */
const { spawn } = require('child_process');
const path = require('path');
const paths = require('../wxkey/paths');

const FILE = path.join(paths.DATA, 'agents.json');

/* 每种的无头调用形态都取自各自 --help，不是猜的：
 *   qodercli / qoderclicn : -p/--print，--output-format text，CN 版加 --strict-mcp-config 避开全局 MCP 卡死
 *   codex                 : codex exec "<prompt>" --skip-git-repo-check，沙箱只读
 *   claude                : claude -p "<prompt>" --output-format text
 *   pi                    : pi -p "<prompt>"
 *   opencode              : opencode run "<prompt>"
 *   deepseek-harness / workbuddy : 同 -p 约定，装了才用
 */
const BACKENDS = [
  {
    id: 'qodercli', name: 'Qoder CLI', bins: ['qodercli'], kind: 'qoder',
    note: '国际版，默认后端', args: (p, m) => ['-p', '--output-format', 'text', ...(m ? ['-m', m] : []), p],
  },
  {
    id: 'qoderclicn', name: 'Qoder CLI CN', bins: ['qoderclicn'], kind: 'qoder',
    note: 'CN 版，无头调用要隔离全局 MCP', args: (p, m) => ['-p', '--strict-mcp-config', '--output-format', 'text', ...(m ? ['-m', m] : []), p],
  },
  {
    id: 'codex', name: 'Codex CLI', bins: ['codex'], kind: 'codex',
    note: 'codex exec，只读沙箱', args: (p, m) => ['exec', '--skip-git-repo-check', '--sandbox', 'read-only', ...(m ? ['-m', m] : []), p],
  },
  {
    id: 'claude', name: 'Claude Code', bins: ['claude'], kind: 'claude',
    note: 'claude -p', args: (p, m) => ['-p', '--output-format', 'text', ...(m ? ['--model', m] : []), p],
  },
  {
    id: 'pi', name: 'Pi Coding Agent', bins: ['pi'], kind: 'pi',
    note: 'pi -p', args: (p, m) => ['-p', ...(m ? ['--model', m] : []), p],
  },
  {
    id: 'opencode', name: 'OpenCode', bins: ['opencode'], kind: 'opencode',
    note: 'opencode run', args: (p, m) => ['run', ...(m ? ['--model', m] : []), p],
  },
  {
    id: 'deepseek-harness', name: 'DeepSeek Harness', bins: ['deepseek-harness', 'dsharness'], kind: 'print',
    note: '-p 无头', args: (p, m) => ['-p', ...(m ? ['--model', m] : []), p],
  },
  {
    id: 'workbuddy', name: 'WorkBuddy', bins: ['workbuddy', 'wb'], kind: 'print',
    note: '-p 无头', args: (p, m) => ['-p', ...(m ? ['--model', m] : []), p],
  },
  {
    id: 'gemini', name: 'Gemini CLI', bins: ['gemini'], kind: 'print',
    note: '-p 无头', args: (p, m) => ['-p', ...(m ? ['-m', m] : []), p],
  },
];

const DEFAULTS = { enabled: true, active: 'qodercli', fallback: ['qoderclicn', 'codex', 'claude'], model: '', timeoutMs: 120000, maxChars: 12000 };

function load() { return Object.assign({}, DEFAULTS, paths.readJson(FILE, {})); }
function save(c) { paths.writeJsonPrivate(FILE, c); return c; }
function configure(patch) {
  const c = load();
  const next = Object.assign({}, c);
  for (const k of Object.keys(DEFAULTS)) if (patch && patch[k] !== undefined) next[k] = patch[k];
  if (!BACKENDS.some(b => b.id === next.active)) next.active = DEFAULTS.active;
  next.fallback = (Array.isArray(next.fallback) ? next.fallback : []).filter(id => BACKENDS.some(b => b.id === id) && id !== next.active);
  next.timeoutMs = Math.max(15000, Math.min(600000, Number(next.timeoutMs) || DEFAULTS.timeoutMs));
  return save(next);
}

const fs = require('fs');
function which(bin) {
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    const p = path.join(dir, bin);
    try { fs.accessSync(p, fs.constants.X_OK); return p; } catch (e) { /* 下一个 */ }
  }
  return '';
}

let detectCache = null;
function detect(force) {
  if (detectCache && !force) return detectCache;
  detectCache = BACKENDS.map(b => {
    const found = b.bins.map(which).find(Boolean) || '';
    return { id: b.id, name: b.name, note: b.note, installed: !!found, path: found, bin: found ? path.basename(found) : b.bins[0] };
  });
  return detectCache;
}

/** 对外只给 ~ 相对路径：绝对路径会带出本机用户名，截图和导出都不该泄露 */
function shortPath(p) {
  const home = require('os').homedir();
  return p && p.startsWith(home) ? '~' + p.slice(home.length) : p;
}

function publicView() {
  const c = load();
  const list = detect().map(b => Object.assign({}, b, { path: shortPath(b.path) }));
  return {
    config: c,
    backends: list.map(b => Object.assign({}, b, {
      active: b.id === c.active,
      inFallback: (c.fallback || []).includes(b.id),
    })),
    ready: list.some(b => b.installed && (b.id === c.active || (c.fallback || []).includes(b.id))),
  };
}

/** 把 messages 拼成单条 prompt：这些 CLI 都吃自然语言，不吃 OpenAI 消息数组 */
function toPrompt(messages) {
  const sys = messages.filter(m => m.role === 'system').map(m => m.content).join('\n');
  const rest = messages.filter(m => m.role !== 'system');
  if (rest.length === 1 && rest[0].role === 'user') return (sys ? sys + '\n\n' : '') + rest[0].content;
  const body = rest.map(m => (m.role === 'user' ? '用户：' : '助手：') + m.content).join('\n\n');
  return (sys ? sys + '\n\n' : '') + body;
}

function runOne(backend, prompt, opts) {
  return new Promise((resolve) => {
    const meta = BACKENDS.find(b => b.id === backend.id);
    const args = meta.args(prompt, opts.model || '');
    const started = Date.now();
    let out = '', err = '', done = false;
    const child = spawn(backend.bin, args, {
      cwd: paths.PROJECT,
      env: Object.assign({}, process.env, { NO_COLOR: '1', TERM: 'dumb', CI: '1' }),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const finish = (v) => { if (done) return; done = true; clearTimeout(timer); try { child.kill('SIGTERM'); } catch (e) {} resolve(v); };
    const timer = setTimeout(() => finish({ ok: false, error: '超时 ' + Math.round(opts.timeoutMs / 1000) + 's', ms: Date.now() - started }), opts.timeoutMs);
    child.stdout.on('data', (d) => { out += d; if (out.length > 400000) finish({ ok: false, error: '输出过长', ms: Date.now() - started }); });
    child.stderr.on('data', (d) => { err += d; if (err.length > 20000) err = err.slice(-20000); });
    child.on('error', (e) => finish({ ok: false, error: e.message, ms: Date.now() - started }));
    child.on('close', (code) => {
      const text = clean(out, meta.kind);
      if (code !== 0 && !text) return finish({ ok: false, error: ('退出码 ' + code + ' ' + (err || '')).trim().slice(0, 300), ms: Date.now() - started });
      if (!text) return finish({ ok: false, error: '没有输出' + (err ? '：' + err.slice(-200) : ''), ms: Date.now() - started });
      finish({ ok: true, text, ms: Date.now() - started });
    });
  });
}

/** 各 CLI 会在正文外带横幅/进度行，按已知形态剥掉，不猜内容 */
function clean(raw, kind) {
  let s = String(raw || '').replace(/\r/g, '').replace(/\u001b\[[0-9;]*[A-Za-z]/g, '');
  const lines = s.split('\n');
  const drop = /^(?:[·•]\s*)?(?:Thinking|Working|Esc to|Tip:|╭|╰|│|>|⏺|✔|✓|─|Tokens:|Model:|Session:|cwd:|provider:|approval:|sandbox:|reasoning|OpenAI Codex|Claude Code|Qoder CLI)/;
  const kept = lines.filter(l => !drop.test(l.trim()));
  s = kept.join('\n').trim();
  if (kind === 'codex') {
    // codex exec 会在末尾回显一次 tokens 用量
    s = s.replace(/\n?tokens used[:：][\s\S]*$/i, '').trim();
  }
  return s;
}

function candidates() {
  const c = load();
  if (!c.enabled) return [];
  const list = detect();
  const ids = [c.active, ...(c.fallback || [])];
  return ids.map(id => list.find(b => b.id === id)).filter(b => b && b.installed);
}

/** 与 models.chat 同签名，便于上层无感替换 */
async function chat(messages, opts = {}) {
  const c = load();
  const chain = candidates();
  if (!chain.length) throw new Error('没有可用的智能体后端（设置 → 自定义模型 → AI 执行后端）');
  const prompt = toPrompt(messages).slice(0, c.maxChars);
  const errors = [];
  for (const b of chain) {
    const r = await runOne(b, prompt, { model: opts.model || c.model, timeoutMs: opts.timeoutMs || c.timeoutMs });
    if (r.ok) return { text: r.text, model: opts.model || c.model || '(后端默认)', provider: 'agent:' + b.id, protocol: 'agent-cli', backend: b.id, ms: r.ms, usage: null };
    errors.push(b.id + ': ' + r.error);
  }
  throw new Error(errors.join(' | '));
}

async function test(id) {
  const list = detect(true);
  const b = list.find(x => x.id === (id || load().active));
  if (!b) throw new Error('没有这个后端');
  if (!b.installed) return { ok: false, error: '未安装（PATH 里找不到 ' + b.bin + '）' };
  const started = Date.now();
  const r = await runOne(b, '只回复两个字：可用', { model: load().model, timeoutMs: 60000 });
  return r.ok ? { ok: true, ms: Date.now() - started, sample: r.text.slice(0, 40), backend: b.id }
    : { ok: false, ms: Date.now() - started, error: r.error, backend: b.id };
}

module.exports = { FILE, BACKENDS, DEFAULTS, load, configure, detect, publicView, chat, test, candidates, toPrompt };