'use strict';
/*
 * 微信容器桥主模块。契约见 plugin.json。
 * 读侧闭环：容器生命周期 → 扫码登录（人工，noVNC）→ 内存取密钥 → 解密建库 → 独立控制台。
 * 写侧（xdotool 自动回复）未接入；容器账号的自动感知 sync 也未移植（实例 WX_LIVE=0）。
 */
const fs = require('fs');
const path = require('path');
const db = require('./db');
const docker = require('./docker');
const scan = require('./scan');
const configscan = require('./configscan');
const pipeline = require('./pipeline');
const instance = require('./instance');
const paths = require('../../wxkey/paths');

const ACCOUNTS_ROOT = path.join(db.DIR, 'accounts');
const RUNNING = new Set();

// 服务重启会中断在跑任务：落盘状态标记为中断，避免页面永远显示 running
try {
  withDb(dbh => dbh.prepare("UPDATE jobs SET status = 'error', finished_at = ?, log = log || '服务重启，任务中断\n' WHERE status = 'running'").run(new Date().toISOString()));
} catch (e) {}

function withDb(fn) {
  const dbh = db.open();
  try { return fn(dbh); } finally { dbh.close(); }
}

function acctOf(row) {
  const root = path.resolve(ACCOUNTS_ROOT, row.slug);
  const login = docker.loginInfo(row.data_dir);
  return {
    slug: row.slug, label: row.label, container: row.container,
    dataDir: path.resolve(row.data_dir),
    workDir: path.join(root, 'work'),
    dataOut: path.join(root, 'data'),
    wxid: login.wxid, loggedIn: login.loggedIn, dbStorage: login.dbStorage || null,
    novncPort: row.novnc_port, vncPort: row.vnc_port,
    instancePort: row.instance_port, external: !!row.external, image: row.image,
    dockerHost: row.docker_host || null,
  };
}

function allocPorts(dbh, kind) {
  const used = docker.usedPorts();
  for (const r of dbh.prepare('SELECT novnc_port, vnc_port, instance_port FROM accounts').all()) {
    used.add(r.novnc_port); used.add(r.vnc_port);
    if (r.instance_port) used.add(r.instance_port);
  }
  used.add(8788); used.add(8790);
  const base = kind === 'instance' ? 8791 : kind === 'vnc' ? 15901 : 5801;
  let p = base;
  while (used.has(p)) p++;
  return p;
}

function hostOf(dockerHost) {
  if (!dockerHost) return '127.0.0.1';
  try { return new URL(dockerHost).hostname; } catch (e) { return '127.0.0.1'; }
}

/** 本人头像：读该账号解密 head_image 库，内嵌 data URL 供右上角切换器用（无头像返回 null） */
function selfAvatar(workDir, wxid) {
  if (!wxid) return null;
  const file = path.join(workDir, 'private', 'decrypted', 'head_image', 'head_image.db');
  try {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      const bare = wxid.replace(/_[0-9a-f]{4}$/i, '');
      const r = db.prepare('SELECT image_buffer FROM head_image WHERE username = ? OR username = ?').get(wxid, bare);
      if (r && r.image_buffer) return 'data:image/jpeg;base64,' + Buffer.from(r.image_buffer).toString('base64');
      return null;
    } finally { db.close(); }
  } catch (e) { return null; }
}

function accountStatus(acct) {
  const keys = paths.readJson(path.join(acct.workDir, 'private', 'keys.json'), null);
  const snapFile = path.join(acct.dataOut, 'wechat.json');
  const snap = paths.readJson(snapFile, null);
  let builtAt = snap && (snap.builtAt || snap.extractedAt);
  if (!builtAt && snap) { try { builtAt = fs.statSync(snapFile).mtime.toISOString(); } catch (e) {} }
  return {
    slug: acct.slug, label: acct.label, container: acct.container, external: acct.external,
    dockerHost: acct.dockerHost,
    containerState: docker.withDocker(acct.dockerHost, () => docker.state(acct.container)),
    loggedIn: acct.loggedIn, wxid: acct.wxid,
    novncUrl: acct.novncPort ? `http://${hostOf(acct.dockerHost)}:${acct.novncPort}/` : null,
    keys: keys ? { dbs: Object.keys(keys.dbs || {}).length, at: keys.capturedAt } : null,
    data: snap ? { stats: snap.stats, builtAt, self: snap.self } : null,
    instance: instance.status(acct),
    consoleUrl: '/',
    busy: RUNNING.has(acct.slug),
    name: (snap && snap.self && snap.self.name) || acct.label,
    avatar: selfAvatar(acct.workDir, acct.wxid),
  };
}

