'use strict';
/*
 * 个人人设：从「我发出的消息」里孵化画像，随数据自进化，人工可锁定与修正。
 *
 * 结构对齐 QoderWake 的数字员工：记忆(facts) + 技能(skills) + MCP + SOP + 调度。
 * 这里负责「记忆与画像」，并把它导出成可安装的 Skill / MCP / CLI 三件套。
 *
 * 纪律：自动部分可随数据重算；人工确认或锁定的条目永不被自动覆盖；每次进化留版本与差异。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const paths = require('../wxkey/paths');

const FILE = path.join(paths.DATA, 'persona.json');
const STORE = path.join(paths.DATA, 'wechat.sqlite');

const STOP = new Set(['的了是我你他她这那就都也还在有和吗呢吧啊嗯哦哈么与及或对把被给让得很个不没要会能可以一下什么怎么这个那个我们自己你们他们它们因为所以但是如果然后现在已经还是就是可能应该觉得知道时候东西问题事情']);
// 只要「稳定自述」，不要「我在电梯口」这类临时状态
const SELF_RE = /^(我|我们)(是|叫|负责|做|一般|通常|习惯|喜欢|不喜欢|讨厌|觉得|认为|擅长|主要|平时|每天|周末|来自|住在|那边|这边做)/;
const SELF_ORG_RE = /我(在|是).{0,8}(公司|团队|部门|行业|事业部|中心|小组)/;
const POLITE_RE = /麻烦|请|谢谢|感谢|辛苦|不好意思|抱歉|劳驾|方便的话/;
const EMOJI_RE = /\[[^\]]{1,8}\]|[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

function load() {
  return paths.readJson(FILE, {
    version: 0, generatedAt: null, corpus: null,
    profile: null, phrases: [], domains: [], facts: [],
    styleAuto: '', styleManual: '', removed: [], history: [],
  });
}
function save(p) { paths.writeJsonPrivate(FILE, p); return p; }

function median(a) { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); }
const pct = (n, d) => d ? Math.round(n / d * 1000) / 10 : 0;

function grams(text, min, max) {
  const out = [];
  const clean = String(text).replace(/[^\u4e00-\u9fff]+/g, ' ').trim();
  for (const seg of clean.split(/\s+/)) {
    for (let n = min; n <= max; n++) {
      for (let i = 0; i + n <= seg.length; i++) {
        const g = seg.slice(i, i + n);
        if ([...g].some(c => STOP.has(c))) continue;
        out.push(g);
      }
    }
  }
  return out;
}

function topGrams(counter, limit, minCount) {
  const arr = [...counter.entries()].filter(([, n]) => n >= minCount).sort((a, b) => b[1] - a[1] || b[0].length - a[0].length);
  const kept = [];
  for (const [g, n] of arr) {
    if (kept.some(k => k.text.includes(g) && k.n >= n * 0.8)) continue;
    kept.push({ text: g, n });
    if (kept.length >= limit) break;
  }
  return kept;
}

/** 从我的消息里重算画像；保留人工层 */
function evolve({ force } = {}) {
  const prev = load();
  let sig = '';
  try { sig = String(fs.statSync(STORE).mtimeMs); } catch (e) { return prev; }
  if (!force && prev.corpus && prev.corpus.sig === sig) return prev;

  const db = new DatabaseSync(STORE, { readOnly: true });
  let self, rows;
  try {
    const meta = {};
    for (const r of db.prepare('SELECT k, v FROM meta').all()) meta[r.k] = r.v;
    self = meta.selfWxid;
    rows = db.prepare(`SELECT m.ts, m.text, m.chat, c.is_group, c.category, ct.relation
      FROM msg m LEFT JOIN chat c ON c.username = m.chat LEFT JOIN contact ct ON ct.username = m.chat
      WHERE m.sender = ? AND m.kind IN ('text','quote') ORDER BY m.ts`).all(self);
  } finally { db.close(); }

  if (!rows.length) return prev;

  const lens = [];
  const hours = new Array(24).fill(0);
  const phraseCount = new Map();
  const domainCount = new Map();
  const factMap = new Map();
  const byRel = {};
  let period = 0, exclaim = 0, question = 0, none = 0, emoji = 0, polite = 0;
  const emojiNames = new Map();

  const bump = (map, k) => map.set(k, (map.get(k) || 0) + 1);

  for (const r of rows) {
    const t = String(r.text || '').trim();
    if (!t) continue;
    const cp = Array.from(t);
    lens.push(cp.length);
    hours[new Date(r.ts * 1000).getHours()]++;
    const tail = cp[cp.length - 1];
    if (tail === '。' || tail === '.') period++;
    else if (tail === '！' || tail === '!') exclaim++;
    else if (tail === '？' || tail === '?') question++;
    else none++;
    if (EMOJI_RE.test(t)) emoji++;
    for (const m of t.matchAll(/\[([^\]]{1,8})\]/g)) bump(emojiNames, m[1]);
    if (POLITE_RE.test(t)) polite++;
    for (const g of grams(t, 2, 4)) bump(phraseCount, g);
    for (const w of (t.match(/[A-Za-z][A-Za-z0-9+#.]{2,}/g) || [])) bump(domainCount, w.toUpperCase());
    if ((SELF_RE.test(t) || SELF_ORG_RE.test(t)) && cp.length >= 8 && cp.length <= 80) {
      const key = t.replace(/\s+/g, '');
      const hit = factMap.get(key);
      if (hit) { hit.n++; hit.ts = Math.max(hit.ts, r.ts); }
      else factMap.set(key, { text: t, n: 1, ts: r.ts, chat: r.chat });
    }
    const bucket = r.is_group ? '群聊' : (r.relation || '单聊');
    const b = byRel[bucket] || (byRel[bucket] = { n: 0, len: 0, polite: 0, emoji: 0 });
    b.n++; b.len += cp.length;
    if (POLITE_RE.test(t)) b.polite++;
    if (EMOJI_RE.test(t)) b.emoji++;
  }

  const topEmoji = [...emojiNames.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([text, n]) => ({ text, n }));
  const emojiSet = new Set(topEmoji.map(x => x.text));

  const n = lens.length;
  const avg = Math.round(lens.reduce((a, b) => a + b, 0) / n);
  const med = median(lens);
  const profile = {
    msgs: n, chars: lens.reduce((a, b) => a + b, 0),
    avgLen: avg, medianLen: med,
    shortShare: pct(lens.filter(l => l <= 12).length, n),
    longShare: pct(lens.filter(l => l > 60).length, n),
    punctuation: { period: pct(period, n), exclaim: pct(exclaim, n), question: pct(question, n), none: pct(none, n) },
    emojiRate: pct(emoji, n), politeRate: pct(polite, n),
    topEmoji,
    activeHours: hours,
    peakHours: hours.map((v, h) => ({ h, v })).sort((a, b) => b.v - a.v).slice(0, 3).map(x => x.h),
    byRelation: Object.fromEntries(Object.entries(byRel).map(([k, b]) => [k, {
      n: b.n, avgLen: Math.round(b.len / b.n), politeRate: pct(b.polite, b.n), emojiRate: pct(b.emoji, b.n),
    }])),
  };

  const phrases = topGrams(phraseCount, 16, Math.max(6, Math.round(n / 900))).filter(x => !emojiSet.has(x.text));
  const domains = topGrams(domainCount, 12, Math.max(4, Math.round(n / 1500)));

  // 事实：自动候选 + 人工保留
  const removed = new Set(prev.removed || []);
  const manual = (prev.facts || []).filter(f => f.pinned || f.confirmed || f.manual);
  const manualKeys = new Set(manual.map(f => f.text.replace(/\s+/g, '')));
  const auto = [...factMap.values()]
    .filter(f => !removed.has(f.text.replace(/\s+/g, '')) && !manualKeys.has(f.text.replace(/\s+/g, '')))
    .sort((a, b) => b.n - a.n || b.ts - a.ts)
    .slice(0, 24)
    .map(f => ({ id: crypto.createHash('md5').update(f.text).digest('hex').slice(0, 10), text: f.text, n: f.n, ts: f.ts, chat: f.chat, pinned: false, confirmed: false, manual: false }));
  const facts = [...manual, ...auto];

  const styleAuto = describe(profile);

  // 进化历史：记录变化项
  const changes = [];
  if (prev.profile) {
    const cmp = [['消息样本', prev.profile.msgs, profile.msgs], ['中位长度', prev.profile.medianLen, profile.medianLen],
      ['无句末标点%', prev.profile.punctuation.none, profile.punctuation.none], ['表情率%', prev.profile.emojiRate, profile.emojiRate],
      ['礼貌词率%', prev.profile.politeRate, profile.politeRate]];
    for (const [k, a, b] of cmp) if (a !== b) changes.push(`${k} ${a} → ${b}`);
    const before = new Set((prev.phrases || []).map(x => x.text));
    const added = phrases.filter(x => !before.has(x.text)).slice(0, 5).map(x => x.text);
    if (added.length) changes.push('新口头禅 ' + added.join(' / '));
  }
  const version = (prev.version || 0) + 1;
  const history = [{ version, at: new Date().toISOString(), corpusMsgs: n, changes: changes.length ? changes : ['首次孵化'] }, ...(prev.history || [])].slice(0, 30);

  return save({
    version, generatedAt: new Date().toISOString(),
    corpus: { sig, msgs: n, self },
    profile, phrases, domains, facts,
    styleAuto, styleManual: prev.styleManual || '',
    removed: prev.removed || [], history,
  });
}

function describe(p) {
  const len = p.medianLen <= 12 ? '短句为主' : p.medianLen <= 30 ? '中等句长' : '长句偏多';
  const punct = p.punctuation.none >= 55 ? '多数不带句末标点' : p.punctuation.period >= 40 ? '习惯用句号收尾' : '标点使用混合';
  const emo = p.emojiRate >= 20 ? '表情用得多' : p.emojiRate >= 6 ? '偶尔带表情' : '几乎不用表情';
  const pol = p.politeRate >= 25 ? '礼貌词频繁' : p.politeRate >= 8 ? '礼貌词适中' : '直给，少客套';
  const peak = p.peakHours.map(h => h + '点').join(' / ');
  const rels = Object.entries(p.byRelation).filter(([, v]) => v.n >= 20)
    .sort((a, b) => b[1].n - a[1].n).slice(0, 3)
    .map(([k, v]) => `${k}平均 ${v.avgLen} 字`).join('，');
  return `${len}（中位 ${p.medianLen} 字），${punct}，${emo}，${pol}。活跃高峰 ${peak}。${rels ? '分场景：' + rels + '。' : ''}`;
}

/* ------------------------------ 人工修改 ------------------------------ */
function setStyle(text) {
  const p = load();
  p.styleManual = String(text || '').slice(0, 600);
  return save(p);
}
function addFact(text, { pinned } = {}) {
  const p = load();
  const t = String(text || '').trim();
  if (!t) throw new Error('内容为空');
  if (p.facts.some(f => f.text.replace(/\s+/g, '') === t.replace(/\s+/g, ''))) throw new Error('已存在相同条目');
  p.facts.unshift({ id: crypto.randomBytes(5).toString('hex'), text: t.slice(0, 300), n: 0, ts: Math.floor(Date.now() / 1000), chat: '', pinned: !!pinned, confirmed: true, manual: true });
  return save(p);
}
function patchFact(id, patch) {
  const p = load();
  const f = p.facts.find(x => x.id === id);
  if (!f) throw new Error('条目不存在');
  if ('pinned' in patch) f.pinned = !!patch.pinned;
  if ('confirmed' in patch) f.confirmed = !!patch.confirmed;
  if ('text' in patch) { f.text = String(patch.text).slice(0, 300); f.manual = true; }
  return save(p);
}
function removeFact(id) {
  const p = load();
  const f = p.facts.find(x => x.id === id);
  if (!f) return save(p);
  p.removed = [...new Set([...(p.removed || []), f.text.replace(/\s+/g, '')])];
  p.facts = p.facts.filter(x => x.id !== id);
  return save(p);
}
function recall(q, limit = 8) {
  const p = load();
  const s = String(q || '').trim();
  if (!s) return p.facts.filter(f => f.pinned || f.confirmed).slice(0, limit);
  return p.facts.filter(f => f.text.includes(s)).slice(0, limit);
}

/* ------------------------------ 导出三件套 ------------------------------ */
function skillDoc(p) {
  const style = p.styleManual || p.styleAuto;
  const facts = p.facts.filter(f => f.pinned || f.confirmed);
  return `---
name: my-persona
description: 以「我」的人设说话与决策。风格画像来自本机微信语料，事实记忆经人工确认。用于代拟回复、对外沟通口径、自我介绍。
---

# 我的人设

## 说话风格（硬约束）
${style}

- 中位句长 ${p.profile.medianLen} 字；超过 ${(p.profile.medianLen * 2.5).toFixed(0)} 字的回复要拆短。
- 句末标点：${p.profile.punctuation.none}% 的消息不带标点，照此比例，不要每句都加句号。
- 表情使用率 ${p.profile.emojiRate}%，礼貌词使用率 ${p.profile.politeRate}%，不要超出这个量级。
- 活跃时段集中在 ${p.profile.peakHours.map(h => h + ':00').join(' / ')}。

## 分场景语气
${Object.entries(p.profile.byRelation).map(([k, v]) => `- ${k}：平均 ${v.avgLen} 字，礼貌词 ${v.politeRate}%，表情 ${v.emojiRate}%`).join('\n')}

## 常用词（可直接复用，不要生造）
${p.phrases.map(x => x.text).join(' / ')}

## 领域词
${p.domains.map(x => x.text).join(' / ')}

## 已确认事实（不可推翻，除非我本人改口）
${facts.length ? facts.map(f => `- ${f.text}`).join('\n') : '- （还没有人工确认的事实）'}

## 边界
- 不替我承诺时间、金额、交付；这类内容一律留空并标注「待我确认」。
- 不确定的事实说不知道，不要顺着编。
- 涉及他人隐私的内容不外传。
`;
}

function exportBundle(outDir) {
  const p = evolve();
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'SKILL.md'), skillDoc(p));
  fs.writeFileSync(path.join(outDir, 'persona.json'), JSON.stringify({
    version: p.version, generatedAt: p.generatedAt, style: p.styleManual || p.styleAuto,
    profile: p.profile, phrases: p.phrases, domains: p.domains,
    facts: p.facts.filter(f => f.pinned || f.confirmed),
  }, null, 2));
  fs.writeFileSync(path.join(outDir, 'mcp.json'), JSON.stringify({
    mcpServers: { 'my-persona': { url: 'http://127.0.0.1:8788/mcp', headers: { Authorization: 'Bearer <令牌>' } } },
  }, null, 2));
  fs.writeFileSync(path.join(outDir, 'README.md'),
    `# 我的人设包\n\n` +
    `- \`SKILL.md\`：放进宿主的 skills 目录即可作为人设约束加载。\n` +
    `- \`persona.json\`：结构化画像与已确认事实，供程序读取。\n` +
    `- \`mcp.json\`：连回本机数据台的 MCP 配置，工具 \`get_persona\` / \`recall_memory\` / \`add_persona_fact\`。\n` +
    `- CLI：\`node bin/wx persona\`、\`node bin/wx persona-export --out <dir>\`。\n\n` +
    `人设随聊天数据自进化；人工确认与锁定的条目不会被自动覆盖。\n`);
  return { dir: outDir, files: ['SKILL.md', 'persona.json', 'mcp.json', 'README.md'], version: p.version };
}

module.exports = { FILE, load, evolve, setStyle, addFact, patchFact, removeFact, recall, exportBundle, skillDoc };
