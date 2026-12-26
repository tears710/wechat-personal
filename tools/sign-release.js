#!/usr/bin/env node
'use strict';
/*
 * 发布签名工具。更新通道只接受本工具签过的 release-manifest.json。
 *
 *   node tools/sign-release.js keygen --out ~/.wechat-personal/release-key.json
 *   node tools/sign-release.js sign --version 0.2.0 --key <私钥文件> --assets dist/*.zip --out dist/release-manifest.json
 *
 * 私钥永不进仓库；公钥填到 设置 → 软件更新 → Ed25519 公钥。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const argv = process.argv.slice(2);
const cmd = argv[0];
function flag(name, dflt) {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : dflt;
}
function die(msg) { console.error(msg); process.exit(1); }

const { canonical } = require('../core/updater');

if (cmd === 'keygen') {
  const out = flag('out');
  if (!out) die('用法：keygen --out <私钥文件路径>');
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pub = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const priv = privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64');
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  fs.writeFileSync(out, JSON.stringify({ privateKey: priv, publicKey: pub }, null, 2), { mode: 0o600 });
  console.log('私钥已写入 ' + out + '（0600，不要提交）');
  console.log('公钥（填进设置）：' + pub);
  process.exit(0);
}

if (cmd === 'sign') {
  const version = flag('version');
  const keyFile = flag('key');
  const out = flag('out', 'dist/release-manifest.json');
  if (!version || !keyFile) die('用法：sign --version <版本> --key <私钥文件> --assets <文件...> [--notes "..."] [--out 路径]');
  const ai = argv.indexOf('--assets');
  if (ai < 0) die('缺少 --assets');
  const assets = [];
  for (let i = ai + 1; i < argv.length; i++) {
    if (argv[i].startsWith('--')) break;
    assets.push(argv[i]);
  }
  if (!assets.length) die('--assets 后没有文件');
  const key = JSON.parse(fs.readFileSync(keyFile, 'utf8'));
  const manifest = {
    version,
    channel: flag('channel', 'stable'),
    publishedAt: new Date().toISOString(),
    minAppVersion: flag('min', '0.1.0'),
    notes: flag('notes', ''),
    assets: assets.map(f => {
      const buf = fs.readFileSync(f);
      return { name: path.basename(f), size: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex') };
    }),
  };
  const priv = crypto.createPrivateKey({ key: Buffer.from(key.privateKey, 'base64'), format: 'der', type: 'pkcs8' });
  manifest.signature = crypto.sign(null, Buffer.from(canonical(manifest)), priv).toString('base64');
  manifest.publicKey = key.publicKey;
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(manifest, null, 2));
  console.log('已签名 ' + out + ' · ' + manifest.assets.length + ' 个产物');
  process.exit(0);
}

die('未知命令：' + cmd + '（keygen / sign）');