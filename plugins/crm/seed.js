#!/usr/bin/env node
'use strict';
/*
 * CRM 演示数据种子（全虚构，口径同 tools/demo-fixture.js）。
 *   WX_DATA=data-demo node plugins/crm/seed.js
 * 绑定的 wechat_username 取演示夹具里的虚构联系人，便于验收「跳转会话」。
 */
process.env.WX_DATA = process.env.WX_DATA || 'data-demo';
const db = require('./db');

const NOW = Math.floor(Date.now() / 1000);
const D = (off) => { const d = new Date(Date.now() + off * 86400 * 1000); return d.toISOString().slice(0, 10); };
const contacts = [
  { wechat_username: 'wxid_demo_zhao', org: '山葵食堂', name: '周老板', type: '商家', note: '日式定食 · 老客户', loc: '历下区 · 宽厚里', lat: 36.668, lng: 117.021, total: 6600 },
  { wechat_username: 'wxid_demo_chen', org: '湖畔烤鱼', name: '陈店长', type: '商家', note: '复购客户 · CPS 数据好', loc: '天桥区 · 泺口', lat: 36.706, lng: 116.987, total: 9100 },
  { wechat_username: 'wxid_demo_wu', org: '半山小酒馆', name: 'Mia', type: '商家', note: '跨年档期紧，改稿 1 次', loc: '市中区 · 老商埠', lat: 36.657, lng: 116.997, total: 2800 },
  { wechat_username: 'wxid_demo_lin', org: '锅炉房烧烤', name: '刘经理', type: '商家', note: '尾款拖，催收需留记录', loc: '历城区 · 华山', lat: 36.728, lng: 117.128, total: 4800 },
  { wechat_username: 'wxid_demo_qin', org: '星芒本地生活 MCN', name: '小鹿', type: '媒介', note: '年框线索 · 佣金 10%', loc: '历下区 · CBD', lat: 36.670, lng: 117.000, total: 0 },
  { wechat_username: null, org: 'MODO 面包房', name: '市场部', type: '商家', note: '新询价，预算约 3,000', loc: '高新区 · 美莲广场', lat: 36.676, lng: 117.106, total: 0 },
  { wechat_username: null, org: '出发点', name: '家', type: 'origin', note: '', loc: '高新区', lat: 36.681, lng: 117.089, total: 0 },
];

