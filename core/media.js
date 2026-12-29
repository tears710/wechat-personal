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
const crypto = require('crypto');
const db = require('./db');
const paths = require('../wxkey/paths');

const V2_MAGIC = Buffer.from([0x07, 0x08, 0x56, 0x32]);
let index = { at: 0, map: null };

/* ---------------- V2 解密（安装级 AES 密钥 + 单字节 XOR 尾段） ----------------
 * 结构：6B 魔数 + 4B aes_size(LE) + 4B xor_size(LE) + 1B pad + 数据三段。
 * 前段 AES-128-ECB（无填充），中段单字节 XOR，余段明文。
 * XOR 密钥用 JPEG 熵编码结构约束反推：正确密钥下 FF 后只允许 00(stuffing)/D0-D7(RST)。 */
function xorKeyOf(region) {
  const probe = region.slice(0, 65536);
  let best = null, bestBad = Infinity;
  for (let k = 0; k < 256; k++) {
    let bad = 0;
    for (let i = 0; i + 1 < probe.length; i++) {
      if ((probe[i] ^ k) !== 0xff) continue;
      const n = probe[i + 1] ^ k;
      if (n !== 0x00 && !(n >= 0xd0 && n <= 0xd7)) { bad++; if (bad >= bestBad) break; }
    }
    if (bad < bestBad) { bestBad = bad; best = k; if (bad === 0) break; }
  }
  return bestBad === 0 ? best : null;
}
function decodeV2(buf, aesKeyAscii) {
  if (buf.length < 16 || !buf.slice(0, 4).equals(V2_MAGIC)) return null;
  const aesSize = buf.readUInt32LE(6);
  const xorSize = buf.readUInt32LE(10);
  const payload = buf.slice(16);
  if (aesSize > payload.length || aesSize % 16 !== 0) return null;
  const keys = paths.readJson(path.join(paths.WORK, 'private', 'keys.json'), null) || {};
  const nk = Number(keys.imageKeyNK) === 8 ? 8 : 4;
  const mode = Number(keys.imageKeyMode) || 0;
  const sm4 = keys.imageKeyCipher === 'sm4';
  const key = keys.imageKeyHex
    ? Buffer.from(String(keys.imageKey || ''), 'hex')
    : Buffer.from(String(aesKeyAscii).slice(0, nk * 4), 'latin1');
  if (key.length !== nk * 4) return null;
  const H = buf.slice(0, 16);
  const iv = Buffer.alloc(16);
  if (mode === 1 || mode === 4) iv.set(H.slice(8, 16), 0);
  else if (mode === 2 || mode === 5) iv.set(H.slice(12, 16), 0);
  else if (mode === 3 || mode === 6) iv.set(H.slice(4, 16), 0);
  else if (mode === 7) iv.set(H, 0);
  const alg = mode === 0 ? 'ecb' : mode <= 3 ? 'ctr' : 'cbc';
  const d = crypto.createDecipheriv(`${sm4 ? 'sm4' : 'aes-' + nk * 8}-${alg}`, key, alg === 'ecb' ? null : iv);
  d.setAutoPadding(false);
  const head = Buffer.concat([d.update(payload.slice(0, aesSize)), d.final()]);
  const isJpeg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  const isPng = head.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (!isJpeg && !isPng) return null;
  const xorRegion = payload.slice(aesSize, aesSize + xorSize);
  const rest = payload.slice(aesSize + xorSize);
  const k = xorKeyOf(xorRegion);
  if (k == null) return null;
  const mid = Buffer.alloc(xorRegion.length);
  for (let i = 0; i < xorRegion.length; i++) mid[i] = xorRegion[i] ^ k;
  const plain = Buffer.concat([head, mid, rest]);
  plain._mime = isPng ? 'image/png' : 'image/jpeg';
  return plain;
}
function imageKey() {
  const keys = paths.readJson(path.join(paths.WORK, 'private', 'keys.json'), null);
  return keys && keys.imageKey ? String(keys.imageKey) : null;
}
function decodedCache(file, plain) {
  const dir = path.join(paths.DATA, 'media-cache');
  paths.ensureDir(dir);
  const out = path.join(dir, path.basename(file).replace(/\.dat$/, '') + '.jpg');
  if (!fs.existsSync(out)) fs.writeFileSync(out, plain, { mode: 0o600 });
  return out;
}

function accountMsgDir() {
  // 演示/隔离实例（WX_DATA）媒体跟着数据目录走，不碰真实账号目录
  if (process.env.WX_DATA) return path.join(process.env.WX_DATA, 'msg');
  const acc = paths.currentAccount();
  return path.join(acc.dir, 'msg');
}
const KIND_TYPE = { image: 3, video: 43, voice: 34, app: 49, link: 49, file: 49 };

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
  // 无解密源库（演示/隔离实例）：回退派生库存的媒体 xml
  try {
    const { DatabaseSync } = require('node:sqlite');
    const wx = new DatabaseSync(path.join(paths.DATA, 'wechat.sqlite'), { readOnly: true });
    try {
      const r = wx.prepare('SELECT kind, xml FROM msg WHERE chat = ? AND ts = ? LIMIT 1').get(chat, ts);
      if (r && r.xml) return { type: KIND_TYPE[r.kind] || 0, xml: r.xml };
    } finally { wx.close(); }
  } catch (e) { /* 派生库也没有就真 missing */ }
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
    const base = rid || md5;
    const row = hardlinkRow('image', md5);
    const plain = base ? (idx.get(base + '.jpg') || idx.get(base + '.png') || idx.get(base)) : null;
    if (plain) return { kind: 'image', status: 'ready', file: plain, size: fs.statSync(plain).size, mime: 'image/jpeg' };
    const file = row ? idx.get(row.file_name) : (rid ? idx.get(rid + '.dat') : null);
    if (!file) return { kind: 'image', status: 'missing', reason: '本机没有这张图的缓存' };
    const head = Buffer.alloc(4);
    const fd = fs.openSync(file, 'r'); fs.readSync(fd, head, 0, 4, 0); fs.closeSync(fd);
    if (head.equals(V2_MAGIC)) {
      const ik = imageKey();
      if (ik) {
        try {
          const plain = decodeV2(fs.readFileSync(file), ik);
          if (plain) {
            const cached = decodedCache(file, plain);
            return { kind: 'image', status: 'ready', file: cached, size: plain.length, mime: 'image/jpeg' };
          }
        } catch (e) { /* 解码失败回退诚实标注 */ }
      }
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

module.exports = { resolve, fileIndex, rawMessage, V2_MAGIC, flush: () => { index = { at: 0, map: null }; } };
