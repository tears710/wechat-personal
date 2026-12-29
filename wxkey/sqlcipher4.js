'use strict';
/*
 * SQLCipher 4 / WCDB 页级解密（零依赖，node:crypto）。
 *
 * 页格式（微信 4.x 实测）：
 *   4096 字节/页；页尾 reserve 80 = IV(16) + HMAC-SHA512(64)
 *   第 1 页：[0:16] 明文 salt，[16:4016] 密文；解密后需补回 "SQLite format 3\0" 魔数头
 *   其余页：[0:4016] 密文
 *   还原为标准 SQLite 时每页补 80 字节零填充（明文头 reservedSpace 仍为 80，sqlite3 自行跳过）
 *
 * 密钥口径：
 *   aes_key  = PBKDF2-SHA512(passphrase, file_salt, rounds, 32)     rounds 默认 256000
 *   mac_key  = PBKDF2-SHA512(aes_key, file_salt ^ 0x3a, 2, 32)
 *   HMAC-SHA512(mac_key, 密文 || IV || pgno_le32) == 页尾 HMAC
 *
 * 已知边界：WAL 回放带门禁启用（quick_check + Msg 表数 + TimeStamp 不旧于主库），
 * 门禁不过回退主库；微信未 checkpoint 且门禁不过时最新消息暂不可见（宁旧勿错）。
 */
const crypto = require('crypto');
const fs = require('fs');

const PAGE = 4096;
const RESERVE = 80;
const IVSZ = 16;
const HMACSZ = 64;
const SALT = 16;
const CONTENT = PAGE - RESERVE;            // 4016
const XOR_MASK = 0x3a;
const MAGIC = Buffer.from('SQLite format 3\0', 'latin1');
const DEFAULT_ROUNDS = 256000;

function xorSalt(salt) {
  const out = Buffer.from(salt);
  for (let i = 0; i < out.length; i++) out[i] ^= XOR_MASK;
  return out;
}

function deriveAesKey(passphrase, salt, rounds) {
  const pw = Buffer.isBuffer(passphrase) ? passphrase : Buffer.from(String(passphrase), 'utf8');
  return crypto.pbkdf2Sync(pw, salt, rounds || DEFAULT_ROUNDS, 32, 'sha512');
}

function deriveMacKey(aesKey, salt) {
  return crypto.pbkdf2Sync(aesKey, xorSalt(salt), 2, 32, 'sha512');
}

function pgnoBuf(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n, 0);
  return b;
}

function cipherRange(buf, off, pgno) {
  // 返回 { cipher: Buffer, iv: Buffer, hmac: Buffer }
  const start = pgno === 1 ? off + SALT : off;
  const end = off + CONTENT;
  return {
    cipher: buf.slice(start, end),
    iv: buf.slice(off + CONTENT, off + CONTENT + IVSZ),
    hmac: buf.slice(off + CONTENT + IVSZ, off + PAGE),
  };
}

function pageHmac(macKey, cipher, iv, pgno) {
  const h = crypto.createHmac('sha512', macKey);
  h.update(cipher);
  h.update(iv);
  h.update(pgnoBuf(pgno));
  return h.digest();
}

