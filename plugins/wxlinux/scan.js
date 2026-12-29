'use strict';
/*
 * Linux 容器取密钥：perl 扫 /proc/<pid>/mem 出 32 字节候选，宿主用 sqlcipher4 逐库验 HMAC。
 * 候选两路：1 字节步长的原始窗口（密钥不一定对齐）+ 64 位 hex 字符串（可能是口令）。
 * 候选直接写容器挂载卷（downloads），宿主从磁盘读，不走 docker stdout。
 * 验证顺序：raw key 全量 → 主密钥复用 → hex 候选按 PBKDF2-SHA512(256000) 派生。
 */
const fs = require('fs');
const path = require('path');
const docker = require('./docker');
const paths = require('../../wxkey/paths');
const sc4 = require('../../wxkey/sqlcipher4');

const PERL = String.raw`
use strict; use warnings;
my ($pid, $rawOut, $hexOut) = @ARGV;
die "usage: scan.pl <pid> <raw-out> <hex-out>\n" unless $pid && $rawOut && $hexOut;
open(my $maps, '<', "/proc/$pid/maps") or die "maps: $!\n";
open(my $RAW, '>', $rawOut) or die "raw out: $!\n";
open(my $HEX, '>', $hexOut) or die "hex out: $!\n";
binmode $RAW; binmode $HEX;
my (%seenR, %seenH); my ($nR, $nH) = (0, 0);
while (my $line = <$maps>) {
  $line =~ /^([0-9a-f]+)-([0-9a-f]+)\s+(\S+)/ or next;
  my ($s, $e, $perm) = (hex($1), hex($2), $3);
  next unless $perm =~ /^r/;
  next if $perm =~ /x/;
  my $len = $e - $s;
  next if $len <= 0 || $len > 1024*1024*1024;
  open(my $mem, '<', "/proc/$pid/mem") or next;
  binmode $mem;
  my $CH = 8*1024*1024;
  for (my $off = $s; $off < $e; $off += $CH - 64) {
    my $want = $CH; $want = $e - $off if $off + $want > $e;
    sysseek($mem, $off, 0) or last;
    my $buf = '';
    my $n = sysread($mem, $buf, $want);
    last unless $n;
    while ($buf =~ /([0-9a-fA-F]{64})/g) {
      my $h = lc $1;
      next if $seenH{$h}++;
      print $HEX "$h\n"; $nH++;
    }
    for (my $i = 0; $i + 32 <= $n; $i++) {
      my $w = substr($buf, $i, 32);
      my $hi = ($w =~ tr/\x80-\xff//);
      next if $hi < 10 || $hi > 24;
      my $h = unpack('H*', $w);
      next if $seenR{$h}++;
      print $RAW "$h\n"; $nR++;
    }
  }
  close $mem;
}
close $RAW; close $HEX;
print STDERR "raw=$nR hex=$nH\n";
`;

/** 容器内扫内存 → 候选落挂载卷 → 搬回 workDir（异步，不阻塞 server） */
async function capture({ container, dataDir, workDir, onLog }) {
  const pid = docker.wxPid(container);
  if (!pid) throw new Error('容器里没有微信主进程（先启动容器）');
  paths.ensureDir(workDir);
  const localPl = path.join(workDir, 'scan.pl');
  fs.writeFileSync(localPl, PERL, { mode: 0o600 });
  const cp = docker.cpTo(container, localPl, '/tmp/wxlinux_scan.pl');
  if (!cp.ok) throw new Error('拷贝扫描脚本失败：' + cp.stderr);
  onLog(`扫描微信进程 pid=${pid} 的内存（1 字节步长，全量）…`);
  const dl = path.join(dataDir, 'downloads');
  fs.mkdirSync(dl, { recursive: true });
  const r = await docker.execAsync(container,
    `perl /tmp/wxlinux_scan.pl ${pid} /root/downloads/.wxl-raw.txt /root/downloads/.wxl-hex.txt`,
    { timeout: 30 * 60000 });
  if (!r.ok) throw new Error('内存扫描失败：' + (r.stderr || '').slice(-400));
  const rawSrc = path.join(dl, '.wxl-raw.txt');
  const hexSrc = path.join(dl, '.wxl-hex.txt');
  const outFile = path.join(workDir, 'candidates.txt');
  const hexFile = path.join(workDir, 'candidates-hex.txt');
  fs.copyFileSync(rawSrc, outFile); fs.unlinkSync(rawSrc);
  fs.copyFileSync(hexSrc, hexFile); fs.unlinkSync(hexSrc);
  fs.chmodSync(outFile, 0o600); fs.chmodSync(hexFile, 0o600);
  await docker.execAsync(container, 'rm -f /tmp/wxlinux_scan.pl');
  const count = fs.readFileSync(outFile, 'utf8').split('\n').filter(Boolean).length;
  const hexCount = fs.readFileSync(hexFile, 'utf8').split('\n').filter(Boolean).length;
  onLog(`候选：原始 ${count} / hex ${hexCount}（${(r.stderr.match(/raw=(\d+) hex=(\d+)/) || []).slice(1).join('/') || '见上'}）`);
  return { outFile, hexFile, candidates: count, hexCandidates: hexCount };
}

