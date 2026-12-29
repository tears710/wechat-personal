'use strict';
/*
 * Config.Cipher 运行时扫描（微信 4.1+，免调试器免重登）。
 * 思路移植自 wcdb-key-tool Windows 主路径（MIT）：
 *   1. 内存找明文锚串 com.Tencent.WCDB.Config.Cipher
 *   2. 找引用它的 std::string {ptr,len} → std::map 节点 → 节点+0x28 的 config 指针
 *   3. dump config 对象及其引用的 blob（std::string {ptr,len} 对）
 *   4. 宿主从 blob 提候选：原始 32 字节窗口 / hex 字面量 / XOR 掩码还原（掩码可从 x'<hex>' 结构约束反解）
 *   5. raw HMAC 验证 + PBKDF2-SHA512(256000) 派生验证
 * 结构偏移按 Windows 4.1.11 实测；Linux 若偏移不同，靠「config 对象全量窗口」兜底。
 */
const fs = require('fs');
const path = require('path');
const docker = require('./docker');
const paths = require('../../wxkey/paths');
const sc4 = require('../../wxkey/sqlcipher4');

const NEEDLE = 'com.Tencent.WCDB.Config.Cipher';
// WCDB 用一段代码字节做循环 XOR 掩码混淆 config blob；实测 Linux arm64 与 Windows 相同
const XOR_MASK = Buffer.from(
  'd2c7442458020000004889442450488b' + '450048844c2448488944254048584c24', 'hex');

const PERL = String.raw`
use strict; use warnings;
my ($pid, $out) = @ARGV;
die "usage\n" unless $pid && $out;
my $NEEDLE = "com.Tencent.WCDB.Config.Cipher";
my $NLEN = length $NEEDLE;
open(my $maps, '<', "/proc/$pid/maps") or die "maps: $!\n";
my @regs;
while (<$maps>) {
  /^([0-9a-f]+)-([0-9a-f]+)\s+(\S+)/ or next;
  my ($s, $e, $p) = (hex $1, hex $2, $3);
  next unless $p =~ /^r/;
  push @regs, [$s, $e, $p];
}
close $maps;
sub readat {
  my ($addr, $len) = @_;
  open(my $m, '<', "/proc/$pid/mem") or return '';
  binmode $m;
  sysseek($m, $addr, 0) or do { close $m; return '' };
  my $b = '';
  my $n = sysread($m, $b, $len);
  close $m;
  return $n ? $b : '';
}
sub mapped { my ($a) = @_; for my $r (@regs) { return 1 if $a >= $r->[0] && $a < $r->[1]; } return 0; }
open(my $O, '>', $out) or die "out: $!\n";
binmode $O;
my @needles;
for my $r (@regs) {
  next if $r->[2] =~ /x/;
  my ($s, $e) = ($r->[0], $r->[1]);
  next if $e - $s > 1024*1024*1024;
  my $CH = 8*1024*1024;
  for (my $off = $s; $off < $e; $off += $CH - $NLEN) {
    my $want = $CH; $want = $e - $off if $off + $want > $e;
    my $b = readat($off, $want);
    last unless length $b;
    my $pos = index($b, $NEEDLE);
    while ($pos >= 0) { push @needles, $off + $pos; $pos = index($b, $NEEDLE, $pos + 1); }
  }
}
print $O "NEEDLES " . scalar(@needles) . "\n";
my %cfgs;
for my $r (@regs) {
  my ($s, $e) = ($r->[0], $r->[1]);
  next if $e - $s > 1024*1024*1024;
  my $CH = 8*1024*1024;
  for (my $off = $s; $off < $e; $off += $CH - 16) {
    my $want = $CH; $want = $e - $off if $off + $want > $e;
    my $b = readat($off, $want);
    last unless length $b;
    for my $na (@needles) {
      my $pat = pack('Q<', $na) . pack('Q<', $NLEN);
      my $pos = index($b, $pat);
      while ($pos >= 0) {
        my $q = $off + $pos;
        my $cp = unpack('Q<', readat($q + 0x18, 8) || "\0" x 8);
        if ($cp >= 0x10000 && mapped($cp)) { $cfgs{$cp} = 1; }
        $pos = index($b, $pat, $pos + 1);
      }
    }
  }
}
my @cfgs = sort keys %cfgs;
print $O "CONFIGS " . scalar(@cfgs) . "\n";
for my $cp (@cfgs) {
  my $obj = readat($cp, 0x400);
  next unless length $obj;
  print $O "CONFIG " . sprintf('%x', $cp) . " " . length($obj) . "\n" . unpack('H*', $obj) . "\n";
  for (my $off = 0; $off + 16 <= length $obj; $off += 8) {
    my $ptr = unpack('Q<', substr($obj, $off, 8));
    my $len = unpack('Q<', substr($obj, $off + 8, 8));
    next unless $len >= 16 && $len <= 1024 && $ptr >= 0x10000 && mapped($ptr);
    my $blob = readat($ptr, $len);
    next unless length($blob) == $len;
    print $O "BLOB $len\n" . unpack('H*', $blob) . "\n";
  }
}
close $O;
print STDERR "needles=" . scalar(@needles) . " configs=" . scalar(@cfgs) . "\n";
`;

