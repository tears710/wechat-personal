#!/usr/bin/env node
'use strict';
/*
 * 演示夹具：造一份完全虚构的数据集，走与真实数据同一条构建链路。
 * 用途：对外截图 / 演示视频 / 别人克隆下来先看看长什么样——都不碰真实微信数据。
 *
 *   node tools/demo-fixture.js            # 写到 data-demo/
 *   npm run demo                          # 造数据 + 起服务（8790）
 *
 * 人名、群名、消息全部虚构；不含任何真实账号、真实对话或真实头像。
 */
const fs = require('fs');
const path = require('path');

const OUT = process.env.WX_DEMO_DATA || path.join(__dirname, '..', 'data-demo');
process.env.WX_DATA = OUT;

const { build } = require('../core/build');
const channel = require('../core/channel');

const DAY = 86400;
const NOW = Math.floor(Date.now() / 1000);
// 固定种子：每次生成的时间分布与内容一致，截图和样片可复现
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const rand = rng(20261226);
const pick = (arr) => arr[Math.floor(rand() * arr.length)];

const SELF = 'wxid_demo_self';
const self = { wxid: SELF, name: '我', names: [SELF, '我'] };

/* ------------------------------- 人物 ------------------------------- */
const PEOPLE = [
  ['wxid_demo_lin', '林工 · 甲方', '同事', '云启银行'],
  ['wxid_demo_zhao', '赵经理', '客户', '云启银行'],
  ['wxid_demo_chen', '陈总', '客户', '海城科技'],
  ['wxid_demo_wu', '吴同事', '同事', ''],
  ['wxid_demo_qin', '秦工', '同事', ''],
  ['wxid_demo_he', '何老师', '群友', ''],
  ['wxid_demo_sun', '孙同学', '群友', ''],
  ['wxid_demo_ma', '妈', '家人', ''],
  ['wxid_demo_ba', '爸', '家人', ''],
  ['wxid_demo_partner', '家人-伴侣', '家人', ''],
  ['wxid_demo_yu', '于工 · 供应商', '客户', '南屏软件'],
  ['wxid_demo_deng', '邓经理', '客户', '南屏软件'],
];
const contacts = PEOPLE.map(([username, name, relation, org]) => ({
  username, name, nick: name, remark: name, alias: '', relation, org,
}));
contacts.push({ username: SELF, name: '我', nick: '我', remark: '', alias: '', relation: '', org: '' });

/* -------------------------------- 群 -------------------------------- */
const GROUPS = [
  ['demo_core@chatroom', '云启银行 · 核心系统对接群', '客户群', 42, 1400],
  ['demo_pay@chatroom', '云启银行 · 支付联调群', '客户群', 28, 900],
  ['demo_hai@chatroom', '海城科技 · 项目沟通群', '客户群', 19, 620],
  ['demo_week@chatroom', '公司内部 · 周报同步群', '同事群', 36, 780],
  ['demo_oncall@chatroom', '值班通知群', '同事群', 22, 410],
  ['demo_peer@chatroom', '同业技术交流群', '同业群', 180, 1100],
  ['demo_family@chatroom', '一家人', '家人群', 5, 320],
  ['demo_school@chatroom', '校友闲聊群', '其他群', 96, 540],
  ['demo_book@chatroom', '读书会', '其他群', 64, 260],
  ['demo_vendor@chatroom', '南屏软件 · 交付群', '客户群', 15, 380],
];

/* ------------------------------ 消息语料 ------------------------------ */
const WORK_LINES = [
  '接口文档我更新到 v3 了，麻烦看下第 4 节的字段口径',
  '联调环境已经放开白名单，可以开始打了',
  '联调失败的那三笔我捞出来了，都是超时',
  '联调排期定在周四下午，双方各出一个人',
  '联调用的测试账号我发你私聊了',
  '这个问题我复现了，是超时重试没做幂等',
  '今晚 22:00 发版，变更单我提了',
  '压测结果：P99 从 820ms 降到 240ms',
  '需求评审挪到明天上午十点，会议室 B',
  '这版先不动表结构，下个迭代一起改',
  '对账差异有 3 笔，明细我发群里',
  '监控告警我加了阈值，误报应该会少很多',
  '合同附件收到了，走流程中',
  '灰度先放 5%，观察半小时再扩',
  '验收清单我列了 12 项，缺两项待补',
];
const ASK_LINES = [
  '@我 这个字段是必填还是可选？麻烦确认下',
  '@我 今天的联调还继续吗？',
  '@我 麻烦帮看下这条报错，附了截图',
  '@我 上线时间能定了吗？客户那边在催',
  '@我 这个方案你评估下工作量',
];
const FAMILY_LINES = [
  '周末回家吃饭吗', '菜买好了，你几点到', '天冷了记得加衣服', '快递放门口了', '照片发你了，看看',
];
const CHAT_LINES = [
  '这本书我也在看，第三章挺有意思', '下周的分享谁来讲', '有人去过那家店吗，评价不错',
  '毕业了这么多年，时间过得真快', '推荐个纪录片，讲桥梁工程的',
];
const OFFICIAL_LINES = [
  '本周技术周报：三个值得注意的变更', '新版本发布说明与升级指引', '行业观察：这一季的三个信号',
];
const NOTIFY_LINES = [
  '账单提醒 · 本期应还金额已生成，点击查看明细',
  '订单状态变更 · 你的订单已发货',
  '会员权益到账 · 本月权益已发放',
  '发票开具成功 · 电子发票已发送到卡包',
];

