'use strict';
/*
 * 会话媒体：定位本机文件并判断可否直接预览。
 *
 * 实测（微信 4.2.2）：
 *   视频 msg/video/<月>/<md5>.mp4 与 <md5>_thumb.jpg 是明文，可直接播放；
 *   文件 msg/file/... 明文，可下载；
 *   图片 msg/attach/<chatMd5>/<月>/Img/*.dat 是 V2 加密容器（头 07 08 56 32），
 *   XML 里的 aeskey 用 AES-128-ECB/CBC 在 0..64 偏移都试过，未能还原 JPEG。
 *   所以图片如实标注「本机加密，暂不可预览」，不伪造缩略图、不去 CDN 取。
 */
const fs = require('fs');
const path = require('path');
const db = require('./db');
const paths = require('../wxkey/paths');

const V2_MAGIC = Buffer.from([0x07, 0x08, 0x56, 0x32]);
let index = { at: 0, map: null };

function accountMsgDir() {
  const acc = paths.currentAccount();
  return path.join(acc.dir, 'msg');
}

/** 文件名 → 绝对路径。目录层级各版本不一，直接建索引最稳。 */
function fileIndex(force) {
  if (!force && index.map && Date.now() - index.at < 5 * 60 * 1000) return index.map;
  const root = accountMsgDir();
  const map = new Map();
  const walk = (dir, depth) => {
    if (depth > 4) return;
    let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const e of ents) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (!map.has(e.name)) map.set(e.name, p);
    }
  };
  walk(root, 0);
  index = { at: Date.now(), map };
  return map;
}

function hardlinkRow(kind, md5) {
  const f = db.listDecrypted().find(d => d.name === 'hardlink.db');
  if (!f || !md5) return null;
  const table = kind === 'video' ? 'video_hardlink_info_v4' : kind === 'file' ? 'file_hardlink_info_v4' : 'image_hardlink_info_v4';
  const c = db.open(f.path);
  try {
    return db.tryGet(c, `SELECT file_name, file_size, dir1, dir2 FROM ${table} WHERE md5 = ?`, [md5]) || null;
  } finally { c.close(); }
}

/** 取某条消息的原始 XML（store 里只存了正文，媒体属性要回源库） */
function rawMessage(chat, ts) {
  const table = 'Msg_' + db.md5(chat);
  for (const f of db.listDecrypted().filter(d => /^message_\d+\.db$/.test(d.name) || /^biz_message_\d+\.db$/.test(d.name))) {
    const c = db.open(f.path);
    try {
      if (!db.tableNames(c).includes(table)) continue;
      const r = db.tryGet(c, `SELECT local_type, message_content, compress_content FROM "${table}" WHERE create_time = ? LIMIT 1`, [ts]);
      if (!r) continue;
      const xml = db.decodeText(r.message_content) || db.decodeText(r.compress_content);
      return { type: Number(r.local_type), xml };
    } finally { c.close(); }
  }
  return null;
}

/** 权威链路：message_resource.db 的 packed_info 里带本地文件基名 */
function resourceId(chat, ts, type) {
  const f = db.listDecrypted().find(d => d.name === 'message_resource.db');
  if (!f) return null;
  const c = db.open(f.path);
  try {
    const rows = db.tryAll(c, 'SELECT packed_info, message_local_type FROM MessageResourceInfo WHERE message_create_time = ?', [ts]);
    for (const r of rows) {
      if (type && Number(r.message_local_type) !== type) continue;
      const txt = db.decodeText(r.packed_info);
      const m = txt.match(/[0-9a-f]{32}/);
      if (m) return m[0];
    }
    return null;
  } finally { c.close(); }
}

const attr = (xml, name) => {
  const m = String(xml || '').match(new RegExp('\\b' + name + '="([^"]*)"'));
  return m ? m[1] : '';
};

/** 返回 {kind, status, file, size, mime, thumb, reason} */
function resolve(chat, ts) {
  const raw = rawMessage(chat, ts);
  if (!raw) return { kind: 'unknown', status: 'missing', reason: '找不到这条消息' };
  const base = db.classify ? null : null;
  const type = raw.type;
  const xml = raw.xml;
  const idx = fileIndex();

  if (type === 3) {
    const rid = resourceId(chat, ts, 3);
    const md5 = attr(xml, 'md5');
    const row = hardlinkRow('image', md5);
    const plain = rid ? (idx.get(rid + '.jpg') || idx.get(rid + '.png') || idx.get(rid)) : null;
    if (plain) return { kind: 'image', status: 'ready', file: plain, size: fs.statSync(plain).size, mime: 'image/jpeg' };
    const file = row ? idx.get(row.file_name) : (rid ? idx.get(rid + '.dat') : null);
    if (!file) return { kind: 'image', status: 'missing', reason: '本机没有这张图的缓存' };
    const head = Buffer.alloc(4);
    const fd = fs.openSync(file, 'r'); fs.readSync(fd, head, 0, 4, 0); fs.closeSync(fd);
    if (head.equals(V2_MAGIC)) {
      return { kind: 'image', status: 'encrypted', file, size: row ? row.file_size : fs.statSync(file).size,
        reason: '微信 4.x 把图片存成 V2 加密容器，尚未解出；不联网取图，所以这里不显示。' };
    }
    return { kind: 'image', status: 'ready', file, size: row.file_size, mime: 'image/jpeg' };
  }

  if (type === 43) {
    const rid = resourceId(chat, ts, 43) || attr(xml, 'md5') || attr(xml, 'rawmd5');
    const file = rid ? idx.get(rid + '.mp4') : null;
    const thumb = rid ? idx.get(rid + '_thumb.jpg') : null;
    if (file) return { kind: 'video', status: 'ready', file, thumb, size: fs.statSync(file).size, mime: 'video/mp4' };
    if (thumb) return { kind: 'video', status: 'thumb_only', file: thumb, thumb, size: fs.statSync(thumb).size, mime: 'image/jpeg',
      reason: '视频本体没下载到本机，只有封面。' };
    return { kind: 'video', status: 'missing', reason: '本机没有这个视频' };
  }

  if (type === 34) {
    return { kind: 'voice', status: 'unsupported', reason: '语音是 silk 格式，浏览器不能直接播；需要转码后再开。' };
  }

  if (type === 49) {
    const title = (xml.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '';
    const md5 = attr(xml, 'md5');
    const rid = resourceId(chat, ts, 49);
    const row = hardlinkRow('file', md5);
    const file = (row ? idx.get(row.file_name) : null) || (rid ? idx.get(rid) : null);
    if (file) return { kind: 'file', status: 'ready', file, name: row.file_name, size: row.file_size, mime: 'application/octet-stream', title };
    return { kind: 'file', status: 'missing', reason: '本机没有这个文件', title };
  }

  return { kind: 'other', status: 'unsupported', reason: '这类消息没有可预览的附件' };
}

module.exports = { resolve, fileIndex, rawMessage, V2_MAGIC };