function loadHeads(dbStorage) {
  return paths.findDbs(dbStorage).map(d => {
    const fd = fs.openSync(d.path, 'r');
    const head = Buffer.alloc(sc4.PAGE);
    fs.readSync(fd, head, 0, sc4.PAGE, 0);
    fs.closeSync(fd);
    return Object.assign(d, { head, rel: path.join(d.group, d.name), size: fs.statSync(d.path).size });
  }).filter(d => paths.headState(d.path) === 'encrypted').sort((a, b) => a.size - b.size);
}

/** 宿主验证：raw 全量 → 主密钥复用 → hex 候选 PBKDF 派生 */
function verify({ workDir, dbStorage, account, onLog }) {
  const candFile = path.join(workDir, 'candidates.txt');
  if (!fs.existsSync(candFile)) throw new Error('没有候选文件，先取密钥');
  const dbs = loadHeads(dbStorage);
  if (!dbs.length) throw new Error('db_storage 里没有加密库（可能还没登录产生数据）');
  const found = new Map();
  let master = null, masterRounds = null;
  const tryKey = (key, d, via) => {
    if (found.has(d.rel)) return false;
    if (!sc4.verifyKey(d.head, key).ok) return false;
    found.set(d.rel, { aesKey: key, via });
    return true;
  };

  const raw = [...new Set(fs.readFileSync(candFile, 'utf8').split('\n').filter(Boolean))]
    .map(h => Buffer.from(h, 'hex')).filter(b => b.length === 32);
  onLog(`raw 候选 ${raw.length}，逐一试 ${dbs[0].rel}…`);
  for (const key of raw) {
    if (tryKey(key, dbs[0], 'raw')) { master = key; break; }
  }
  if (master) for (const d of dbs) tryKey(master, d, 'raw');
  for (const key of raw) {
    if (found.size === dbs.length) break;
    for (const d of dbs) tryKey(key, d, 'raw');
  }

  if (found.size < dbs.length) {
    const hexFile = path.join(workDir, 'candidates-hex.txt');
    const hex = fs.existsSync(hexFile)
      ? [...new Set(fs.readFileSync(hexFile, 'utf8').split('\n').filter(Boolean))].map(h => Buffer.from(h, 'hex')).filter(b => b.length === 32)
      : [];
    onLog(`raw 未全解（${found.size}/${dbs.length}），hex 候选 ${hex.length} 按 PBKDF2-SHA512(256000) 派生…`);
    for (const pw of hex) {
      if (found.size === dbs.length) break;
      const key = sc4.deriveAesKey(pw, dbs[0].head.slice(0, 16), 256000);
      if (tryKey(key, dbs[0], 'pbkdf')) {
        master = pw; masterRounds = 256000;
        for (const d of dbs) {
          if (found.has(d.rel)) continue;
          const k2 = sc4.deriveAesKey(pw, d.head.slice(0, 16), 256000);
          tryKey(k2, d, 'pbkdf-master');
        }
      }
    }
  }

  const keysFile = path.join(workDir, 'private', 'keys.json');
  const prev = paths.readJson(keysFile, null);
  const keys = { account, capturedAt: new Date().toISOString(), rounds: masterRounds || (prev && prev.rounds) || null, master: master ? master.toString('hex') : (prev && prev.master) || null, dbs: Object.assign({}, prev && prev.dbs) };
  for (const [rel, v] of found) {
    const d = dbs.find(x => x.rel === rel);
    keys.dbs[rel] = { salt: d.head.slice(0, 16).toString('hex'), aesKey: v.aesKey.toString('hex'), via: v.via };
  }
  paths.ensureDir(path.join(workDir, 'private'));
  paths.writeJsonPrivate(keysFile, keys);
  const missing = dbs.filter(d => !found.has(d.rel)).map(d => d.rel);
  onLog(`解锁 ${found.size}/${dbs.length} 库`);
  return { matched: found.size, total: dbs.length, master: !!master, missing };
}

module.exports = { capture, verify, PERL };