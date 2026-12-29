#!/usr/bin/env node
'use strict';
/*
 * 功能截图：对演示实例（虚构数据）逐页截图，产出 docs/screenshots/。
 * 无头 Chrome + CDP，用 Node 内置 WebSocket，零依赖。
 *
 *   npm run demo          # 另开一个终端，起演示实例（8790）
 *   npm run screenshots
 *
 * 只连演示端口，绝不碰真实数据实例。
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const BASE = process.env.SHOT_BASE || 'http://127.0.0.1:8790';
const PASSWORD = process.env.SHOT_PASSWORD || 'demo-pass-2026';
const OUT = process.env.SHOT_OUT ? path.resolve(process.env.SHOT_OUT) : path.join(__dirname, '..', 'docs', 'screenshots');
const W = Number(process.env.SHOT_W || 1440);
const H = Number(process.env.SHOT_H || 900);
const PORT = 9351;
const CHROME = process.env.CHROME_BIN ||
  (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    : process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : 'google-chrome');

if (!/127\.0\.0\.1:8790|localhost:8790/.test(BASE) && !process.env.SHOT_ALLOW_ANY) {
  console.error('默认只对演示实例截图。确认要截别的实例请设 SHOT_ALLOW_ANY=1');
  process.exit(1);
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });

const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${path.join(require('os').tmpdir(), 'wx-shots')}`,
  `--window-size=${W},${H}`, '--no-first-run', '--no-default-browser-check', '--hide-scrollbars',
  '--force-device-scale-factor=2', 'about:blank',
], { stdio: 'ignore' });

async function findPage() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const p = list.find(t => t.type === 'page');
      if (p) return p;
    } catch (e) { /* 还在起 */ }
    await sleep(250);
  }
  throw new Error('Chrome 没起来（检查 CHROME_BIN）');
}

class CDP {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); this.errors = []; }
  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    const c = new CDP(ws);
    ws.onmessage = (m) => {
      const d = JSON.parse(m.data);
      if (d.id && c.pending.has(d.id)) {
        const { res, rej } = c.pending.get(d.id); c.pending.delete(d.id);
        d.error ? rej(new Error(JSON.stringify(d.error))) : res(d.result);
      } else if (d.method === 'Runtime.exceptionThrown') {
        c.errors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
      }
    };
    return c;
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => { this.pending.set(id, { res, rej }); this.ws.send(JSON.stringify({ id, method, params })); });
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  }
  async shot(name) {
    const r = await this.send('Page.captureScreenshot', { format: 'png' });
    const file = path.join(OUT, name + '.png');
    fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
    return file;
  }
}

