'use strict';
/*
 * 拉起 lldb 加载 wxkey_lldb.py，在目标进程调用 CCKeyDerivationPBKDF 时采集密钥候选。
 * 候选落 JSONL（0600），只处理本机本人进程，不联网。
 *
 * 用法：
 *   node wxkey/capture.js selftest                 # 用自制探针验证抓取链路（不碰微信）
 *   node wxkey/capture.js launch <exe> [--seconds 120]
 *   node wxkey/capture.js attach <pid> [--seconds 120]
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');
const paths = require('./paths');

const HERE = __dirname;
const LLDB_PY = path.join(HERE, 'wxkey_lldb.py');
const PROBE_C = path.join(HERE, 'probe.c');

function lldbRun(exe, startCmd, logFile) {
  const cmdFile = path.join(os.tmpdir(), 'wxkey-lldb-' + process.pid + '.txt');
  fs.writeFileSync(cmdFile, [
    'command script import ' + LLDB_PY,
    startCmd,
    'quit',
  ].join('\n') + '\n');
  const r = spawnSync('/usr/bin/lldb', ['-b', '-s', cmdFile, exe], {
    encoding: 'utf8',
    timeout: 15 * 60 * 1000,
  });
  if (logFile) fs.writeFileSync(logFile, (r.stdout || '') + '\n--- stderr ---\n' + (r.stderr || ''));
  try { fs.unlinkSync(cmdFile); } catch (e) {}
  return r;
}

function readCandidates(file) {
  let txt = '';
  try { txt = fs.readFileSync(file, 'utf8'); } catch (e) { return []; }
  const out = [];
  for (const line of txt.split('\n')) {
    const s = line.trim();
    if (!s) continue;
    try { out.push(JSON.parse(s)); } catch (e) {}
  }
  return out;
}

function selftest(quiet) {
  const bin = path.join(os.tmpdir(), 'wxkey_probe');
  const cc = spawnSync('clang', ['-O0', '-o', bin, PROBE_C], { encoding: 'utf8' });
  if (cc.status !== 0) {
    console.error('编译探针失败：', cc.stderr);
    return false;
  }
  const out = path.join(os.tmpdir(), 'wxkey_selftest.jsonl');
  const log = path.join(os.tmpdir(), 'wxkey_selftest.log');
  lldbRun(bin, 'wxkey_start --seconds 20 --out ' + out + ' --launch ' + bin + ' --args ["2000","1"]', log);
  const cands = readCandidates(out);
  const wantPw = Buffer.from(Array.from({ length: 32 }, (_, i) => (i * 7 + 3) & 0xff)).toString('hex');
  const wantSalt = Buffer.from(Array.from({ length: 16 }, (_, i) => (0xa0 + i) & 0xff)).toString('hex');
  const hit = cands.find(c => c.pw_hex === wantPw && c.salt_hex === wantSalt);
  const ok = !!hit;
  if (!quiet) {
    console.log(JSON.stringify({
      selftest: ok ? 'pass' : 'FAIL',
      candidates: cands.length,
      matched: ok,
      sample: cands.slice(0, 2),
      log,
    }, null, 2));
  }
  return ok;
}

function capture({ mode, target, seconds, out }) {
  const outFile = out || path.join(paths.WORK, 'candidates.jsonl');
  paths.ensureDir(path.dirname(outFile));
  const log = path.join(paths.WORK, 'capture.log');
  let exe = target;
  let startCmd;
  if (mode === 'attach') {
    const pid = Number(target);
    const ps = spawnSync('ps', ['-p', String(pid), '-o', 'comm='], { encoding: 'utf8' });
    exe = (ps.stdout || '').trim();
    if (!exe) throw new Error('找不到 pid ' + pid + ' 的可执行文件');
    // .app 内可执行文件路径可能被截断，交给调用方显式给 --exe
    startCmd = 'wxkey_start --seconds ' + seconds + ' --out ' + outFile + ' --pid ' + pid;
  } else {
    startCmd = 'wxkey_start --seconds ' + seconds + ' --out ' + outFile + ' --launch ' + exe;
  }
  const r = lldbRun(exe, startCmd, log);
  const cands = readCandidates(outFile);
  return { outFile, log, candidates: cands.length, stdout: (r.stdout || '').slice(-2000), candidatesList: cands };
}

module.exports = { selftest, capture, readCandidates, lldbRun };

if (require.main === module) {
  const [cmd, arg] = process.argv.slice(2);
  const flag = (name, dflt) => {
    const i = process.argv.indexOf('--' + name);
    return i > 0 ? process.argv[i + 1] : dflt;
  };
  if (cmd === 'selftest') {
    process.exitCode = selftest() ? 0 : 1;
  } else if (cmd === 'launch' || cmd === 'attach') {
    const res = capture({ mode: cmd, target: arg, seconds: Number(flag('seconds', 120)) });
    console.log(JSON.stringify({ outFile: res.outFile, log: res.log, candidates: res.candidates }, null, 2));
  } else {
    console.log('用法: node wxkey/capture.js selftest | launch <exe> | attach <pid>');
    process.exitCode = 2;
  }
}