function macStatus() {
  const act = require('../../core/active');
  const cur = act.current();
  const root = path.join(paths.DOCS, 'xwechat_files');
  let wxid = null;
  try { wxid = fs.readdirSync(root).find(n => n.startsWith('wxid_')) || null; } catch (e) {}
  const keys = paths.readJson(path.join(act.MAIN.workDir, 'private', 'keys.json'), null);
  const snapFile = path.join(act.MAIN.dataOut, 'wechat.json');
  const snap = paths.readJson(snapFile, null);
  let builtAt = snap && (snap.builtAt || snap.extractedAt);
  if (!builtAt && snap) { try { builtAt = fs.statSync(snapFile).mtime.toISOString(); } catch (e) {} }
  return {
    slug: 'mac', label: 'Mac 本机', container: null, external: false, containerState: 'host',
    loggedIn: !!wxid, wxid, novncUrl: null,
    keys: keys ? { dbs: Object.keys(keys.dbs || {}).length, at: keys.capturedAt } : null,
    data: snap ? { stats: snap.stats, builtAt, self: snap.self } : null,
    instance: { running: cur.slug === 'mac', port: 8788, active: cur.slug === 'mac' },
    consoleUrl: '/', busy: false,
    name: (snap && snap.self && snap.self.name) || 'Mac 本机',
    avatar: selfAvatar(act.MAIN.workDir, wxid),
  };
}

function bootstrap() {
  return withDb(dbh => {
    const accounts = [macStatus()].concat(dbh.prepare('SELECT * FROM accounts ORDER BY created_at').all().map(r => accountStatus(acctOf(r))));
    const registered = new Set(accounts.map(a => a.container).filter(Boolean));
    const adoptable = docker.listWechat().filter(c => !registered.has(c.name));
    const jobs = dbh.prepare('SELECT id, slug, kind, status, started_at, finished_at, log FROM jobs ORDER BY id DESC LIMIT 12').all();
    return {
      docker: docker.available(),
      image: docker.IMAGE,
      imagePresent: docker.sh(['image', 'inspect', docker.IMAGE], { timeout: 15000 }).ok,
      active: require('../../core/active').current().slug,
      accounts, adoptable, jobs,
      note: '容器需人工在 noVNC 页面扫码登录；登录成功后才能取密钥。切换账号后整站（8788）即该账号数据。',
    };
  });
}

/* ---------------- 异步任务 ---------------- */
function appendLog(jobId, line) {
  withDb(dbh => {
    const r = dbh.prepare('SELECT log FROM jobs WHERE id = ?').get(jobId);
    dbh.prepare('UPDATE jobs SET log = ? WHERE id = ?').run(((r && r.log) || '') + line + '\n', jobId);
  });
}

function startJob(slug, kind, fn, host) {
  if (RUNNING.has(slug)) return { error: '该账号已有任务在跑，等它结束' };
  const jobId = withDb(dbh => {
    const r = dbh.prepare('INSERT INTO jobs(slug, kind, status, started_at) VALUES (?, ?, ?, ?)').run(slug, kind, 'running', new Date().toISOString());
    return Number(r.lastInsertRowid);
  });
  RUNNING.add(slug);
  setImmediate(async () => {
    const log = (line) => appendLog(jobId, line);
    const prev = process.env.DOCKER_HOST;
    if (host) process.env.DOCKER_HOST = host;
    try {
      await fn(log);
      withDb(dbh => dbh.prepare("UPDATE jobs SET status = 'ok', finished_at = ? WHERE id = ?").run(new Date().toISOString(), jobId));
    } catch (e) {
      appendLog(jobId, '失败：' + e.message);
      withDb(dbh => dbh.prepare("UPDATE jobs SET status = 'error', finished_at = ? WHERE id = ?").run(new Date().toISOString(), jobId));
    }
    if (host) { if (prev === undefined) delete process.env.DOCKER_HOST; else process.env.DOCKER_HOST = prev; }
    RUNNING.delete(slug);
  });
  return { ok: true, jobId };
}

function getAcct(slug) {
  const row = withDb(dbh => dbh.prepare('SELECT * FROM accounts WHERE slug = ?').get(slug));
  if (!row) return null;
  return acctOf(row);
}

