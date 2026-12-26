'use strict';
/*
 * 初始化向导后端：把已有的 wxkey 流水线包成可轮询的任务。
 * 长耗时步骤（取密钥）走子进程，避免阻塞桥；进度与日志落 data/setup-job.json。
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const paths = require('../wxkey/paths');
const wxm = require('../wxkey/wxmac');
const auth = require('./auth');

const JOB_FILE = path.join(paths.DATA, 'setup-job.json');
const NODE = process.execPath;

let current = null;

function hasData() {
  try {
    const snap = paths.readJson(path.join(paths.DATA, 'wechat.json'), null);
    return !!(snap && snap.stats && snap.stats.messages > 0);
  } catch (e) { return false; }
}

function status() {
  const st = wxm.status();
  // 向导第 4 步要在未登录时展示规模，只给计数，不给内容
  const snap = paths.readJson(path.join(paths.DATA, 'wechat.json'), null);
  const onto = paths.readJson(path.join(paths.DATA, 'ontology.json'), null);
  const stats = snap ? {
    messages: snap.stats.messages, chats: snap.stats.chats,
    groups: snap.stats.groups, contacts: snap.stats.contacts,
    nodes: onto && onto.stats ? onto.stats.nodes : 0,
  } : null;
  return {
    stats,
    initialized: auth.isInitialized(),
    hasData: hasData(),
    phase: st.phase,
    keys: st.keys,
    decrypted: st.decrypted,
    wechatRunning: st.wechatRunning,
    containerCloned: st.containerCloned,
    backupExists: st.backupExists,
    job: readJob(),
  };
}

function readJob() {
  if (current) return current;
  return paths.readJson(JOB_FILE, null);
}
function writeJob(j) {
  current = j;
  paths.writeJsonPrivate(JOB_FILE, j);
  return j;
}

function doctor() {
  const d = wxm.doctor();
  return {
    ok: d.ok,
    checks: d.checks.map(c => ({ name: c.name, ok: c.ok, detail: c.detail })),
    warnings: d.warnings,
    accounts: d.accounts,
    dbs: d.dbs.length,
    wechatRunning: d.wechat.running,
  };
}

const STEP_CMDS = {
  prepare: ['wxkey/wxmac.js', 'prepare'],
  capture: ['wxkey/wxmac.js', 'capture', '--seconds', '120'],
  verify: ['wxkey/wxmac.js', 'verify'],
  restore: ['wxkey/wxmac.js', 'restore', '--relaunch'],
  decrypt: ['wxkey/wxmac.js', 'decrypt'],
  build: ['core/build.js', '--quiet'],
};

/** 向导的一步 = 一串命令；串行执行，任一步失败即停 */
const STEP_PLAN = {
  capture: ['prepare', 'capture', 'verify', 'restore'],
  import: ['decrypt', 'build'],
};

function start(step) {
  if (current && current.status === 'running') throw new Error('已有任务在跑：' + current.step);
  const plan = STEP_PLAN[step];
  if (!plan) throw new Error('未知步骤：' + step);
  const job = {
    id: Date.now().toString(36), step, status: 'running',
    startedAt: new Date().toISOString(), finishedAt: null,
    total: plan.length, done: 0, current: plan[0], log: [], results: {},
  };
  writeJob(job);
  runNext(job, plan, 0);
  return job;
}

function runNext(job, plan, i) {
  if (i >= plan.length) {
    job.status = 'done';
    job.finishedAt = new Date().toISOString();
    job.current = null;
    writeJob(job);
    return;
  }
  const name = plan[i];
  job.current = name;
  writeJob(job);
  const [script, ...args] = STEP_CMDS[name];
  const child = spawn(NODE, [path.join(paths.PROJECT, script), ...args], { cwd: paths.PROJECT });
  let out = '';
  const push = (s) => {
    out += s;
    for (const line of String(s).split('\n')) {
      const t = line.trim();
      if (!t) continue;
      job.log.push(t);
      if (job.log.length > 200) job.log.shift();
    }
    writeJob(job);
  };
  child.stdout.on('data', d => push(d.toString()));
  child.stderr.on('data', d => push(d.toString()));
  child.on('error', (e) => {
    job.status = 'failed'; job.error = e.message; job.finishedAt = new Date().toISOString();
    writeJob(job);
  });
  child.on('close', (code) => {
    let parsed = null;
    const m = out.match(/\{[\s\S]*\}\s*$/);
    if (m) { try { parsed = JSON.parse(m[0]); } catch (e) {} }
    job.results[name] = { code, parsed };
    if (code !== 0) {
      job.status = 'failed';
      job.error = (parsed && parsed.error) || `${name} 退出码 ${code}`;
      job.finishedAt = new Date().toISOString();
      writeJob(job);
      // 取密钥失败时尽量把容器恢复回去
      if (plan.includes('restore') && name !== 'restore') {
        try { wxm.restore({ relaunch: true }); job.log.push('已自动回滚容器并重启微信'); writeJob(job); } catch (e) {}
      }
      return;
    }
    job.done = i + 1;
    writeJob(job);
    runNext(job, plan, i + 1);
  });
}

function finish(password) {
  auth.setPassword(password);
  const t = auth.createToken('default', ['read', 'write']);
  return { ok: true, token: t.token, tokenRecord: t.record };
}

module.exports = { status, doctor, start, readJob, finish, hasData };