const HEXCHARS = [...'0123456789abcdef'].map(c => c.charCodeAt(0));

/** 从 x'<hex…>' 结构约束反解 32 字节循环 XOR 掩码；返回解码后的 blob 或 null */
function xorRecover(blob) {
  const n = blob.length;
  if (n < 66 || n > 1024) return null;
  // 假设整体为 x' + hex + '：首两字节与末字节是结构字符
  const mask = new Array(32).fill(null);
  const known = new Map([[0, 0x78], [1, 0x27], [n - 1, 0x27]]);
  for (const [i, ch] of known) {
    const r = i % 32;
    const v = blob[i] ^ ch;
    if (mask[r] !== null && mask[r] !== v) return null;
    mask[r] = v;
  }
  for (let r = 0; r < 32; r++) {
    if (mask[r] !== null) continue;
    let poss = null;
    for (let i = r; i < n; i += 32) {
      if (known.has(i)) continue;
      const set = new Set(HEXCHARS.map(c => blob[i] ^ c));
      poss = poss === null ? set : new Set([...poss].filter(x => set.has(x)));
      if (!poss.size) return null;
    }
    if (!poss || poss.size !== 1) return null;
    mask[r] = [...poss][0];
  }
  return Buffer.from(blob.map((b, i) => b ^ mask[i % 32]));
}

function windows32(buf) {
  const out = [];
  for (let i = 0; i + 32 <= buf.length; i++) {
    const w = buf.slice(i, i + 32);
    let hi = 0; const seen = new Set();
    for (const b of w) { if (b >= 0x80) hi++; seen.add(b); }
    if (hi >= 10 && hi <= 24 && seen.size >= 15) out.push(w);
  }
  return out;
}

