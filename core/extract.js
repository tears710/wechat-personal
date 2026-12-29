'use strict';
const channel = require('./channel');
/*
 * 从解密库抽取全量数据 → 统一模型。
 * 只读；不做任何写回微信库的动作。
 */
const fs = require('fs');
const db = require('./db');
const schema = require('./schema');
const paths = require('../wxkey/paths');

function cdata(s) { return s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1'); }
function tag(raw, name) {
  const m = raw.match(new RegExp('<' + name + '>([\\s\\S]*?)</' + name + '>'));
  return m ? cdata(m[1]).trim() : '';
}

/** 从原始 xml / 富文本里取一句可读的文本 */
function readableText(kind, raw) {
  if (!raw) return '';
  if (kind === 'text') return raw.trim();
  if (kind === 'quote') {
    const t = tag(raw, 'title');
    const c = tag(raw, 'content');
    const inner = (t || c || '').replace(/<[^>]+>/g, '').trim();
    const outer = raw.replace(/<refermsg>[\s\S]*?<\/refermsg>/, '').replace(/<[^>]+>/g, '').trim();
    return [inner ? '「' + inner + '」' : '', outer].filter(Boolean).join(' ');
  }
  if (kind === 'link' || kind === 'app') {
    const t = tag(raw, 'title');
    const d = tag(raw, 'des');
    return [t, d].filter(Boolean).join(' · ') || schema.kindLabel(kind);
  }
  return schema.kindLabel(kind);
}

function detectMention(rawSource, text, selfWxid, selfNames) {
  if (rawSource) {
    const src = cdata(rawSource);
    const m = src.match(/<atuserlist>([\s\S]*?)<\/atuserlist>/);
    if (m) {
      const ids = m[1].split(',').map(s => s.trim()).filter(Boolean);
      if (ids.includes(selfWxid)) return true;
      const aliasList = m[1].split(',').map(s => s.trim());
      if (selfNames.some(n => n && aliasList.includes(n))) return true;
    }
  }
  if (text) {
    for (const n of selfNames) {
      if (!n) continue;
      if (text.includes('@' + n)) return true;
    }
  }
  return false;
}

function extract({ onProgress } = {}) {
  const account = paths.currentAccount();
  const selfWxid = account.account.replace(/_[0-9a-f]{4}$/i, '');
  const { contacts, chatrooms, members, idMap } = schema.readContacts();
  const sessions = schema.readSessions();
  const res = schema.readResourceNames();

  const selfNames = new Set([selfWxid]);
  const me = contacts.get(selfWxid);
  if (me) { if (me.nick) selfNames.add(me.nick); if (me.remark) selfNames.add(me.remark); }
  const selfNameList = [...selfNames].filter(Boolean);

  // md5(username) → username，用于 Msg_ 表反查
  const md5ToUser = new Map();
  const addMd5 = (u) => { if (u) md5ToUser.set(db.md5(u), u); };
  for (const u of contacts.keys()) addMd5(u);
  for (const u of chatrooms.keys()) addMd5(u);
  for (const u of idMap.values()) addMd5(u);
  for (const s of sessions) addMd5(s.username);
  for (const u of res.chats.values()) addMd5(u);
  for (const u of res.senders.values()) addMd5(u);

  const chats = new Map();
  const ensureChat = (username) => {
    if (chats.has(username)) return chats.get(username);
    const isGroup = username.endsWith('@chatroom');
    const meta = (isGroup ? chatrooms : contacts).get(username) || {};
    const sess = sessions.find(s => s.username === username) || {};
    const rec = {
      username,
      isGroup,
      official: !isGroup && /^gh_/i.test(username),
      owner: meta.owner || '',
      name: meta.remark || sess.remark || meta.nick || sess.nick || username,
      nick: meta.nick || sess.nick || '',
      remark: meta.remark || sess.remark || '',
      lastTs: sess.sortTs || 0,
      unread: sess.unread || 0,
      summary: sess.summary || '',
      members: isGroup ? Array.from(members.get(username) || []) : [username],
      msgCount: 0,
    };
    chats.set(username, rec);
    return rec;
  };
  for (const s of sessions) ensureChat(s.username);
  for (const u of chatrooms.keys()) ensureChat(u);

  const msgs = new Map(); // chat → [msg]
  const aliasVotes = new Map(); // chat → Map(群昵称 → 次数)
  let total = 0;
  const perTable = [];

  for (const md of schema.messageDbs()) {
    const file = db.listDecrypted().find(d => d.group === 'message' && d.name === md.name);
    if (!file) continue;
    let conn;
    try { conn = db.open(file.path); } catch (e) { continue; }
    const name2id = new Map([...res.senders, ...schema.readName2Id(conn)]);
    const tables = schema.msgTables(conn);
    perTable.push({ db: md.name, n2i: name2id.size, tables: tables.length });
    for (const table of tables) {
      const hash = table.slice(4).toLowerCase();
      const chatUser = md5ToUser.get(hash) || ('unknown_' + hash.slice(0, 8));
      const cols = db.columns(conn, table).map(c => c.name);
      const cLocal = schema.pickCol(cols, ['local_id', 'localid', 'msg_id', 'server_id']);
      const cServer = schema.pickCol(cols, ['server_id', 'msgsvrid', 'serverid']);
      const cTime = schema.pickCol(cols, ['create_time', 'createTime', 'timestamp', 'sort_seq']);
      const cSender = schema.pickCol(cols, ['real_sender_id', 'sender', 'talker_id']);
      const cType = schema.pickCol(cols, ['local_type', 'type']);
      const cContent = schema.pickCol(cols, ['message_content', 'content']);
      const cCompress = schema.pickCol(cols, ['compress_content']);
      const cSource = schema.pickCol(cols, ['source', 'msg_source']);
      if (!cTime || (!cContent && !cCompress)) continue;
      const select = [`"${cTime}" t`];
      if (cLocal) select.push(`"${cLocal}" lid`);
      if (cServer) select.push(`"${cServer}" sid`);
      if (cSender) select.push(`"${cSender}" snd`);
      if (cType) select.push(`"${cType}" typ`);
      if (cContent) select.push(`"${cContent}" cnt`);
      if (cCompress) select.push(`"${cCompress}" cmp`);
      if (cSource) select.push(`"${cSource}" src`);
      const sql = `SELECT ${select.join(', ')} FROM "${table}" ORDER BY "${cTime}" ASC`;
      if (chatUser.startsWith('unknown_')) continue;   // 表哈希对不上任何联系人/会话，跳过
      const chat = ensureChat(chatUser);
      const list = msgs.get(chatUser) || [];
      let stmt;
      try { stmt = conn.prepare(sql); } catch (e) { continue; }
      if (stmt.setReadBigInts) stmt.setReadBigInts(true);
      for (const raw of stmt.iterate()) {
        const row = db.normRow(raw);
        const type = Number(row.typ ?? 0);
        let rawCnt = '';
        try { rawCnt = db.decodeText(row.cnt); } catch (e) { rawCnt = ''; }
        if (!rawCnt && row.cmp != null) { try { rawCnt = db.decodeText(row.cmp); } catch (e) {} }
        const kind = schema.classify(type, rawCnt);
        // appmsg 的 <type> 是权威信号：5=图文链接（公众号），33/36=小程序卡片
        if (kind === 'app' || kind === 'link') {
          const at = /<appmsg[\s\S]*?<type>(\d+)<\/type>/.exec(rawCnt);
          const n = at ? Number(at[1]) : 0;
          const t = chat.appTally || (chat.appTally = { mini: 0, article: 0, other: 0 });
          if (n === 33 || n === 36) t.mini++;
          else if (n === 5 || kind === 'link') t.article++;
          else t.other++;
        }
        let body = readableText(kind, rawCnt);
        let senderHint = '';
        if (chatUser.endsWith('@chatroom')) {
          const m = body.match(/^([^\n:：]{2,48})[:：]\n/);
          if (m) { senderHint = m[1].trim(); body = body.slice(m[0].length); }
        }
        const text = body.slice(0, 4000);
        let sourceRaw = '';
        try { sourceRaw = row.src != null ? db.decodeText(row.src) : ''; } catch (e) { sourceRaw = ''; }
        const senderWxid = row.snd != null ? (name2id.get(Number(row.snd)) || '') : '';
        const msg = {
          lid: row.lid != null ? String(row.lid) : '',
          sid: row.sid != null ? String(row.sid) : '',
          ts: Number(row.t || 0),
          sender: senderWxid,
          type,
          kind,
          text,
          senderHint,
          mention: detectMention(sourceRaw, text, selfWxid, selfNameList),
          xml: ['image', 'video', 'voice', 'app', 'link', 'file'].includes(kind) ? sourceRaw : '',
        };
        list.push(msg);
        total++;
      }
      list.sort((a, b) => a.ts - b.ts);
      msgs.set(chatUser, list);
      chat.msgCount = list.length;
      chat.channel = channel.channelOf(chat.username, chat.isGroup, channel.statsOf(list), chat.appTally);
      if (list.length) {
        const last = list[list.length - 1];
        chat.lastTs = Math.max(chat.lastTs, last.ts);
      }
      if (onProgress) onProgress({ chat: chatUser, count: list.length });
      msgs.set(chatUser, list);
    }
    conn.close();
  }

  const ov = (require('./manage').overrides('chat'));
  // 群昵称推断：本机没存 per-room 昵称，atuserlist 也为空，只能用可验证的邻接证据——
  // 「有人 @X 之后 30 分钟内是我接着发言」，且 X 不是其他成员的已知名字。累计票数 ≥2 才采纳。
  const knownNames = new Set();
  for (const c of contacts.values()) { if (c.nick) knownNames.add(c.nick); if (c.remark) knownNames.add(c.remark); }
  for (const n of selfNameList) knownNames.delete(n);
  const AT_RE = /@([^\s@，,。：:！!？?]{1,24})/g;
  for (const [chatUser, list] of msgs) {
    if (!chatUser.endsWith('@chatroom')) continue;
    const votes = new Map();
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      if (m.sender === selfWxid || !m.text) continue;
      const names = [...m.text.matchAll(AT_RE)].map(x => x[1].replace(/[\u2005\u2002\u00a0]/g, '').trim()).filter(Boolean);
      if (!names.length) continue;
      const myReply = list.slice(i + 1).find(x => x.sender === selfWxid && x.ts - m.ts <= 1800);
      if (!myReply) continue;
      for (const n of names) {
        if (knownNames.has(n) || n === '所有人') continue;
        votes.set(n, (votes.get(n) || 0) + 1);
      }
    }
    if (!votes.size) continue;
    const ranked = [...votes.entries()].sort((a, b) => b[1] - a[1]);
    const chat = chats.get(chatUser);
    if (!chat) continue;
    chat.myAliasCandidates = ranked.slice(0, 3).map(([text, n]) => ({ text, n }));
    if (ranked[0][1] >= 2) {
      chat.myAlias = ranked[0][0];
      chat.myAliasVotes = ranked[0][1];
      const names = [...selfNameList, chat.myAlias];
      for (const m of list) {
        if (!m.mention && m.sender !== selfWxid) m.mention = detectMention('', m.text, selfWxid, names);
      }
    }
  }

  for (const c of chats.values()) if (!c.channel) c.channel = channel.channelOf(c.username, c.isGroup, null, c.appTally);

  const chatList = [...chats.values()].filter(c => {
    const managed = ov[c.username] && Object.keys(ov[c.username]).length;
    if (c.msgCount > 0) return true;
    if (managed) return true;                       // 人工标记过就保留
    return !!(c.isGroup && c.members.length);
  });
  chatList.sort((a, b) => b.lastTs - a.lastTs);

  return {
    extractedAt: new Date().toISOString(),
    account: account.account,
    self: { wxid: selfWxid, name: me ? (me.remark || me.nick || selfWxid) : selfWxid, names: [...selfNames] },
    contacts: [...contacts.values()],
    chats: chatList,
    msgs,
    stats: { messages: total, chats: chatList.length, contacts: contacts.size, groups: [...chats.values()].filter(c => c.isGroup).length, perTable },
  };
}

module.exports = { extract, readableText, detectMention };
