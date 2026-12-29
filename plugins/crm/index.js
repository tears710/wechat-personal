'use strict';
/*
 * CRM · 探店 插件主模块。
 * 契约见 plugin.json；数据层 db.js，AI/扫描 scan.js，浏览器侧 ui.js（经 /plugins.js 下发）。
 * 路由键全部以 /api/plugin/crm/ 开头（加载器强制），GET → crm.read，写 → crm.write（scopes.forRoute）。
 */
const db = require('./db');
const scan = require('./scan');
const notify = require('./notify');

/* ---------------- 工具 ---------------- */
function withDb(fn) {
  const cdb = db.open();
  try { return fn(cdb); } finally { cdb.close(); }
}
function rows(dbh, sql, ...args) { return dbh.prepare(sql).all(...args); }
function jparse(s, d) { try { return JSON.parse(s || '') || d; } catch (e) { return d; } }
function dealOut(d) {
  return {
    id: d.id, contactId: d.contact_id, title: d.title, stage: d.stage, amount: d.amount,
    nextStep: d.next_step, aiEvidence: d.ai_evidence, aiMovedAt: d.ai_moved_at,
    autoTrack: !!d.auto_track, done: !!d.done, createdAt: d.created_at, updatedAt: d.updated_at,
  };
}
function leadOut(l) {
  return {
    id: l.id, chat: l.chat, msgTs: l.msg_ts, sender: l.sender, excerpt: l.excerpt,
    signals: jparse(l.signals_json, []), confidence: l.confidence, status: l.status,
    ignoreRule: l.ignore_rule, advice: l.advice, adviceSource: l.advice_source,
  };
}
function quoteOut(q) {
  return { id: q.id, dealId: q.deal_id, no: q.no, version: q.version, discount: q.discount,
    terms: q.terms, items: jparse(q.items_json, []), total: q.total, createdAt: q.created_at };
}
function contactOut(c) {
  return { id: c.id, wechatUsername: c.wechat_username, org: c.org, name: c.name, type: c.type,
    note: c.note, loc: c.loc, lat: c.lat, lng: c.lng, total: c.total };
}

/** 线索会话的展示名（读只读派生库） */
function chatDisplayName(chat) {
  if (!chat) return '';
  try {
    const { DatabaseSync } = require('node:sqlite');
    const path = require('path');
    const paths = require('../../wxkey/paths');
    const wx = new DatabaseSync(path.join(paths.DATA, 'wechat.sqlite'), { readOnly: true });
    try {
      const c = wx.prepare('SELECT name FROM chat WHERE username = ?').get(chat);
      if (c && c.name) return c.name;
      const p = wx.prepare('SELECT name, nick FROM contact WHERE username = ?').get(chat);
      return (p && (p.name || p.nick)) || '';
    } finally { wx.close(); }
  } catch (e) { return ''; }
}

/* ---------------- bootstrap：一次拿全 ---------------- */
function bootstrap() {
  return withDb(cdb => {
    const deals = rows(cdb, 'SELECT * FROM crm_deals ORDER BY updated_at DESC').map(d => {
      const c = d.contact_id ? cdb.prepare('SELECT * FROM crm_contacts WHERE id = ?').get(d.contact_id) : null;
      return Object.assign(dealOut(d), { org: c ? c.org : '', wechatUsername: c ? c.wechat_username : null });
    });
    return {
      stages: scan.STAGES,
      accounts: rows(cdb, 'SELECT * FROM crm_accounts').map(a => Object.assign(a, { price: jparse(a.price_json, {}) })),
      contacts: rows(cdb, 'SELECT * FROM crm_contacts ORDER BY id').map(contactOut),
      leads: rows(cdb, "SELECT * FROM crm_leads WHERE status = 'pending' ORDER BY msg_ts DESC").map(leadOut),
      ignoredLeads: rows(cdb, "SELECT * FROM crm_leads WHERE status = 'ignored' ORDER BY msg_ts DESC LIMIT 50").map(leadOut),
      deals,
      quotes: rows(cdb, 'SELECT * FROM crm_quotes ORDER BY version').map(quoteOut),
      slots: rows(cdb, 'SELECT * FROM crm_slots ORDER BY date, id').map(s => ({ id: s.id, date: s.date, org: s.org, note: s.note, state: s.state, dealId: s.deal_id })),
      receivables: rows(cdb, 'SELECT * FROM crm_receivables ORDER BY id').map(r => ({ id: r.id, dealId: r.deal_id, org: r.org, kind: r.kind, amount: r.amount, due: r.due, status: r.status, level: r.level, evidence: r.evidence })),
      cases: rows(cdb, 'SELECT * FROM crm_cases ORDER BY date DESC').map(c => ({ id: c.id, org: c.org, title: c.title, date: c.date, play: c.play, likes: c.likes, conv: c.conv, cps: c.cps, notePath: c.note_path, tags: jparse(c.tags_json, []), syncedAt: c.synced_at })),
      activity: rows(cdb, 'SELECT * FROM crm_activity ORDER BY ts DESC LIMIT 80').map(a => ({ ts: a.ts, actor: a.actor, dealId: a.deal_id, org: a.org, fromStage: a.from_stage, toStage: a.to_stage, evidence: a.evidence, confidence: a.confidence })),
      config: { obsidianVault: db.meta(cdb, 'obsidian_vault') },
    };
  });
}

