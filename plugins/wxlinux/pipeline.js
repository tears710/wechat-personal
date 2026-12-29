'use strict';
/* 解密 + 建库：复用 sqlcipher4 与 core/build，账号隔离靠 WX_WORK/WX_DATA/WX_FILES_ROOT/WX_ACCOUNT。 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const paths = require('../../wxkey/paths');
const sc4 = require('../../wxkey/sqlcipher4');

function decrypt({ workDir, dbStorage, onLog }) {
  const keysFile = path.join(workDir, 'private', 'keys.json');
  const keys = paths.readJson(keysFile, null);
  if (!keys) throw new Error('没有 keys.json，先取密钥');
  const outRoot = path.join(workDir, 'private', 'decrypted');
  paths.ensureDir(outRoot);
  const report = { decrypted: [], skipped: [], failed: [] };
  for (const d of paths.findDbs(dbStorage)) {
    const rel = path.join(d.group, d.name);
    const k = keys.dbs[rel];
    if (!k) { report.skipped.push({ db: rel, reason: 'no_key' }); continue; }
    try {
      const aesKey = Buffer.from(k.aesKey, 'hex');
      const buf = fs.readFileSync(d.path);
      const v = sc4.verifyKey(buf, aesKey);
      if (!v.ok) { report.skipped.push({ db: rel, reason: 'verify_' + v.reason }); continue; }
      const outFile = path.join(outRoot, rel);
      paths.ensureDir(path.dirname(outFile));
      sc4.decryptFile(d.path, outFile, aesKey);
      report.decrypted.push(rel);
    } catch (e) {
      report.failed.push({ db: rel, error: e.message });
    }
  }
  paths.writeJsonPrivate(path.join(workDir, 'private', 'decrypt-report.json'), Object.assign({ at: new Date().toISOString() }, report));
  onLog(`解密 ${report.decrypted.length} 库，跳过 ${report.skipped.length}，失败 ${report.failed.length}`);
  return report;
}

/** 子进程跑 core/build.js，环境变量钉死账号（不碰主实例数据） */
function build({ acct, onLog }) {
  return new Promise((resolve, reject) => {
    const env = Object.assign({}, process.env, {
      WX_WORK: acct.workDir,
      WX_DATA: acct.dataOut,
      WX_FILES_ROOT: path.join(acct.dataDir, 'xwechat_files'),
      WX_ACCOUNT: acct.wxid,
    });
    const child = spawn(process.execPath, [path.join(paths.PROJECT, 'core', 'build.js'), '--quiet'], {
      cwd: paths.PROJECT, env, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '', stderr = '';
    child.stdout.on('data', d => { stdout += d; });
    child.stderr.on('data', d => { stderr += d; });
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch (e) {} }, 10 * 60000);
    child.on('close', code => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error('建库失败：' + (stderr || stdout).slice(-400)));
      try {
        const r = JSON.parse(stdout);
        onLog(`建库完成：${r.stats.messages} 消息 / ${r.stats.chats} 会话（${r.ms}ms）`);
        resolve(r);
      } catch (e) { reject(new Error('建库输出解析失败：' + stdout.slice(-200))); }
    });
  });
}

module.exports = { decrypt, build };