'use strict';
/*
 * CRM · 群通知。一份模板 × 一组项目群，逐群渲染、预检、入队发送。
 * 群来源 = 本体群节点（data/ontology.json，只读快照）+ CRM 绑定（商机阶段/金额/档期）。
 * 发送完全复用内核 sender：入队 raw+notice（保留逐字文案、不因群内新消息作废），
 * 标题校验 / 读回防发错 / 截图审计 / 熔断全部继承，不另开通道。
 */
const path = require('path');
const paths = require('../../wxkey/paths');
const sender = require('../../live/sender');
const audit = require('../../core/audit');
const db = require('./db');

function withDb(fn) { const cdb = db.open(); try { return fn(cdb); } finally { cdb.close(); } }
function jparse(s, d) { try { return JSON.parse(s || '') || d; } catch (e) { return d; } }

/* ---------------- 群与变量 ---------------- */
function groups() {
  const onto = paths.readJson(path.join(paths.DATA, 'ontology.json'), { ontology: { nodes: [] } });
  const nodes = (onto.ontology || onto).nodes.filter(n => n.type === 'group');
  return withDb(cdb => {
    const contacts = cdb.prepare('SELECT * FROM crm_contacts').all();
    const deals = cdb.prepare('SELECT * FROM crm_deals ORDER BY updated_at DESC').all();
    const slots = cdb.prepare('SELECT * FROM crm_slots ORDER BY date').all();
    const byWx = new Map(contacts.filter(c => c.wechat_username).map(c => [c.wechat_username, c]));
    return nodes.map(n => {
      const c = byWx.get(n.key) || null;
      const deal = c ? deals.find(d => d.contact_id === c.id && !d.done) : null;
      const org = n.org || (c ? c.org : '') || n.label;
      const slot = slots.find(s => s.org && org && s.org === org) || null;
      return {
        chat: n.key, name: n.label, cat: n.category, org, project: n.project || '',
        tags: n.tags || [], status: n.status, members: n.members, m30: n.m30,
        stage: deal ? deal.stage : null, amt: deal ? deal.amount : 0,
        slot: slot ? slot.date : null,
      };
    });
  });
}

function varVal(g, k, fix) {
  const fv = fix && fix[g.chat] && fix[g.chat][k];
  if (fv) return String(fv);
  if (k === 'org') return g.org || g.name;
  if (k === 'project') return g.project || '';
  if (k === 'date') return g.slot || '';
  if (k === 'amount') return g.amt ? Number(g.amt).toLocaleString() : '';
  return '';
}
function renderBody(body, g, fix, overrides) {
  if (overrides && overrides[g.chat] !== undefined) return { text: overrides[g.chat], missing: [] };
  const missing = [];
  const text = String(body).replace(/\{\{(\w+)\}\}/g, (m, k) => {
    const v = varVal(g, k, fix);
    if (!v) { missing.push(k); return ''; }
    return v;
  });
  return { text, missing };
}
/** 预检：变量完整性 + 内核发送闸门（人工口径：长度/敏感词/脱敏/熔断） */
function precheck(g, body, fix, overrides) {
  const r = renderBody(body, g, fix, overrides);
  if (r.missing.length) return { level: 'warn', why: '缺变量 ' + r.missing.join(' / ') + '，补齐后才能入队', text: r.text };
  const deny = sender.gate(g.chat, { text: r.text, manual: true });
  if (deny) return { level: 'block', why: deny, text: r.text };
  if (g.cat !== '客户群') return { level: 'warn2', why: '非客户群，确认是否要发', text: r.text };
  return { level: 'ok', why: '', text: r.text };
}

