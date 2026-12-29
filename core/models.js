'use strict';
/*
 * 自定义模型接入。对齐业界成熟约定（LiteLLM model_list / Cline·Cherry Studio 的 OpenAI-Compatible /
 * deepseek-harness 的 custom provider）：
 *   · Provider ID 永久：路由、会话、凭据引用都引用它，改名只改 displayName
 *   · 一个 Provider 只说一种协议；同一网关说两种协议就建两个 Provider
 *   · Base URL 自带版本前缀（/v1、/v1beta）
 *   · 凭据用引用：keychain（默认）/ env:NAME / inline，接口永不回传明文
 *   · 模型目录可从 /models 发现；按用途路由（summary/draft/persona）+ 回退链
 */
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const paths = require('../wxkey/paths');
const providers = require('./providers');
const agents = require('./agents');

const FILE = path.join(paths.DATA, 'models.json');
const KEYCHAIN_SERVICE = 'wechat-personal';

const PROTOCOLS = [
  { id: 'openai-completions', name: 'OpenAI Chat Completions', path: '/chat/completions', discover: '/models' },
  { id: 'openai-responses', name: 'OpenAI Responses', path: '/responses', discover: '/models' },
  { id: 'anthropic-messages', name: 'Anthropic Messages', path: '/messages', discover: '/models' },
  { id: 'ollama', name: 'Ollama 原生', path: '/api/chat', discover: '/api/tags' },
];
const PURPOSES = ['default', 'summary', 'draft', 'persona'];

function load() {
  const raw = paths.readJson(FILE, null) || {};
  if (raw.version === 2) return raw;
  // v1 迁移：单 active + providers → v2 路由
  const providers = (raw.providers || []).map(p => ({
    id: p.id, name: p.name, protocol: p.protocol === 'openai' ? 'openai-completions' : (p.protocol || 'openai-completions'),
    baseUrl: p.baseUrl, keyRef: p.apiKey ? { kind: 'inline', value: p.apiKey } : { kind: 'none' },
    models: p.model ? [{ id: p.model, label: p.model }] : [], lastTest: p.lastTest || null,
  }));
  const first = providers.find(p => p.id === raw.active) || providers[0];
  return {
    version: 2, providers,
    routes: first ? { default: { provider: first.id, model: (first.models[0] || {}).id || '' } } : {},
    fallback: [],
  };
}
function save(m) { m.version = 2; paths.writeJsonPrivate(FILE, m); return m; }