async function runPipeline(acct, kind, log) {
  if (kind === 'capture' || kind === 'sync') {
    if (docker.state(acct.container) !== 'running') throw new Error('容器没在运行');
    const login = docker.loginInfo(acct.dataDir);
    if (!login.loggedIn) throw new Error('还没登录（xwechat_files 里没有 wxid_* 目录）：先在 noVNC 页面扫码');
    acct.wxid = login.wxid; acct.dbStorage = login.dbStorage; acct.loggedIn = true;
    let v = null;
    try {
      v = await configscan.captureAndVerify({
        container: acct.container, dataDir: acct.dataDir, workDir: acct.workDir,
        dbStorage: acct.dbStorage, account: acct.wxid, onLog: log,
      });
    } catch (e) {
      log('Config.Cipher 扫描未成：' + e.message + '，回退全量内存扫描');
    }
    if (!v || !v.matched) {
      await scan.capture({ container: acct.container, dataDir: acct.dataDir, workDir: acct.workDir, onLog: log });
      v = scan.verify({ workDir: acct.workDir, dbStorage: acct.dbStorage, account: acct.wxid, onLog: log });
    }
    if (!v.matched) throw new Error('候选里没找到能解锁的密钥（' + v.total + ' 库全未匹配）');
  }
  if (kind === 'build' || kind === 'sync') {
    if (!acct.loggedIn) throw new Error('还没登录，先扫码');
    pipeline.decrypt({ workDir: acct.workDir, dbStorage: acct.dbStorage, onLog: log });
    await pipeline.build({ acct, onLog: log });
  }
}

