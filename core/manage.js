'use strict';
/*
 * 人工管理层：标签、分类覆盖、备注、归档/忽略、置顶。
 *
 * 为什么单独存：微信库重建（core/build.js）会重写 data/wechat.sqlite 与快照，
 * 人工录入必须落在一份只由人改的文件里，构建时再合并——与 replies.json 同一口径。
 */
const path = require('path');
const paths = require('../wxkey/paths');
const { bad } = require('./errors');

const FILE = path.join(paths.DATA, 'manage.json');
const MAX_TAGS = 12;
const MAX_TAG_LEN = 20;

const STATUS = new Set(['active', 'archived', 'ignored']);

// AI 默认给出的群分类；人工可以增删改名、加匹配词让它参与自动判定
const BUILTIN_CATEGORIES = ['客户群', '同事群', '同业群', '家人群', '项目群', '其他群'];
const TAG_COLORS = ['brand', 'success', 'warning', 'info', 'danger', 'violet', 'teal', 'muted'];

function empty() {
  return { version: 2, updatedAt: null, chats: {}, contacts: {}, categories: [], tags: {} };
}

function load() {
  const raw = paths.readJson(FILE, null);
  if (!raw || typeof raw !== 'object') return empty();
  return {
    version: 2,
    updatedAt: raw.updatedAt || null,
    chats: raw.chats && typeof raw.chats === 'object' ? raw.chats : {},
    contacts: raw.contacts && typeof raw.contacts === 'object' ? raw.contacts : {},
    categories: Array.isArray(raw.categories) ? raw.categories : [],
    tags: raw.tags && typeof raw.tags === 'object' ? raw.tags : {},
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
    if ('name' in patch) p.name = String(patch.name || '').slice(0, 60);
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
  if (!key) throw bad('缺少 key');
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

/* ------------------------------ 分类管理 ------------------------------ */
function normName(s, max = 20) {
  return Array.from(String(s || '').trim().replace(/\s+/g, ' ')).slice(0, max).join('');
}
function normPatterns(list) {
  const out = [];
  for (const p of Array.isArray(list) ? list : String(list || '').split(/[,，\s]+/)) {
    const n = normName(p, 20);
    if (n && !out.includes(n)) out.push(n);
    if (out.length >= 20) break;
  }
  return out;
}

/** 内置 + 人工分类，带用量。usage 从快照算，避免和人工层循环依赖 */
function categories() {
  const m = load();
  const snap = paths.readJson(path.join(paths.DATA, 'wechat.json'), { chats: [] });
  const use = new Map();
  for (const c of snap.chats || []) {
    if (!c.isGroup) continue;
    use.set(c.category, (use.get(c.category) || 0) + 1);
  }
  const custom = new Map(m.categories.map(c => [c.name, c]));
  const names = [...BUILTIN_CATEGORIES];
  for (const c of m.categories) if (!names.includes(c.name)) names.push(c.name);
  for (const [k] of use) if (k && !names.includes(k)) names.push(k);
  return names.map((name, i) => {
    const c = custom.get(name) || {};
    return {
      name, builtin: BUILTIN_CATEGORIES.includes(name),
      patterns: c.patterns || [], note: c.note || '',
      order: c.order == null ? i : c.order,
      count: use.get(name) || 0,
      manual: [...Object.values(m.chats)].filter(v => v.category === name).length,
    };
  }).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
}

function addCategory(input) {
  const name = normName(input.name);
  if (!name) throw bad('分类名不能为空');
  const m = load();
  if (BUILTIN_CATEGORIES.includes(name) || m.categories.some(c => c.name === name)) throw bad('已经有这个分类');
  m.categories.push({
    name, patterns: normPatterns(input.patterns), note: String(input.note || '').slice(0, 200),
    order: m.categories.length + BUILTIN_CATEGORIES.length, createdAt: new Date().toISOString(),
  });
  save(m);
  return categories();
}

function updateCategory(name, patch) {
  const m = load();
  const target = normName(name);
  let rec = m.categories.find(c => c.name === target);
  if (!rec) {
    if (!BUILTIN_CATEGORIES.includes(target)) throw bad('没有这个分类');
    rec = { name: target, patterns: [], note: '', order: BUILTIN_CATEGORIES.indexOf(target) };
    m.categories.push(rec);
  }
  if ('patterns' in patch) rec.patterns = normPatterns(patch.patterns);
  if ('note' in patch) rec.note = String(patch.note || '').slice(0, 200);
  if ('order' in patch) rec.order = Number(patch.order) || 0;
  if (patch.name && normName(patch.name) !== target) {
    const next = normName(patch.name);
    if (m.categories.some(c => c.name === next) || BUILTIN_CATEGORIES.includes(next)) throw bad('目标分类名已存在');
    renameCategoryIn(target, next, m);
    rec.name = next;
  }
  save(m);
  return categories();
}

function renameCategoryIn(from, to, m) {
  let n = 0;
  for (const v of Object.values(m.chats)) if (v.category === from) { v.category = to; n++; }
  return n;
}

/** 删分类：人工覆盖 either 迁到 moveTo，要么清掉回落到 AI 判定 */
function deleteCategory(name, moveTo) {
  const target = normName(name);
  if (BUILTIN_CATEGORIES.includes(target)) throw bad('内置分类不能删，可以改匹配词或改名');
  const m = load();
  const dest = normName(moveTo);
  let moved = 0;
  for (const [k, v] of Object.entries(m.chats)) {
    if (v.category !== target) continue;
    if (dest) v.category = dest; else delete v.category;
    if (!Object.keys(v).length) delete m.chats[k];
    moved++;
  }
  m.categories = m.categories.filter(c => c.name !== target);
  save(m);
  return { moved, categories: categories() };
}

/* ------------------------------- 标签管理 ------------------------------- */
function tagList() {
  const m = load();
  const use = new Map(aggregate().map(t => [t.tag, t]));
  const names = new Set([...use.keys(), ...Object.keys(m.tags)]);
  return [...names].map(name => {
    const u = use.get(name) || { chats: 0, contacts: 0 };
    const meta = m.tags[name] || {};
    return { tag: name, chats: u.chats, contacts: u.contacts, color: meta.color || 'brand', note: meta.note || '', createdAt: meta.createdAt || null };
  }).sort((a, b) => (b.chats + b.contacts) - (a.chats + a.contacts) || a.tag.localeCompare(b.tag));
}

function createTag(input) {
  const name = normTag(input.name || input.tag);
  if (!name) throw bad('标签名不能为空');
  const m = load();
  if (m.tags[name]) throw bad('已经有这个标签');
  m.tags[name] = {
    color: TAG_COLORS.includes(input.color) ? input.color : 'brand',
    note: String(input.note || '').slice(0, 200),
    createdAt: new Date().toISOString(),
  };
  save(m);
  return tagList();
}

function updateTag(name, patch) {
  const from = normTag(name);
  const m = load();
  const meta = m.tags[from] || { color: 'brand', note: '', createdAt: new Date().toISOString() };
  if (patch.color && TAG_COLORS.includes(patch.color)) meta.color = patch.color;
  if ('note' in patch) meta.note = String(patch.note || '').slice(0, 200);
  let to = from;
  if (patch.name) {
    to = normTag(patch.name);
    if (!to) throw bad('标签名不能为空');
    if (to !== from) {
      let n = 0;
      for (const b of [m.chats, m.contacts]) {
        for (const [k, v] of Object.entries(b)) {
          if (!v.tags || !v.tags.includes(from)) continue;
          v.tags = normTags(v.tags.map(t => (t === from ? to : t)));
          if (!v.tags.length) delete v.tags;
          if (!Object.keys(v).length) delete b[k];
          n++;
        }
      }
      meta.merged = n;
      delete m.tags[from];
    }
  }
  m.tags[to] = meta;
  save(m);
  return tagList();
}

function deleteTag(name) {
  const target = normTag(name);
  const m = load();
  let n = 0;
  for (const b of [m.chats, m.contacts]) {
    for (const [k, v] of Object.entries(b)) {
      if (!v.tags || !v.tags.includes(target)) continue;
      v.tags = v.tags.filter(t => t !== target);
      if (!v.tags.length) delete v.tags;
      if (!Object.keys(v).length) delete b[k];
      n++;
    }
  }
  delete m.tags[target];
  save(m);
  return { removed: n, tags: tagList() };
}

/** 批量清除人工分类，回落到 AI 判定 */
function bulkResetCategory(keys) {
  const m = load();
  let n = 0;
  for (const k of keys || []) {
    const v = m.chats[k];
    if (!v || !v.category) continue;
    delete v.category;
    if (!Object.keys(v).length) delete m.chats[k];
    n++;
  }
  save(m);
  return { updated: n };
}

/** 供 ontology 用：人工分类的匹配词并入 AI 规则 */
function categoryRules() {
  return load().categories.filter(c => (c.patterns || []).length).map(c => ({ name: c.name, patterns: c.patterns }));
}

module.exports = {
  FILE, load, save, patchOne, bulk, bulkRemoveTags, aggregate, overrides, normTags, empty,
  BUILTIN_CATEGORIES, TAG_COLORS, categories, addCategory, updateCategory, deleteCategory, categoryRules,
  tagList, createTag, updateTag, deleteTag, bulkResetCategory,
};