/* ------------------------------ 凭据引用 ------------------------------ */
function keychainSet(account, secret) {
  const r = spawnSync('security', ['add-generic-password', '-U', '-s', KEYCHAIN_SERVICE, '-a', account, '-w', secret], { encoding: 'utf8' });
  return r.status === 0;
}
function keychainGet(account) {
  const r = spawnSync('security', ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', account, '-w'], { encoding: 'utf8' });
  return r.status === 0 ? (r.stdout || '').trim() : '';
}
function keychainDel(account) {
  spawnSync('security', ['delete-generic-password', '-s', KEYCHAIN_SERVICE, '-a', account], { encoding: 'utf8' });
}

function resolveKey(p) {
  const ref = p.keyRef || { kind: 'none' };
  if (ref.kind === 'env') return process.env[ref.value] || '';
  if (ref.kind === 'keychain') return keychainGet(p.id);
  if (ref.kind === 'inline') return ref.value || '';
  return '';
}

function keyHint(p) {
  const ref = p.keyRef || { kind: 'none' };
  if (ref.kind === 'env') return 'env:' + ref.value;
  if (ref.kind === 'none') return '';
  const k = resolveKey(p);
  return k ? '••••' + k.slice(-4) : '（未取到）';
}

/* -------------------------------- 视图 -------------------------------- */
function publicView() {
  const m = load();
  return {
    protocols: PROTOCOLS, purposes: PURPOSES,
    presets: providers.PRESETS, presetGroups: providers.GROUPS,
    agents: agents.publicView(),
    routes: m.routes || {}, fallback: m.fallback || [], cliFallback: !!m.cliFallback,
    providers: m.providers.map(p => ({
      id: p.id, name: p.name, protocol: p.protocol, baseUrl: p.baseUrl,
      keyKind: (p.keyRef || {}).kind || 'none', keyHint: keyHint(p),
      models: p.models || [], lastTest: p.lastTest || null,
    })),
    // 兼容旧前端字段
    active: (m.routes && m.routes.default && m.routes.default.provider) || null,
  };
}

function upsert(input) {
  const m = load();
  const id = (input.id || '').trim() || ('p_' + crypto.randomBytes(3).toString('hex'));
  if (!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(id)) throw new Error('Provider ID 只能用小写字母、数字、-、_');
  const prev = m.providers.find(p => p.id === id) || {};
  const protocol = PROTOCOLS.some(x => x.id === input.protocol) ? input.protocol : (prev.protocol || 'openai-completions');
  const baseUrl = String(input.baseUrl || prev.baseUrl || '').replace(/\/$/, '');
  if (!baseUrl) throw new Error('Base URL 必填');

  let keyRef = prev.keyRef || { kind: 'none' };
  if (input.apiKey) {
    const kind = input.keyKind || 'keychain';
    if (kind === 'keychain') {
      if (keychainSet(id, String(input.apiKey))) keyRef = { kind: 'keychain' };
      else keyRef = { kind: 'inline', value: String(input.apiKey) };   // 钥匙串不可用时回落本机 0600
    } else if (kind === 'env') keyRef = { kind: 'env', value: String(input.apiKey).replace(/^env:/, '') };
    else keyRef = { kind: 'inline', value: String(input.apiKey) };
  } else if (input.keyKind === 'env' && input.envName) {
    keyRef = { kind: 'env', value: String(input.envName) };
  }

  const models = Array.isArray(input.models) && input.models.length
    ? input.models.map(x => typeof x === 'string' ? { id: x, label: x } : { id: x.id, label: x.label || x.id, contextWindow: x.contextWindow || null })
    : (prev.models || (input.model ? [{ id: input.model, label: input.model }] : []));

  const rec = { id, name: String(input.name || prev.name || id).slice(0, 40), protocol, baseUrl, keyRef, models, lastTest: prev.lastTest || null };
  const i = m.providers.findIndex(p => p.id === id);
  if (i >= 0) m.providers[i] = rec; else m.providers.push(rec);
  if (!m.routes.default && models.length) m.routes.default = { provider: id, model: models[0].id };
  save(m);
  return publicView();
}

function remove(id) {
  const m = load();
  const p = m.providers.find(x => x.id === id);
  if (p && (p.keyRef || {}).kind === 'keychain') keychainDel(id);
  m.providers = m.providers.filter(x => x.id !== id);
  for (const k of Object.keys(m.routes)) if (m.routes[k].provider === id) delete m.routes[k];
  m.fallback = (m.fallback || []).filter(x => x !== id);
  save(m);
  return publicView();
}

function setRoute(purpose, provider, model) {
  if (!PURPOSES.includes(purpose)) throw new Error('未知用途');
  const m = load();
  if (!provider) delete m.routes[purpose];
  else {
    const p = m.providers.find(x => x.id === provider);
    if (!p) throw new Error('没有这个 Provider');
    m.routes[purpose] = { provider, model: model || (p.models[0] || {}).id || '' };
  }
  save(m);
  return publicView();
}

function setFallback(ids) {
  const m = load();
  m.fallback = (Array.isArray(ids) ? ids : []).filter(id => m.providers.some(p => p.id === id));
  save(m);
  return publicView();
}

/* ------------------------------ 模型发现 ------------------------------ */
async function discover(id) {
  const m = load();
  const p = m.providers.find(x => x.id === id);
  if (!p) throw new Error('没有这个 Provider');
  const proto = PROTOCOLS.find(x => x.id === p.protocol);
  const key = resolveKey(p);
  const headers = authHeaders(p, key);
  const r = await fetch(p.baseUrl + proto.discover, { headers, signal: AbortSignal.timeout(20000) });
  const text = await r.text();
  let data; try { data = JSON.parse(text); } catch (e) { throw new Error('返回不是 JSON：' + text.slice(0, 100)); }
  if (!r.ok) throw new Error((data.error && data.error.message) || ('HTTP ' + r.status));
  let list = [];
  if (p.protocol === 'ollama') list = (data.models || []).map(x => ({ id: x.name, label: x.name }));
  else list = (data.data || []).map(x => ({ id: x.id, label: x.id, contextWindow: x.context_window || null }));
  if (!list.length) throw new Error('没发现模型（网关可能不开放 /models，可手填模型 ID）');
  p.models = list;
  save(m);
  return { count: list.length, models: list };
}

function authHeaders(p, key) {
  if (p.protocol === 'anthropic-messages') {
    return { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' };
  }
  const h = { 'Content-Type': 'application/json' };
  if (key) h.Authorization = 'Bearer ' + key;
  return h;
}

/* -------------------------------- 调用 -------------------------------- */
function buildRequest(p, model, messages, opts) {
  const proto = PROTOCOLS.find(x => x.id === p.protocol);
  const url = p.baseUrl + proto.path;
  let body;
  if (p.protocol === 'anthropic-messages') {
    const sys = messages.filter(m => m.role === 'system').map(m => m.content).join('\n');
    body = { model, max_tokens: opts.maxTokens, temperature: opts.temperature,
      messages: messages.filter(m => m.role !== 'system').map(m => ({ role: m.role, content: m.content })) };
    if (sys) body.system = sys;
  } else if (p.protocol === 'openai-responses') {
    body = { model, input: messages.map(m => ({ role: m.role, content: m.content })), max_output_tokens: opts.maxTokens, temperature: opts.temperature };
  } else if (p.protocol === 'ollama') {
    body = { model, messages, stream: false, options: { temperature: opts.temperature, num_predict: opts.maxTokens } };
  } else {
    body = { model, messages, max_tokens: opts.maxTokens, temperature: opts.temperature, stream: false };
  }
  return { url, body };
}

function extractText(p, data) {
  if (p.protocol === 'anthropic-messages') return (data.content || []).map(c => c.text || '').join('');
  if (p.protocol === 'openai-responses') {
    if (data.output_text) return data.output_text;
    return (data.output || []).flatMap(o => o.content || []).map(c => c.text || '').join('');
  }
  if (p.protocol === 'ollama') return (data.message || {}).content || '';
  return ((data.choices || [])[0] || {}).message?.content || '';
}

function candidatesFor(purpose) {
  const m = load();
  const chain = [];
  const r = (m.routes || {})[purpose] || (m.routes || {}).default;
  if (r) chain.push(r);
  for (const id of (m.fallback || [])) {
    const p = m.providers.find(x => x.id === id);
    if (p) chain.push({ provider: id, model: (p.models[0] || {}).id || '' });
  }
  return chain.map(c => {
    const p = m.providers.find(x => x.id === c.provider);
    return p ? { p, model: c.model || (p.models[0] || {}).id || '' } : null;
  }).filter(Boolean);
}

async function chat(messages, { purpose = 'default', maxTokens = 700, temperature = 0.3, timeoutMs = 45000 } = {}) {
  const chain = candidatesFor(purpose);
  // CLI 兜底为显式开关（cliFallback）：默认不走 qodercli 进程（启动+鉴权+上下文加载慢），
  // 无渠道时上层回本地启发式并诚实标注，而不是静默起 CLI 等两分钟。
  if (!chain.length) {
    if (load().cliFallback) return await agents.chat(messages, { purpose, timeoutMs: Math.max(timeoutMs, 60000) });
    throw new Error('未配置模型渠道（设置 › 模型），CLI 兜底未开启');
  }
  const errors = [];
  for (const { p, model } of chain) {
    if (!model) { errors.push(p.id + ': 未指定模型'); continue; }
    const key = resolveKey(p);
    const { url, body } = buildRequest(p, model, messages, { maxTokens, temperature });
    try {
      const r = await fetch(url, { method: 'POST', headers: authHeaders(p, key), body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
      const text = await r.text();
      let data; try { data = JSON.parse(text); } catch (e) { throw new Error('返回不是 JSON：' + text.slice(0, 100)); }
      if (!r.ok) throw new Error((data.error && data.error.message) || ('HTTP ' + r.status));
      const out = extractText(p, data);
      if (!out) throw new Error('返回里没有内容');
      return { text: out, model, provider: p.id, protocol: p.protocol, usage: data.usage || null };
    } catch (e) { errors.push(p.id + ': ' + e.message); }
  }
  // 渠道全挂：仅在显式开启 CLI 兜底时才试智能体，否则把错误抛给上层降级
  if (load().cliFallback) {
    try { return await agents.chat(messages, { purpose, timeoutMs: Math.max(timeoutMs, 60000) }); }
    catch (e) { throw new Error(errors.join(' | ') + ' | 智能体后端：' + e.message); }
  }
  throw new Error(errors.join(' | '));
}

async function test(id) {
  const m = load();
  const p = m.providers.find(x => x.id === (id || (m.routes.default || {}).provider));
  if (!p) throw new Error('没有这个 Provider');
  const started = Date.now();
  let result;
  try {
    const r = await chat([{ role: 'user', content: '回复两个字：可用' }], { purpose: 'default', maxTokens: 16, timeoutMs: 20000 });
    result = { ok: true, ms: Date.now() - started, sample: r.text.slice(0, 40), model: r.model };
  } catch (e) { result = { ok: false, ms: Date.now() - started, error: e.message }; }
  const cur = load();
  const rec = cur.providers.find(x => x.id === p.id);
  if (rec) { rec.lastTest = Object.assign({ at: new Date().toISOString() }, result); save(cur); }
  return result;
}

/** 兼容旧调用：没有渠道时若显式开启 CLI 兜底且有可用智能体，才算「有 AI 能力」 */
function activeProvider() {
  const c = candidatesFor('default');
  if (c.length) return c[0].p;
  if (!load().cliFallback) return null;
  const backends = agents.candidates();
  return backends.length ? { id: 'agent:' + backends[0].id, name: backends[0].name, protocol: 'agent-cli' } : null;
}

function setCliFallback(on) {
  const m = load();
  m.cliFallback = !!on;
  save(m);
  return publicView();
}

module.exports = { FILE, PROTOCOLS, PURPOSES, providers, agents, publicView, upsert, remove, setRoute, setFallback, setCliFallback, discover, chat, test, activeProvider, resolveKey };
