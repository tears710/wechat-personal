'use strict';
/* 审计：所有写操作与敏感读取落一条不可变记录，可筛选、可导出。 */
const fs = require('fs');
const path = require('path');
const paths = require('../wxkey/paths');

const FILE = path.join(paths.DATA, 'audit.jsonl');
const MAX = 20000;

function record(ev) {
  paths.ensureDir(paths.DATA);
  const line = JSON.stringify(Object.assign({ at: new Date().toISOString() }, ev));
  try {
    fs.appendFileSync(FILE, line + '\n', { mode: 0o600 });
    const st = fs.statSync(FILE);
    if (st.size > 8 * 1024 * 1024) trim();
  } catch (e) {}
}

function trim() {
  try {
    const lines = fs.readFileSync(FILE, 'utf8').trim().split('\n');
    fs.writeFileSync(FILE, lines.slice(-MAX).join('\n') + '\n', { mode: 0o600 });
  } catch (e) {}
}

function query({ action, actor, q, limit = 200, offset = 0 } = {}) {
  let lines = [];
  try { lines = fs.readFileSync(FILE, 'utf8').trim().split('\n').filter(Boolean); } catch (e) { return { total: 0, items: [] }; }
  let items = lines.map(l => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean);
  if (action) items = items.filter(x => (x.action || '').startsWith(action));
  if (actor) items = items.filter(x => (x.actor || '') === actor);
  if (q) items = items.filter(x => JSON.stringify(x).includes(q));
  const total = items.length;
  items = items.reverse().slice(offset, offset + limit);
  return { total, items };
}

function actions() {
  const r = query({ limit: MAX });
  const set = new Map();
  for (const x of r.items) {
    const g = (x.action || '').split('.')[0];
    set.set(g, (set.get(g) || 0) + 1);
  }
  return [...set.entries()].map(([group, n]) => ({ group, n })).sort((a, b) => b.n - a.n);
}

module.exports = { FILE, record, query, actions };
