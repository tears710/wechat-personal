'use strict';
/*
 * 工作台配置：脱敏级别 + 自动发送策略。落 data/config.json（0600）。
 */
const path = require('path');
const paths = require('../wxkey/paths');

const FILE = path.join(paths.DATA, 'config.json');

const DEFAULTS = {
  redact: 'off',                 // off | light | demo
  need: {
    maxWaitHours: 120,           // 超过此时限未响应，默认不再跟进
  },
  send: {
    mode: 'off',                 // off | confirm（人工点确认）| auto（白名单内自动）
    allow: [],                   // 允许自动发送的会话 username
    dailyLimit: 20,
    minIntervalSec: 45,
    window: [9, 22],             // 允许发送的本地小时区间
  },
};

function load() {
  const raw = paths.readJson(FILE, null) || {};
  return {
    redact: ['off', 'light', 'demo'].includes(raw.redact) ? raw.redact : DEFAULTS.redact,
    need: Object.assign({}, DEFAULTS.need, raw.need || {}),
    send: Object.assign({}, DEFAULTS.send, raw.send || {}, {
      mode: ['off', 'confirm', 'auto'].includes((raw.send || {}).mode) ? raw.send.mode : DEFAULTS.send.mode,
      allow: Array.isArray((raw.send || {}).allow) ? raw.send.allow : [],
    }),
  };
}

function save(patch) {
  const cur = load();
  const next = {
    redact: patch && patch.redact !== undefined ? patch.redact : cur.redact,
    need: Object.assign({}, cur.need, (patch && patch.need) || {}),
    send: Object.assign({}, cur.send, (patch && patch.send) || {}),
  };
  if (!['off', 'light', 'demo'].includes(next.redact)) next.redact = 'off';
  next.need.maxWaitHours = Math.max(1, Math.min(2160, Number(next.need.maxWaitHours) || DEFAULTS.need.maxWaitHours));
  if (!['off', 'confirm', 'auto'].includes(next.send.mode)) next.send.mode = 'off';
  next.send.dailyLimit = Math.max(0, Math.min(500, Number(next.send.dailyLimit) || 0));
  next.send.minIntervalSec = Math.max(5, Math.min(3600, Number(next.send.minIntervalSec) || 45));
  if (!Array.isArray(next.send.allow)) next.send.allow = [];
  paths.writeJsonPrivate(FILE, next);
  return next;
}

module.exports = { FILE, load, save, DEFAULTS };
