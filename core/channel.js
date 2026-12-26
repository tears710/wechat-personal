'use strict';
/*
 * 会话渠道判定。群的「分类」回答这是什么关系（客户群/家人群…），
 * 渠道回答这是什么入口（群 / 单聊 / 公众号 / 小程序通知 / 系统 / 企业微信）。
 * 两者独立：公众号不是群，不该塞进群分类里。
 *
 * 判定依据全部来自本机数据，规则显式：
 *   · gh_ 前缀           → 公众号（微信开放平台账号 id 的固定形态）
 *   · notifymessage      → 小程序通知（微信「服务通知」聚合号，实测全是 app 类卡片）
 *   · 已知系统号名单     → 系统
 *   · @openim 后缀       → 企业微信互通联系人
 *   · 其余非群           → 先看是不是「几乎全是卡片」的账号（≥80% 且 ≥5 条）。是的话按 appmsg 的
 *                          <type> 分流：图文(5) 为主归公众号（老号没有 gh_ 前缀），否则归小程序通知。
 *                          真人偶尔转发链接不会被误判成公众号。
 */

const CHANNELS = [
  { id: 'group', label: '群' },
  { id: 'direct', label: '单聊' },
  { id: 'official', label: '公众号' },
  { id: 'miniapp', label: '小程序通知' },
  { id: 'system', label: '系统' },
  { id: 'wecom', label: '企业微信' },
];
const LABEL = Object.fromEntries(CHANNELS.map(c => [c.id, c.label]));

// 微信自带的功能号，不是人也不是公众号
const SYSTEM_IDS = new Set([
  'weixin', 'filehelper', 'mphelper', 'medianote', 'fmessage', 'qmessage', 'tmessage',
  'voiceinput', 'notification_messages', 'weixinreminder', 'floatbottle', 'lbsapp',
  'shakeapp', 'officialaccounts', 'blogapp', 'gamehelper', 'wxid_helper',
]);
const NOTIFY_IDS = new Set(['notifymessage', 'notifymessage_v2', 'service_notify']);

// 消息几乎全是卡片且量够，才敢按小程序通知归类；阈值写死便于解释
const APP_RATIO = 0.8;
const APP_MIN = 5;

/**
 * @param {string} username
 * @param {boolean} isGroup
 * @param {{total:number, app:number}} stats 该会话的消息构成
 */
function channelOf(username, isGroup, stats, appTally) {
  const u = String(username || '');
  if (isGroup || u.endsWith('@chatroom')) return 'group';
  if (NOTIFY_IDS.has(u)) return 'miniapp';
  if (SYSTEM_IDS.has(u)) return 'system';
  if (u.endsWith('@openim')) return 'wecom';
  if (/^gh_/i.test(u)) return 'official';
  // 只有「几乎全是卡片」的账号才改判；真人偶尔转发链接不算公众号
  const total = (stats && stats.total) || 0;
  const app = (stats && stats.app) || 0;
  if (total < APP_MIN || app / total < APP_RATIO) return 'direct';
  const t = appTally || {};
  if ((t.article || 0) > (t.mini || 0)) return 'official';
  return 'miniapp';
}

/** 从消息数组统计构成，供 extract 调用 */
function statsOf(msgs) {
  let app = 0;
  for (const m of msgs || []) if (m.kind === 'app') app++;
  return { total: (msgs || []).length, app };
}

module.exports = { CHANNELS, LABEL, SYSTEM_IDS, NOTIFY_IDS, channelOf, statsOf };