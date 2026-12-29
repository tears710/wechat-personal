'use strict';
/*
 * 自动回复设置：按会话配置 + 全局闸门继承。
 * 结构参照 agent-twins internal/reply/types.go 的 ReplyConfig：
 *   per-群 enabled / reply_mode / group_type / robot_display_name / guard_override_json，
 *   缺省字段继承全局 guard；出站带幂等键，每次尝试前重验取消与硬门。
 */
const path = require('path');
const paths = require('../wxkey/paths');

const FILE = path.join(paths.DATA, 'reply-config.json');

const DEFAULT_GUARD = {
  requireMention: true,          // 群里必须 @我 才回
  quietHours: [23, 8],           // 静默时段（起点, 终点），跨夜
  aggregateWindowSeconds: 20,    // 聚合窗口：窗口内多条合并成一次回复
  aggregateMaxMsgs: 5,
  firstResponseMinutes: 0,       // >0 时，距对方首条不足该分钟数不抢答
  minIntervalSeconds: 45,
  dailyLimit: 20,
  maxChars: 500,
  blockPatterns: ['密码', '验证码', '银行卡', '身份证'],
};

const DEFAULTS = {
  mode: 'off',                   // off | confirm | auto
  dryRun: false,                 // 干跑：只记录不真发
  guard: DEFAULT_GUARD,
  execution: { globalConcurrency: 1, perChatConcurrency: 1 },
  failover: { breakerThreshold: 3, breakerCooldownSec: 300 },
  chats: {},                     // username -> per-chat config
};

function load() {
  const raw = paths.readJson(FILE, null) || {};
  return {
    mode: ['off', 'confirm', 'auto'].includes(raw.mode) ? raw.mode : DEFAULTS.mode,
    dryRun: !!raw.dryRun,
    guard: Object.assign({}, DEFAULT_GUARD, raw.guard || {}),
    execution: Object.assign({}, DEFAULTS.execution, raw.execution || {}),
    failover: Object.assign({}, DEFAULTS.failover, raw.failover || {}),
    chats: raw.chats && typeof raw.chats === 'object' ? raw.chats : {},
  };
}
function save(c) { paths.writeJsonPrivate(FILE, c); return c; }

/** 群名前缀/关键词推断内外群；判不出返回 unknown，交人工选 */
function inferGroupType(name) {
  const n = String(name || '');
  if (/^(\[内\]|【内】)/.test(n) || n.includes('内部')) return 'internal';
  if (/^(\[客\]|【客】|\[外\]|【外】|\[外\])/.test(n) || n.includes('外部') || n.includes('客户')) return 'external';
  return 'unknown';
}

function cleanChat(p) {
  const out = {};
  if (!p || typeof p !== 'object') return out;
  if ('enabled' in p) out.enabled = !!p.enabled;
  if ('dryRun' in p) out.dryRun = !!p.dryRun;
  if ('mode' in p) out.mode = ['inherit', 'off', 'confirm', 'auto'].includes(p.mode) ? p.mode : 'inherit';
  if ('groupType' in p) out.groupType = ['internal', 'external', 'unknown'].includes(p.groupType) ? p.groupType : 'unknown';
  if ('robotDisplayName' in p) out.robotDisplayName = String(p.robotDisplayName || '').slice(0, 40);
  if ('note' in p) out.note = String(p.note || '').slice(0, 200);
  if ('guard' in p && p.guard && typeof p.guard === 'object') {
    const g = {};
    for (const k of Object.keys(DEFAULT_GUARD)) {
      if (p.guard[k] === undefined || p.guard[k] === null || p.guard[k] === '') continue;
      g[k] = p.guard[k];
    }
    out.guard = g;
  }
  return out;
}

/** 合并：会话覆盖 > 全局默认。返回生效值与每个字段的来源，便于界面标注 */
function effective(username, chatName, detectedAlias) {
  const c = load();
  const ov = c.chats[username] || {};
  const guard = Object.assign({}, c.guard, ov.guard || {});
  const from = {};
  for (const k of Object.keys(guard)) from[k] = (ov.guard && k in ov.guard) ? 'chat' : 'global';
  const mode = ov.mode && ov.mode !== 'inherit' ? ov.mode : c.mode;
  return {
    username,
    enabled: ov.enabled !== undefined ? ov.enabled : true,
    mode,
    modeFrom: ov.mode && ov.mode !== 'inherit' ? 'chat' : 'global',
    groupType: ov.groupType || inferGroupType(chatName),
    groupTypeFrom: ov.groupType ? 'chat' : 'inferred',
    robotDisplayName: ov.robotDisplayName || detectedAlias || '',
    robotDisplayNameFrom: ov.robotDisplayName ? 'chat' : (detectedAlias ? 'detected' : ''),
    detectedAlias: detectedAlias || '',
    note: ov.note || '',
    dryRun: ov.dryRun !== undefined ? ov.dryRun : c.dryRun,
    dryRunFrom: ov.dryRun !== undefined ? 'chat' : 'global',
    guard, guardFrom: from,
    execution: c.execution,
    failover: c.failover,
  };
}

function setGlobal(patch) {
  const c = load();
  if (patch.mode && ['off', 'confirm', 'auto'].includes(patch.mode)) c.mode = patch.mode;
  if ('dryRun' in patch) c.dryRun = !!patch.dryRun;
  if (patch.guard) c.guard = Object.assign({}, c.guard, patch.guard);
  if (patch.execution) c.execution = Object.assign({}, c.execution, patch.execution);
  if (patch.failover) c.failover = Object.assign({}, c.failover, patch.failover);
  c.execution.globalConcurrency = Math.max(1, Math.min(8, Number(c.execution.globalConcurrency) || 1));
  c.execution.perChatConcurrency = Math.max(1, Math.min(2, Number(c.execution.perChatConcurrency) || 1));
  return save(c);
}

function setChat(username, patch) {
  if (!username) throw new Error('缺少会话');
  const c = load();
  const next = Object.assign({}, c.chats[username] || {}, cleanChat(patch));
  if (next.guard && !Object.keys(next.guard).length) delete next.guard;
  const meaningful = Object.keys(next).some(k => {
    const v = next[k];
    if (k === 'enabled') return v === false;
    if (k === 'mode') return v && v !== 'inherit';
    if (k === 'groupType') return v && v !== 'unknown';
    return v !== '' && v != null;
  });
  if (meaningful) c.chats[username] = next; else delete c.chats[username];
  save(c);
  return effective(username);
}

function removeChat(username) {
  const c = load();
  delete c.chats[username];
  save(c);
  return { ok: true };
}

function list() {
  const c = load();
  return { mode: c.mode, dryRun: c.dryRun, guard: c.guard, execution: c.execution, failover: c.failover, chats: c.chats };
}

module.exports = { FILE, DEFAULT_GUARD, load, save, list, effective, setGlobal, setChat, removeChat, inferGroupType };