/* ---------------- 任务读取（队列状态实时映射） ---------------- */
function queueMap() {
  const m = new Map();
  for (const i of sender.loadQueue().items) m.set(i.id, i);
  return m;
}
function taskOut(t, cdb, qm) {
  const items = cdb.prepare('SELECT * FROM crm_notify_items WHERE task_id = ? ORDER BY id').all(t.id).map(i => {
    const q = i.queue_id ? qm.get(i.queue_id) : null;
    return {
      id: i.id, chat: i.chat, chatName: i.chat_name, text: i.rendered_text, queueId: i.queue_id,
      status: q ? q.status : 'pending', reason: q ? q.reason : null,
      sentAt: q ? q.sentAt : null, dryRun: q ? !!q.dryRun : false,
    };
  });
  let status = t.status;
  if (status !== 'cancelled' && items.length) {
    const pend = items.filter(i => i.status === 'pending' || i.status === 'sending').length;
    const fail = items.filter(i => i.status === 'failed').length;
    status = pend ? 'queued' : fail ? 'partial' : 'done';
  }
  return {
    id: t.id, title: t.title, templateId: t.template_id, body: t.body,
    gids: jparse(t.gids_json, []), fix: jparse(t.fix_json, {}), overrides: jparse(t.overrides_json, {}),
    filter: jparse(t.filter_json, null), status, auto: !!t.auto, autoInterval: t.auto_interval || 0,
    createdAt: t.created_at, updatedAt: t.updated_at, items,
  };
}
function bootstrap() {
  return withDb(cdb => {
    const qm = queueMap();
    return {
      groups: groups(),
      templates: cdb.prepare('SELECT * FROM crm_notify_templates ORDER BY id').all(),
      audiences: cdb.prepare('SELECT * FROM crm_notify_audiences ORDER BY id').all().map(a => ({ id: a.id, name: a.name, filter: jparse(a.filter_json, {}) })),
      tasks: cdb.prepare('SELECT * FROM crm_notify_tasks ORDER BY updated_at DESC').all().map(t => taskOut(t, cdb, qm)),
    };
  });
}

