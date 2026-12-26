'use strict';
/*
 * 关系分析：从聊天记录算「群 ↔ 我」「联系人 ↔ 我」的关系强度与角色。
 * 全部指标可解释、可复算；人工标签与重要度覆盖自动判定，落在 manage.json。
 */
const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');
const paths = require('../wxkey/paths');
const manage = require('./manage');

const STORE = path.join(paths.DATA, 'wechat.sqlite');
const DAY = 86400;
const GAP = 2 * 3600;            // 超过 2 小时算新话题
let cache = { key: '', data: null };

function median(arr) {
  if (!arr.length) return null;
  const a = arr.slice().sort((x, y) => x - y);
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : Math.round((a[m - 1] + a[m]) / 2);
}
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const logScale = (n, cap) => clamp(Math.log(1 + n) / Math.log(1 + cap), 0, 1);

function band(score) {
  if (score >= 70) return '核心圈';
  if (score >= 45) return '常联系';
  if (score >= 20) return '偶尔';
  return '沉寂';
}

function compute() {
  // 缓存键同时看索引库与人工层：改了人工判定必须立刻反映
  let key = '';
  try {
    key = fs.statSync(STORE).mtimeMs + ':' + (fs.existsSync(manage.FILE) ? fs.statSync(manage.FILE).mtimeMs : 0);
  } catch (e) { return { groups: [], people: [], self: null }; }
  if (cache.data && cache.key === key) return cache.data;

  const db = new DatabaseSync(STORE, { readOnly: true });
  try {
    const meta = {};
    for (const r of db.prepare('SELECT k, v FROM meta').all()) meta[r.k] = r.v;
    const self = meta.selfWxid;
    const chats = new Map(db.prepare('SELECT * FROM chat').all().map(c => [c.username, c]));
    const contacts = new Map(db.prepare('SELECT * FROM contact').all().map(c => [c.username, c]));

    const acc = new Map();
    const ensure = (u) => {
      if (!acc.has(u)) acc.set(u, {
        total: 0, mine: 0, theirs: 0, last: 0, lastMine: 0,
        mentions: 0, mentionsReplied: 0, pendingMentionTs: 0,
        myStarts: 0, theirStarts: 0, latencies: [], theirLatencies: [],
        prevTs: 0, prevSender: '', days: new Set(),
      });
      return acc.get(u);
    };

    const stmt = db.prepare('SELECT chat, ts, sender, mention FROM msg ORDER BY chat, ts');
    for (const r of stmt.iterate()) {
      const a = ensure(r.chat);
      const mine = r.sender === self;
      a.total++;
      if (mine) a.mine++; else a.theirs++;
      a.last = r.ts;
      if (mine) a.lastMine = r.ts;
      a.days.add(Math.floor(r.ts / DAY));
      if (a.prevTs && r.ts - a.prevTs > GAP) { if (mine) a.myStarts++; else a.theirStarts++; }
      if (a.prevTs) {
        if (mine && a.prevSender !== self) a.latencies.push(r.ts - a.prevTs);
        if (!mine && a.prevSender === self) a.theirLatencies.push(r.ts - a.prevTs);
      }
      if (r.mention) {
        a.mentions++;
        if (!a.pendingMentionTs) a.pendingMentionTs = r.ts;
      }
      if (mine && a.pendingMentionTs) { a.mentionsReplied++; a.pendingMentionTs = 0; }
      a.prevTs = r.ts; a.prevSender = r.sender;
    }

    const now = Math.floor(Date.now() / 1000);
    const chatOv = manage.overrides('chat');
    const ctOv = manage.overrides('contact');
    const freshness = (ts) => ts ? clamp(1 - (now - ts) / (90 * DAY), 0, 1) : 0;

    // 共同群：按成员表统计
    const memberOf = new Map();
    for (const r of db.prepare('SELECT chat, member FROM chat_member').all()) {
      const s = memberOf.get(r.member) || new Set();
      s.add(r.chat); memberOf.set(r.member, s);
    }
    const myGroups = memberOf.get(self) || new Set();

    const groups = [];
    const people = [];

    for (const [u, c] of chats) {
      const a = acc.get(u);
      if (!a || !a.total) continue;
      const ov = (c.is_group ? chatOv[u] : Object.assign({}, chatOv[u] || {}, ctOv[u] || {})) || {};
      const share = a.total ? a.mine / a.total : 0;
      const fresh = freshness(a.last);
      const replyMedian = median(a.latencies);
      const theirMedian = median(a.theirLatencies);

      if (c.is_group) {
        const m30 = db.prepare('SELECT COUNT(*) n FROM msg WHERE chat = ? AND ts > ?').get(u, now - 30 * DAY).n;
        const score = Math.round(
          share * 30 +
          logScale(m30, 500) * 25 +
          fresh * 20 +
          logScale(a.myStarts, 40) * 15 +
          (a.pendingMentionTs ? 10 : 0)
        );
        const role = c.owner === self ? '群主'
          : share >= 0.15 ? '活跃参与'
          : share > 0 ? '偶尔发言'
          : '长期潜水';
        groups.push({
          key: u, name: c.name, category: c.category, members: c.members,
          total: a.total, mine: a.mine, share: Math.round(share * 1000) / 10,
          m30, mentions: a.mentions, mentionsReplied: a.mentionsReplied,
          pendingMention: !!a.pendingMentionTs,
          myStarts: a.myStarts, activeDays: a.days.size,
          last: a.last, lastMine: a.lastMine,
          replyMedian, role, score: clamp(score, 0, 100), band: band(score),
          manual: { relation: ov.relation || '', importance: ov.importance || 0, note: ov.relationNote || '' },
        });
      } else {
        const ct = contacts.get(u) || {};
        const shared = [...(memberOf.get(u) || [])].filter(g => myGroups.has(g)).length;
        const balance = a.mine && a.theirs ? Math.min(a.mine, a.theirs) / Math.max(a.mine, a.theirs) : 0;
        const latencyScore = replyMedian == null ? 0.4 : clamp(1 - Math.log(1 + replyMedian / 60) / Math.log(1 + 720), 0, 1);
        const score = Math.round(
          logScale(a.total, 2000) * 30 +
          balance * 20 +
          latencyScore * 20 +
          logScale(shared, 8) * 10 +
          fresh * 20
        );
        const initiator = a.myStarts + a.theirStarts
          ? (a.myStarts / (a.myStarts + a.theirStarts)) : null;
        people.push({
          key: u, name: c.name || ct.name || u, relation: ct.relation || '', org: ct.org || '',
          total: a.total, mine: a.mine, theirs: a.theirs,
          balance: Math.round(balance * 1000) / 10,
          replyMedian, theirMedian, sharedGroups: shared,
          myStarts: a.myStarts, theirStarts: a.theirStarts,
          initiator: initiator == null ? null : Math.round(initiator * 1000) / 10,
          activeDays: a.days.size, last: a.last, lastMine: a.lastMine,
          score: clamp(score, 0, 100), band: band(score),
          manual: { relation: (ctOv[u] || {}).relation || '', importance: (ctOv[u] || {}).importance || (chatOv[u] || {}).importance || 0, note: (ctOv[u] || {}).relationNote || '' },
        });
      }
    }

    groups.sort((x, y) => y.score - x.score);
    people.sort((x, y) => y.score - x.score);
    const data = { self, builtAt: new Date().toISOString(), groups, people };
    cache = { key, data };
    return data;
  } finally { db.close(); }
}

function one(kind, key) {
  const d = compute();
  const list = kind === 'group' ? d.groups : d.people;
  return list.find(x => x.key === key) || null;
}

module.exports = { compute, one, band };
