'use strict';
/*
 * 实时感知：微信库文件变化 → 全量重解密（20 库 ~1s）→ 重建索引/本体/建议 → 推送事件。
 *
 * 为什么整库重解：WCDB 的 WAL 帧是非标准加密结构，帧级增量解密不可行；
 * 而全量重解足够快，换来的是「不会读到半条消息」的确定性。
 */
const fs = require('fs');
const path = require('path');
const paths = require('../wxkey/paths');
const wxm = require('../wxkey/wxmac');
const { build } = require('../core/build');
const { suggestForSession } = require('../core/suggest');

const STATE = path.join(paths.DATA, 'live-state.json');
const EVENTS = path.join(paths.DATA, 'live-events.jsonl');

function liveDbSignature() {
  const account = paths.currentAccount();
  const dbs = paths.findDbs(account.dbStorage);
  const parts = [];
  for (const d of dbs) {
    try {
      const st = fs.statSync(d.path);
      parts.push(d.group + '/' + d.name + ':' + st.size + '@' + Math.floor(st.mtimeMs));
    } catch (e) {}
  }
  return { sig: parts.join('|'), count: dbs.length };
}

function readState() { return paths.readJson(STATE, { seq: 0, sig: '', lastRunAt: null, lastOkAt: null, lastMs: null }); }

function appendEvent(ev) {
  paths.ensureDir(paths.DATA);
  fs.appendFileSync(EVENTS, JSON.stringify(ev) + '\n', { mode: 0o600 });
}

/** 跑一轮：变化才干活；force 强制 */
function tick({ force, quiet } = {}) {
  const t0 = Date.now();
  const state = readState();
  const { sig, count } = liveDbSignature();
  const changed = force || sig !== state.sig;
  const out = { at: new Date().toISOString(), changed, seq: state.seq, ok: true };
  if (!changed) {
    out.ms = Date.now() - t0;
    return out;
  }

  try {
    const rep = wxm.decrypt({});
    const built = build({ quiet: true });
    const seq = (state.seq || 0) + 1;
    const next = {
      seq, sig, lastRunAt: out.at, lastOkAt: out.at, lastMs: Date.now() - t0,
      decrypted: rep.decrypted.length, skipped: rep.skipped.length,
      stats: built.stats,
    };
    paths.writeJsonPrivate(STATE, next);
    Object.assign(out, { seq, decrypted: rep.decrypted.length, skipped: rep.skipped.length, stats: built.stats, ms: next.lastMs });
    appendEvent({ seq, at: out.at, stats: built.stats });
    if (!quiet) console.log(JSON.stringify(out));
  } catch (e) {
    out.ok = false;
    out.error = e.message;
    const next = Object.assign({}, state, { lastRunAt: out.at, lastError: e.message });
    paths.writeJsonPrivate(STATE, next);
    if (!quiet) console.log(JSON.stringify(out));
  }
  return out;
}

function sessionSuggestion(chatUser, lastText) {
  const snapshot = paths.readJson(path.join(paths.DATA, 'wechat.json'), null);
  if (!snapshot) return null;
  // 轻量重建检索语料：只用该会话快照不可行，这里按需读取索引库
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(path.join(paths.DATA, 'wechat.sqlite'), { readOnly: true });
  try {
    const rows = db.prepare('SELECT chat, ts, sender, text, kind FROM msg WHERE kind IN (\'text\',\'quote\') ORDER BY ts DESC LIMIT 20000').all();
    const model = {
      contacts: db.prepare('SELECT * FROM contact').all().map(r => ({ username: r.username, nick: r.nick, remark: r.name, alias: r.alias })),
      chats: db.prepare('SELECT * FROM chat').all().map(r => ({ username: r.username, name: r.name, isGroup: !!r.is_group })),
      msgs: new Map(),
      self: { wxid: snapshot.self.wxid, name: snapshot.self.name },
    };
    for (const r of rows.slice().reverse()) {
      const list = model.msgs.get(r.chat) || [];
      list.push({ ts: r.ts, sender: r.sender, kind: r.kind, text: r.text });
      model.msgs.set(r.chat, list);
    }
    return suggestForSession(model, chatUser, lastText);
  } finally {
    db.close();
  }
}

module.exports = { tick, liveDbSignature, readState, sessionSuggestion };

if (require.main === module) {
  const force = process.argv.includes('--force');
  const watchIdx = process.argv.indexOf('--watch');
  if (watchIdx > 0) {
    const sec = Number(process.argv[watchIdx + 1] || 60);
    console.log(JSON.stringify({ watch: sec }));
    tick({ force: true });
    setInterval(() => tick({}), sec * 1000);
  } else {
    tick({ force });
  }
}
