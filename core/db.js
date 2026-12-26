'use strict';
/*
 * 打开解密后的标准 SQLite（node:sqlite），只读。
 */
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const paths = require('../wxkey/paths');

const DEC_ROOT = path.join(paths.PRIVATE, 'decrypted');

function open(file) {
  if (!fs.existsSync(file)) throw new Error('库不存在：' + file);
  return new DatabaseSync(file, { readOnly: true });
}

function listDecrypted() {
  const out = [];
  const walk = (dir) => {
    let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const e of ents) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.db')) out.push({ group: path.basename(dir), name: e.name, path: p, rel: path.relative(DEC_ROOT, p) });
    }
  };
  walk(DEC_ROOT);
  return out.sort((a, b) => a.rel.localeCompare(b.rel));
}

function tableNames(db) {
  return db.prepare("SELECT name, type FROM sqlite_master WHERE type IN ('table','view') ORDER BY name").all().map(r => r.name);
}

function columns(db, table) {
  try {
    return db.prepare(`PRAGMA table_info("${table.replace(/"/g, '""')}")`).all();
  } catch (e) { return []; }
}

function md5(s) {
  return require('crypto').createHash('md5').update(String(s), 'utf8').digest('hex');
}

/** Msg_<md5(username)> */
function msgTableFor(username) { return 'Msg_' + md5(username); }

/** 微信里有雪花 id（> 2^53），统一按 BigInt 读，再转安全值 */
function normRow(row) {
  if (!row) return row;
  const out = {};
  for (const [k, v] of Object.entries(row)) {
    if (typeof v === 'bigint') {
      out[k] = (v <= BigInt(Number.MAX_SAFE_INTEGER) && v >= BigInt(-Number.MAX_SAFE_INTEGER)) ? Number(v) : v.toString();
    } else out[k] = v;
  }
  return out;
}

function tryGet(db, sql, params) {
  try {
    const st = db.prepare(sql);
    if (st.setReadBigInts) st.setReadBigInts(true);
    return normRow(st.get(...(params || [])));
  } catch (e) { return null; }
}
function tryAll(db, sql, params) {
  try {
    const st = db.prepare(sql);
    if (st.setReadBigInts) st.setReadBigInts(true);
    return st.all(...(params || [])).map(normRow);
  } catch (e) { return []; }
}

const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);

/** WCDB 列若被压缩，先 zstd 解压再按 utf8 读 */
function decodeText(val) {
  if (val == null) return '';
  if (typeof val === 'string') return val;
  let buf = Buffer.isBuffer(val) ? val : Buffer.from(val);
  if (buf.length > 4 && buf.slice(0, 4).equals(ZSTD_MAGIC)) {
    try { buf = require('zlib').zstdDecompressSync(buf); } catch (e) { return ''; }
  }
  return buf.toString('utf8');
}

module.exports = {
  DEC_ROOT, open, listDecrypted, tableNames, columns, md5, msgTableFor,
  tryGet, tryAll, decodeText, normRow,
};