db.migrate();
const cdb = db.open();
try {
  const has = cdb.prepare('SELECT COUNT(*) n FROM crm_deals').get().n;
  if (has && !process.argv.includes('--force')) { console.log('CRM 已有数据（' + has + ' 条商机），跳过；--force 重灌'); process.exit(0); }
  if (process.argv.includes('--force')) {
    for (const t of ['crm_leads', 'crm_deals', 'crm_quotes', 'crm_slots', 'crm_receivables', 'crm_cases', 'crm_activity', 'crm_contacts', 'crm_accounts']) cdb.exec('DELETE FROM ' + t);
  }
  cdb.prepare('INSERT INTO crm_accounts (platform, name, fans, price_json) VALUES (?,?,?,?)')
    .run('抖音', '阿喜探店', '42.1万', JSON.stringify({ video: 3800, image: 1500, live: 2500 }));
  cdb.prepare('INSERT INTO crm_accounts (platform, name, fans, price_json) VALUES (?,?,?,?)')
    .run('小红书', '阿喜的觅食记', '18.6万', JSON.stringify({ video: 2800, image: 1200 }));
  for (const c of contacts) {
    cdb.prepare('INSERT INTO crm_contacts (wechat_username, org, name, type, note, loc, lat, lng, total, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .run(c.wechat_username, c.org, c.name, c.type, c.note, c.loc, c.lat, c.lng, c.total, NOW, NOW);
  }
  const cid = (org) => cdb.prepare('SELECT id FROM crm_contacts WHERE org = ?').get(org).id;
  const lead = (chat, ago, excerpt, sigs, conf) =>
    cdb.prepare('INSERT INTO crm_leads (chat, msg_ts, sender, excerpt, signals_json, confidence, status, created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(chat, NOW - ago * 3600, '', excerpt, JSON.stringify(sigs), conf, 'pending', NOW);
  lead('wxid_demo_qin', 62, '有个烘焙品牌的年框，抖音+小红书 3 个号打包，问问你档期和打包价', ['意向', '档期'], '高');
  lead('wxid_demo_wu', 34, '请问接不接元旦氛围的图文探店呀，想问问档期和价格', ['意向', '档期', '预算'], '高');
  lead(null, 10, '你好，我们新年想做个探店，预算大概 3000 左右，可以发抖音吗', ['预算', '意向'], '中');
  const deal = (org, title, stage, amount, next, aiEv, aiAt) => {
    cdb.prepare('INSERT INTO crm_deals (contact_id, title, stage, amount, next_step, ai_evidence, ai_moved_at, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(cid(org), title, stage, amount, next, aiEv, aiAt, NOW - 86400, NOW);
    return cdb.prepare('SELECT last_insert_rowid() id').get().id;
  }
  const d3 = deal('山葵食堂', '定食双人餐视频 · 抖音', '谈价', 3500, '今晚前发正式报价单', '对方：「价格能不能再谈一下，这个月预算有点紧」', NOW - 26 * 3600);
  deal('星芒本地生活 MCN', '烘焙年框 · 3 号打包 ×4 条', '谈价', 16000, 'v2 已发 · 等回复', null, null);
  deal('湖畔烤鱼', '年前直播专场 · 坑位+CPS', '待拍', 2500, D(6) + ' · 预付已收', null, null);
  deal('半山小酒馆', '跨年酒单视频 · 小红书', '已发', 2800, D(3) + ' 拍摄 · 待数据回流', '对方：「成交，合同发我。预付我周一转你」', NOW - 30 * 3600);
  deal('锅炉房烧烤', '抖音视频+小红书图文 · 打包', '结账', 4800, '尾款 ¥1,900 逾期 12 天', '成片链接已发 →「收到」', NOW - 9 * 86400);
  cdb.prepare('INSERT INTO crm_quotes (deal_id, no, version, discount, terms, items_json, total, created_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(d3, 'QT-2026-013', 1, 0, '修改 1 次内免费 · 保留 7 天', JSON.stringify([
      { t: '抖音探店视频', d: '出镜实拍 · 剪辑 · 发布 · 24h 置顶 · 保留 7 天', acct: '抖音 · 42.1万粉', qty: 1, price: 3800 },
    ]), 3800, NOW - 3 * 86400);
  cdb.prepare('INSERT INTO crm_quotes (deal_id, no, version, discount, terms, items_json, total, created_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(d3, 'QT-2026-013', 2, 8, '修改 1 次内免费 · 保留 7 天 · 验收后 7 天内结清尾款', JSON.stringify([
      { t: '抖音探店视频', d: '出镜实拍 · 剪辑 · 发布 · 24h 置顶 · 保留 7 天', acct: '抖音 · 42.1万粉', qty: 1, price: 3800 },
      { t: '加发小红书图文（选配）', d: '3 图 + 200 字 · 同步发布', acct: '小红书 · 18.6万粉', qty: 1, price: 1200 },
    ]), 3500, NOW);
  const slot = (date, org, note, state) =>
    cdb.prepare('INSERT INTO crm_slots (date, org, note, state, created_at) VALUES (?,?,?,?,?)').run(date, org, note, state, NOW);
  slot(D(1), '山葵食堂', '拍摄 · 待定稿', 'hold');
  slot(D(3), '半山小酒馆', '拍摄 14:00', 'lock');
  slot(D(4), '半山小酒馆', '发布 · 跨年酒单', 'lock');
  slot(D(6), '湖畔烤鱼', '直播专场 19:00', 'lock');
  slot(D(9), '星芒本地生活 MCN', '3 店集中拍摄 · 年框', 'hold');
  const rec = (org, kind, amount, due, status, level, ev) =>
    cdb.prepare('INSERT INTO crm_receivables (deal_id, org, kind, amount, due, status, level, evidence, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(cid(org), org, kind, amount, due, status, level, ev, NOW);
  rec('锅炉房烧烤', '尾款', 1900, D(-12), '逾期 12 天', 'danger', '12-15 转账消息 · 截图存档');
  rec('半山小酒馆', '预付 50%', 1400, D(1), '待收', 'warning', '合同条款 · 预付 50%');
  rec('湖畔烤鱼', '预付 50%', 1250, D(-7), '已收 12-20 到账', 'success', '微信转账 · 已核销');
  const kase = (org, title, date, play, likes, conv, cps, tags) =>
    cdb.prepare('INSERT INTO crm_cases (org, title, date, play, likes, conv, cps, note_path, tags_json, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(org, title, date, play, likes, conv, cps, '', JSON.stringify(tags), NOW);
  kase('湖畔烤鱼', '香辣烤鱼 · 抖音视频', '2026-11', '41.2万', '1.8万', '核销 326 单', '¥4,832', ['#探店', '#CPS', '#复购']);
  kase('山葵食堂', '定食双人餐 · 抖音视频', '2026-10', '28.4万', '9,600', '到店 120+', '—', ['#探店', '#老客户']);
  const act = (org, from, to, ev, conf, agoH) =>
    cdb.prepare('INSERT INTO crm_activity (ts, actor, deal_id, org, from_stage, to_stage, evidence, confidence) VALUES (?,?,?,?,?,?,?,?)')
      .run(NOW - agoH * 3600, 'ai', cid(org), org, from, to, ev, conf);
  act('半山小酒馆', '谈价', '已发', '「成交，合同发我。预付我周一转你」', '高', 30);
  act('山葵食堂', '谈价', '谈价', '「价格能不能再谈一下，这个月预算有点紧」', '高', 26);
  act('锅炉房烧烤', '已发', '结账', '成片链接已发 →「收到」', '中', 216);

  /* 演示库补几条虚构探店消息（只写 data-demo 的 wechat.sqlite），让「AI 依证据推进」可现场验收 */
  try {
    const { DatabaseSync } = require('node:sqlite');
    const path = require('path');
    const wx = new DatabaseSync(path.join(process.env.WX_DATA || 'data-demo', 'wechat.sqlite'));
    try {
      const ins = wx.prepare('INSERT INTO msg(chat, ts, sender, kind, text, mention) VALUES (?,?,?,?,?,?)');
      ins.run('wxid_demo_zhao', NOW - 30 * 3600, 'wxid_demo_zhao', 'text', '我们想元旦前后发一条定食双人餐的视频', 0);
      ins.run('wxid_demo_zhao', NOW - 29 * 3600, 'wxid_demo_self', 'text', '可以～12-28 有拍摄位，报价单今晚发您', 0);
      ins.run('wxid_demo_zhao', NOW - 3 * 3600, 'wxid_demo_zhao', 'text', '价格能不能再谈一下，这个月预算有点紧', 0);
      ins.run('wxid_demo_zhao', NOW - 1 * 3600, 'wxid_demo_zhao', 'text', '行，那就 3500 成交，档期 12-28 帮我留着', 0);
      ins.run('wxid_demo_wu', NOW - 2 * 3600, 'wxid_demo_wu', 'app', '<appmsg><type>2000</type><wcpayinfo><feedesc>￥1400.00</feedesc><transferid>demo1400</transferid></wcpayinfo></appmsg>', 0);
      ins.run('wxid_demo_chen', NOW - 2 * 3600, 'wxid_demo_self', 'text', '发布链接：https://v.douyin.com/iDemo2026/ 湖畔烤鱼年前专场预告', 0);
      ins.run('wxid_demo_yu', NOW - 4 * 3600, 'wxid_demo_yu', 'text', '老板想找你拍条探店视频，预算大概 3000，下周三档期有吗', 0);
      console.log('演示库已补 7 条消息（AI 推进 / 转账核销 / 发布链接 / 高置信自动建档证据）');
    } finally { wx.close(); }
  } catch (e) { console.log('跳过演示消息注入：' + e.message); }
  console.log('CRM 演示数据已写入 ' + db.DIR);
} finally { cdb.close(); }