function safeEqual(a, b) {
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function decryptPage(buf, off, aesKey, macKey, pgno) {
  const { cipher, iv } = cipherRange(buf, off, pgno);
  const d = crypto.createDecipheriv('aes-256-cbc', aesKey, iv);
  d.setAutoPadding(false);
  return Buffer.concat([d.update(cipher), d.final()]);
}

/** 校验单页：HMAC 通过才算密钥正确 */
function verifyPage(buf, off, aesKey, macKey, pgno) {
  const { cipher, iv, hmac } = cipherRange(buf, off, pgno);
  return safeEqual(pageHmac(macKey, cipher, iv, pgno), hmac);
}

/** 用 aes_key 检查整库：第 1 页 HMAC + 头部自洽 */
function verifyKey(dbBuf, aesKey) {
  if (!dbBuf || dbBuf.length < PAGE) return { ok: false, reason: 'too_small' };
  const salt = dbBuf.slice(0, SALT);
  const macKey = deriveMacKey(aesKey, salt);
  if (!verifyPage(dbBuf, 0, aesKey, macKey, 1)) return { ok: false, reason: 'hmac' };
  const plain = Buffer.alloc(PAGE);
  MAGIC.copy(plain, 0);
  decryptPage(dbBuf, 0, aesKey, macKey, 1).copy(plain, SALT);
  const pageSize = plain.readUInt16BE(16);
  const reserved = plain[20];
  if (pageSize !== PAGE) return { ok: false, reason: 'page_size=' + pageSize };
  if (reserved !== RESERVE) return { ok: false, reason: 'reserved=' + reserved };
  return { ok: true, salt, macKey, header: { pageSize, reserved, writeVersion: plain[19], readVersion: plain[18] } };
}

/** 整库解密 → 标准 SQLite Buffer */
function decryptDb(dbBuf, aesKey) {
  const v = verifyKey(dbBuf, aesKey);
  if (!v.ok) throw new Error('密钥校验失败：' + v.reason);
  const pages = Math.floor(dbBuf.length / PAGE);
  const out = Buffer.alloc(pages * PAGE);
  for (let i = 0; i < pages; i++) {
    const pgno = i + 1;
    const off = i * PAGE;
    const dec = decryptPage(dbBuf, off, aesKey, v.macKey, pgno);
    if (pgno === 1) {
      MAGIC.copy(out, 0);
      dec.copy(out, SALT);
    } else {
      dec.copy(out, off);
    }
    // 页尾已由 Buffer.alloc 置零（reserve 80）
  }
  return out;
}

/* WAL 回放：WCDB 新消息/迁移先写 -wal，checkpoint 前主库看不到。
   帧页与主库同加密格式，逐帧 HMAC 校验后按 pgno 覆盖进主库镜像；
   顺序应用、后帧胜，故 checkpoint 前的旧帧即使残留也只会重现已被落盘的同份数据。
   以最后一个 commit 帧（dbsize>0）截断库大小。 */
function decryptDbWithWal(dbBuf, walBuf, aesKey) {
  const base = decryptDb(dbBuf, aesKey);
  if (!walBuf || walBuf.length < 32 + 24 + PAGE) return base;
  const magic = walBuf.readUInt32BE(0);
  if (magic !== 0x377f0682 && magic !== 0x377f0683) return base;
  const pageSize = walBuf.readUInt32BE(8);
  if (pageSize !== PAGE) return base;
  // WCDB 帧 salt 与头不一致的帧是 checkpoint 前旧帧：回放会语义回退（结构合法但数据变旧），必须跳过。
  // 代价：salt 与头一致的新帧才合并；客户端未 checkpoint 的最新消息暂不可见（宁旧勿错）。
  const hSalt1 = walBuf.readUInt32BE(16), hSalt2 = walBuf.readUInt32BE(20);
  const v = verifyKey(dbBuf, aesKey);
  const frames = [];
  let commitBytes = 0, need = base.length;
  for (let off = 32; off + 24 + PAGE <= walBuf.length; off += 24 + PAGE) {
    const pgno = walBuf.readUInt32BE(off);
    const dbsize = walBuf.readUInt32BE(off + 4);
    if (pgno < 1) continue;
    if (walBuf.readUInt32BE(off + 8) !== hSalt1 || walBuf.readUInt32BE(off + 12) !== hSalt2) continue;
    const frame = walBuf.slice(off + 24, off + 24 + PAGE);
    if (!verifyPage(frame, 0, aesKey, v.macKey, pgno)) continue;
    frames.push({ pgno, frame });
    need = Math.max(need, pgno * PAGE);
    if (dbsize > 0) commitBytes = dbsize * PAGE;
  }
  if (!frames.length) return base;
  need = Math.max(need, commitBytes);
  const out = need > base.length ? Buffer.concat([base, Buffer.alloc(need - base.length)]) : base;
  for (const { pgno, frame } of frames) {
    const dec = decryptPage(frame, 0, aesKey, v.macKey, pgno);
    const dest = (pgno - 1) * PAGE;
    if (pgno === 1) dec.copy(out, dest + SALT);
    else dec.copy(out, dest);
  }
  if (commitBytes > 0 && commitBytes <= out.length) return out.slice(0, commitBytes);
  return out;
}

/* 完整性门禁：WAL 回放候选必须 quick_check 通过、Msg 表不少于主库、TimeStamp 不旧于主库，
   否则回退主库（宁旧勿错）。历史「语义回退丢消息」靠这三条可测门禁挡。 */
function walGates(candBuf, baseBuf) {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const { DatabaseSync } = require('node:sqlite');
  const stats = (buf) => {
    const p = path.join(os.tmpdir(), 'wx-walgate-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.db');
    fs.writeFileSync(p, buf, { mode: 0o600 });
    try {
      const c = new DatabaseSync(p, { readOnly: true });
      try {
        const chk = c.prepare('PRAGMA quick_check').get();
        const ok = chk && Object.values(chk)[0] === 'ok';
        const tables = c.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name LIKE 'Msg_%'").get().n;
        let ts = 0;
        try { ts = Number(Object.values(c.prepare('SELECT * FROM TimeStamp LIMIT 1').get() || {})[0]) || 0; } catch (e) {}
        return { ok, tables, ts };
      } finally { c.close(); }
    } finally { try { fs.unlinkSync(p); } catch (e) {} }
  };
  try {
    const a = stats(candBuf), b = stats(baseBuf);
    return a.ok && a.tables >= b.tables && a.ts >= b.ts;
  } catch (e) { return false; }
}

function decryptFile(inPath, outPath, aesKey) {
  const buf = fs.readFileSync(inPath);
  let plain = decryptDb(buf, aesKey);
  let walUsed = false;
  const walPath = inPath + '-wal';
  if (fs.existsSync(walPath)) {
    try {
      const cand = decryptDbWithWal(buf, fs.readFileSync(walPath), aesKey);
      if (cand.length >= plain.length && walGates(cand, plain)) { plain = cand; walUsed = true; }
    } catch (e) { /* 回放失败回退主库 */ }
  }
  const tmp = outPath + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, plain, { mode: 0o600 });
  fs.renameSync(tmp, outPath);
  return { bytes: plain.length, pages: plain.length / PAGE, wal: walUsed };
}

