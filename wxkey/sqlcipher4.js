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
 * 已知边界：只解主库，不合并 -wal（WCDB 帧结构非标准）。因此「新消息可见」取决于微信自身
 * checkpoint 时机；需要即时可见时应先让微信把 wal 落盘（详见 README 的时效说明）。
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

function decryptFile(inPath, outPath, aesKey) {
  const buf = fs.readFileSync(inPath);
  const plain = decryptDb(buf, aesKey);
  const tmp = outPath + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, plain, { mode: 0o600 });
  fs.renameSync(tmp, outPath);
  return { bytes: plain.length, pages: plain.length / PAGE };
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
  deriveAesKey, deriveMacKey, verifyKey, verifyPage, decryptDb, decryptFile, selftest,
};

if (require.main === module && process.argv[2] === 'selftest') selftest();
