'use strict';
const { LABEL: CHANNEL_LABEL } = require('./channel');
const channelLabel = (c) => CHANNEL_LABEL[c.channel] || '单聊';
/*
 * 构建：解密库 → 统一模型 → 本地索引库 + 本体 + 页面快照 + 回复建议。
 * 入口：node core/build.js [--quiet]
 */
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const paths = require('../wxkey/paths');
const { extract } = require('./extract');
const { buildOntology } = require('./ontology');
const manage = require('./manage');
const { buildSuggestions } = require('./suggest');
const config = require('./config');
const { kindLabel } = require('./schema');

const STORE = path.join(paths.DATA, 'wechat.sqlite');
const SNAPSHOT = path.join(paths.DATA, 'wechat.json');
const ONTOLOGY = path.join(paths.DATA, 'ontology.json');
const GRAPH = path.join(paths.DATA, 'graph.json');

function writeStore(model, ontology) {
  paths.ensureDir(paths.DATA);
  const tmp = STORE + '.tmp-' + process.pid;
  fs.rmSync(tmp, { force: true });
  const db = new DatabaseSync(tmp);
  db.exec(`
    PRAGMA journal_mode=OFF;
    PRAGMA synchronous=OFF;
    CREATE TABLE meta(k TEXT PRIMARY KEY, v TEXT);
    CREATE TABLE contact(username TEXT PRIMARY KEY, name TEXT, nick TEXT, alias TEXT, relation TEXT,
                         org TEXT, tags TEXT, note TEXT, pinned INTEGER, msgs INTEGER, last_ts INTEGER, manual_relation INTEGER);
    CREATE TABLE chat(username TEXT PRIMARY KEY, name TEXT, is_group INTEGER, members INTEGER,
                      msg_count INTEGER, last_ts INTEGER, unread INTEGER, summary TEXT,
                      category TEXT, auto_category TEXT, org TEXT, project TEXT, pending_mention INTEGER,
                      tags TEXT, status TEXT, note TEXT, pinned INTEGER, manual_category INTEGER, owner TEXT,
                      my_alias TEXT, my_alias_votes INTEGER, channel TEXT);
    CREATE TABLE chat_member(chat TEXT, member TEXT, PRIMARY KEY(chat, member));
    CREATE TABLE msg(id INTEGER PRIMARY KEY, chat TEXT, ts INTEGER, sender TEXT, kind TEXT, text TEXT, mention INTEGER, xml TEXT);
    CREATE INDEX idx_msg_chat ON msg(chat, ts);
    CREATE INDEX idx_msg_ts ON msg(ts);
  `);

  const nodeByKey = new Map(ontology.ontology.nodes.map(n => [n.type + ':' + n.key, n]));
  const catOf = (u) => { const n = nodeByKey.get('group:' + u); return n ? n.category : ''; };
  const orgOf = (u) => { const n = nodeByKey.get('group:' + u); return n ? n.org : ''; };
  const projOf = (u) => { const n = nodeByKey.get('group:' + u); return n ? n.project : ''; };
  const pendOf = (u) => { const n = nodeByKey.get('group:' + u); return n && n.pendingMention ? 1 : 0; };

  db.exec('BEGIN');
  const insMeta = db.prepare('INSERT OR REPLACE INTO meta(k, v) VALUES (?, ?)');
  insMeta.run('builtAt', new Date().toISOString());
  insMeta.run('account', model.account);
  insMeta.run('selfWxid', model.self.wxid);
  insMeta.run('selfName', model.self.name);
  insMeta.run('stats', JSON.stringify(model.stats));

  const insContact = db.prepare(`INSERT OR REPLACE INTO contact(username, name, nick, alias, relation, org, tags, note, pinned, msgs, last_ts, manual_relation)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
  for (const c of model.contacts) {
    const node = nodeByKey.get('person:' + c.username) || {};
    insContact.run(c.username, c.remark || c.nick || c.username, c.nick || '', c.alias || '',
      node.role || '', node.org || '', JSON.stringify(node.tags || []), node.note || '',
      node.pinned ? 1 : 0, node.msgs || 0, node.lastTs || 0, node.manualRelation ? 1 : 0);
  }

  const insChat = db.prepare(`INSERT OR REPLACE INTO chat(username, name, is_group, members, msg_count, last_ts, unread, summary,
    category, auto_category, org, project, pending_mention, tags, status, note, pinned, manual_category, owner, my_alias, my_alias_votes, channel)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const insMember = db.prepare('INSERT OR REPLACE INTO chat_member(chat, member) VALUES (?,?)');
  const nodeOf = (u) => nodeByKey.get('group:' + u) || nodeByKey.get('person:' + u) || {};
  for (const c of model.chats) {
    const n = nodeOf(c.username);
    insChat.run(c.username, c.name, c.isGroup ? 1 : 0, c.members.length, c.msgCount, c.lastTs, c.unread,
      c.summary || '', n.category || (c.isGroup ? '' : channelLabel(c)), n.autoCategory || '', n.org || '', n.project || '', pendOf(c.username),
      JSON.stringify(n.tags || []), n.status || 'active', n.note || '', n.pinned ? 1 : 0, n.manualCategory ? 1 : 0, c.owner || '',
      c.myAlias || '', c.myAliasVotes || 0, c.channel || 'direct');
    for (const m of c.members) insMember.run(c.username, m);
  }

  const insMsg = db.prepare('INSERT INTO msg(chat, ts, sender, kind, text, mention, xml) VALUES (?,?,?,?,?,?,?)');
  for (const [chat, msgs] of model.msgs) {
    for (const m of msgs) {
      insMsg.run(chat, m.ts, m.sender || '', m.kind, m.text || kindLabel(m.kind), m.mention ? 1 : 0, m.xml || '');
    }
  }
  db.exec('COMMIT');
  db.close();
  fs.renameSync(tmp, STORE);
  try { fs.chmodSync(STORE, 0o600); } catch (e) {}
  return STORE;
}

function buildSnapshot(model, ontology, suggestions) {
  const now = Math.floor(Date.now() / 1000);
  const nodeByKey = new Map(ontology.ontology.nodes.map(n => [n.type + ':' + n.key, n]));
  const chats = model.chats.map(c => {
    const node = nodeByKey.get('group:' + c.username) || nodeByKey.get('person:' + c.username) || {};
    return {
      username: c.username, name: c.name, isGroup: c.isGroup,
      members: c.members.length, msgs: c.msgCount, lastTs: c.lastTs, unread: c.unread,
      category: node.category || (c.isGroup ? '其他群' : channelLabel(c)),
      channel: c.channel || 'direct',
      appTally: c.appTally || null,
      autoCategory: node.autoCategory || '',
      manualCategory: !!node.manualCategory,
      org: node.org || '', project: node.project || '',
      tags: node.tags || [], status: node.status || 'active', note: node.note || '', pinned: !!node.pinned,
      m7: node.m7 || 0, m30: node.m30 || 0, m90: node.m90 || 0, mine90: node.mine90 || 0,
      pendingMention: !!node.pendingMention,
      lastMentionAt: node.lastMentionAt || 0,
      lastMentionText: node.lastMentionText || '',
      role: node.role || '',
    };
  }).sort((a, b) => (b.pinned - a.pinned) || (b.lastTs - a.lastTs));

  const mentions = [];
  for (const [chat, msgs] of model.msgs) {
    const meta = chats.find(c => c.username === chat);
    for (let i = msgs.length - 1; i >= 0 && mentions.length < 500; i--) {
      const m = msgs[i];
      if (!m.mention) continue;
      if (m.ts < now - 60 * 86400) break;
      const senderRec = model.contacts.find(x => x.username === m.sender);
      mentions.push({
        chat, chatName: meta ? meta.name : chat,
        category: meta ? meta.category : '',
        ts: m.ts, from: m.sender,
        fromLabel: senderRec ? (senderRec.remark || senderRec.nick || m.sender) : (m.sender || ''),
        text: m.text.slice(0, 400),
      });
    }
  }
  mentions.sort((a, b) => b.ts - a.ts);

  const hours = new Array(24).fill(0);
  const days = new Map();
  for (const [, msgs] of model.msgs) {
    for (const m of msgs) {
      if (!m.ts) continue;
      const d = new Date(m.ts * 1000);
      hours[d.getHours()] += 1;
      const key = d.toISOString().slice(0, 10);
      days.set(key, (days.get(key) || 0) + 1);
    }
  }
  const daySeries = [...days.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-60);

  return {
    generatedAt: new Date().toISOString(),
    self: model.self,
    account: model.account,
    stats: Object.assign({}, model.stats, {
      chats: chats.length,
      groups: chats.filter(c => c.isGroup).length,
      pendingMentions: chats.filter(c => c.pendingMention).length,
      archived: chats.filter(c => c.status === 'archived').length,
      ignored: chats.filter(c => c.status === 'ignored').length,
      tagged: chats.filter(c => (c.tags || []).length).length,
      suggestions: suggestions.stats,
    }),
    tags: manage.aggregate(),
    chats,
    mentions,
    rhythm: { hours, days: daySeries },
    ontologyStats: ontology.stats,
  };
}

function build({ quiet, model: given } = {}) {
  const t0 = Date.now();
  const log = (...a) => { if (!quiet) console.log(...a); };

  // 传入 model 时跳过抽取：演示夹具与测试用同一条构建链路，不另写一套
  const model = given || extract();
  if (!given) log('· 抽取解密库 …');
  // 迁移/新库常缺群名（contact 无记录）：人工/AI 补的名字覆盖优先于 ID 回退
  const chatOv0 = manage.overrides('chat');
  for (const c of model.chats) {
    const ov = chatOv0[c.username];
    if (ov && ov.name) c.name = ov.name;
  }
  log(`  ${model.stats.messages} 条消息 / ${model.stats.chats} 会话 / ${model.stats.contacts} 联系人`);

  log('· 构建个人本体 …');
  const ontology = buildOntology(model, {
    chatOverrides: manage.overrides('chat'),
    contactOverrides: manage.overrides('contact'),
  });
  log(`  ${ontology.stats.nodes} 节点 / ${ontology.stats.edges} 边（可视化裁剪后 ${ontology.stats.graphNodes}/${ontology.stats.graphEdges}）`);

  log('· 回复建议 …');
  const suggestions = buildSuggestions(model, ontology, { maxWaitHours: config.load().need.maxWaitHours });
  log(`  待回复 ${suggestions.stats.total}（充分 ${suggestions.stats.strong} / 偏弱 ${suggestions.stats.weak} / 未命中 ${suggestions.stats.none}）`);

  log('· 写本地索引库 …');
  writeStore(model, ontology);

  paths.ensureDir(paths.DATA);
  const snapshot = buildSnapshot(model, ontology, suggestions);
  paths.writeJsonPrivate(SNAPSHOT, snapshot);
  paths.writeJsonPrivate(ONTOLOGY, {
    version: ontology.version, builtAt: ontology.builtAt, rules: ontology.rules,
    self: ontology.self, stats: ontology.stats, ontology: ontology.ontology,
  });
  paths.writeJsonPrivate(GRAPH, { builtAt: ontology.builtAt, self: ontology.self, stats: ontology.stats, graph: ontology.graph });

  const result = {
    ok: true,
    ms: Date.now() - t0,
    stats: snapshot.stats,
    output: { store: STORE, snapshot: SNAPSHOT, ontology: ONTOLOGY, graph: GRAPH },
  };
  fs.writeFileSync(path.join(paths.DATA, 'build-result.json'), JSON.stringify(result, null, 2), { mode: 0o600 });
  return result;
}

module.exports = { build, STORE, SNAPSHOT, ONTOLOGY, GRAPH };

if (require.main === module) {
  try {
    const r = build({ quiet: process.argv.includes('--quiet') });
    console.log(JSON.stringify({ ok: r.ok, ms: r.ms, stats: r.stats }, null, 2));
  } catch (e) {
    console.error(JSON.stringify({ ok: false, error: e.message }, null, 2));
    process.exitCode = 1;
  }
}