/* ---------------- 路由 ---------------- */
const routes = {
  'GET /api/plugin/crm/bootstrap': () => bootstrap(),

  'POST /api/plugin/crm/lead': (url, body) => {
    const b = body || {};
    return withDb(cdb => {
      if (b.action === 'convert') {
        const lead = cdb.prepare('SELECT * FROM crm_leads WHERE id = ?').get(b.id);
        if (!lead) return { error: '线索不存在' };
        let contact = lead.chat ? cdb.prepare('SELECT * FROM crm_contacts WHERE wechat_username = ?').get(lead.chat) : null;
        if (!contact) {
          const org = b.org || chatDisplayName(lead.chat) || '未命名客户';
          cdb.prepare('INSERT INTO crm_contacts (wechat_username, org, name, type, created_at, updated_at) VALUES (?,?,?,?,?,?)')
            .run(lead.chat || null, org, b.name || null, '商家', db.now(), db.now());
          contact = cdb.prepare('SELECT * FROM crm_contacts WHERE wechat_username = ?').get(lead.chat);
        }
        cdb.prepare('INSERT INTO crm_deals (contact_id, title, stage, amount, next_step, created_at, updated_at) VALUES (?,?,?,?,?,?,?)')
          .run(contact.id, b.title || '新转入 · 待补充需求', '询价', Number(b.amount) || 0, '从线索转入', db.now(), db.now());
        const dealId = cdb.prepare('SELECT last_insert_rowid() id').get().id;
        cdb.prepare("UPDATE crm_leads SET status = 'converted' WHERE id = ?").run(b.id);
        return { ok: true, dealId, contactId: contact.id };
      }
      if (b.action === 'ignore') {
        cdb.prepare("UPDATE crm_leads SET status = 'ignored', ignore_rule = ? WHERE id = ?")
          .run(b.rule || (b.chat ? 'chat:' + b.chat : 'manual'), b.id);
        return { ok: true };
      }
      if (b.action === 'restore') {
        cdb.prepare("UPDATE crm_leads SET status = 'pending', ignore_rule = NULL WHERE id = ?").run(b.id);
        return { ok: true };
      }
      if (b.action === 'create') {
        cdb.prepare('INSERT INTO crm_leads (chat, msg_ts, sender, excerpt, signals_json, confidence, status, created_at) VALUES (?,?,?,?,?,?,?,?)')
          .run(b.chat || null, db.now(), b.sender || '', b.excerpt || '', JSON.stringify(b.signals || []), b.confidence || '中', 'pending', db.now());
        return { ok: true, id: cdb.prepare('SELECT last_insert_rowid() id').get().id };
      }
      return { error: '未知 action' };
    });
  },

  'POST /api/plugin/crm/deal': (url, body) => {
    const b = body || {};
    const r = withDb(cdb => {
      if (b.action === 'ai-advance-all') return { defer: 'autoAdvance' };
      if (b.action === 'delete') {
        const c = deal.contact_id ? cdb.prepare('SELECT org FROM crm_contacts WHERE id = ?').get(deal.contact_id) : null;
        cdb.prepare('DELETE FROM crm_deals WHERE id = ?').run(b.id);
        cdb.prepare('INSERT INTO crm_activity (ts, actor, deal_id, org, from_stage, to_stage, evidence, confidence) VALUES (?,?,?,?,?,?,?,?)')
          .run(db.now(), 'manual', deal.id, c ? c.org : '', deal.stage, '—', '人工删除（否决自动建档）', '—');
        return { ok: true };
      }
      if (b.action === 'create') {
        let contact = b.org ? cdb.prepare('SELECT * FROM crm_contacts WHERE org = ?').get(b.org) : null;
        if (!contact && b.org) {
          cdb.prepare('INSERT INTO crm_contacts (org, name, type, created_at, updated_at) VALUES (?,?,?,?,?)')
            .run(b.org, b.name || null, '商家', db.now(), db.now());
          contact = cdb.prepare('SELECT * FROM crm_contacts WHERE org = ?').get(b.org);
        }
        cdb.prepare('INSERT INTO crm_deals (contact_id, title, stage, amount, next_step, created_at, updated_at) VALUES (?,?,?,?,?,?,?)')
          .run(contact ? contact.id : null, b.title || '新商机', b.stage || '询价', Number(b.amount) || 0, b.nextStep || '', db.now(), db.now());
        return { ok: true, id: cdb.prepare('SELECT last_insert_rowid() id').get().id };
      }
      const deal = cdb.prepare('SELECT * FROM crm_deals WHERE id = ?').get(b.id);
      if (!deal) return { error: '商机不存在' };
      if (b.action === 'advance' || b.action === 'revert') {
        const i = scan.STAGES.indexOf(deal.stage);
        const j = b.action === 'advance' ? Math.min(i + 1, scan.STAGES.length - 1) : Math.max(i - 1, 0);
        cdb.prepare('UPDATE crm_deals SET stage = ?, ai_evidence = NULL, next_step = ?, updated_at = ? WHERE id = ?')
          .run(scan.STAGES[j], (b.action === 'advance' ? '人工推进 · ' : '人工回退 · ') + scan.STAGES[j], db.now(), b.id);
        if (b.action === 'revert') cdb.prepare('UPDATE crm_deals SET auto_track = 0 WHERE id = ?').run(b.id); // 回退后 AI 降级为只建议
        cdb.prepare('INSERT INTO crm_activity (ts, actor, deal_id, org, from_stage, to_stage, evidence, confidence) VALUES (?,?,?,?,?,?,?,?)')
          .run(db.now(), 'manual', deal.id, '', deal.stage, scan.STAGES[j], '人工' + (b.action === 'advance' ? '推进' : '回退'), '—');
        return { ok: true, stage: scan.STAGES[j] };
      }
      if (b.action === 'patch') {
        const p = b.patch || {};
        cdb.prepare('UPDATE crm_deals SET title = ?, amount = ?, next_step = ?, stage = ?, auto_track = ?, done = ?, updated_at = ? WHERE id = ?')
          .run(p.title !== undefined ? p.title : deal.title, p.amount !== undefined ? Number(p.amount) : deal.amount,
            p.nextStep !== undefined ? p.nextStep : deal.next_step, p.stage !== undefined ? p.stage : deal.stage,
            p.autoTrack !== undefined ? (p.autoTrack ? 1 : 0) : deal.auto_track, p.done !== undefined ? (p.done ? 1 : 0) : deal.done, db.now(), b.id);
        return { ok: true };
      }
      return { error: '未知 action' };
    });
    if (r && r.defer === 'autoAdvance') return scan.autoAdvance();
    return r;
  },

  'POST /api/plugin/crm/quote': (url, body) => {
    const b = body || {};
    const r = withDb(cdb => {
      if (b.action === 'ai-extract') {
        const deal = cdb.prepare('SELECT * FROM crm_deals WHERE id = ?').get(b.dealId);
        if (!deal) return { error: '商机不存在' };
        return { defer: 'extractQuote', deal };
      }
      if (b.action === 'save') {
        const items = (b.items || []).map(i => ({ t: String(i.t || ''), d: String(i.d || ''), acct: String(i.acct || ''), qty: Number(i.qty) || 0, price: Number(i.price) || 0 }));
        const sub = items.reduce((a, i) => a + i.qty * i.price, 0);
        const total = Math.round(sub * (1 - (Number(b.discount) || 0) / 100));
        const prev = cdb.prepare('SELECT MAX(version) v FROM crm_quotes WHERE deal_id = ?').get(b.dealId);
        const no = 'QT-' + new Date().getFullYear() + '-' + String(b.dealId || 0).padStart(3, '0');
        cdb.prepare('INSERT INTO crm_quotes (deal_id, no, version, discount, terms, items_json, total, created_at) VALUES (?,?,?,?,?,?,?,?)')
          .run(b.dealId, no, (prev && prev.v || 0) + 1, Number(b.discount) || 0, String(b.terms || ''), JSON.stringify(items), total, db.now());
        return { ok: true, version: (prev && prev.v || 0) + 1, total };
      }
      return { error: '未知 action' };
    });
    if (r && r.defer === 'extractQuote') return scan.extractQuote(r.deal);
    return r;
  },

  'POST /api/plugin/crm/slot': (url, body) => {
    const b = body || {};
    const r = withDb(cdb => {
      if (b.action === 'create') {
        if (!b.date) return { error: 'date required' };
        cdb.prepare('INSERT INTO crm_slots (date, org, note, state, deal_id, created_at) VALUES (?,?,?,?,?,?)')
          .run(b.date, b.org || '', b.note || '', b.state === 'lock' ? 'lock' : 'hold', b.dealId || null, db.now());
        const dup = rows(cdb, 'SELECT COUNT(*) n FROM crm_slots WHERE date = ? AND org = ? AND org != ?', b.date, b.org || '', '');
        return { ok: true, conflict: dup[0].n > 0 };
      }
      if (b.action === 'patch') {
        const s = cdb.prepare('SELECT * FROM crm_slots WHERE id = ?').get(b.id);
        if (!s) return { error: '档期不存在' };
        const p = b.patch || {};
        cdb.prepare('UPDATE crm_slots SET date = ?, org = ?, note = ?, state = ? WHERE id = ?')
          .run(p.date !== undefined ? p.date : s.date, p.org !== undefined ? p.org : s.org,
            p.note !== undefined ? p.note : s.note, p.state !== undefined ? p.state : s.state, b.id);
        return { ok: true };
      }
      if (b.action === 'remove') { cdb.prepare('DELETE FROM crm_slots WHERE id = ?').run(b.id); return { ok: true }; }
      if (b.action === 'route-plan') return { defer: 'routePlan', date: b.date };
      return { error: '未知 action' };
    });
    if (r && r.defer === 'routePlan') return scan.routePlan(r.date);
    return r;
  },

  'POST /api/plugin/crm/receivable': (url, body) => {
    const b = body || {};
    const r = withDb(cdb => {
      if (b.action === 'create') {
        cdb.prepare('INSERT INTO crm_receivables (deal_id, org, kind, amount, due, status, level, evidence, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
          .run(b.dealId || null, b.org || '', b.kind || '尾款', Number(b.amount) || 0, b.due || '', b.status || '待收', b.level || 'warning', b.evidence || '', db.now());
        return { ok: true };
      }
      if (b.action === 'settle') {
        cdb.prepare("UPDATE crm_receivables SET status = ?, level = 'success' WHERE id = ?").run('已收 ' + (b.note || ''), b.id);
        return { ok: true };
      }
      if (b.action === 'unsettle') {
        cdb.prepare("UPDATE crm_receivables SET status = ?, level = 'warning' WHERE id = ?").run('待收（已撤销自动核销）', b.id);
        return { ok: true };
      }
      if (b.action === 'remove') {
        cdb.prepare('DELETE FROM crm_receivables WHERE id = ?').run(b.id);
        return { ok: true };
      }
      if (b.action === 'urge') return { defer: 'urgeDraft', id: b.id };
      return { error: '未知 action' };
    });
    if (r && r.defer === 'urgeDraft') return scan.urgeDraft(r.id);
    return r;
  },

  'POST /api/plugin/crm/case': (url, body) => {
    const b = body || {};
    const r = withDb(cdb => {
      if (b.action === 'create') {
        cdb.prepare('INSERT INTO crm_cases (org, title, date, play, likes, conv, cps, note_path, tags_json, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
          .run(b.org || '', b.title || '', b.date || '', b.play || '', b.likes || '', b.conv || '', b.cps || '', '', JSON.stringify(b.tags || []), db.now());
        return { ok: true, id: cdb.prepare('SELECT last_insert_rowid() id').get().id };
      }
      if (b.action === 'update') {
        const c = cdb.prepare('SELECT * FROM crm_cases WHERE id = ?').get(b.id);
        if (!c) return { error: '案例不存在' };
        const p = b.patch || {};
        cdb.prepare('UPDATE crm_cases SET org = ?, title = ?, date = ?, play = ?, likes = ?, conv = ?, cps = ?, tags_json = ? WHERE id = ?')
          .run(p.org !== undefined ? p.org : c.org, p.title !== undefined ? p.title : c.title, p.date !== undefined ? p.date : c.date,
            p.play !== undefined ? p.play : c.play, p.likes !== undefined ? p.likes : c.likes, p.conv !== undefined ? p.conv : c.conv,
            p.cps !== undefined ? p.cps : c.cps, p.tags ? JSON.stringify(p.tags) : c.tags_json, b.id);
        return { ok: true };
      }
      if (b.action === 'set-vault') { db.meta(cdb, 'obsidian_vault', b.path || ''); return { ok: true, path: b.path || '' }; }
      if (b.action === 'remove') { cdb.prepare('DELETE FROM crm_cases WHERE id = ?').run(b.id); return { ok: true }; }
      if (b.action === 'sync-vault') return { defer: 'syncCase', id: b.id };
      if (b.action === 'import-vault') return { defer: 'importVault' };
      return { error: '未知 action' };
    });
    if (r && r.defer === 'syncCase') return scan.syncCaseToVault(r.id);
    if (r && r.defer === 'importVault') return scan.importFromVault();
    return r;
  },

  'POST /api/plugin/crm/contact': (url, body) => {
    const b = body || {};
    return withDb(cdb => {
      if (b.action === 'create') {
        cdb.prepare('INSERT INTO crm_contacts (wechat_username, org, name, type, note, loc, lat, lng, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
          .run(b.wechatUsername || null, b.org || '未命名', b.name || null, b.type || '商家', b.note || '', b.loc || '',
            b.lat != null ? Number(b.lat) : null, b.lng != null ? Number(b.lng) : null, db.now(), db.now());
        return { ok: true, id: cdb.prepare('SELECT last_insert_rowid() id').get().id };
      }
      if (b.action === 'bind') {
        const c = cdb.prepare('SELECT * FROM crm_contacts WHERE id = ?').get(b.id);
        if (!c) return { error: '客户不存在' };
        cdb.prepare('UPDATE crm_contacts SET wechat_username = ?, updated_at = ? WHERE id = ?')
          .run(b.wechatUsername || null, db.now(), b.id);
        return { ok: true };
      }
      if (b.action === 'patch') {
        const c = cdb.prepare('SELECT * FROM crm_contacts WHERE id = ?').get(b.id);
        if (!c) return { error: '客户不存在' };
        const p = b.patch || {};
        let lat = p.lat !== undefined ? (p.lat == null ? null : Number(p.lat)) : c.lat;
        let lng = p.lng !== undefined ? (p.lng == null ? null : Number(p.lng)) : c.lng;
        if (p.coordUrl !== undefined && p.coordUrl) {
          const co = scan.parseCoord(p.coordUrl);
          if (!co) return { error: '没解析出坐标：支持高德/腾讯/百度分享链接，或直接粘「纬度,经度」' };
          lat = co.lat; lng = co.lng;
        }
        cdb.prepare('UPDATE crm_contacts SET org = ?, name = ?, type = ?, note = ?, loc = ?, lat = ?, lng = ?, wechat_username = ?, updated_at = ? WHERE id = ?')
          .run(p.org !== undefined ? p.org : c.org, p.name !== undefined ? p.name : c.name, p.type !== undefined ? p.type : c.type,
            p.note !== undefined ? p.note : c.note, p.loc !== undefined ? p.loc : c.loc, lat, lng,
            p.wechatUsername !== undefined ? p.wechatUsername : c.wechat_username, db.now(), b.id);
        return { ok: true, lat, lng };
      }
      return { error: '未知 action' };
    });
  },

  'POST /api/plugin/crm/scan': (url, body) => scan.scanRecent(Number(body && body.days) || 30),

  'POST /api/plugin/crm/auto': async (url, body) => {
    const b = body || {};
    const out = {};
    if (b.action === 'all' || b.action === 'scan') out.scan = scan.scanRecent(Number(b.days) || 30);
    if (b.action === 'all' || b.action === 'transfers') out.transfers = scan.parseTransfers();
    if (b.action === 'all' || b.action === 'links') out.links = scan.detectPublishLinks();
    if (b.action === 'all' || b.action === 'advance') out.advance = scan.autoAdvance();
    if (!Object.keys(out).length) return { error: '未知 action（all / scan / transfers / links / advance）' };
    return out;
  },

  'POST /api/plugin/crm/ai': (url, body) => {
    const b = body || {};
    if (b.action === 'lead-advice') return scan.leadAdvice(Number(b.id));
    if (b.action === 'urge-draft') return scan.urgeDraft(Number(b.id));
    return { error: '未知 action' };
  },
};

/* ---------------- MCP 工具 ---------------- */
const mcpTools = [
  {
    name: 'crm_list_leads', scope: 'crm.read',
    description: 'CRM 待处理线索（从聊天自动扫描，宁错杀），含信号词、置信度与 AI 建议。',
    inputSchema: { type: 'object', properties: { status: { type: 'string', enum: ['pending', 'ignored', 'all'] }, limit: { type: 'number' } } },
    handler: (a) => withDb(cdb => {
      const st = (a && a.status) || 'pending';
      const list = rows(cdb, `SELECT * FROM crm_leads ${st === 'all' ? '' : 'WHERE status = ?'} ORDER BY msg_ts DESC`, ...(st === 'all' ? [] : [st]))
        .slice(0, Math.min(Number(a && a.limit) || 20, 100)).map(leadOut);
      return { total: list.length, leads: list };
    }),
  },
  {
    name: 'crm_list_deals', scope: 'crm.read',
    description: 'CRM 商机列表（阶段/金额/下一步/AI 推进证据）。',
    inputSchema: { type: 'object', properties: { stage: { type: 'string' }, limit: { type: 'number' } } },
    handler: (a) => withDb(cdb => {
      let list = rows(cdb, 'SELECT d.*, c.org org, c.wechat_username wechat_username FROM crm_deals d LEFT JOIN crm_contacts c ON c.id = d.contact_id ORDER BY d.updated_at DESC')
        .map(d => Object.assign(dealOut(d), { org: d.org || '', wechatUsername: d.wechat_username || null }));
      if (a && a.stage) list = list.filter(d => d.stage === a.stage);
      return { total: list.length, deals: list.slice(0, Math.min(Number(a && a.limit) || 30, 200)) };
    }),
  },
  {
    name: 'crm_get_calendar', scope: 'crm.read',
    description: '档期日历（档期=库存），可按日期查，返回当天拍摄点与状态。',
    inputSchema: { type: 'object', properties: { date: { type: 'string' } } },
    handler: (a) => withDb(cdb => {
      const list = a && a.date ? rows(cdb, 'SELECT * FROM crm_slots WHERE date = ? ORDER BY id', a.date) : rows(cdb, 'SELECT * FROM crm_slots ORDER BY date, id');
      return { total: list.length, slots: list };
    }),
  },
  {
    name: 'crm_receivables', scope: 'crm.read',
    description: '应收账款清单（逾期/待收/已收）。',
    inputSchema: { type: 'object', properties: { level: { type: 'string' } } },
    handler: (a) => withDb(cdb => {
      let list = rows(cdb, 'SELECT * FROM crm_receivables ORDER BY id');
      if (a && a.level) list = list.filter(r => r.level === a.level);
      const sum = list.reduce((s, r) => s + r.amount, 0);
      return { total: list.length, sum, receivables: list };
    }),
  },
  {
    name: 'crm_list_cases', scope: 'crm.read',
    description: '案例库（发布数据 + Obsidian 笔记路径）。',
    inputSchema: { type: 'object', properties: { q: { type: 'string' } } },
    handler: (a) => withDb(cdb => {
      let list = rows(cdb, 'SELECT * FROM crm_cases ORDER BY date DESC');
      if (a && a.q) list = list.filter(c => (c.org + c.title).includes(a.q));
      return { total: list.length, cases: list };
    }),
  },
  {
    name: 'crm_add_deal', scope: 'crm.write',
    description: '新建商机（需要 crm.write）。org/title/amount/stage。',
    inputSchema: { type: 'object', properties: { org: { type: 'string' }, title: { type: 'string' }, amount: { type: 'number' }, stage: { type: 'string' } }, required: ['org'] },
    annotations: { readOnlyHint: false },
    handler: (a) => routes['POST /api/plugin/crm/deal'](null, { action: 'create', org: a.org, title: a.title, amount: a.amount, stage: a.stage }),
  },
];

/* ---------------- 钩子 ---------------- */
const hooks = {
  'messages.indexed': (payload) => { scan.onIndexed(payload); },
};

/* ---------------- 导出（加载器契约） ---------------- */
Object.assign(routes, notify.routes);
module.exports = { routes, mcpTools: mcpTools.concat(notify.mcpTools), hooks, migrate: db.migrate, bootstrap, chatDisplayName, tick: () => notify.tickAuto() };

/* 进程内首次加载即迁移（幂等） */
db.migrate();