/* ---------------- 写入 ---------------- */
function createTask(b) {
  const gids = Array.isArray(b.gids) ? b.gids : [];
  if (!gids.length) return { error: '先选群' };
  if (!String(b.body || '').trim()) return { error: '通知内容为空' };
  return withDb(cdb => {
    cdb.prepare('INSERT INTO crm_notify_tasks (title, template_id, body, gids_json, fix_json, overrides_json, filter_json, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(b.title || '未命名通知', b.templateId || null, String(b.body), JSON.stringify(gids),
        JSON.stringify(b.fix || {}), JSON.stringify(b.overrides || {}), JSON.stringify(b.filter || null),
        'draft', db.now(), db.now());
    const id = cdb.prepare('SELECT last_insert_rowid() id').get().id;
    return { ok: true, id };
  });
}
function patchTask(b) {
  return withDb(cdb => {
    const t = cdb.prepare('SELECT * FROM crm_notify_tasks WHERE id = ?').get(b.id);
    if (!t) return { error: '任务不存在' };
    const p = b.patch || {};
    cdb.prepare('UPDATE crm_notify_tasks SET title = ?, body = ?, gids_json = ?, fix_json = ?, overrides_json = ?, template_id = ?, auto = ?, auto_interval = ?, updated_at = ? WHERE id = ?')
      .run(p.title !== undefined ? p.title : t.title, p.body !== undefined ? p.body : t.body,
        p.gids ? JSON.stringify(p.gids) : t.gids_json, p.fix ? JSON.stringify(p.fix) : t.fix_json,
        p.overrides ? JSON.stringify(p.overrides) : t.overrides_json,
        p.templateId !== undefined ? p.templateId : t.template_id,
        p.auto !== undefined ? (p.auto ? 1 : 0) : t.auto,
        p.autoInterval !== undefined ? Math.max(0, Number(p.autoInterval) || 0) : t.auto_interval,
        db.now(), b.id);
    return { ok: true };
  });
}
function enqueueTask(b) {
  return withDb(cdb => {
    const t = cdb.prepare('SELECT * FROM crm_notify_tasks WHERE id = ?').get(b.id);
    if (!t) return { error: '任务不存在' };
    const gids = jparse(t.gids_json, []);
    if (gids.length > 20) return { error: '单批最多 20 群，拆成多个任务发' };
    const fix = jparse(t.fix_json, {});
    const overrides = jparse(t.overrides_json, {});
    const gs = groups();
    const problems = [];
    const rendered = [];
    for (const chat of gids) {
      const g = gs.find(x => x.chat === chat);
      if (!g) { problems.push({ chat, why: '群不在本体快照里（可能已归档或改名）' }); continue; }
      const c = precheck(g, t.body, fix, overrides);
      if (c.level === 'warn' || c.level === 'block') problems.push({ chat, name: g.name, why: c.why });
      rendered.push({ g, text: c.text });
    }
    if (problems.length) return { error: '预检未通过，未入队', problems };
    // 已有未完结队列项时不重复入队（幂等）
    const old = cdb.prepare('SELECT * FROM crm_notify_items WHERE task_id = ?').all(t.id);
    const qm = queueMap();
    if (old.some(i => { const q = i.queue_id && qm.get(i.queue_id); return q && (q.status === 'pending' || q.status === 'sending'); })) {
      return { error: '该任务还有未完成的队列项，先发送或取消' };
    }
    cdb.prepare('DELETE FROM crm_notify_items WHERE task_id = ?').run(t.id);
    const ins = cdb.prepare('INSERT INTO crm_notify_items (task_id, chat, chat_name, rendered_text, queue_id, created_at) VALUES (?,?,?,?,?,?)');
    const items = [];
    for (const { g, text } of rendered) {
      const q = sender.enqueue({ chat: g.chat, text, source: 'crm-notify', raw: true, notice: true });
      ins.run(t.id, g.chat, g.name, text, q.id, db.now());
      items.push({ chat: g.chat, chatName: g.name, queueId: q.id, text });
    }
    cdb.prepare("UPDATE crm_notify_tasks SET status = 'queued', updated_at = ? WHERE id = ?").run(db.now(), t.id);
    return { ok: true, items };
  });
}
function retryItem(b) {
  return withDb(cdb => {
    const i = cdb.prepare('SELECT * FROM crm_notify_items WHERE id = ?').get(b.itemId);
    if (!i) return { error: '条目不存在' };
    const t = cdb.prepare('SELECT * FROM crm_notify_tasks WHERE id = ?').get(i.task_id);
    const g = groups().find(x => x.chat === i.chat);
    if (!g) return { error: '群不在本体快照里' };
    const r = renderBody(t.body, g, jparse(t.fix_json, {}), jparse(t.overrides_json, {}));
    if (r.missing.length) return { error: '缺变量 ' + r.missing.join(' / ') };
    const q = sender.enqueue({ chat: i.chat, text: r.text, source: 'crm-notify', raw: true, notice: true });
    cdb.prepare('UPDATE crm_notify_items SET queue_id = ?, rendered_text = ? WHERE id = ?').run(q.id, r.text, i.id);
    return { ok: true, queueId: q.id };
  });
}
function cancelTask(b) {
  return withDb(cdb => {
    const items = cdb.prepare('SELECT * FROM crm_notify_items WHERE task_id = ?').all(b.id);
    let n = 0;
    for (const i of items) {
      const q = i.queue_id ? sender.findItem(i.queue_id) : null;
      if (q && q.status === 'pending') { sender.setStatus(i.queue_id, 'cancelled', { reason: '任务取消' }); n++; }
    }
    cdb.prepare("UPDATE crm_notify_tasks SET status = 'cancelled', updated_at = ? WHERE id = ?").run(db.now(), b.id);
    return { ok: true, cancelled: n };
  });
}
function removeTask(b) {
  return withDb(cdb => {
    cdb.prepare('DELETE FROM crm_notify_items WHERE task_id = ?').run(b.id);
    cdb.prepare('DELETE FROM crm_notify_tasks WHERE id = ?').run(b.id);
    return { ok: true };
  });
}
function saveTemplate(b) {
  if (!String(b.name || '').trim() || !String(b.body || '').trim()) return { error: '名称和内容都要填' };
  return withDb(cdb => {
    if (b.id) {
      cdb.prepare('UPDATE crm_notify_templates SET name = ?, body = ?, updated_at = ? WHERE id = ?').run(b.name, b.body, db.now(), b.id);
      return { ok: true, id: b.id };
    }
    cdb.prepare('INSERT INTO crm_notify_templates (name, body, created_at, updated_at) VALUES (?,?,?,?)').run(b.name, b.body, db.now(), db.now());
    return { ok: true, id: cdb.prepare('SELECT last_insert_rowid() id').get().id };
  });
}
function saveAudience(b) {
  if (!String(b.name || '').trim()) return { error: '分组名要填' };
  return withDb(cdb => {
    cdb.prepare('INSERT INTO crm_notify_audiences (name, filter_json, created_at) VALUES (?,?,?)').run(b.name, JSON.stringify(b.filter || {}), db.now());
    return { ok: true, id: cdb.prepare('SELECT last_insert_rowid() id').get().id };
  });
}

