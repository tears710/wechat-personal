/* 多账号插件浏览器侧（由 /plugins.js 拼接下发）。注册契约同 CRM：__wxPluginTabs + render(panel, body)。
   布局：行式账号列表（活动行高亮）+ 紧凑任务日志；空面板由 app.css :has 收起，内容铺满。 */
(function () {
  'use strict';
  if ((window.__wxPluginTabs || []).some(t => t.id === 'wxlinux')) return;
  window.__wxPluginTabs = window.__wxPluginTabs || [];

  let DATA = null;
  let pollTimer = null;
  let bodyEl = null;

  const cp = async (p, body) => {
    try { return await api(p, { method: 'POST', body: JSON.stringify(body || {}) }); }
    catch (e) { toast(e.message); return { error: e.message }; }
  };

  if (!document.getElementById('wxlinuxStyle')) {
    const st = document.createElement('style');
    st.id = 'wxlinuxStyle';
    st.textContent = `
.wxl-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; justify-content: space-between; }
.wxl-title { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.wxl-title b { font-size: var(--text-title-sm); font-weight: 650; }
.wxl-add { display: flex; gap: 8px; align-items: center; }
.wxl-add input { height: var(--button-height-sm); padding: 0 10px; border-radius: var(--radius-md); border: 1px solid var(--border); background: var(--surface); color: var(--foreground); font: 400 var(--text-label) var(--font-ui); width: 190px; }
.wxl-note { border: 1px solid color-mix(in oklab, var(--info) 26%, var(--border)); background: color-mix(in oklab, var(--info) 6%, transparent); border-radius: var(--radius-md); padding: 8px 12px; font-size: var(--text-label); line-height: var(--lh-body); color: var(--muted-foreground); margin: 0 0 16px; }
.wxl-rows { display: flex; flex-direction: column; gap: 8px; }
.wxl-row { display: grid; grid-template-columns: minmax(170px, 1.1fr) auto minmax(150px, 1fr) auto; gap: 12px; align-items: center; padding: 10px 14px; background: var(--surface); border: 1px solid var(--surface-border); border-radius: var(--radius-lg); }
.wxl-row.active { background: var(--surface-selected); border-color: color-mix(in oklab, var(--brand) 45%, var(--border)); }
.wxl-name { font-weight: 600; font-size: var(--text-body); display: flex; align-items: center; gap: 6px; }
.wxl-sub { display: block; color: var(--muted-foreground); font-family: var(--font-mono); font-size: var(--text-micro); margin-top: 2px; word-break: break-all; }
.wxl-chips { display: flex; gap: 5px; flex-wrap: wrap; }
.wxl-stats { color: var(--muted-foreground); font-size: var(--text-caption); font-family: var(--font-mono); line-height: 16px; }
.wxl-stats b { color: var(--foreground); font-weight: 600; }
.wxl-acts { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
.wxl-jobs { display: flex; flex-direction: column; gap: 6px; }
.wxl-job { border: 1px solid var(--surface-border); border-radius: var(--radius-md); background: var(--surface); padding: 7px 12px; }
.wxl-job .t { display: flex; align-items: center; gap: 8px; font-size: var(--text-label); }
.wxl-dot { width: 8px; height: 8px; border-radius: 50%; flex: none; background: var(--muted-foreground); }
.wxl-job.ok .wxl-dot { background: var(--success); }
.wxl-job.error .wxl-dot { background: var(--destructive); }
.wxl-job.running .wxl-dot { background: var(--info); }
.wxl-job .when { margin-left: auto; color: var(--faint-foreground); font-family: var(--font-mono); font-size: var(--text-micro); }
.wxl-job details { margin-top: 4px; }
.wxl-job summary { cursor: pointer; color: var(--muted-foreground); font-size: var(--text-caption); }
.wxl-job pre { margin: 6px 0 0; font-family: var(--font-mono); font-size: var(--text-micro); color: var(--muted-foreground); white-space: pre-wrap; word-break: break-all; max-height: 140px; overflow: auto; }
.acct-sw { display: flex; align-items: center; }
.acct-btn { display: flex; align-items: center; gap: 7px; height: var(--button-height-sm); padding: 0 8px 0 4px; border: 1px solid var(--surface-border); border-radius: var(--radius-pill); background: var(--surface); cursor: pointer; font: 500 var(--text-label) var(--font-ui); color: var(--foreground); }
.acct-btn:hover { background: var(--surface-hover); }
.acct-ava { width: 24px; height: 24px; border-radius: 50%; object-fit: cover; flex: none; background: var(--surface-selected); }
.acct-ava.ph { display: grid; place-items: center; font-size: var(--text-caption); font-weight: 600; color: var(--brand); background: color-mix(in oklab, var(--brand) 12%, var(--surface)); }
.acct-menu { position: fixed; z-index: 60; min-width: 260px; max-width: 320px; background: var(--surface); border: 1px solid var(--surface-border); border-radius: var(--radius-lg); box-shadow: var(--shadow-md, 0 6px 24px rgb(0 0 0 / .12)); padding: 6px; display: flex; flex-direction: column; gap: 2px; }
.acct-item { display: flex; align-items: center; gap: 9px; padding: 7px 8px; border: 0; border-radius: var(--radius-md); background: transparent; cursor: pointer; text-align: left; font: 400 var(--text-label) var(--font-ui); color: var(--foreground); width: 100%; }
.acct-item:hover { background: var(--surface-hover); }
.acct-item.on { background: var(--surface-selected); }
.acct-item .nm { font-weight: 550; display: flex; align-items: center; gap: 6px; }
.acct-item .sb { display: block; color: var(--muted-foreground); font-family: var(--font-mono); font-size: var(--text-micro); margin-top: 1px; word-break: break-all; }
.acct-item .ck { margin-left: auto; color: var(--brand); flex: none; }
@media (max-width: 900px) {
  .wxl-row { grid-template-columns: 1fr auto; }
  .wxl-stats { grid-column: 1 / -1; }
  .wxl-acts { grid-column: 1 / -1; justify-content: flex-start; }
}
`;
    document.head.appendChild(st);
  }

  const chip = (txt, kind) => `<span class="chip ${kind || ''}">${esc(txt)}</span>`;
  const stateChip = (s) => s === 'running' ? chip('容器运行中', 'success') : s === 'host' ? chip('本机客户端', 'info') : s === 'missing' ? chip('容器不存在', 'danger') : chip('容器已停止', '');
  const fmtWhen = (s) => esc(String(s || '').replace('T', ' ').slice(5, 16));

  function row(a) {
    const dis = a.busy ? 'disabled' : '';
    const isActive = !!(a.instance && a.instance.active);
    const stats = a.data
      ? `<b>${a.data.stats.messages}</b> 消息 · <b>${a.data.stats.chats}</b> 会话${a.data.builtAt ? '<br>截至 ' + fmtWhen(a.data.builtAt) : ''}`
      : '暂无数据';
    return `<div class="wxl-row${isActive ? ' active' : ''}" data-slug="${esc(a.slug)}">
      <div>
        <span class="wxl-name">${esc(a.label)}${isActive ? chip('当前', 'success') : ''}</span>
        <span class="wxl-sub">${esc(a.slug)}${a.external ? ' · 收编' : ''}${a.dockerHost ? ' · VM' : ''}${a.loggedIn ? ' · ' + esc(a.wxid) : ' · 未登录'}</span>
      </div>
      <div class="wxl-chips">${stateChip(a.containerState)}${a.keys ? chip('密钥 ' + a.keys.dbs, 'info') : ''}</div>
      <div class="wxl-stats">${stats}</div>
      <div class="wxl-acts">
        ${a.novncUrl ? `<a class="btn btn-sm" href="${esc(a.novncUrl)}" target="_blank" rel="noopener">桌面</a>` : ''}
        ${a.containerState === 'running'
          ? `<button class="btn btn-sm" data-act="container-stop" ${dis}>停容器</button>`
          : a.containerState === 'host' ? '' : `<button class="btn btn-sm" data-act="container-start" ${dis}>起容器</button>`}
        ${a.slug !== 'mac' ? `<button class="btn btn-sm" data-act="sync" ${dis || (a.loggedIn ? '' : 'disabled')}>同步</button>` : ''}
        ${isActive
          ? `<a class="btn btn-sm btn-primary" href="/">打开控制台</a>`
          : `<button class="btn btn-sm btn-primary" data-act="switch" ${dis || (a.loggedIn && a.data ? '' : 'disabled')}>切换到此账号</button>`}
        ${a.slug !== 'mac' ? `<button class="btn btn-sm btn-ghost" data-act="remove" ${dis}>删除</button>` : ''}
      </div>
    </div>`;
  }

  async function refresh() {
    DATA = await api('/api/plugin/wxlinux/bootstrap');
    const active = document.querySelector('[data-tab="wxlinux"].on');
    if (active && bodyEl) draw();
    mountAcct();
    const running = DATA.jobs.some(j => j.status === 'running') || DATA.accounts.some(a => a.busy);
    clearTimeout(pollTimer);
    if (active && running) pollTimer = setTimeout(refresh, 2500);
  }

  /* ---- 右上角账号切换器（core 留 #acctSw 挂载点） ---- */
  let acctEl = null;
  let menuEl = null;
  const avaHtml = (a, cls) => a.avatar
    ? `<img class="${cls}" src="${a.avatar}" alt="">`
    : `<span class="${cls} ph">${esc((a.name || a.label || '?').slice(0, 1))}</span>`;

  function closeMenu() {
    if (menuEl) { menuEl.remove(); menuEl = null; }
    document.removeEventListener('mousedown', onDocDown, true);
    document.removeEventListener('keydown', onEsc, true);
  }
  function onDocDown(e) { if (menuEl && !menuEl.contains(e.target) && !acctEl.contains(e.target)) closeMenu(); }
  function onEsc(e) { if (e.key === 'Escape') closeMenu(); }

  function openMenu() {
    closeMenu();
    const r = acctEl.querySelector('.acct-btn').getBoundingClientRect();
    menuEl = document.createElement('div');
    menuEl.className = 'acct-menu';
    menuEl.setAttribute('role', 'menu');
    menuEl.innerHTML = DATA.accounts.map(a => {
      const on = a.instance && a.instance.active;
      return `<button class="acct-item${on ? ' on' : ''}" data-slug="${esc(a.slug)}" role="menuitem">
        ${avaHtml(a, 'acct-ava')}
        <span><span class="nm">${esc(a.name || a.label)}${on ? '<span class="chip success">当前</span>' : ''}</span>
        <span class="sb">${esc(a.slug)}${a.loggedIn ? '' : ' · 未登录'}${a.data ? ' · ' + a.data.stats.messages + ' 消息' : ''}</span></span>
        ${on ? '<span class="ck">' + icon('Check', 15) + '</span>' : ''}
      </button>`;
    }).join('');
    document.body.appendChild(menuEl);
    const mw = menuEl.offsetWidth;
    menuEl.style.top = (r.bottom + 6) + 'px';
    menuEl.style.left = Math.max(8, Math.min(r.right - mw, window.innerWidth - mw - 8)) + 'px';
    menuEl.querySelectorAll('.acct-item').forEach(btn => {
      btn.onclick = async () => {
        const slug = btn.dataset.slug;
        closeMenu();
        const cur = DATA.accounts.find(a => a.instance && a.instance.active);
        if (cur && cur.slug === slug) return;
        const r2 = await cp('/api/plugin/wxlinux/switch', { slug });
        if (!r2.error) { toast('已切换到 ' + slug); setTimeout(() => location.reload(), 300); }
      };
    });
    document.addEventListener('mousedown', onDocDown, true);
    document.addEventListener('keydown', onEsc, true);
  }

  function mountAcct() {
    if (!acctEl || !DATA) return;
    const cur = DATA.accounts.find(a => a.instance && a.instance.active) || DATA.accounts[0];
    if (!cur) { acctEl.innerHTML = ''; return; }
    acctEl.innerHTML = `<button class="acct-btn" aria-haspopup="menu" aria-label="切换账号：当前 ${esc(cur.name || cur.label)}">
      ${avaHtml(cur, 'acct-ava')}<span>${esc(cur.name || cur.label)}</span>${icon('ChevronDown', 13)}
    </button>`;
    acctEl.querySelector('.acct-btn').onclick = () => (menuEl ? closeMenu() : openMenu());
  }

  window.__wxAcctMount = (el) => { acctEl = el; mountAcct(); };
  api('/api/plugin/wxlinux/bootstrap').then(d => { DATA = d; mountAcct(); }).catch(() => {});

  function draw() {
    const body = bodyEl;
    if (!body || !DATA) return;
    const d = DATA;
    body.innerHTML = `<div class="content">
      <div class="section wxl-head">
        <div class="wxl-title"><b>多账号</b>${d.docker ? chip('docker ' + d.docker, 'success') : chip('docker 不可用', 'danger')}${d.imagePresent ? chip('镜像就绪', 'success') : chip('镜像缺失', 'warning')}</div>
        <div class="wxl-add">
          <input id="wxlLabel" placeholder="新账号名字，如「工作号」" maxlength="40" aria-label="新账号名字">
          <button class="btn btn-sm btn-primary" id="wxlCreate">创建容器账号</button>
        </div>
      </div>
      <div class="wxl-note">${esc(d.note)} 每个账号独立容器与 display，可并存登录、互不抢焦点。发送侧已接通，自动回复请按 dryRun→confirm→auto 渐进开启。</div>
      ${d.adoptable.length ? `<div class="section"><h2>可收编的现有容器</h2><div class="wxl-acts" style="justify-content:flex-start">${d.adoptable.map(c => `<button class="btn btn-sm" data-adopt="${esc(c.name)}">收编 ${esc(c.name)}（${esc(c.status)}）</button>`).join('')}</div></div>` : ''}
      <div class="section">
        <h2>账号</h2>
        <div class="wxl-rows">${d.accounts.map(row).join('')}</div>
      </div>
      ${d.jobs.length ? `<div class="section">
        <h2>任务</h2>
        <div class="wxl-jobs">${d.jobs.slice(0, 6).map(j => `<div class="wxl-job ${esc(j.status)}">
          <div class="t"><span class="wxl-dot"></span><span>${esc(j.slug)} · ${{ sync: '一键同步', capture: '取密钥', build: '解密建库' }[j.kind] || esc(j.kind)} · ${esc(j.status)}</span><span class="when">${fmtWhen(j.started_at)}</span></div>
          ${j.log ? `<details><summary>查看日志</summary><pre>${esc(j.log.trim())}</pre></details>` : ''}
        </div>`).join('')}</div>
      </div>` : ''}
    </div>`;

    const createBtn = document.getElementById('wxlCreate');
    if (createBtn) createBtn.onclick = async () => {
      const label = (document.getElementById('wxlLabel').value || '').trim();
      if (!label) return toast('先填账号名字');
      const r = await cp('/api/plugin/wxlinux/account/create', { label });
      if (r.error) return;
      toast('容器已创建并启动：去桌面扫码登录');
      refresh();
    };
    body.querySelectorAll('[data-adopt]').forEach(btn => {
      btn.onclick = async () => {
        const r = await cp('/api/plugin/wxlinux/account/adopt', { container: btn.dataset.adopt });
        if (!r.error) { toast('已收编'); refresh(); }
      };
    });
    body.querySelectorAll('.wxl-row').forEach(rowEl => {
      const slug = rowEl.dataset.slug;
      rowEl.querySelectorAll('[data-act]').forEach(btn => {
        btn.onclick = async () => {
          const act = btn.dataset.act;
          if (act === 'remove') {
            if (!confirm('删除账号 ' + slug + '？容器会被移除，数据目录保留。')) return;
            await cp('/api/plugin/wxlinux/account/remove', { slug });
            return refresh();
          }
          if (act === 'container-start' || act === 'container-stop') {
            const r = await cp('/api/plugin/wxlinux/container', { slug, action: act === 'container-start' ? 'start' : 'stop' });
            if (!r.error) toast(act === 'container-start' ? '容器已启动' : '容器已停止');
            return refresh();
          }
          if (act === 'switch') {
            const r = await cp('/api/plugin/wxlinux/switch', { slug });
            if (!r.error) { toast('已切换，刷新中…'); setTimeout(() => location.reload(), 400); }
            return;
          }
          const r = await cp('/api/plugin/wxlinux/pipeline', { slug, kind: 'sync' });
          if (!r.error) { toast('同步任务已开始'); refresh(); }
        };
      });
    });
  }

  async function tabWxlinux(panel, body) {
    panel.innerHTML = '';
    bodyEl = body;
    body.innerHTML = '<div class="content">加载中…</div>';
    await refresh();
  }

  window.__wxPluginTabs.push({ id: 'wxlinux', name: '多账号', icon: 'Users', render: tabWxlinux });
  if (document.getElementById('appShell')) render();
})();