/** 容器内跑 config 扫描 → 宿主提候选并验证（raw + PBKDF） */
async function captureAndVerify({ container, dataDir, workDir, dbStorage, account, onLog }) {
  const pid = docker.wxPid(container);
  if (!pid) throw new Error('容器里没有微信主进程');
  paths.ensureDir(workDir);
  const localPl = path.join(workDir, 'configscan.pl');
  fs.writeFileSync(localPl, PERL, { mode: 0o600 });
  const cp = docker.cpTo(container, localPl, '/tmp/wxlinux_cfg.pl');
  if (!cp.ok) throw new Error('拷贝脚本失败：' + cp.stderr);
  onLog('Config.Cipher 扫描：找锚串 → map 节点 → config 对象…');
  const dl = path.join(dataDir, 'downloads');
  fs.mkdirSync(dl, { recursive: true });
  const r = await docker.execAsync(container, `perl /tmp/wxlinux_cfg.pl ${pid} /root/downloads/.wxl-cfg.txt`, { timeout: 15 * 60000 });
  if (!r.ok) throw new Error('config 扫描失败：' + (r.stderr || '').slice(-400));
  const dumpFile = path.join(workDir, 'config-dump.txt');
  fs.copyFileSync(path.join(dl, '.wxl-cfg.txt'), dumpFile); fs.unlinkSync(path.join(dl, '.wxl-cfg.txt'));
  fs.chmodSync(dumpFile, 0o600);
  await docker.execAsync(container, 'rm -f /tmp/wxlinux_cfg.pl');

  const lines = fs.readFileSync(dumpFile, 'utf8').split('\n');
  const blobs = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith('CONFIG ') || lines[i].startsWith('BLOB ')) {
      const hex = (lines[i + 1] || '').trim();
      if (/^[0-9a-f]+$/.test(hex)) blobs.push(Buffer.from(hex, 'hex'));
    }
  }
  onLog(`dump：${(lines[0] || '')} / ${(lines.find(l => l.startsWith('CONFIGS')) || '')}，blob ${blobs.length} 个`);
  if (!blobs.length) throw new Error('没找到 Config.Cipher 对象（锚串或节点结构不匹配）');

  const rawCands = new Map();
  const pbkdfCands = new Map();
  const literals = [];
  const addRaw = (b) => rawCands.set(b.toString('hex'), b);
  const addPbkdf = (b) => pbkdfCands.set(b.toString('hex'), b);
  for (const blob of blobs) {
    for (const w of windows32(blob)) { addRaw(w); addPbkdf(w); }
    const variants = [blob, Buffer.from(blob.map((b, i) => b ^ XOR_MASK[i % 32]))];
    const dec = xorRecover(blob);
    if (dec) variants.push(dec);
    for (const v of variants) {
      const s = v.toString('latin1');
      for (const m of s.matchAll(/[xX]'([0-9a-fA-F]{64,192})'/g)) {
        const run = m[1].toLowerCase();
        for (let st = 0; st + 64 <= run.length; st += 32) {
          const b = Buffer.from(run.slice(st, st + 64), 'hex');
          addRaw(b); addPbkdf(b);
          if (st + 96 <= run.length) literals.push({ key: b, salt: run.slice(st + 64, st + 96) });
        }
      }
      for (const m of s.matchAll(/(?<![0-9a-fA-F])([0-9a-fA-F]{64})(?![0-9a-fA-F])/g)) {
        const b = Buffer.from(m[1].toLowerCase(), 'hex');
        addRaw(b); addPbkdf(b);
      }
    }
  }
  onLog(`候选：raw ${rawCands.size} / pbkdf ${pbkdfCands.size}`);

  const dbs = paths.findDbs(dbStorage).map(d => {
    const fd = fs.openSync(d.path, 'r');
    const head = Buffer.alloc(sc4.PAGE);
    fs.readSync(fd, head, 0, sc4.PAGE, 0);
    fs.closeSync(fd);
    return { rel: path.join(d.group, d.name), head, size: fs.statSync(d.path).size };
  }).filter(d => paths.headState(path.join(dbStorage, d.rel)) === 'encrypted').sort((a, b) => a.size - b.size);
  if (!dbs.length) throw new Error('没有加密库');

  const found = new Map();
  const tryKey = (key, d, via) => {
    if (found.has(d.rel)) return false;
    if (!sc4.verifyKey(d.head, key).ok) return false;
    found.set(d.rel, { aesKey: key, via });
    return true;
  };
  // 每库一把钥：blob 内嵌 salt 直接配对
  const bySalt = new Map(dbs.map(d => [d.head.slice(0, 16).toString('hex'), d]));
  for (const lit of literals) {
    const d = bySalt.get(lit.salt);
    if (!d || found.has(d.rel)) continue;
    if (!tryKey(lit.key, d, 'raw')) {
      tryKey(sc4.deriveAesKey(lit.key, d.head.slice(0, 16), 256000), d, 'pbkdf');
    }
  }
  onLog(`salt 配对解锁 ${found.size}/${dbs.length}`);
  for (const key of rawCands.values()) {
    if (found.size === dbs.length) break;
    for (const d of dbs) tryKey(key, d, 'raw');
  }
  if (found.size < dbs.length) {
    let i = 0;
    for (const pw of pbkdfCands.values()) {
      const probe = dbs.find(d => !found.has(d.rel));
      if (!probe) break;
      if (++i % 200 === 0) onLog(`PBKDF 派生验证 ${i}/${pbkdfCands.size}…`);
      if (tryKey(sc4.deriveAesKey(pw, probe.head.slice(0, 16), 256000), probe, 'pbkdf')) {
        for (const d of dbs) {
          if (found.has(d.rel)) continue;
          tryKey(sc4.deriveAesKey(pw, d.head.slice(0, 16), 256000), d, 'pbkdf');
        }
      }
    }
  }

  const keysFile = path.join(workDir, 'private', 'keys.json');
  const prev = paths.readJson(keysFile, null);
  const keys = { account, capturedAt: new Date().toISOString(), rounds: 256000, master: null, dbs: Object.assign({}, prev && prev.dbs) };
  for (const [rel, v] of found) {
    const d = dbs.find(x => x.rel === rel);
    keys.dbs[rel] = { salt: d.head.slice(0, 16).toString('hex'), aesKey: v.aesKey.toString('hex'), via: v.via };
  }
  if (prev && prev.master && !keys.master) { keys.master = prev.master; keys.rounds = prev.rounds || keys.rounds; }
  paths.ensureDir(path.join(workDir, 'private'));
  paths.writeJsonPrivate(keysFile, keys);
  onLog(`解锁 ${found.size}/${dbs.length} 库（累计密钥 ${Object.keys(keys.dbs).length}）`);
  return { matched: found.size, total: dbs.length, missing: dbs.filter(d => !found.has(d.rel)).map(d => d.rel) };
}

module.exports = { captureAndVerify, xorRecover, NEEDLE };