/* ---------------- 自测：构造 → 加密 → 解密 → 比对（不碰微信） ---------------- */
function selftest() {
  const passphrase = 'selftest-passphrase-0123456789';
  const salt = crypto.randomBytes(SALT);
  const aesKey = deriveAesKey(passphrase, salt, 2000); // 自测用低轮数
  const macKey = deriveMacKey(aesKey, salt);
  const pages = 6;

  const plain = Buffer.alloc(pages * PAGE);
  MAGIC.copy(plain, 0);
  plain.writeUInt16BE(PAGE, 16);
  plain[18] = 1; plain[19] = 1; plain[20] = RESERVE; plain[21] = 64; plain[22] = 32; plain[23] = 32;
  for (let i = 32; i < pages * PAGE; i++) plain[i] = (i * 31 + 7) & 0xff;
  // 每页留出 reserve 空间（模拟 SQLCipher 落盘）
  for (let i = 0; i < pages; i++) plain.fill(0, i * PAGE + CONTENT, (i + 1) * PAGE);

  const enc = Buffer.alloc(pages * PAGE);
  salt.copy(enc, 0);
  for (let i = 0; i < pages; i++) {
    const pgno = i + 1;
    const off = i * PAGE;
    const start = pgno === 1 ? SALT : 0;
    const ct = plain.slice(off + start, off + CONTENT);
    const iv = crypto.randomBytes(IVSZ);
    const c = crypto.createCipheriv('aes-256-cbc', aesKey, iv);
    c.setAutoPadding(false);
    const cipher = Buffer.concat([c.update(ct), c.final()]);
    cipher.copy(enc, off + start);
    iv.copy(enc, off + CONTENT);
    pageHmac(macKey, cipher, iv, pgno).copy(enc, off + CONTENT + IVSZ);
  }

  // 1. 正确密钥应通过
  const v = verifyKey(enc, aesKey);
  // 2. 错误密钥应被拒
  const bad = verifyKey(enc, crypto.randomBytes(32));
  // 3. 解密还原应逐字节一致
  const back = decryptDb(enc, aesKey);
  const same = back.equals(plain);

  const result = { verify: v.ok, rejectWrongKey: !bad.ok, roundtrip: same };
  const pass = v.ok && !bad.ok && same;
  console.log(JSON.stringify({ selftest: pass ? 'pass' : 'FAIL', ...result }));
  if (!pass) process.exitCode = 1;
  return pass;
}

module.exports = {
  PAGE, RESERVE, IVSZ, HMACSZ, SALT, CONTENT, DEFAULT_ROUNDS, MAGIC,
  deriveAesKey, deriveMacKey, verifyKey, verifyPage, decryptDb, decryptDbWithWal, decryptFile, selftest,
};

if (require.main === module && process.argv[2] === 'selftest') selftest();
