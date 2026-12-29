'use strict';
/*
 * CRM 插件自库：data/plugins/crm/crm.sqlite。
 * 派生库 wechat.sqlite 只读且会被重建，业务数据一律放这里；
 * 卸载 = 先导出再删目录，数据可带走。联系人本体不复制，只存 wechat_username 绑定。
 */
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const paths = require('../../wxkey/paths');

const DIR = path.join(paths.DATA, 'plugins', 'crm');
const DB = path.join(DIR, 'crm.sqlite');

function open() {
  fs.mkdirSync(DIR, { recursive: true });
  const db = new DatabaseSync(DB);
  db.exec('PRAGMA journal_mode = WAL');
  return db;
}

const now = () => Math.floor(Date.now() / 1000);

const MIGRATIONS = [
  {
    v: 1,
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS crm_meta (k TEXT PRIMARY KEY, v TEXT);
        CREATE TABLE IF NOT EXISTS crm_accounts (
          id INTEGER PRIMARY KEY AUTOINCREMENT, platform TEXT, name TEXT, fans TEXT, price_json TEXT);
        CREATE TABLE IF NOT EXISTS crm_contacts (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          wechat_username TEXT UNIQUE, org TEXT NOT NULL, name TEXT,
          type TEXT DEFAULT '商家', note TEXT, loc TEXT, lat REAL, lng REAL,
          total REAL DEFAULT 0, created_at INTEGER, updated_at INTEGER);
        CREATE TABLE IF NOT EXISTS crm_leads (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          chat TEXT, msg_ts INTEGER, sender TEXT, excerpt TEXT,
          signals_json TEXT, confidence TEXT DEFAULT '中',
          status TEXT DEFAULT 'pending', ignore_rule TEXT,
          advice TEXT, advice_source TEXT, created_at INTEGER);
        CREATE TABLE IF NOT EXISTS crm_deals (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          contact_id INTEGER, title TEXT, stage TEXT DEFAULT '询价',
          amount REAL DEFAULT 0, next_step TEXT,
          ai_evidence TEXT, ai_moved_at INTEGER, auto_track INTEGER DEFAULT 1,
          done INTEGER DEFAULT 0, created_at INTEGER, updated_at INTEGER);
        CREATE TABLE IF NOT EXISTS crm_quotes (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          deal_id INTEGER, no TEXT, version INTEGER DEFAULT 1,
          discount REAL DEFAULT 0, terms TEXT, items_json TEXT,
          total REAL DEFAULT 0, created_at INTEGER);
        CREATE TABLE IF NOT EXISTS crm_slots (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          date TEXT, org TEXT, note TEXT, state TEXT DEFAULT 'hold', deal_id INTEGER,
          created_at INTEGER);
        CREATE TABLE IF NOT EXISTS crm_receivables (
          id INTEGER PRIMARY KEY AUTOINCREMENT, deal_id INTEGER,
          org TEXT, kind TEXT, amount REAL, due TEXT, status TEXT,
          level TEXT, evidence TEXT, advice TEXT, created_at INTEGER);
        CREATE TABLE IF NOT EXISTS crm_cases (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          org TEXT, title TEXT, date TEXT, play TEXT, likes TEXT, conv TEXT, cps TEXT,
          note_path TEXT, tags_json TEXT, synced_at INTEGER, created_at INTEGER);
        CREATE TABLE IF NOT EXISTS crm_activity (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          ts INTEGER, actor TEXT, deal_id INTEGER, org TEXT,
          from_stage TEXT, to_stage TEXT, evidence TEXT, confidence TEXT);
        CREATE INDEX IF NOT EXISTS idx_crm_leads_chat ON crm_leads(chat, msg_ts);
        CREATE INDEX IF NOT EXISTS idx_crm_deals_stage ON crm_deals(stage);
        CREATE INDEX IF NOT EXISTS idx_crm_slots_date ON crm_slots(date);
      `);
    },
  },
  {
    v: 2,
    up(db) {
      /* 词汇对齐单人接单心智：询价→聊着、报价/谈判→谈价、定档→待拍、履约→已发、回款→结账 */
      const map = `CASE stage
        WHEN '询价' THEN '聊着' WHEN '报价' THEN '谈价' WHEN '谈判' THEN '谈价'
        WHEN '定档' THEN '待拍' WHEN '履约' THEN '已发' WHEN '回款' THEN '结账'
        ELSE stage END`;
      db.exec(`UPDATE crm_deals SET stage = ${map};`);
      const mapA = (col) => `CASE ${col}
        WHEN '询价' THEN '聊着' WHEN '报价' THEN '谈价' WHEN '谈判' THEN '谈价'
        WHEN '定档' THEN '待拍' WHEN '履约' THEN '已发' WHEN '回款' THEN '结账'
        ELSE ${col} END`;
      db.exec(`UPDATE crm_activity SET from_stage = ${mapA('from_stage')}, to_stage = ${mapA('to_stage')};`);
    },
  },
  {
    v: 3,
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS crm_notify_templates (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER, updated_at INTEGER);
        CREATE TABLE IF NOT EXISTS crm_notify_audiences (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL, filter_json TEXT, created_at INTEGER);
        CREATE TABLE IF NOT EXISTS crm_notify_tasks (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          title TEXT NOT NULL, template_id INTEGER, body TEXT NOT NULL,
          gids_json TEXT NOT NULL, fix_json TEXT, overrides_json TEXT, filter_json TEXT,
          status TEXT DEFAULT 'draft', created_at INTEGER, updated_at INTEGER);
        CREATE TABLE IF NOT EXISTS crm_notify_items (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          task_id INTEGER NOT NULL, chat TEXT NOT NULL, chat_name TEXT,
          rendered_text TEXT NOT NULL, queue_id TEXT, created_at INTEGER);
        CREATE INDEX IF NOT EXISTS idx_crm_notify_items_task ON crm_notify_items(task_id);
      `);
      const now = Math.floor(Date.now() / 1000);
      const seed = [
        ['拍摄提醒', '各位{{org}}的伙伴好，拍摄定在 {{date}}，麻烦当天提前 30 分钟备好出品和场地。有变动请提前 1 天在群里说一声，谢谢～'],
        ['改期通知', '抱歉通知：原定 {{date}} 的拍摄需要改期，新时间我这两天在群里和大家确认。给{{org}}添麻烦了，档期确认后第一时间同步。'],
        ['尾款提醒', '{{org}}的伙伴好，合作尾款 ¥{{amount}} 按合同已到期，麻烦安排一下转账，数据截图和结算明细我发在群里。有疑问随时找我核对～'],
      ];
      const ins = db.prepare('INSERT INTO crm_notify_templates (name, body, created_at, updated_at) VALUES (?,?,?,?)');
      const n = db.prepare('SELECT COUNT(*) n FROM crm_notify_templates').get().n;
      if (n === 0) for (const [name, body] of seed) ins.run(name, body, now, now);
    },
  },
  {
    v: 4,
    up(db) {
      db.exec(`
        ALTER TABLE crm_notify_tasks ADD COLUMN auto INTEGER DEFAULT 0;
        ALTER TABLE crm_notify_tasks ADD COLUMN auto_interval INTEGER DEFAULT 0;
      `);
    },
  },
];

function migrate() {
  const db = open();
  try {
    db.exec('CREATE TABLE IF NOT EXISTS crm_schema_v (v INTEGER PRIMARY KEY, at INTEGER)');
    let cur = 0;
    try { const r = db.prepare('SELECT MAX(v) v FROM crm_schema_v').get(); cur = r && r.v || 0; } catch (e) {}
    for (const m of MIGRATIONS) {
      if (m.v <= cur) continue;
      m.up(db);
      db.prepare('INSERT INTO crm_schema_v (v, at) VALUES (?, ?)').run(m.v, now());
    }
    return { ok: true, version: cur };
  } finally { db.close(); }
}

function meta(db, k, v) {
  if (v === undefined) { const r = db.prepare('SELECT v FROM crm_meta WHERE k = ?').get(k); return r ? r.v : null; }
  db.prepare('INSERT INTO crm_meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(k, String(v));
  return v;
}

module.exports = { open, migrate, meta, now, DIR };