const msgs = new Map();
const chats = [];

function addMsg(chat, sender, text, ts, kind, mention, xml) {
  const list = msgs.get(chat) || [];
  list.push({ lid: String(list.length + 1), sid: String(list.length + 1), ts, sender, kind: kind || 'text', text, senderHint: '', mention: !!mention, type: 1, xml: xml || '' });
  msgs.set(chat, list);
}

/* 群会话 */
for (const [username, name, category, members, count] of GROUPS) {
  const pool = category === '家人群' ? FAMILY_LINES : category === '其他群' ? CHAT_LINES : WORK_LINES;
  const memberIds = PEOPLE.slice(0, Math.min(8, Math.max(3, Math.round(members / 6)))).map(p => p[0]);
  const span = 45 * DAY;
  for (let i = 0; i < count; i++) {
    const ts = NOW - Math.floor(rand() * span);
    const mine = rand() < (category === '客户群' ? 0.34 : 0.2);
    addMsg(username, mine ? SELF : pick(memberIds), pick(pool), ts);
  }
  // 待我回复：近两天有人 @我 且我之后没发言
  if (['demo_core@chatroom', 'demo_pay@chatroom', 'demo_vendor@chatroom'].includes(username)) {
    addMsg(username, memberIds[0], pick(ASK_LINES), NOW - 3600 * 5, 'text', true);
  } else {
    addMsg(username, memberIds[0], pick(ASK_LINES), NOW - 3 * DAY, 'text', true);
    addMsg(username, SELF, '收到，我看下回你', NOW - 3 * DAY + 900);
  }
  const list = msgs.get(username).sort((a, b) => a.ts - b.ts);
  msgs.set(username, list);
  chats.push({
    username, isGroup: true, official: false, owner: SELF, name, nick: name, remark: '',
    lastTs: list[list.length - 1].ts, unread: Math.floor(rand() * 6), summary: list[list.length - 1].text.slice(0, 40),
    members: [SELF, ...memberIds], msgCount: list.length,
    channel: 'group', appTally: null,
  });
}

/* 单聊 */
for (const [username, name] of PEOPLE.map(p => [p[0], p[1]])) {
  const isFamily = /妈|爸|伴侣/.test(name);
  const pool = isFamily ? FAMILY_LINES : WORK_LINES;
  const n = 40 + Math.floor(rand() * 160);
  for (let i = 0; i < n; i++) {
    const ts = NOW - Math.floor(rand() * 40 * DAY);
    addMsg(username, rand() < 0.45 ? SELF : username, pick(pool), ts);
  }
  if (username === 'wxid_demo_zhao' || username === 'wxid_demo_yu') {
    addMsg(username, username, '这个报价单麻烦今天给个回复', NOW - 3600 * 9);
  }
  const list = msgs.get(username).sort((a, b) => a.ts - b.ts);
  msgs.set(username, list);
  chats.push({
    username, isGroup: false, official: false, owner: '', name, nick: name, remark: name,
    lastTs: list[list.length - 1].ts, unread: Math.floor(rand() * 3), summary: list[list.length - 1].text.slice(0, 40),
    members: [username], msgCount: list.length, channel: 'direct', appTally: null,
  });
}