/* ---------------- 后台顺序自动发（内核 10s tick 驱动，关页继续） ----------------
 * 节奏策略归调度器：串行全局一条、群间隔 30–60s 随机（任务可自定义）、静默时段不发、
 * 熔断不开、任一失败即停该任务自动（剩余保留待人工）。硬门/标题校验/读回仍归 sender。 */
function tickAuto() {
  const rc = require('../../core/replyconfig').load();
  if (sender.breakerState().open) return { ran: 0, reason: 'breaker' };
  const hour = new Date().getHours();
  const [qs, qe] = rc.guard.quietHours || [23, 8];
  const inQuiet = qs > qe ? (hour >= qs || hour < qe) : (hour >= qs && hour < qe);
  if (inQuiet) return { ran: 0, reason: 'quiet' };
  return withDb(cdb => {
    if (Date.now() < Number(db.meta(cdb, 'notify_next_auto_at') || 0)) return { ran: 0 };
    const tasks = cdb.prepare("SELECT * FROM crm_notify_tasks WHERE auto = 1 AND status != 'cancelled' ORDER BY updated_at").all();
    const qm = queueMap();
    for (const t of tasks) {
      const items = cdb.prepare('SELECT * FROM crm_notify_items WHERE task_id = ? ORDER BY id').all(t.id);
      const pend = items.find(i => { const q = i.queue_id ? qm.get(i.queue_id) : null; return q && q.status === 'pending'; });
      if (!pend) continue;
      const r = sender.execute(pend.queue_id, { auto: false });
      const interval = t.auto_interval > 0 ? t.auto_interval : 30 + Math.floor(Math.random() * 31);
      db.meta(cdb, 'notify_next_auto_at', String(Date.now() + interval * 1000));
      audit.record({ actor: 'plugin:crm', action: r.ok ? 'notify.auto_sent' : 'notify.auto_failed', ok: !!r.ok,
        task: t.id, chat: pend.chat, chatName: pend.chat_name, reason: r.reason || null, dryRun: !!r.dryRun });
      if (!r.ok) {
        cdb.prepare('UPDATE crm_notify_tasks SET auto = 0, updated_at = ? WHERE id = ?').run(db.now(), t.id);
        return { ran: 1, ok: false, stopped: t.id, reason: r.reason };
      }
      return { ran: 1, ok: true, task: t.id, dryRun: !!r.dryRun };
    }
    return { ran: 0 };
  });
}

/* ---------------- AI 改写（按群上下文润色，人工确认后才算数） ---------------- */
async function aiRewrite(b) {
  const g = groups().find(x => x.chat === b.chat);
  if (!g) return { error: '群不在本体快照里' };
  const body = String(b.body || '').trim();
  if (!body) return { error: '通知内容为空' };
  const original = renderBody(body, g, b.fix || {}, b.overrides || {}).text;
  let context = '';
  try {
    const { DatabaseSync } = require('node:sqlite');
    const wx = new DatabaseSync(path.join(paths.DATA, 'wechat.sqlite'), { readOnly: true });
    try {
      context = wx.prepare("SELECT sender, text FROM msg WHERE chat = ? AND kind IN ('text','quote') AND text != '' ORDER BY ts DESC LIMIT 6")
        .all(g.chat).reverse().map(m => m.text).join(' / ').slice(0, 400);
    } finally { wx.close(); }
  } catch (e) { /* 派生库不在就不给上下文 */ }
  const maxChars = require('../../core/replyconfig').load().guard.maxChars || 500;
  let draft = original, source = 'local', note = '未配模型：返回原文，请手动编辑';
  const models = require('../../core/models');
  if (models.activeProvider()) {
    try {
      const p = require('../../core/persona').evolve();
      const res = await models.chat([
        { role: 'system', content: `你在帮「我」改写一条发到项目群的微信通知。语气参照：${p.styleManual || p.styleAuto}。保留原文全部事实（日期/金额/店名/动作），不新增承诺，更自然、给对方台阶，不超过 ${maxChars} 字。只输出改写后的正文。` },
        { role: 'user', content: `群：${g.name}（${g.cat}${g.stage ? '，商机阶段 ' + g.stage : ''}）。\n原文：${original}\n群内最近消息（语气参考）：${context || '（无）'}` },
      ], { maxTokens: 300 });
      if (res && res.text) { draft = res.text.trim(); source = 'model'; note = '模型润色，应用前请过目'; }
    } catch (e) { /* 回退原文 */ }
  }
  return { ok: true, draft, source, note, original };
}