(async () => {
  const page = await findPage();
  const c = await CDP.connect(page.webSocketDebuggerUrl);
  await c.send('Page.enable'); await c.send('Runtime.enable');
  await c.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await c.send('Page.navigate', { url: BASE + '/' });
  await sleep(2500);

  // 初始化在 Node 侧做完再导航，避免页面 reload 打断 CDP 求值
  const st = await (await fetch(BASE + '/api/setup/status')).json();
  if (!st.initialized) {
    const r = await fetch(BASE + '/api/setup/finish', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE },
      body: JSON.stringify({ password: PASSWORD }),
    });
    if (!r.ok) throw new Error('初始化失败：' + (await r.text()).slice(0, 200));
  }
  await c.send('Page.navigate', { url: BASE + '/' });
  await sleep(2500);
  await c.eval(`(async () => {
    const pw = document.querySelector('#pw');
    if (pw) { pw.value = ${JSON.stringify(PASSWORD)}; document.querySelector('#f').requestSubmit(); await new Promise(r => setTimeout(r, 2200)); }
  })()`);
  await sleep(1500);

  const settle = async () => {
    // 附件是懒加载的：等 .mmedia 都处理完，否则截图里全是「加载附件…」
    for (let i = 0; i < 40; i++) {
      const pending = await c.eval(`document.querySelectorAll('.mmedia:not([data-done])').length`);
      if (!pending) break;
      await sleep(250);
    }
    await sleep(900);
  };
  const go = async (tab, extra) => {
    await c.eval(`(async () => { S.tab = '${tab}'; ${extra || ''} await renderTab(); })()`);
    await sleep(2200);
    await settle();
  };
  const shots = [];
  const take = async (name) => { shots.push(await c.shot(name)); console.log('· ' + name); };

  await go('overview'); await take('01-overview');
  await go('chats', "S.chatChannel=''; S.chatCat=''; S.chat=null;"); await take('02-chats');
  await go('chats', "S.chatChannel='official'; S.chat=null;"); await take('03-chats-official');
  await go('chats', "S.chatChannel='miniapp'; S.chat=null;"); await take('04-chats-miniapp');
  await go('chats', "S.chatChannel='group'; S.chat=null;");
  await c.eval(`(async () => { const row = document.querySelector('#panel [data-chat]'); if (row) { S.chat = row.dataset.chat; S.msgQuery = '联调'; await renderTab(); } })()`);
  await sleep(2200); await settle(); await take('05-thread');
  await c.eval(`(async () => { S.msgQuery = ''; await renderTab(); })()`); await sleep(1200);
  await go('contacts'); await take('06-contacts');
  await go('need', "S.needStatus='pending'; S.needCat='';"); await take('07-needme');
  await go('replies'); await take('08-replies');
  await go('graph', "S.graphView='graph'; S.g=null; S.onto=null;"); await sleep(3500); await take('09-graph');
  await c.eval(`(async () => {
    const grp = S.gctl.view.nodes.find(n => n.data.type === 'group');
    if (grp) { await S.gctl.focus(grp.id); openGraphNode(grp.id); }
  })()`);
  await sleep(2200); await take('10-graph-detail');
  await c.eval(`closeDrawer()`);
  await go('chats', "S.chatChannel='';");
  await c.eval(`(async () => { openTaxonomy('cat'); await new Promise(r => setTimeout(r, 1200)); })()`);
  await sleep(1200); await take('11-taxonomy');
  await c.eval(`closeDrawer()`);
  await go('settings', "S.settingsSection='models';"); await sleep(1500); await take('12-models');
  await c.eval(`(() => { const h = [...document.querySelectorAll('h2')].find(x => x.textContent.includes('AI 执行后端')); if (h) h.scrollIntoView({ block: 'start' }); })()`);
  await sleep(1200); await take('13-agent-backends');
  await go('settings', "S.settingsSection='auth';"); await take('14-auth');
  await go('crm'); await sleep(1500);
  await c.eval(`(() => { const b = document.querySelector('[data-crm="board"]'); if (b) b.click(); })()`);
  await sleep(1800); await take('15-crm-board');
  await c.eval(`(() => { const b = document.querySelector('[data-crm="notify"]'); if (b) b.click(); })()`);
  await sleep(1800);
  await c.eval(`(() => { const rows = [...document.querySelectorAll('[data-nsel]')].slice(0, 3); rows.forEach(r => r.click()); })()`);
  await sleep(1500);
  await c.eval(`(() => { const b = document.getElementById('crmNExpand'); if (b) b.click(); })()`);
  await sleep(1200);
  for (let i = 0; i < 6; i++) {
    const left = await c.eval(`(() => {
      const inp = document.querySelector('[data-nfix]');
      if (!inp) return 0;
      inp.value = '01-08';
      inp.dispatchEvent(new Event('change'));
      return 1;
    })()`);
    if (!left) break;
    await sleep(500);
  }
  await sleep(800); await take('16-crm-notify');
  await go('chats', "S.chatChannel=''; S.chat='demo_core@chatroom'; S.msgQuery='';");
  await sleep(1500); await settle(); await take('17-thread-media');
  await go('chats', "S.chat='gh_demo_tech'; S.msgQuery='';");
  await sleep(1500); await settle(); await take('18-thread-links');

  const failed = await c.eval(`document.body.innerText.includes('这一页没加载出来')`);
  console.log(JSON.stringify({ ok: !failed && !c.errors.length, count: shots.length, out: OUT, errors: c.errors.slice(0, 3) }, null, 2));
  chrome.kill();
  process.exit(failed || c.errors.length ? 1 : 0);
})().catch(e => { console.error('截图失败：' + e.message); chrome.kill(); process.exit(1); });