/* 公众号 / 小程序通知 / 系统 / 企业微信 */
const EXTRA = [
  ['gh_demo_tech', '技术前线', 'official', OFFICIAL_LINES, 60],
  ['gh_demo_cloud', '云启服务号', 'official', OFFICIAL_LINES, 34],
  ['gh_demo_read', '深度阅读', 'official', OFFICIAL_LINES, 48],
  ['notifymessage', '服务通知', 'miniapp', NOTIFY_LINES, 52],
  ['filehelper', '文件传输助手', 'system', ['已保存一份笔记', '链接已收藏'], 12],
  ['weixin', '微信团队', 'system', ['你的账号在新设备登录'], 4],
  ['demo_wecom@openim', '南屏软件 · 交付助手', 'wecom', WORK_LINES, 26],
];
for (const [username, name, ch, pool, n] of EXTRA) {
  for (let i = 0; i < n; i++) {
    const t = pick(pool);
    const isLink = (ch === 'official' || ch === 'miniapp');
    addMsg(username, username, t, NOW - Math.floor(rand() * 30 * DAY), isLink ? 'link' : 'text', false,
      isLink ? `<msg><appmsg><title>${t}</title><url>https://example.com/article/${username}-${i}</url></appmsg></msg>` : '');
  }
  const list = msgs.get(username).sort((a, b) => a.ts - b.ts);
  msgs.set(username, list);
  chats.push({
    username, isGroup: false, official: ch === 'official', owner: '', name, nick: name, remark: '',
    lastTs: list[list.length - 1].ts, unread: ch === 'miniapp' ? 3 : 0, summary: list[list.length - 1].text.slice(0, 40),
    members: [username], msgCount: list.length, channel: ch,
    appTally: (ch === 'official' || ch === 'miniapp') ? { mini: 0, article: n, other: 0 } : null,
  });
}

/* 媒体 / 表情 / 链接演示消息（素材全虚构：tools/demo-assets） */
const crypto = require('crypto');
const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');
const ASSETS = path.join(__dirname, 'demo-assets');
const IMG_BASE = 'demoimg0000000000000000000000001';
const VID_BASE = 'demovid0000000000000000000000001';
const mediaChat = 'demo_core@chatroom';
fs.mkdirSync(path.join(OUT, 'msg', 'attach', md5(mediaChat), '2026-12', 'Img'), { recursive: true });
fs.mkdirSync(path.join(OUT, 'msg', 'video', '2026-12'), { recursive: true });
fs.copyFileSync(path.join(ASSETS, 'demo-image.png'), path.join(OUT, 'msg', 'attach', md5(mediaChat), '2026-12', 'Img', IMG_BASE + '.png'));
fs.copyFileSync(path.join(ASSETS, 'demo-video.mp4'), path.join(OUT, 'msg', 'video', '2026-12', VID_BASE + '.mp4'));
fs.copyFileSync(path.join(ASSETS, 'demo-thumb.jpg'), path.join(OUT, 'msg', 'video', '2026-12', VID_BASE + '_thumb.jpg'));
addMsg(mediaChat, PEOPLE[0][0], '[图片]', NOW - 7200, 'image', false, `<msg><img md5="${IMG_BASE}" length="2048" /></msg>`);
addMsg(mediaChat, SELF, '收到彩条测试图，配色没问题 [强][抱拳]', NOW - 7200 + 300);
addMsg(mediaChat, PEOPLE[1][0], '[视频]', NOW - 3600, 'video', false, `<msg><videomsg md5="${VID_BASE}" rawmd5="${VID_BASE}" length="5" /></msg>`);
addMsg(mediaChat, SELF, '测试视频收到，5 秒彩条 [胜利][OK]', NOW - 3600 + 240);
addMsg(mediaChat, PEOPLE[0][0], '演示站点 https://example.com/demo 已上线，验收看这里', NOW - 1800);
addMsg('gh_demo_tech', 'gh_demo_tech', 'Remotion 渲染管线升级说明', NOW - 21600, 'link', false, '<msg><appmsg><title>Remotion 渲染管线升级说明</title><url>https://example.com/remotion-notes</url></appmsg></msg>');
for (const c of chats) {
  const list = msgs.get(c.username);
  if (list && list.length) {
    const last = list[list.length - 1];
    if (last.ts > c.lastTs) { c.lastTs = last.ts; c.summary = last.text.slice(0, 40); c.msgCount = list.length; }
  }
}

chats.sort((a, b) => b.lastTs - a.lastTs);
const total = [...msgs.values()].reduce((n, l) => n + l.length, 0);

const model = {
  extractedAt: new Date().toISOString(),
  account: 'demo_account',
  self,
  contacts,
  chats,
  msgs,
  stats: { messages: total, chats: chats.length, contacts: contacts.length, groups: GROUPS.length, perTable: [] },
};

fs.mkdirSync(OUT, { recursive: true });
const r = build({ quiet: true, model });
// 演示数据不需要人工层与审计历史，留一份干净的说明
fs.writeFileSync(path.join(OUT, 'README.txt'),
  '这是完全虚构的演示数据，由 tools/demo-fixture.js 生成，不含任何真实微信账号或对话。\n');
console.log(JSON.stringify({
  ok: r.ok, out: OUT, messages: total, chats: chats.length, groups: GROUPS.length,
  channels: chats.reduce((a, c) => (a[c.channel] = (a[c.channel] || 0) + 1, a), {}),
  pending: r.stats.pendingMentions,
}, null, 2));