/* ---------------- 预览（MCP / API 共用） ---------------- */
function previewFor(a) {
  a = a || {};
  let body = a.body, gids = a.gids, fix = a.fix || {}, overrides = a.overrides || {};
  if (a.taskId) {
    const t = withDb(cdb => cdb.prepare('SELECT * FROM crm_notify_tasks WHERE id = ?').get(a.taskId));
    if (!t) return { error: '任务不存在' };
    body = t.body; gids = jparse(t.gids_json, []); fix = jparse(t.fix_json, {}); overrides = jparse(t.overrides_json, {});
  }
  if (!String(body || '').trim()) return { error: '缺 body（或 taskId）' };
  if (!Array.isArray(gids) || !gids.length) return { error: '缺 gids（或 taskId）' };
  const gs = groups();
  return {
    ok: true,
    groups: gids.map(chat => {
      const g = gs.find(x => x.chat === chat);
      if (!g) return { chat, name: null, level: 'block', why: '群不在本体快照里', text: '' };
      const c = precheck(g, body, fix, overrides);
      return { chat, name: g.name, cat: g.cat, level: c.level, why: c.why, text: c.text };
    }),
  };
}

const mcpTools = [
  {
    name: 'crm_notify_preview', scope: 'crm.read',
    description: '群通知逐群预览与预检：变量按群渲染，标出缺变量/敏感词/超长/非客户群。传 taskId，或 body+gids 临时预览。只读，不入队。',
    inputSchema: { type: 'object', properties: {
      taskId: { type: 'number', description: '已存通知任务 id' },
      body: { type: 'string', description: '通知模板正文，支持 {{org}}/{{date}}/{{amount}}/{{project}}' },
      gids: { type: 'array', items: { type: 'string' }, description: '群 username（@chatroom）列表' },
      fix: { type: 'object', description: '按群补变量：{ "<chat>": { "date": "01-08" } }' },
    } },
    handler: (a) => previewFor(a),
  },
  {
    name: 'crm_notify_enqueue', scope: 'crm.write',
    description: '群通知入队（不发送）：预检通过后每群一条进内核发送队列，发送仍需逐群确认或任务后台自动发。传 taskId，或 title+body+gids 建任务并入队。单批≤20群。',
    inputSchema: { type: 'object', properties: {
      taskId: { type: 'number' },
      title: { type: 'string' }, body: { type: 'string' },
      gids: { type: 'array', items: { type: 'string' } },
      fix: { type: 'object' },
    } },
    annotations: { readOnlyHint: false },
    handler: (a) => {
      a = a || {};
      let id = a.taskId;
      if (!id) {
        const r = createTask({ title: a.title, body: a.body, gids: a.gids, fix: a.fix });
        if (r.error) return r;
        id = r.id;
      }
      const e = enqueueTask({ id });
      return Object.assign({ taskId: id }, e);
    },
  },
];

const routes = {
  'GET /api/plugin/crm/notify/bootstrap': () => bootstrap(),
  'POST /api/plugin/crm/notify': (url, body) => {
    const b = body || {};
    if (b.action === 'task-create') return createTask(b);
    if (b.action === 'task-patch') return patchTask(b);
    if (b.action === 'task-enqueue') return enqueueTask(b);
    if (b.action === 'task-cancel') return cancelTask(b);
    if (b.action === 'task-delete') return removeTask(b);
    if (b.action === 'item-retry') return retryItem(b);
    if (b.action === 'template-save') return saveTemplate(b);
    if (b.action === 'template-delete') return withDb(cdb => { cdb.prepare('DELETE FROM crm_notify_templates WHERE id = ?').run(b.id); return { ok: true }; });
    if (b.action === 'audience-save') return saveAudience(b);
    if (b.action === 'audience-delete') return withDb(cdb => { cdb.prepare('DELETE FROM crm_notify_audiences WHERE id = ?').run(b.id); return { ok: true }; });
    if (b.action === 'confirm') return sender.execute(b.queueId);
    if (b.action === 'cancel-item') return { ok: true, item: sender.setStatus(b.queueId, 'cancelled', { reason: '人工取消' }) };
    if (b.action === 'ai-rewrite') return aiRewrite(b);
    if (b.action === 'preview') return previewFor(b);
    return { error: '未知 action' };
  },
};

module.exports = { routes, mcpTools, groups, renderBody, precheck, bootstrap, tickAuto, previewFor };