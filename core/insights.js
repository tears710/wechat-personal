'use strict';
/*
 * 概览洞察：从「我该怎么办」的角度组织数据，而不是堆总量。
 * 谁在等我 / 我的注意力去哪了 / 关系在升温还是降温 / 什么时候回最合适。
 */
const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');
const paths = require('../wxkey/paths');

const STORE = path.join(paths.DATA, 'wechat.sqlite');
const DAY = 86400;
let cache = { key: '', data: null };

function compute() {
  let key = '';
  try { key = String(fs.statSync(STORE).mtimeMs); } catch (e) { return null; }
  if (cache.data && cache.key === key) return cache.data;

  const db = new DatabaseSync(STORE, { readOnly: true });
  try {
    const meta = {};
    for (const r of db.prepare('SELECT k, v FROM meta').all()) meta[r.k] = r.v;
    const self = meta.selfWxid;
    const now = Math.floor(Date.now() / 1000);
    const chats = new Map(db.prepare('SELECT * FROM chat').all().map(c => [c.username, c]));

    const snap = paths.readJson(path.join(paths.DATA, 'wechat.json'), { stats: {}, mentions: [] });
    const replies = paths.readJson(path.join(paths.DATA, 'replies.json'), { items: [] });

    // 谁在等我：待回复事件按等待时长排序
    const waiting = (replies.items || [])
      .filter(i => i.status === 'pending')
      .map(i => ({
        chat: i.chat, chatName: i.chatName, from: i.fromLabel, quote: i.quote,
        ts: i.ts, waited: now - i.ts, confidence: i.confidence,
        kind: i.mention ? (i.question ? '点名提问' : '点名') : '提问',
        hasDraft: !!i.draft,
      }))
      .sort((a, b) => b.waited - a.waited);

    // 我的注意力：近 7 天我发出的消息按会话分布
    const mine7 = db.prepare(`SELECT chat, COUNT(*) n FROM msg
      WHERE sender = ? AND ts > ? GROUP BY chat ORDER BY n DESC`).all(self, now - 7 * DAY);
    const mineTotal = mine7.reduce((a, b) => a + b.n, 0);
    const attention = mine7.slice(0, 6).map(r => ({
      chat: r.chat, name: (chats.get(r.chat) || {}).name || r.chat,
      n: r.n, share: mineTotal ? Math.round(r.n / mineTotal * 1000) / 10 : 0,
      isGroup: !!(chats.get(r.chat) || {}).is_group,
    }));

    // 关系温度：近 7 天 vs 前 7 天，双向消息量变化
    const recent = new Map(db.prepare('SELECT chat, COUNT(*) n FROM msg WHERE ts > ? GROUP BY chat').all(now - 7 * DAY).map(r => [r.chat, r.n]));
    const prior = new Map(db.prepare('SELECT chat, COUNT(*) n FROM msg WHERE ts > ? AND ts <= ? GROUP BY chat').all(now - 14 * DAY, now - 7 * DAY).map(r => [r.chat, r.n]));
    const moves = [];
    for (const [u, c] of chats) {
      const a = recent.get(u) || 0, b = prior.get(u) || 0;
      if (a + b < 12) continue;
      const delta = a - b;
      moves.push({ chat: u, name: c.name, isGroup: !!c.is_group, recent: a, prior: b, delta,
        ratio: b ? Math.round((a - b) / b * 100) : (a ? 100 : 0) });
    }
    const warming = moves.filter(m => m.delta > 0).sort((a, b) => b.delta - a.delta).slice(0, 4);
    const cooling = moves.filter(m => m.delta < 0).sort((a, b) => a.delta - b.delta).slice(0, 4);

    // 作息：我 vs 对方，按小时；给出建议回复时段
    const mineHours = new Array(24).fill(0);
    const theirHours = new Array(24).fill(0);
    for (const r of db.prepare('SELECT ts, sender FROM msg WHERE ts > ?').iterate(now - 30 * DAY)) {
      const h = new Date(r.ts * 1000).getHours();
      if (r.sender === self) mineHours[h]++; else theirHours[h]++;
    }
    let bestHour = 0, bestScore = -1;
    for (let h = 7; h <= 23; h++) {
      const s = mineHours[h] * 0.4 + theirHours[h] * 0.6;
      if (s > bestScore) { bestScore = s; bestHour = h; }
    }

    // 群覆盖：我参与过 vs 从未发言
    const groups = [...chats.values()].filter(c => c.is_group);
    const spoke = new Set(db.prepare('SELECT DISTINCT chat FROM msg WHERE sender = ?').all(self).map(r => r.chat));
    const silent = groups.filter(g => !spoke.has(g.username));
    const silentBusy = silent.filter(g => (recent.get(g.username) || 0) >= 20);

    const unread = [...chats.values()].reduce((a, c) => a + (c.unread || 0), 0);

    const data = {
      builtAt: new Date().toISOString(),
      today: {
        needMe: waiting.length,
        unread,
        pendingChats: (snap.stats && snap.stats.pendingMentions) || 0,
        newMsgs7: [...recent.values()].reduce((a, b) => a + b, 0),
        myMsgs7: mineTotal,
      },
      waiting: waiting.slice(0, 8),
      attention, attentionTotal: mineTotal,
      warming, cooling,
      rhythm: { mine: mineHours, theirs: theirHours, bestHour },
      coverage: {
        groups: groups.length,
        spoke: groups.filter(g => spoke.has(g.username)).length,
        silent: silent.length,
        silentBusy: silentBusy.slice(0, 5).map(g => ({ chat: g.username, name: g.name, recent: recent.get(g.username) || 0 })),
      },
      totals: snap.stats || {},
    };
    cache = { key, data };
    return data;
  } finally { db.close(); }
}

module.exports = { compute };
