'use strict';
/*
 * 人工管理层：标签、分类覆盖、备注、归档/忽略、置顶。
 *
 * 为什么单独存：微信库重建（core/build.js）会重写 data/wechat.sqlite 与快照，
 * 人工录入必须落在一份只由人改的文件里，构建时再合并——与 replies.json 同一口径。
 */
const path = require('path');
const paths = require('../wxkey/paths');

const FILE = path.join(paths.DATA, 'manage.json');
const MAX_TAGS = 12;
const MAX_TAG_LEN = 20;

const STATUS = new Set(['active', 'archived', 'ignored']);

function empty() {
  return { version: 1, updatedAt: null, chats: {}, contacts: {} };
}

function load() {
  const raw = paths.readJson(FILE, null);
  if (!raw || typeof raw !== 'object') return empty();
  return {
    version: 1,
    updatedAt: raw.updatedAt || null,
    chats: raw.chats && typeof raw.chats === 'object' ? raw.chats : {},
    contacts: raw.contacts && typeof raw.contacts === 'object' ? raw.contacts : {},
  };
}

function save(m) {
  m.updatedAt = new Date().toISOString();
  paths.writeJsonPrivate(FILE, m);
  return m;
}

function normTag(t) {
  const s = String(t || '').trim().replace(/\s+/g, ' ');
  if (!s) return '';
  return Array.from(s).slice(0, MAX_TAG_LEN).join('');
}

function normTags(list) {
  const out = [];
  for (const t of Array.isArray(list) ? list : []) {
    const n = normTag(t);
    if (n && !out.includes(n)) out.push(n);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

function cleanPatch(kind, patch) {
  const p = {};
  if (!patch || typeof patch !== 'object') return p;
  if ('tags' in patch) p.tags = normTags(patch.tags);
  if ('note' in patch) p.note = String(patch.note || '').slice(0, 500);
  if ('pinned' in patch) p.pinned = !!patch.pinned;
  if ('relation' in patch) p.relation = String(patch.relation || '').slice(0, 20);
  if ('relationNote' in patch) p.relationNote = String(patch.relationNote || '').slice(0, 300);
  if ('importance' in patch) p.importance = Math.max(0, Math.min(3, Number(patch.importance) || 0));
  if (kind === 'chat') {
    if ('category' in patch) p.category = String(patch.category || '').slice(0, 20);
    if ('org' in patch) p.org = String(patch.org || '').slice(0, 40);
    if ('project' in patch) p.project = String(patch.project || '').slice(0, 40);
    if ('status' in patch) p.status = STATUS.has(patch.status) ? patch.status : 'active';
  } else {
    if ('org' in patch) p.org = String(patch.org || '').slice(0, 40);
  }
  return p;
}

function bucket(m, kind) { return kind === 'chat' ? m.chats : m.contacts; }

function patchOne(kind, key, patch) {
  if (!key) throw new Error('缺少 key');
  const m = load();
  const b = bucket(m, kind);
  const prev = b[key] || {};
  const next = Object.assign({}, prev, cleanPatch(kind, patch));
  if (next.tags && !next.tags.length) delete next.tags;
  const hasValue = Object.keys(next).some(k => {
    const v = next[k];
    return Array.isArray(v) ? v.length > 0 : (v !== '' && v !== null && v !== undefined && v !== false);
  });
  if (hasValue) b[key] = next; else delete b[key];
  save(m);
  return { key, value: b[key] || null, count: Object.keys(b).length };
}

function bulk(kind, keys, patch) {
  const m = load();
  const b = bucket(m, kind);
  const p = cleanPatch(kind, patch);
  const add = p.tags || [];
  const apply = (prev) => {
    const next = Object.assign({}, prev);
    if (kind === 'chat' && p.status) next.status = p.status;
    if (p.category) next.category = p.category;
    if (p.note) next.note = p.note;
    if (add.length) next.tags = normTags([...(next.tags || []), ...add]);
    return next;
  };
  let n = 0;
  for (const k of keys || []) {
    if (!k) continue;
    b[k] = apply(b[k] || {});
    n++;
  }
  save(m);
  return { updated: n };
}

function bulkRemoveTags(kind, keys, tags) {
  const m = load();
  const b = bucket(m, kind);
  const drop = new Set(normTags(tags));
  let n = 0;
  for (const k of keys || []) {
    const v = b[k];
    if (!v || !v.tags) continue;
    v.tags = v.tags.filter(t => !drop.has(t));
    if (!v.tags.length) delete v.tags;
    if (!Object.keys(v).length) delete b[k];
    n++;
  }
  save(m);
  return { updated: n };
}

/** 汇总标签与用量，供筛选器与打标建议 */
function aggregate() {
  const m = load();
  const map = new Map();
  const bump = (t, kind) => {
    const cur = map.get(t) || { tag: t, chats: 0, contacts: 0 };
    cur[kind] += 1;
    map.set(t, cur);
  };
  for (const v of Object.values(m.chats)) for (const t of v.tags || []) bump(t, 'chats');
  for (const v of Object.values(m.contacts)) for (const t of v.tags || []) bump(t, 'contacts');
  return [...map.values()].sort((a, b) => (b.chats + b.contacts) - (a.chats + a.contacts) || a.tag.localeCompare(b.tag));
}

function overrides(kind) {
  const m = load();
  return bucket(m, kind);
}

module.exports = { FILE, load, save, patchOne, bulk, bulkRemoveTags, aggregate, overrides, normTags, empty };
