'use strict';
/* 插件自库：data/plugins/wxlinux/wxlinux.sqlite。账号注册表 + 异步任务日志。 */
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const paths = require('../../wxkey/paths');

const DIR = path.join(paths.GLOBAL, 'plugins', 'wxlinux');
const DB = path.join(DIR, 'wxlinux.sqlite');

function open() {
  // 注册表必须不随活动账号切换：从旧的主数据目录迁到全局根（一次性）
  const old = path.join(paths.PROJECT, 'data', 'plugins', 'wxlinux');
  if (fs.existsSync(old) && !fs.existsSync(DIR)) {
    fs.mkdirSync(path.dirname(DIR), { recursive: true });
    fs.renameSync(old, DIR);
  }
  fs.mkdirSync(DIR, { recursive: true });
  const db = new DatabaseSync(DB);
  db.exec('PRAGMA journal_mode = WAL');
  migrate(db);
  return db;
}

function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT);
    CREATE TABLE IF NOT EXISTS accounts(
      slug TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      container TEXT NOT NULL UNIQUE,
      data_dir TEXT NOT NULL,
      novnc_port INTEGER NOT NULL,
      vnc_port INTEGER NOT NULL,
      instance_port INTEGER,
      image TEXT NOT NULL,
      docker_host TEXT,
      external INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS jobs(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL,
      kind TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'running',
      started_at TEXT NOT NULL,
      finished_at TEXT,
      log TEXT NOT NULL DEFAULT ''
    );
  `);
  const cols = db.prepare('PRAGMA table_info(accounts)').all().map(c => c.name);
  if (!cols.includes('docker_host')) db.exec('ALTER TABLE accounts ADD COLUMN docker_host TEXT');
}

function meta(db, k, v) {
  if (v === undefined) {
    const r = db.prepare('SELECT v FROM meta WHERE k = ?').get(k);
    return r ? r.v : null;
  }
  db.prepare('INSERT OR REPLACE INTO meta(k, v) VALUES (?, ?)').run(k, String(v));
  return v;
}

module.exports = { open, meta, DIR };