/* ---------------- 路由 ---------------- */
const routes = {
  'GET /api/plugin/wxlinux/bootstrap': () => bootstrap(),

  'POST /api/plugin/wxlinux/account/create': (url, body) => {
    const b = body || {};
    const label = String(b.label || '').trim().slice(0, 40);
    if (!label) return { error: '给账号起个名字（如「工作号」）' };
    const slug = String(b.slug || '').trim() || 'acct-' + Date.now().toString(36);
    if (!/^[a-z0-9][a-z0-9-]{0,23}$/.test(slug)) return { error: 'slug 只允许小写字母/数字/连字符' };
    if (!docker.available()) return { error: 'docker 不可用（OrbStack 没起？）' };
    return withDb(dbh => {
      if (dbh.prepare('SELECT slug FROM accounts WHERE slug = ? OR label = ?').get(slug, label)) return { error: 'slug 或名字已存在' };
      const container = 'wechat-' + slug;
      if (docker.inspect(container)) return { error: '容器名已占用：' + container };
      const dataDir = path.resolve(ACCOUNTS_ROOT, slug, 'container-data');
      const novncPort = allocPorts(dbh, 'novnc');
      const vncPort = allocPorts(dbh, 'vnc');
      const instancePort = allocPorts(dbh, 'instance');
      const cr = docker.create({ container, dataDir, novncPort, vncPort, image: docker.IMAGE });
      if (!cr.ok) return { error: '创建容器失败：' + cr.stderr.slice(-300) };
      const st = docker.start(container);
      if (!st.ok) return { error: '启动容器失败：' + st.stderr.slice(-300) };
      const prov = docker.provision(container);
      dbh.prepare('INSERT INTO accounts(slug, label, container, data_dir, novnc_port, vnc_port, instance_port, image, external, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)')
        .run(slug, label, container, dataDir, novncPort, vncPort, instancePort, docker.IMAGE, new Date().toISOString());
      return { ok: true, slug, novncUrl: `http://127.0.0.1:${novncPort}/`, provision: prov.ok ? 'ok' : 'failed: ' + (prov.stderr || '') };
    });
  },

  'POST /api/plugin/wxlinux/account/create-vm': (url, body) => {
    const b = body || {};
    const label = String(b.label || '').trim().slice(0, 40);
    if (!label) return { error: '给账号起个名字' };
    const slug = String(b.slug || '').trim() || 'vm-' + Date.now().toString(36);
    if (!/^[a-z0-9][a-z0-9-]{0,23}$/.test(slug)) return { error: 'slug 不合法' };
    const dockerHost = String(b.dockerHost || '');
    if (!dockerHost) return { error: '缺 dockerHost（桥接 VM 的 docker，如 tcp://192.168.110.x:2375）' };
    // 数据目录放 home 下：Lima 默认把 home 挂进 VM，bind-mount 与宿主直读才成立
    const dataDir = path.resolve(b.dataDir || path.join(paths.HOME, 'wechat-vm', slug));
    const container = 'wechat-' + slug;
    return withDb(dbh => {
      if (dbh.prepare('SELECT slug FROM accounts WHERE slug = ? OR label = ?').get(slug, label)) return { error: 'slug 或名字已存在' };
      const r = docker.withDocker(dockerHost, () => {
        if (docker.inspect(container)) return { error: '容器名已占用：' + container };
        const cr = docker.create({ container, dataDir, novncPort: 5800, vncPort: 5900, image: docker.IMAGE, networkHost: true });
        if (!cr.ok) return { error: '创建容器失败：' + cr.stderr.slice(-300) };
        const st = docker.start(container);
        if (!st.ok) return { error: '启动失败：' + st.stderr.slice(-300) };
        return { prov: docker.provision(container) };
      });
      if (r.error) return r;
      dbh.prepare('INSERT INTO accounts(slug, label, container, data_dir, novnc_port, vnc_port, instance_port, image, docker_host, external, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)')
        .run(slug, label, container, dataDir, 5800, 5900, null, docker.IMAGE, dockerHost, new Date().toISOString());
      return { ok: true, slug, novncUrl: `http://${hostOf(dockerHost)}:5800/`, provision: r.prov && r.prov.ok ? 'ok' : 'failed' };
    });
  },

  'POST /api/plugin/wxlinux/account/adopt': (url, body) => {
    const b = body || {};
    const container = String(b.container || '');
    const info = docker.adoptInfo(container);
    if (!info) return { error: '找不到该容器或它没有 xwechat_files 挂载：' + container };
    if (!info.novncPort || !info.vncPort) return { error: '该容器没有 5800/5900 端口映射，无法收编' };
    const slug = String(b.slug || '').trim() || container.replace(/^wechat-?/, '') || 'adopted';
    const label = String(b.label || '').trim() || container;
    return withDb(dbh => {
      if (dbh.prepare('SELECT slug FROM accounts WHERE container = ? OR slug = ?').get(container, slug)) return { error: '已注册过' };
      const instancePort = allocPorts(dbh, 'instance');
      docker.provision(container);
      dbh.prepare('INSERT INTO accounts(slug, label, container, data_dir, novnc_port, vnc_port, instance_port, image, external, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)')
        .run(slug, label, container, info.dataDir, info.novncPort, info.vncPort, instancePort, info.image, new Date().toISOString());
      return { ok: true, slug };
    });
  },

  'POST /api/plugin/wxlinux/account/remove': (url, body) => {
    const acct = getAcct(String((body || {}).slug || ''));
    if (!acct) return { error: '没有这个账号' };
    if (RUNNING.has(acct.slug)) return { error: '有任务在跑，先等结束' };
    if (require('../../core/active').current().slug === acct.slug) instance.stop();
    docker.rm(acct.container);
    withDb(dbh => dbh.prepare('DELETE FROM accounts WHERE slug = ?').run(acct.slug));
    return { ok: true, kept: '数据目录保留在 ' + path.join(ACCOUNTS_ROOT, acct.slug) };
  },

  'POST /api/plugin/wxlinux/container': (url, body) => {
    const b = body || {};
    const acct = getAcct(String(b.slug || ''));
    if (!acct) return { error: '没有这个账号' };
    const r = docker.withDocker(acct.dockerHost, () => b.action === 'stop' ? docker.stop(acct.container) : docker.start(acct.container));
    return r.ok ? { ok: true, state: docker.withDocker(acct.dockerHost, () => docker.state(acct.container)) } : { error: r.stderr.slice(-300) };
  },

  'POST /api/plugin/wxlinux/pipeline': (url, body) => {
    const b = body || {};
    const acct = getAcct(String(b.slug || ''));
    if (!acct) return { error: '没有这个账号' };
    const kind = ['capture', 'build', 'sync'].includes(b.kind) ? b.kind : 'sync';
    return startJob(acct.slug, kind, (log) => runPipeline(acct, kind, log), acct.dockerHost);
  },

  'POST /api/plugin/wxlinux/instance': (url, body) => {
    const b = body || {};
    if (b.action === 'stop') return instance.stop();
    const acct = getAcct(String(b.slug || ''));
    if (!acct) return { error: '没有这个账号' };
    if (!acct.loggedIn) return { error: '该账号还没登录，先扫码并同步' };
    return instance.start(acct);
  },

  'POST /api/plugin/wxlinux/switch': (url, body) => {
    const slug = String((body || {}).slug || '');
    if (slug === 'mac') { instance.stop(); return { ok: true, active: 'mac' }; }
    const acct = getAcct(slug);
    if (!acct) return { error: '没有这个账号' };
    if (!acct.loggedIn) return { error: '该账号还没登录，先扫码并同步' };
    instance.start(acct);
    return { ok: true, active: slug };
  },
};

const mcpTools = [
  {
    name: 'wxlinux_status',
    description: '多账号：各账号容器/登录/密钥/建库/活动状态',
    inputSchema: { type: 'object', properties: {} },
    scope: 'wxlinux.read',
    handler: () => bootstrap(),
  },
  {
    name: 'wxlinux_sync',
    description: '对指定容器账号跑一键同步（取密钥→解密→建库）；需已扫码登录',
    inputSchema: { type: 'object', properties: { slug: { type: 'string' } }, required: ['slug'] },
    scope: 'wxlinux.write',
    handler: (a) => routes['POST /api/plugin/wxlinux/pipeline'](null, { slug: a.slug, kind: 'sync' }),
  },
];

module.exports = { routes, mcpTools };