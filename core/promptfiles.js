'use strict';
/*
 * 人设提示词文件：IDENTITY / SOUL / MEMORY 三份可编辑 Markdown，带版本历史与切换。
 * 结构参照 openclaw 那套身份文件（Who Am I / Who You Are / 记忆），内容从本机语料孵化。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const paths = require('../wxkey/paths');
const persona = require('./persona');

const DIR = path.join(paths.DATA, 'persona-files');
const META = path.join(DIR, 'meta.json');
const NAMES = ['IDENTITY', 'SOUL', 'MEMORY'];

function meta() { return paths.readJson(META, { files: {} }); }
function saveMeta(m) { paths.ensureDir(DIR); paths.writeJsonPrivate(META, m); return m; }
function curPath(n) { return path.join(DIR, n + '.md'); }
function verDir(n) { return path.join(DIR, n); }

function seed(n, p) {
  const pr = p.profile;
  if (n === 'IDENTITY') {
    return `# IDENTITY.md - Who Am I?\n\n- **Name:** ${p.corpus && p.corpus.self ? p.corpus.self : '我'}\n- **Vibe:** ${p.styleManual || p.styleAuto}\n- **活跃时段:** ${pr.peakHours.map(h => h + ':00').join(' / ')}\n- **常用词:** ${p.phrases.slice(0, 10).map(x => x.text).join(' / ')}\n- **常用表情:** ${(pr.topEmoji || []).slice(0, 6).map(x => '[' + x.text + ']').join(' ')}\n- **领域:** ${p.domains.slice(0, 8).map(x => x.text).join(' / ')}\n`;
  }
  if (n === 'SOUL') {
    return `# SOUL.md - How I Talk\n\n## 说话方式\n${p.styleManual || p.styleAuto}\n\n## 硬约束\n- 中位句长 ${pr.medianLen} 字，超过 ${Math.round(pr.medianLen * 2.5)} 字要拆短。\n- ${pr.punctuation.none}% 的消息不带句末标点，不要每句都加句号。\n- 表情使用率 ${pr.emojiRate}%，礼貌词 ${pr.politeRate}%，不要超量。\n\n## 分场景\n${Object.entries(pr.byRelation).map(([k, v]) => `- ${k}：平均 ${v.avgLen} 字，礼貌词 ${v.politeRate}%，表情 ${v.emojiRate}%`).join('\n')}\n\n## 边界\n- 不替我承诺时间、金额、交付，这类内容留空并标「待我确认」。\n- 不确定就说不知道，不顺着编。\n- 涉及他人隐私的内容不外传。\n`;
  }
  const facts = p.facts.filter(f => f.pinned || f.confirmed);
  return `# MEMORY.md - What I Know About Me\n\n## 已确认事实\n${facts.length ? facts.map(f => '- ' + f.text).join('\n') : '- （还没有人工确认的事实）'}\n\n## 关系要点\n- 见本体页「关系」视图；人工标签与重要度优先于自动判定。\n`;
}

function ensure() {
  const p = persona.evolve();
  const m = meta();
  paths.ensureDir(DIR);
  for (const n of NAMES) {
    if (!fs.existsSync(curPath(n))) {
      const text = seed(n, p);
      fs.writeFileSync(curPath(n), text, { mode: 0o600 });
      const id = crypto.randomBytes(4).toString('hex');
      fs.mkdirSync(verDir(n), { recursive: true });
      fs.writeFileSync(path.join(verDir(n), id + '.md'), text, { mode: 0o600 });
      m.files[n] = { active: id, versions: [{ id, at: new Date().toISOString(), note: '从语料孵化', bytes: text.length }] };
    }
  }
  return saveMeta(m);
}

function list() {
  const m = ensure();
  return NAMES.map(n => {
    const f = m.files[n] || { versions: [] };
    let text = '';
    try { text = fs.readFileSync(curPath(n), 'utf8'); } catch (e) {}
    return { name: n, active: f.active, bytes: text.length, versions: f.versions || [] };
  });
}

function read(n, versionId) {
  if (!NAMES.includes(n)) throw new Error('未知文件');
  ensure();
  const m = meta();
  const id = versionId || (m.files[n] || {}).active;
  const p = id ? path.join(verDir(n), id + '.md') : curPath(n);
  try { return { name: n, version: id, text: fs.readFileSync(p, 'utf8') }; }
  catch (e) { return { name: n, version: id, text: '' }; }
}

function save(n, text, note) {
  if (!NAMES.includes(n)) throw new Error('未知文件');
  ensure();
  const m = meta();
  const id = crypto.randomBytes(4).toString('hex');
  fs.mkdirSync(verDir(n), { recursive: true });
  fs.writeFileSync(path.join(verDir(n), id + '.md'), text, { mode: 0o600 });
  fs.writeFileSync(curPath(n), text, { mode: 0o600 });
  const f = m.files[n] || { versions: [] };
  f.active = id;
  f.versions = [{ id, at: new Date().toISOString(), note: String(note || '手动编辑').slice(0, 80), bytes: text.length }, ...(f.versions || [])].slice(0, 40);
  m.files[n] = f;
  saveMeta(m);
  return { name: n, version: id };
}

function switchTo(n, id) {
  if (!NAMES.includes(n)) throw new Error('未知文件');
  const m = ensure();
  const f = m.files[n];
  if (!f || !f.versions.some(v => v.id === id)) throw new Error('没有这个版本');
  const text = fs.readFileSync(path.join(verDir(n), id + '.md'), 'utf8');
  fs.writeFileSync(curPath(n), text, { mode: 0o600 });
  f.active = id;
  saveMeta(m);
  return { name: n, version: id };
}

/** 用最新语料重生成一份新版本，但不自动切换（留给人决定） */
function regenerate(n) {
  if (!NAMES.includes(n)) throw new Error('未知文件');
  const p = persona.evolve({ force: true });
  const text = seed(n, p);
  const m = ensure();
  const id = crypto.randomBytes(4).toString('hex');
  fs.mkdirSync(verDir(n), { recursive: true });
  fs.writeFileSync(path.join(verDir(n), id + '.md'), text, { mode: 0o600 });
  const f = m.files[n];
  f.versions = [{ id, at: new Date().toISOString(), note: '按最新语料重生成（未切换）', bytes: text.length }, ...f.versions].slice(0, 40);
  saveMeta(m);
  return { name: n, version: id, switched: false };
}

module.exports = { DIR, NAMES, list, read, save, switchTo, regenerate };
