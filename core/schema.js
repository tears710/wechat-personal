'use strict';
/*
 * 微信 4.2.x 库结构适配层（在本机 4.2.2 上核对过）。
 * 先按候选列自省，取不到再退回固定表名——小版本升级通常不需要改这里。
 *
 * 实测要点：
 *   contact.db  contact(联系人+群) / chat_room(群) / chatroom_member(room_id,member_id → name2id) / name2id
 *   session.db  SessionTable(username, sort_timestamp, unread_count, summary, last_msg_sender…)
 *   message.db  Msg_<md5(username)>(create_time, real_sender_id, message_content, compress_content,
 *               source, WCDB_CT_message_content, WCDB_CT_source)
 *   message_resource.db  SenderName2Id(rowid→user_name) / ChatName2Id(rowid→user_name)
 */
const db = require('./db');

function pickCol(cols, cands) {
  const lower = cols.map(c => c.toLowerCase());
  for (const c of cands) {
    const i = lower.indexOf(c.toLowerCase());
    if (i >= 0) return cols[i];
  }
  return null;
}

function findTable(conn, needCols) {
  for (const name of db.tableNames(conn)) {
    if (name.startsWith('sqlite_')) continue;
    const cols = db.columns(conn, name).map(c => c.name);
    const lower = cols.map(c => c.toLowerCase());
    if (needCols.every(n => lower.includes(n.toLowerCase()))) return { name, cols };
  }
  return null;
}

function filesByGroup(group, re) {
  return db.listDecrypted().filter(d => d.group === group && (!re || re.test(d.name)));
}

/* ------------------------------- contacts -------------------------------- */
function readContacts() {
  const out = { contacts: new Map(), chatrooms: new Map(), members: new Map(), idMap: new Map() };
  const f = filesByGroup('contact', /^contact\.db$/)[0];
  if (!f) return out;
  const conn = db.open(f.path);
  try {
    // 联系人 / 群基础信息
    const t = findTable(conn, ['username', 'nick_name']) || findTable(conn, ['username']);
    if (t) {
      const cols = t.cols;
      const cUser = pickCol(cols, ['username', 'user_name']);
      const cNick = pickCol(cols, ['nick_name', 'nickname']);
      const cRemark = pickCol(cols, ['remark']);
      const cAlias = pickCol(cols, ['alias']);
      const cType = pickCol(cols, ['local_type', 'type']);
      const cDesc = pickCol(cols, ['description']);
      const sql = `SELECT "${cUser}" u, ${cNick ? `"${cNick}"` : 'NULL'} n, ${cRemark ? `"${cRemark}"` : 'NULL'} r, ` +
        `${cAlias ? `"${cAlias}"` : 'NULL'} a, ${cType ? `"${cType}"` : 'NULL'} t, ${cDesc ? `"${cDesc}"` : 'NULL'} d FROM "${t.name}"`;
      for (const row of db.tryAll(conn, sql)) {
        if (!row.u) continue;
        const rec = {
          username: String(row.u),
          nick: db.decodeText(row.n),
          remark: db.decodeText(row.r),
          alias: db.decodeText(row.a),
          localType: row.t,
          desc: db.decodeText(row.d),
        };
        if (rec.username.endsWith('@chatroom')) out.chatrooms.set(rec.username, rec);
        else out.contacts.set(rec.username, rec);
      }
    }
    // 群（chat_room 比 contact 更权威）
    const ct = findTable(conn, ['username', 'owner']);
    if (ct) {
      for (const row of db.tryAll(conn, `SELECT "${pickCol(ct.cols, ['username'])}" u, "${pickCol(ct.cols, ['owner'])}" o FROM "${ct.name}"`)) {
        if (!row.u) continue;
        const u = String(row.u);
        const prev = out.chatrooms.get(u) || { username: u, nick: '', remark: '', alias: '', localType: 2, desc: '' };
        prev.owner = String(row.o || '');
        out.chatrooms.set(u, prev);
      }
    }
    // name2id：rowid → username
    const nt = db.tableNames(conn).find(n => /^name2id$/i.test(n));
    if (nt) {
      const cUser = pickCol(db.columns(conn, nt).map(c => c.name), ['username', 'user_name']);
      for (const row of db.tryAll(conn, `SELECT rowid rid, "${cUser}" u FROM "${nt}"`)) out.idMap.set(Number(row.rid), String(row.u));
    }
    // 群成员：room_id / member_id 都是 name2id.rowid
    const mt = findTable(conn, ['room_id', 'member_id']) || findTable(conn, ['chatroom', 'member']);
    if (mt) {
      const cRoom = pickCol(mt.cols, ['room_id', 'chatroom']);
      const cMem = pickCol(mt.cols, ['member_id', 'member']);
      for (const row of db.tryAll(conn, `SELECT "${cRoom}" r, "${cMem}" m FROM "${mt.name}"`)) {
        const room = out.idMap.get(Number(row.r)) || String(row.r);
        const member = out.idMap.get(Number(row.m)) || String(row.m);
        if (!room || !member) continue;
        const set = out.members.get(room) || new Set();
        set.add(member);
        out.members.set(room, set);
      }
    }
  } finally { conn.close(); }
  return out;
}

/* ------------------------------- sessions -------------------------------- */
function readSessions() {
  const f = filesByGroup('session', /^session\.db$/)[0];
  if (!f) return [];
  const conn = db.open(f.path);
  try {
    // 优先带排序时间戳的会话表
    let t = findTable(conn, ['username', 'sort_timestamp']) || findTable(conn, ['username', 'last_timestamp']);
    if (!t) t = findTable(conn, ['username']);
    if (!t) return [];
    const cols = t.cols;
    const cUser = pickCol(cols, ['username']);
    const cSort = pickCol(cols, ['sort_timestamp', 'last_timestamp', 'timestamp']);
    const cUnread = pickCol(cols, ['unread_count', 'unread']);
    const cSummary = pickCol(cols, ['summary', 'digest']);
    const cSender = pickCol(cols, ['last_msg_sender']);
    const cLastType = pickCol(cols, ['last_msg_type']);
    const sel = [`"${cUser}" u`];
    if (cSort) sel.push(`"${cSort}" s`);
    if (cUnread) sel.push(`"${cUnread}" uc`);
    if (cSummary) sel.push(`"${cSummary}" sm`);
    if (cSender) sel.push(`"${cSender}" ls`);
    if (cLastType) sel.push(`"${cLastType}" lt`);
    const rows = db.tryAll(conn, `SELECT ${sel.join(', ')} FROM "${t.name}"`);
    return rows.filter(r => r.u).map(r => ({
      username: String(r.u),
      nick: '',
      remark: '',
      sortTs: Number(r.s || 0),
      unread: Number(r.uc || 0),
      summary: db.decodeText(r.sm).slice(0, 200),
      lastSender: r.ls ? String(r.ls) : '',
      lastType: r.lt != null ? Number(r.lt) : null,
      isGroup: String(r.u).endsWith('@chatroom'),
    }));
  } finally { conn.close(); }
}

/* ------------------------------- messages -------------------------------- */
function messageDbs() {
  return filesByGroup('message', /^message_\d+\.db$/).concat(filesByGroup('message', /^biz_message_\d+\.db$/));
}

/** 资源库里的 rowid → user_name 映射（4.2 把发送者映射挪到了 message_resource.db） */
function readResourceNames() {
  const res = { senders: new Map(), chats: new Map() };
  const f = filesByGroup('message', /^message_resource\.db$/)[0];
  if (!f) return res;
  const conn = db.open(f.path);
  try {
    for (const name of db.tableNames(conn)) {
      const cols = db.columns(conn, name).map(c => c.name);
      const cUser = pickCol(cols, ['user_name', 'username']);
      if (!cUser) continue;
      const target = /sender/i.test(name) ? res.senders : (/chat/i.test(name) ? res.chats : null);
      if (!target) continue;
      for (const row of db.tryAll(conn, `SELECT rowid rid, "${cUser}" u FROM "${name}"`)) target.set(Number(row.rid), String(row.u));
    }
  } finally { conn.close(); }
  return res;
}

/** 单库内的 Name2Id（部分版本仍保留） */
function readName2Id(conn) {
  const map = new Map();
  const name = db.tableNames(conn).find(n => /^name2id$/i.test(n));
  if (!name) return map;
  const cUser = pickCol(db.columns(conn, name).map(c => c.name), ['user_name', 'username']);
  if (!cUser) return map;
  for (const row of db.tryAll(conn, `SELECT rowid rid, "${cUser}" u FROM "${name}"`)) map.set(Number(row.rid), String(row.u));
  return map;
}

function msgTables(conn) {
  return db.tableNames(conn).filter(n => /^Msg_[0-9a-f]{32}$/i.test(n));
}

/** 微信 4.x 会把变体塞进高位（如 0x500000031），先取低 16 位再分类 */
function baseType(type) {
  const n = Number(type) || 0;
  return n > 0xffff ? n % 0x10000 : n;
}

function classify(rawType, text) {
  const type = baseType(rawType);
  if (type === 1) {
    if (/<refermsg>/.test(text)) return 'quote';
    if (/<appmsg/.test(text)) return /<type>5<\/type>/.test(text) ? 'link' : 'app';
    return 'text';
  }
  const t = {
    3: 'image', 34: 'voice', 42: 'card', 43: 'video', 47: 'emoji', 48: 'location',
    49: 'app', 50: 'voip', 10000: 'system', 10002: 'system_name',
  };
  return t[type] || ('type' + type);
}

const KIND_LABEL = {
  text: '文本', image: '[图片]', voice: '[语音]', video: '[视频]', emoji: '[表情]',
  link: '[链接]', app: '[应用消息]', card: '[名片]', location: '[位置]', system: '[系统]',
  system_name: '[系统]', quote: '文本', voip: '[通话]',
};

function kindLabel(kind) { return KIND_LABEL[kind] || '[' + kind + ']'; }

module.exports = {
  readContacts, readSessions, messageDbs, readName2Id, readResourceNames, msgTables,
  classify, baseType, kindLabel, pickCol, findTable,
};
