/* CRM · 探店 插件浏览器侧（由 /plugins.js 拼接下发）。
   注册方式：往 window.__wxPluginTabs 推一个 tab；app.js 的 rail 与 renderTab 已留口。
   样式全部用 tokens.css 变量（暗色自动跟随）；结构复用 app.css 的 .section/.row/.chip/.btn。 */
(function () {
  'use strict';
  if ((window.__wxPluginTabs || []).some(t => t.id === 'crm')) return;
  window.__wxPluginTabs = window.__wxPluginTabs || [];

  let STAGES = ['聊着', '谈价', '定了', '待拍', '已发', '结账'];
  const C = { sub: 'inbox', leadRange: 7, quoteDeal: null, routeDate: null, quoteItems: null };
  const cp = async (path, body) => {
    try { return await api(path, { method: 'POST', body: JSON.stringify(body || {}) }); }
    catch (e) { toast(e.message); return { error: e.message }; }
  };
  const fmtTs = (ts) => { const d = new Date(ts * 1000); return (d.getMonth() + 1) + '-' + String(d.getDate()).padStart(2, '0') + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
  const money = (n) => '¥' + Number(n || 0).toLocaleString();

  /* ---- 插件私有样式（一次性注入） ---- */
  if (!document.getElementById('crmStyle')) {
    const st = document.createElement('style');
    st.id = 'crmStyle';
    st.textContent = `
.crm-board { display: grid; grid-template-columns: repeat(6, minmax(148px, 1fr)); gap: 8px; align-items: start; }
.crm-bcol { background: var(--muted); border: 1px solid var(--surface-border); border-radius: var(--radius-lg); display: flex; flex-direction: column; min-height: 320px; }
.crm-bh { display: flex; align-items: center; gap: 6px; padding: 9px 10px 7px; font-size: var(--text-label); font-weight: 600; }
.crm-bh .n { color: var(--muted-foreground); font-weight: 500; font-family: var(--font-mono); font-size: var(--text-caption); }
.crm-bh .sum { margin-left: auto; color: var(--muted-foreground); font-size: var(--text-caption); font-family: var(--font-mono); }
.crm-bb { flex: 1; padding: 0 6px 8px; display: flex; flex-direction: column; gap: 7px; }
.crm-dc { background: var(--surface); border: 1px solid var(--surface-border); border-radius: var(--radius-lg); padding: 9px 10px; cursor: pointer; box-shadow: var(--surface-shadow); }
.crm-dc:hover { border-color: color-mix(in oklab, var(--ring) 45%, var(--border)); }
.crm-dc .who { font-size: var(--text-body); font-weight: 550; display: flex; gap: 5px; align-items: center; flex-wrap: wrap; }
.crm-dc .what { font-size: var(--text-caption); color: var(--muted-foreground); margin: 2px 0 6px; }
.crm-dc .foot { display: flex; align-items: center; gap: 6px; }
.crm-dc .amt { font-weight: 600; font-family: var(--font-mono); }
.crm-dc .nx { margin-left: auto; font-size: var(--text-micro); color: var(--faint-foreground); max-width: 92px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.crm-chip-ai { background: color-mix(in oklab, var(--info) 12%, transparent); color: var(--info); }
.crm-tip { border-left: 3px solid var(--info); background: color-mix(in oklab, var(--info) 7%, transparent); border-radius: 6px; padding: 7px 10px; font-size: var(--text-caption); line-height: 17px; color: var(--muted-foreground); margin-top: 7px; }
.crm-tip b { color: var(--foreground); font-weight: 600; }
.crm-cal { display: grid; grid-template-columns: repeat(7, 1fr); gap: 6px; }
.crm-dow { text-align: center; font-size: var(--text-caption); color: var(--muted-foreground); padding: 4px 0; font-weight: 550; }
.crm-day { min-height: 76px; background: var(--surface); border: 1px solid var(--surface-border); border-radius: var(--radius-lg); padding: 5px 7px; cursor: pointer; position: relative; }
.crm-day:hover { border-color: var(--ring); }
.crm-day .d { font-family: var(--font-mono); font-size: var(--text-caption); color: var(--muted-foreground); }
.crm-day.today { border-color: color-mix(in oklab, var(--brand) 60%, var(--border)); }
.crm-day.today .d { color: var(--brand); font-weight: 700; }
.crm-slot { margin-top: 4px; border-radius: 4px; padding: 2px 6px; font-size: var(--text-micro); line-height: 15px; cursor: pointer; }
.crm-slot.lock { background: color-mix(in oklab, var(--brand) 12%, transparent); color: var(--brand); font-weight: 550; }
.crm-slot.hold { background: color-mix(in oklab, var(--warning) 16%, transparent); color: color-mix(in oklab, var(--warning) 75%, var(--foreground)); }
.crm-fchips { display: inline-flex; background: var(--surface); border: 1px solid var(--surface-border); border-radius: var(--radius-pill); padding: 2px; gap: 2px; }
.crm-fchips button { height: 24px; padding: 0 10px; border-radius: var(--radius-pill); border: 0; background: transparent; color: var(--muted-foreground); font: 500 var(--text-caption)/1 var(--font-ui); cursor: pointer; }
.crm-fchips button.on { background: var(--primary); color: var(--primary-foreground); }
.crm-mask { position: fixed; inset: 0; background: rgb(15 23 42 / .2); z-index: 70; }
.crm-drawer { position: fixed; top: 0; right: 0; bottom: 0; width: 430px; background: var(--surface); border-left: 1px solid var(--surface-border); z-index: 71; display: flex; flex-direction: column; box-shadow: -16px 0 40px rgb(15 23 42 / .1); }
.crm-stepper { display: flex; }
.crm-stepper .st { flex: 1; text-align: center; font-size: var(--text-micro); color: var(--faint-foreground); padding-top: 16px; position: relative; }
.crm-stepper .st::before { content: ""; position: absolute; top: 5px; left: 0; right: 0; height: 2px; background: var(--surface-border); }
.crm-stepper .st.done::before, .crm-stepper .st.cur::before { background: var(--brand); }
.crm-stepper .st.done, .crm-stepper .st.cur { color: var(--brand); font-weight: 600; }
.crm-stepper .st.cur::after { content: ""; position: absolute; top: 2px; left: 50%; margin-left: -4px; width: 8px; height: 8px; border-radius: 50%; background: var(--brand); }
.crm-qrow { display: grid; grid-template-columns: 1.6fr 120px 60px 84px 84px 34px; gap: 8px; align-items: center; padding: 6px 0; border-bottom: 1px solid var(--surface-border); }
.crm-qrow input { height: 28px; }
.crm-leg { display: grid; grid-template-columns: 26px 1fr 90px; gap: 10px; align-items: center; padding: 8px 0; border-bottom: 1px solid var(--surface-border); }
.crm-leg .no { width: 22px; height: 22px; border-radius: 50%; background: var(--brand); color: var(--brand-foreground); font: 600 var(--text-micro)/22px var(--font-mono); text-align: center; }
.crm-modal { position: fixed; inset: 0; background: rgb(15 23 42 / .3); z-index: 75; display: grid; place-items: center; }
.crm-modal .box { width: 440px; max-height: 80vh; overflow-y: auto; background: var(--surface); border: 1px solid var(--surface-border); border-radius: var(--radius-xl); padding: 18px; box-shadow: var(--floating-shadow); }
.crm-td { display: flex; flex-direction: column; gap: 10px; }
.crm-td .titem { padding: 8px 10px; border: 1px solid var(--surface-border); border-radius: var(--radius-lg); cursor: pointer; }
.crm-td .titem:hover { border-color: var(--ring); background: var(--surface-hover); }
`;
    document.head.appendChild(st);
  }

  const overlay = () => {
    let el = document.getElementById('crmOverlay');
    if (!el) { el = document.createElement('div'); el.id = 'crmOverlay'; document.body.appendChild(el); }
    return el;
  };
  const closeOverlay = () => { const el = document.getElementById('crmOverlay'); if (el) el.innerHTML = ''; };

  /* ================= 主入口 ================= */
  async function tabCrm(panel, body) {
    let d;
    try { d = await api('/api/plugin/crm/bootstrap'); }
    catch (e) { panel.innerHTML = ''; body.innerHTML = `<div class="content">${stateBlock({ err: true, title: 'CRM 插件没加载出来', desc: e.message, actions: [{ id: 'retry', label: '重试', primary: true }] })}</div>`; bindActs({ retry: () => renderTab() }, body); return; }
    if (d && d.stages && d.stages.length) STAGES = d.stages;

    const count = {
      inbox: d.leads.length,
      board: d.deals.filter(x => !x.done).length,
      quote: d.deals.filter(x => !x.done).length,
      receivable: d.receivables.filter(r => r.level === 'danger').length,
      cases: d.cases.length,
      customers: d.contacts.filter(c => c.type !== 'origin').length,
      stream: d.activity.filter(a => a.actor === 'ai').length,
    };
    const items = [
      ['inbox', 'Inbox', '线索收件箱'], ['stream', 'GitBranch', '推断流'], ['board', 'Zap', '商机看板'],
      ['quote', 'Tag', '报价单'], ['calendar', 'Clock', '档期日历'], ['customers', 'Users', '客户'],
      ['receivable', 'Activity', '应收账款'], ['cases', 'BookOpen', '案例库'], ['notify', 'Bell', '群通知'],
    ];
    panel.innerHTML = `
      <div class="panel-head">
        <div class="panel-title"><span class="title-sm">CRM · 探店</span><span class="caption muted">${d.deals.length} 商机</span></div>
      </div>
      <div class="panel-body">
        <div class="navgroup">CRM 插件</div>
        ${items.map(([k, ic, label]) => `<button class="navitem ${C.sub === k ? 'on' : ''}" data-crm="${k}">
          ${icon(ic, 15)} ${label}<span class="sp"></span><span class="caption muted">${count[k] || ''}</span></button>`).join('')}
        <div class="caption muted" style="padding:10px 8px">高置信线索自动建档、转账自动核销、发布链接自动成案例；推断流里可否决。插件启停在「设置 › 插件」。</div>
      </div>`;
    $$('[data-crm]', panel).forEach(b => b.onclick = () => { C.sub = b.dataset.crm; renderTab(); });

    const V = { inbox: vInbox, stream: vStream, board: vBoard, quote: vQuote, calendar: vCalendar, customers: vCustomers, receivable: vReceivable, cases: vCases, notify: vNotify };
    await (V[C.sub] || vInbox)(body, d);
  }

  /* ================= 线索收件箱 ================= */
  async function vInbox(body, d) {
    const ranges = [['今天', 0], ['3 天', 3], ['7 天', 7], ['30 天', 30], ['全部', 99]];
    const now = Math.floor(Date.now() / 1000);
    const shown = d.leads.filter(l => C.leadRange >= 99 || (now - l.msgTs) <= C.leadRange * 86400);
    body.innerHTML = `<div class="content">
      <div class="section" style="margin-bottom:14px">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
          <h2 style="margin:0">线索收件箱</h2>
          <span class="crm-fchips">${ranges.map(r => `<button class="${C.leadRange === r[1] ? 'on' : ''}" data-rg="${r[1]}">${r[0]}</button>`).join('')}</span>
          <span class="sp" style="flex:1"></span>
          <button class="btn btn-sm" id="crmScan">${icon('RefreshCw', 13)} 重新扫描</button>
        </div>
        <p class="desc">${shown.length} 条低/中置信待过目 · 已忽略 ${d.ignoredLeads.length} 条 · 高置信线索已自动转商机（去推断流/看板看）</p>
      </div>
      <div class="section">
        <div class="card">
          ${shown.length ? shown.map(l => `
          <div class="row" style="grid-template-columns:36px 1.1fr 1.6fr 76px 150px;align-items:flex-start;padding:12px 14px">
            <span class="avatar avatar-24" style="display:grid;place-items:center;background:var(--muted);color:var(--muted-foreground);font-size:12px">${esc((l.chat || '?')[0])}</span>
            <div>
              <div style="font-weight:550">${esc(chatName(d, l.chat))}</div>
              <div class="caption muted mono">${fmtTs(l.msgTs)}</div>
              <div style="margin-top:4px">${l.signals.map(s => `<span class="chip">${esc(s)}</span>`).join(' ')}</div>
            </div>
            <div>
              <div class="caption">${esc(l.excerpt)}</div>
              ${l.advice ? `<div class="crm-tip"><b>AI 建议</b>（${l.adviceSource === 'model' ? '模型' : '本地'}）· ${esc(l.advice)}</div>`
                : `<div class="crm-tip" style="opacity:.75"><b>AI 建议</b> · 尚未生成 <button class="btn btn-sm" style="margin-left:6px" data-adv="${l.id}">生成</button></div>`}
            </div>
            <div><span class="chip ${l.confidence === '高' ? 'success' : l.confidence === '低' ? '' : 'warning'}">${l.confidence}置信</span></div>
            <div style="display:flex;gap:6px;justify-content:flex-end;flex-wrap:wrap">
              ${l.chat ? `<button class="btn btn-sm" data-og="${esc(l.chat)}">${icon('MessageSquare', 13)}原文</button>` : ''}
              <button class="btn btn-sm btn-brand" data-conv="${l.id}">转商机</button>
              <button class="btn btn-sm" data-ign="${l.id}">忽略</button>
            </div>
          </div>`).join('') : '<div class="row" style="display:block;padding:20px;color:var(--faint-foreground)">这个时间窗没有待处理线索。点「重新扫描」或放宽时间范围。</div>'}
        </div>
        ${d.ignoredLeads.length ? `<div style="margin-top:10px">
          <button class="btn btn-sm btn-ghost" id="crmIgnT">${icon('ChevronDown', 13)} 已忽略 ${d.ignoredLeads.length} 条（可恢复）</button>
          <div id="crmIgn" hidden class="card" style="margin-top:8px">
            ${d.ignoredLeads.map(l => `<div class="row" style="grid-template-columns:1.6fr 120px 90px;align-items:center;padding:8px 14px">
              <div class="caption muted">${esc(l.excerpt)}</div>
              <div class="caption muted mono">${esc(l.ignoreRule)}</div>
              <button class="btn btn-sm" data-res="${l.id}">恢复</button>
            </div>`).join('')}
          </div></div>` : ''}
      </div>
    </div>`;

    $$('[data-rg]', body).forEach(b => b.onclick = () => { C.leadRange = Number(b.dataset.rg); renderTab(); });
    $('#crmScan').onclick = async () => { const r = await cp('/api/plugin/crm/scan', { days: 30 }); if (!r.error) { toast('扫描完成：新增 ' + r.added + ' 条（检查 ' + r.scanned + ' 条消息，' + r.skipped + ' 条被忽略规则压下）'); renderTab(); } };
    $$('[data-adv]', body).forEach(b => b.onclick = async () => { const r = await cp('/api/plugin/crm/ai', { action: 'lead-advice', id: Number(b.dataset.adv) }); if (!r.error) { toast('AI 建议已生成（' + (r.source === 'model' ? '模型' : '本地启发式') + '）'); renderTab(); } });
    $$('[data-conv]', body).forEach(b => b.onclick = async () => { const r = await cp('/api/plugin/crm/lead', { action: 'convert', id: Number(b.dataset.conv) }); if (!r.error) { toast('已转商机 · 进入询价列'); C.sub = 'board'; renderTab(); } });
    $$('[data-ign]', body).forEach(b => b.onclick = async () => { const r = await cp('/api/plugin/crm/lead', { action: 'ignore', id: Number(b.dataset.ign) }); if (!r.error) { toast('已忽略 · 规则已沉淀，同类低置信不再提示'); renderTab(); } });
    $$('[data-res]', body).forEach(b => b.onclick = async () => { await cp('/api/plugin/crm/lead', { action: 'restore', id: Number(b.dataset.res) }); renderTab(); });
    $$('[data-og]', body).forEach(b => b.onclick = () => { S.chat = b.dataset.og; S.tab = 'chats'; render(); });
    const t = $('#crmIgnT'); if (t) t.onclick = () => { const el = $('#crmIgn'); el.hidden = !el.hidden; };
  }

  function chatName(d, chat) {
    if (!chat) return '（未绑定会话）';
    const c = d.contacts.find(x => x.wechatUsername === chat);
    if (c) return c.org;
    return chat;
  }

  /* ================= 推断流（自动建档/核销/推进 + 一键否决） ================= */
  async function vStream(body, d) {
    const items = d.activity.filter(a => a.actor === 'ai').slice(0, 40);
    const undoOf = (a) => {
      if (a.toStage === '已收') {
        const r = d.receivables.find(x => x.org === a.org && (x.status || '').startsWith('已收 · 转账自动核销'));
        return r ? { act: 'unsettle', kind: 'receivable', id: r.id, label: '撤销核销' } : null;
      }
      if (a.toStage === '收入') {
        const r = d.receivables.find(x => x.org === a.org && (x.status || '').startsWith('自动记账'));
        return r ? { act: 'remove', kind: 'receivable', id: r.id, label: '删掉这笔' } : null;
      }
      if (a.toStage === '案例') {
        const c = d.cases.find(x => x.org === a.org && /链接已存|发布/.test(x.title));
        return c ? { act: 'remove', kind: 'case', id: c.id, label: '删掉案例' } : null;
      }
      if (a.fromStage === '—' && a.toStage === '聊着' && a.dealId) return { act: 'delete', kind: 'deal', id: a.dealId, label: '删掉商机' };
      if (STAGES.includes(a.toStage) && STAGES.includes(a.fromStage) && a.dealId) return { act: 'revert', kind: 'deal', id: a.dealId, label: '回退一步' };
      if (a.toStage === '待拍' && (a.evidence || '').startsWith('档期自动建档')) {
        const s = d.slots.find(x => x.org === a.org && (x.note || '').startsWith('聊天自动'));
        return s ? { act: 'remove', kind: 'slot', id: s.id, label: '删掉档期' } : null;
      }
      return null;
    };
    body.innerHTML = `<div class="content">
      <div class="section" style="margin-bottom:14px"><div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
        <h2 style="margin:0">推断流</h2><span class="caption muted">AI 从聊天自动建档 / 核销 / 推进 · 每条可否决</span>
        <span class="sp" style="flex:1"></span>
        <button class="btn btn-sm" id="crmAutoAll">${icon('RefreshCw', 13)} 跑一轮全自动</button>
      </div></div>
      <div class="section"><div class="card">
        ${items.length ? items.map(a => {
          const u = undoOf(a);
          return `<div class="row" style="grid-template-columns:110px 1fr 92px 110px;align-items:flex-start;padding:11px 14px">
          <div><span class="caption muted mono">${fmtTs(a.ts)}</span><div class="caption" style="color:var(--info)">${esc(a.confidence)}置信</div></div>
          <div>
            <div style="font-weight:550">${esc(a.org || '—')} <span class="caption muted">${esc(a.fromStage)} → </span><b>${esc(a.toStage)}</b></div>
            <div class="caption muted" style="margin:2px 0">${esc(a.evidence || '')}</div>
          </div>
          <div></div>
          <div style="text-align:right">${u ? `<button class="btn btn-sm" data-ua="${u.act}" data-uk="${u.kind}" data-id="${u.id}">${esc(u.label)}</button>` : '<span class="caption" style="color:var(--faint-foreground)">已处理</span>'}</div>
        </div>`;
        }).join('') : '<div class="row" style="display:block;padding:20px;color:var(--faint-foreground)">还没有自动推断。点「跑一轮全自动」，或等后台感知扫描。</div>'}
      </div></div>
    </div>`;
    $('#crmAutoAll').onclick = async () => {
      const r = await cp('/api/plugin/crm/auto', { action: 'all' });
      if (r.error) return;
      const parts = [];
      if (r.scan) parts.push('新增线索 ' + r.scan.added + ' / 自动建档 ' + r.scan.autoConverted);
      if (r.transfers) parts.push('核销 ' + r.transfers.settled + ' / 记收入 ' + r.transfers.income);
      if (r.links) parts.push('案例 ' + r.links.cases + ' / 推进 ' + r.links.advanced);
      if (r.advance) parts.push('阶段推进 ' + r.advance.moved.length);
      toast(parts.join(' · ') || '这一轮没有新推断');
      renderTab();
    };
    $$('[data-ua]', body).forEach(b => b.onclick = async () => {
      const act = b.dataset.ua, kind = b.dataset.uk, id = Number(b.dataset.id);
      const path = kind === 'deal' ? '/api/plugin/crm/deal' : kind === 'receivable' ? '/api/plugin/crm/receivable' : kind === 'case' ? '/api/plugin/crm/case' : '/api/plugin/crm/slot';
      const r = await cp(path, { action: act, id });
      if (!r.error) { toast('已否决'); renderTab(); }
    });
  }

  /* ================= 商机看板 ================= */
  async function vBoard(body, d) {
    const feed = d.activity.slice(0, 12);
    body.innerHTML = `<div class="content" style="padding:18px 20px">
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:14px;flex-wrap:wrap">
        <h2 style="margin:0">商机看板</h2>
        <span class="caption muted">点击卡片看详情 · AI 依聊天证据推进，人工随时兜底</span>
        <span class="sp" style="flex:1"></span>
        <button class="btn btn-sm" id="crmAI">${icon('Sparkles', 13)} AI 推进一轮</button>
        <button class="btn btn-sm btn-brand" id="crmNewDeal">+ 商机</button>
      </div>
      <div style="display:grid;grid-template-columns:1fr 250px;gap:12px;align-items:start">
        <div class="crm-board">
          ${STAGES.map(s => {
            const ds = d.deals.filter(x => x.stage === s);
            const sum = ds.reduce((a, x) => a + x.amount, 0);
            return `<div class="crm-bcol">
              <div class="crm-bh">${s}<span class="n">${ds.length}</span><span class="sum">${money(sum)}</span></div>
              <div class="crm-bb">${ds.map(x => `
                <div class="crm-dc" data-deal="${x.id}">
                  <div class="who">${esc(x.org || '未关联客户')}${x.aiEvidence ? '<span class="chip crm-chip-ai" style="height:17px;font-size:12px">AI 推进</span>' : ''}${x.done ? '<span class="chip success" style="height:17px;font-size:12px">结清</span>' : ''}</div>
                  <div class="what">${esc(x.title)}</div>
                  <div class="foot"><span class="amt">${money(x.amount)}</span><span class="nx">${esc((x.nextStep || '').split(' · ')[0])}</span></div>
                </div>`).join('')}</div>
            </div>`;
          }).join('')}
        </div>
        <div class="card" style="padding:0">
          <div style="padding:11px 13px 9px;border-bottom:1px solid var(--surface-border);font-weight:600;font-size:var(--text-label)">AI 动态（${d.activity.length}）</div>
          <div style="max-height:560px;overflow-y:auto;padding:8px 12px">
            ${feed.length ? feed.map(a => `
              <div style="padding:8px 0;border-bottom:1px solid var(--surface-border)">
                <div class="caption"><b style="color:${a.actor === 'ai' ? 'var(--info)' : 'var(--muted-foreground)'}">${esc(a.org)}</b> ${esc(a.fromStage)} → ${esc(a.toStage)}</div>
                <div class="caption muted" style="margin:2px 0">${esc(a.evidence || '')}</div>
                <div class="caption" style="color:var(--faint-foreground)">${fmtTs(a.ts)} · ${a.actor === 'ai' ? 'AI · ' + esc(a.confidence) + '置信' : '人工'}</div>
              </div>`).join('') : '<div class="caption muted" style="padding:10px 0">还没有 AI 变更记录。</div>'}
          </div>
        </div>
      </div>
    </div>`;

    $('#crmAI').onclick = async () => {
      const r = await cp('/api/plugin/crm/deal', { action: 'ai-advance-all' });
      if (!r.error) { toast(r.moved.length ? 'AI 推进 ' + r.moved.length + ' 单（' + r.moved.map(m => m.org + '→' + m.to).join('、') + '）' + (r.suggested.length ? '；另有 ' + r.suggested.length + ' 单低置信仅建议' : '') : '没有可推进的商机（弱证据只建议不动）'); renderTab(); }
    };
    $('#crmNewDeal').onclick = async () => {
      const org = prompt('商家名（会自动建客户）'); if (!org) return;
      const title = prompt('内容（如：跨年视频 · 抖音）', '新商机'); if (title === null) return;
      const amt = Number(prompt('金额', '0')) || 0;
      const r = await cp('/api/plugin/crm/deal', { action: 'create', org, title, amount: amt });
      if (!r.error) { toast('商机已创建'); renderTab(); }
    };
    $$('[data-deal]', body).forEach(el => el.onclick = () => dealDrawer(d, Number(el.dataset.deal)));
  }

  function dealDrawer(d, id) {
    const x = d.deals.find(v => v.id === id);
    if (!x) return;
    const i = STAGES.indexOf(x.stage);
    const acts = d.activity.filter(a => a.dealId === id).slice(0, 5);
    overlay().innerHTML = `
      <div class="crm-mask" onclick="document.getElementById('crmOverlay').innerHTML=''"></div>
      <div class="crm-drawer">
        <div style="padding:15px 18px;border-bottom:1px solid var(--surface-border);display:flex;align-items:center;gap:10px">
          <div style="flex:1"><div class="title-sm">${esc(x.org || '未关联客户')}</div><div class="caption muted">${esc(x.title)}</div></div>
          <button class="btn btn-sm" onclick="document.getElementById('crmOverlay').innerHTML=''">✕</button>
        </div>
        <div style="flex:1;overflow-y:auto;padding:16px 18px">
          <div class="crm-stepper">${STAGES.map((s, j) => `<div class="st ${j < i ? 'done' : j === i ? 'cur' : ''}">${s}</div>`).join('')}</div>
          <div class="card" style="padding:12px 14px;display:flex;align-items:center;gap:10px;margin:14px 0">
            <div><div class="caption muted">金额</div><div class="mono" style="font-size:19px;font-weight:650">${money(x.amount)}</div></div>
            <div style="margin-left:auto;text-align:right"><div class="caption muted">AI 自动推进</div><span class="chip ${x.autoTrack ? 'success' : ''}">${x.autoTrack ? '开' : '关（已人工回退）'}</span></div>
          </div>
          ${x.aiEvidence ? `<div class="crm-tip"><b>AI 推进依据</b> · ${esc(x.aiEvidence)}${x.aiMovedAt ? '<span class="mono" style="float:right">' + fmtTs(x.aiMovedAt) + '</span>' : ''}</div>` : ''}
          <div class="caption muted" style="margin:14px 0 6px">下一步</div>
          <div class="card" style="padding:10px 14px"><span class="caption">${esc(x.nextStep || '—')}</span></div>
          ${x.wechatUsername ? `<div class="caption muted" style="margin:14px 0 6px">关联会话</div>
            <button class="btn btn-sm" id="crmGoChat">${icon('MessageSquare', 13)} 打开微信会话</button>` : ''}
          ${acts.length ? `<div class="caption muted" style="margin:14px 0 6px">变更记录</div>
            ${acts.map(a => `<div class="crm-tip" style="margin-top:6px">${esc(a.fromStage)} → <b>${esc(a.toStage)}</b> · ${a.actor === 'ai' ? 'AI ' + esc(a.confidence) + '置信' : '人工'}<br>${esc(a.evidence || '')}</div>`).join('')}` : ''}
        </div>
        <div style="padding:12px 18px;border-top:1px solid var(--surface-border);display:flex;gap:8px">
          <button class="btn" id="crmQuoteGo">${icon('Tag', 13)} 报价单</button>
          ${i > 0 && !x.done ? `<button class="btn" id="crmRevert">↩ 人工回退</button>` : ''}
          <button class="btn btn-primary" style="flex:1" id="crmAdv">${i < 5 ? '人工推进 → ' + STAGES[i + 1] : '标记结清'}</button>
        </div>
      </div>`;
    const g = (s) => document.getElementById(s);
    if (x.wechatUsername) g('crmGoChat').onclick = () => { S.chat = x.wechatUsername; S.tab = 'chats'; closeOverlay(); render(); };
    g('crmQuoteGo').onclick = () => { C.sub = 'quote'; C.quoteDeal = id; C.quoteItems = null; closeOverlay(); renderTab(); };
    if (g('crmRevert')) g('crmRevert').onclick = async () => { const r = await cp('/api/plugin/crm/deal', { action: 'revert', id }); if (!r.error) { toast('已回退，该商机 AI 降级为只建议'); closeOverlay(); renderTab(); } };
    g('crmAdv').onclick = async () => {
      const r = await cp('/api/plugin/crm/deal', { action: i < 5 ? 'advance' : 'patch', id, patch: i < 5 ? undefined : { done: true } });
      if (!r.error) { toast(i < 5 ? '已人工推进' : '已标记结清'); closeOverlay(); renderTab(); }
    };
  }

  /* ================= 报价单 ================= */
  async function vQuote(body, d) {
    const deals = d.deals.filter(x => !x.done);
    if (!deals.length) { body.innerHTML = `<div class="content"><div class="section"><h2>报价单</h2><p class="desc">还没有进行中的商机，先去商机看板建一单。</p></div></div>`; return; }
    if (!C.quoteDeal || !deals.find(x => x.id === C.quoteDeal)) C.quoteDeal = deals[0].id;
    const deal = deals.find(x => x.id === C.quoteDeal);
    const quotes = d.quotes.filter(q => q.dealId === deal.id);
    const latest = quotes[quotes.length - 1];
    if (C.quoteItems == null) C.quoteItems = latest ? JSON.parse(JSON.stringify(latest.items)) : [];
    const discount = latest ? latest.discount : 0;
    const terms = latest ? latest.terms : '修改 1 次内免费 · 保留 7 天 · 验收后 7 天内结清尾款';
    const sub = C.quoteItems.reduce((a, i) => a + (Number(i.qty) || 0) * (Number(i.price) || 0), 0);
    const total = Math.round(sub * (1 - (Number(discount) || 0) / 100));

    body.innerHTML = `<div class="content">
      <div class="section" style="margin-bottom:14px">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
          <h2 style="margin:0">报价单</h2>
          <select class="input" style="width:auto" id="crmQDeal">${deals.map(x => `<option value="${x.id}" ${x.id === C.quoteDeal ? 'selected' : ''}>${esc(x.org)} · ${esc(x.title)}</option>`).join('')}</select>
          <span class="sp" style="flex:1"></span>
          <button class="btn btn-sm" id="crmQAI">${icon('Sparkles', 13)} 从聊天提取明细</button>
          <button class="btn btn-sm btn-brand" id="crmQSave">保存新版本</button>
        </div>
        <p class="desc">单据化：明细行可增删改，数量 × 单价实时合计；折扣与版本留痕。</p>
      </div>
      <div style="display:grid;grid-template-columns:1fr 280px;gap:14px;align-items:start">
        <div class="section">
          <div class="card" style="padding:16px 18px">
            <div class="crm-qrow" style="font-size:var(--text-caption);color:var(--muted-foreground);font-weight:550">
              <span>服务 / 明细（可直接编辑）</span><span>账号</span><span style="text-align:right">数量</span><span style="text-align:right">单价</span><span style="text-align:right">小计</span><span></span>
            </div>
            <div id="crmQRows"></div>
            <div style="display:flex;gap:8px;margin:10px 0 4px">
              <button class="btn btn-sm" id="crmQAdd">${icon('Plus', 13)} 添加明细行</button>
            </div>
            <div style="display:flex;align-items:center;gap:8px;padding:10px 0;border-top:1px solid var(--surface-border)">
              <span class="caption muted">整单折扣 %</span>
              <input class="input" style="width:70px" id="crmQDisc" value="${discount}">
              <span class="caption muted" style="margin-left:auto">明细合计 <b class="mono" id="crmQSub">${money(sub)}</b></span>
            </div>
            <div style="display:flex;align-items:baseline;padding-top:8px;border-top:1px solid var(--surface-border)">
              <span class="caption muted">含折扣合计</span>
              <span class="mono" style="margin-left:auto;font-size:22px;font-weight:650" id="crmQTotal">${money(total)}</span>
            </div>
            <div style="margin-top:12px">
              <div class="caption muted" style="margin-bottom:6px">条款</div>
              <textarea class="input" id="crmQTerms" style="width:100%">${esc(terms)}</textarea>
            </div>
          </div>
        </div>
        <div>
          <div class="section"><div class="card" style="padding:13px 15px">
            <div class="caption muted" style="margin-bottom:8px">版本历史</div>
            ${quotes.length ? quotes.map(q => `<div style="display:flex;gap:8px;padding:6px 0;border-bottom:1px solid var(--surface-border)">
              <span class="chip">v${q.version}</span><div style="flex:1" class="caption muted mono">${new Date(q.createdAt * 1000).toISOString().slice(5, 10)}</div>
              <span class="mono caption" style="font-weight:600">${money(q.total)}</span></div>`).join('') : '<div class="caption muted">还没有版本，编辑后保存。</div>'}
          </div></div>
          <div class="section"><div class="card" style="padding:13px 15px">
            <div class="caption muted" style="margin-bottom:8px">刊例参考</div>
            ${d.accounts.map(a => `<div style="display:flex;justify-content:space-between;padding:4px 0" class="caption"><span class="muted">${esc(a.platform)} · ${esc(a.name)}</span><span class="mono">视频 ${money(a.price.video)}</span></div>`).join('')}
          </div></div>
        </div>
      </div>
    </div>`;

    const rowsEl = $('#crmQRows');
    const renderRows = () => {
      rowsEl.innerHTML = C.quoteItems.map((it, i) => `
        <div class="crm-qrow">
          <div><input class="input" style="width:100%;font-weight:550" data-fi="${i}.t" value="${esc(it.t)}">
            <input class="input" style="width:100%;margin-top:4px" data-fi="${i}.d" value="${esc(it.d)}"></div>
          <input class="input" data-fi="${i}.acct" value="${esc(it.acct)}">
          <input class="input" style="text-align:right" data-fi="${i}.qty" value="${it.qty}">
          <input class="input" style="text-align:right" data-fi="${i}.price" value="${it.price}">
          <div class="mono" style="text-align:right;font-weight:600" data-sub="${i}">${money((Number(it.qty) || 0) * (Number(it.price) || 0))}</div>
          <button class="btn btn-sm" data-del="${i}">✕</button>
        </div>`).join('');
      $$('[data-fi]', rowsEl).forEach(inp => inp.oninput = () => {
        const [i, k] = inp.dataset.fi.split('.');
        C.quoteItems[Number(i)][k] = k === 'qty' || k === 'price' ? (Number(inp.value) || 0) : inp.value;
        const sub = C.quoteItems.reduce((a, x) => a + (Number(x.qty) || 0) * (Number(x.price) || 0), 0);
        const disc = Number($('#crmQDisc').value) || 0;
        $(`[data-sub="${i}"]`).textContent = money((Number(C.quoteItems[i].qty) || 0) * (Number(C.quoteItems[i].price) || 0));
        $('#crmQSub').textContent = money(sub);
        $('#crmQTotal').textContent = money(Math.round(sub * (1 - disc / 100)));
      });
      $$('[data-del]', rowsEl).forEach(b => b.onclick = () => { C.quoteItems.splice(Number(b.dataset.del), 1); renderRows(); recalc(); });
    };
    const recalc = () => {
      const sub = C.quoteItems.reduce((a, x) => a + (Number(x.qty) || 0) * (Number(x.price) || 0), 0);
      const disc = Number($('#crmQDisc').value) || 0;
      $('#crmQSub').textContent = money(sub);
      $('#crmQTotal').textContent = money(Math.round(sub * (1 - disc / 100)));
    };
    renderRows();
    $('#crmQDisc').oninput = recalc;
    $('#crmQDeal').onchange = () => { C.quoteDeal = Number($('#crmQDeal').value); C.quoteItems = null; renderTab(); };
    $('#crmQAdd').onclick = () => { C.quoteItems.push({ t: '新明细', d: '', acct: '', qty: 1, price: 0 }); renderRows(); };
    $('#crmQAI').onclick = async () => {
      const r = await cp('/api/plugin/crm/quote', { action: 'ai-extract', dealId: C.quoteDeal });
      if (r.error) { toast(r.error); return; }
      if (!r.items.length) { toast(r.note); return; }
      C.quoteItems = r.items; C.quoteItemsNote = r.note;
      toast('已从聊天提取 ' + r.items.length + ' 行明细（草稿，确认后保存）');
      renderTab();
    };
    $('#crmQSave').onclick = async () => {
      const r = await cp('/api/plugin/crm/quote', { action: 'save', dealId: C.quoteDeal, items: C.quoteItems, discount: Number($('#crmQDisc').value) || 0, terms: $('#crmQTerms').value });
      if (!r.error) { toast('已保存 v' + r.version + ' · 合计 ' + money(r.total)); C.quoteItems = null; renderTab(); }
    };
  }

  /* ================= 档期日历 + 路线 ================= */
  async function vCalendar(body, d) {
    const today = new Date();
    const y = today.getFullYear(), m = today.getMonth();
    const first = new Date(y, m, 1);
    const lead = (first.getDay() + 6) % 7; // 周一开头的空格数
    const days = new Date(y, m + 1, 0).getDate();
    const key = (dd) => y + '-' + String(m + 1).padStart(2, '0') + '-' + String(dd).padStart(2, '0');
    const byDate = {};
    for (const s of d.slots) (byDate[s.date] = byDate[s.date] || []).push(s);
    const dates = [...new Set(d.slots.map(s => s.date))].sort();

    body.innerHTML = `<div class="content">
      <div class="section" style="margin-bottom:14px">
        <div style="display:flex;align-items:center;gap:10px">
          <h2 style="margin:0">档期日历 · ${y} 年 ${m + 1} 月</h2>
          <span class="caption muted">档期 = 库存 · 点空白格占位 · 点档期块切换锁/占</span>
        </div>
      </div>
      <div class="section">
        <div class="card" style="padding:14px">
          <div class="crm-cal">${['一', '二', '三', '四', '五', '六', '日'].map(w => `<div class="crm-dow">${w}</div>`).join('')}
          ${Array(lead).fill('<div></div>').join('')}
          ${Array.from({ length: days }, (_, i) => i + 1).map(dd => `
            <div class="crm-day ${dd === today.getDate() ? 'today' : ''}" data-day="${key(dd)}">
              <span class="d">${dd}</span>
              ${(byDate[key(dd)] || []).map(s => `<div class="crm-slot ${s.state}" data-slot="${s.id}" title="${esc(s.org)} ${esc(s.note)}">${esc(s.org)} · ${esc(s.note)}</div>`).join('')}
            </div>`).join('')}
          </div>
        </div>
      </div>
      <div class="section">
        <div class="card" style="padding:14px 16px">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
            <h2 style="margin:0;font-size:var(--text-title-sm)">AI 路线规划</h2>
            <span class="caption muted">客户确认拍摄后，按坐标最近邻排行程</span>
            <select class="input" style="width:auto" id="crmRDate">${dates.map(dt => `<option value="${dt}" ${C.routeDate === dt ? 'selected' : ''}>${dt}（${(byDate[dt] || []).length} 个拍摄点）</option>`).join('') || '<option value="">本月暂无档期</option>'}</select>
            <button class="btn btn-sm btn-brand" id="crmRGo">规划最短路径</button>
          </div>
          <div id="crmRBody" style="margin-top:8px"></div>
        </div>
      </div>
    </div>`;

    $$('[data-day]', body).forEach(el => el.onclick = async () => {
      if (el.querySelector('.crm-slot')) return;
      const org = prompt(el.dataset.day + ' 新占位 · 商家名'); if (!org) return;
      const r = await cp('/api/plugin/crm/slot', { action: 'create', date: el.dataset.day, org, note: '占位 · 待确认', state: 'hold' });
      if (!r.error) { toast(r.conflict ? '已占位（注意：同日已有该商家档期）' : '已占位'); renderTab(); }
    });
    $$('[data-slot]', body).forEach(el => el.onclick = async (e) => {
      e.stopPropagation();
      const s = d.slots.find(v => v.id === Number(el.dataset.slot));
      const next = s.state === 'lock' ? 'hold' : 'lock';
      const r = await cp('/api/plugin/crm/slot', { action: 'patch', id: s.id, patch: { state: next } });
      if (!r.error) { toast(s.org + '：' + (next === 'lock' ? '已锁定' : '改为占位')); renderTab(); }
    });
    const go = $('#crmRGo');
    if (go) go.onclick = async () => {
      const date = $('#crmRDate').value;
      if (!date) { toast('本月还没有档期'); return; }
      const r = await cp('/api/plugin/crm/slot', { action: 'route-plan', date });
      const box = $('#crmRBody');
      if (r.error) { box.innerHTML = `<div class="crm-tip">${icon('AlertCircle', 13)} ${esc(r.error)}</div>`; return; }
      box.innerHTML = `
        ${r.stops.map(s => `<div class="crm-leg"><span class="no">${s.no}</span><div><b>${esc(s.org)}</b> <span class="caption muted">${esc(s.note || '')}</span></div><span class="caption mono" style="text-align:right">上一程 ${s.leg}</span></div>`).join('')}
        <div style="display:flex;align-items:baseline;padding-top:10px">
          <span class="caption muted">从「${esc(r.origin)}」出发 · 返程 ${r.returnLeg} · 合计 <b class="mono">${r.total}</b></span>
        </div>
        <div class="crm-tip"><b>说明</b> · ${esc(r.note)}</div>`;
    };
  }

  /* ================= 客户 ================= */
  async function vCustomers(body, d) {
    const list = d.contacts.filter(c => c.type !== 'origin');
    body.innerHTML = `<div class="content">
      <div class="section" style="margin-bottom:14px">
        <div style="display:flex;align-items:center;gap:10px">
          <h2 style="margin:0">客户</h2>
          <span class="caption muted">绑定微信联系人 → 一键跳到会话</span>
          <span class="sp" style="flex:1"></span>
          <button class="btn btn-sm btn-brand" id="crmCNew">+ 客户</button>
        </div>
      </div>
      <div class="section"><div class="card">
        <div class="row" style="grid-template-columns:36px 1.3fr 1.2fr 1fr 90px 110px;font-size:var(--text-caption);color:var(--muted-foreground);font-weight:550">
          <span></span><span>客户</span><span>微信绑定</span><span>位置（lat,lng）</span><span style="text-align:right">累计</span><span></span></div>
        ${list.map(c => `
        <div class="row" style="grid-template-columns:36px 1.3fr 1.2fr 1fr 90px 110px;align-items:center">
          <span class="avatar avatar-24" style="display:grid;place-items:center;background:var(--muted);color:var(--muted-foreground);font-size:12px">${esc(c.org[0])}</span>
          <div><div style="font-weight:550">${esc(c.org)} <span class="chip" style="height:17px;font-size:12px">${esc(c.type)}</span></div><div class="caption muted">${esc(c.name || '')} ${esc(c.note || '')}</div></div>
          <div>${c.wechatUsername
            ? `<span class="chip success" style="height:17px;font-size:12px">已绑定</span><div class="caption muted mono" style="margin-top:2px">${esc(c.wechatUsername)}</div>`
            : `<button class="btn btn-sm" data-bind="${c.id}">绑定微信</button>`}</div>
          <div class="caption">${esc(c.loc || '—')}${c.lat != null ? `<span class="mono caption muted"> ${c.lat}, ${c.lng}</span>` : ' <button class="btn btn-sm" data-geo="' + c.id + '">粘地图链接</button>'}</div>
          <div class="mono" style="text-align:right;font-weight:600">${money(c.total)}</div>
          <div style="display:flex;gap:6px;justify-content:flex-end">
            ${c.wechatUsername ? `<button class="btn btn-sm btn-brand" data-chat="${esc(c.wechatUsername)}">${icon('MessageSquare', 13)}会话</button>` : ''}
          </div>
        </div>`).join('')}
      </div></div>
    </div>`;

    $('#crmCNew').onclick = async () => {
      const org = prompt('商家名'); if (!org) return;
      const r = await cp('/api/plugin/crm/contact', { action: 'create', org, type: '商家' });
      if (!r.error) { toast('客户已创建'); renderTab(); }
    };
    $$('[data-chat]', body).forEach(b => b.onclick = () => { S.chat = b.dataset.chat; S.tab = 'chats'; render(); });
    $$('[data-bind]', body).forEach(b => b.onclick = () => bindPicker(Number(b.dataset.bind)));
    $$('[data-geo]', body).forEach(b => b.onclick = async () => {
      const id = Number(b.dataset.geo);
      const c = d.contacts.find(x => x.id === id);
      const v = prompt('粘贴地图分享链接（高德/腾讯/百度），或直接「纬度,经度」', c.lat != null ? c.lat + ',' + c.lng : '');
      if (v === null) return;
      const r = await cp('/api/plugin/crm/contact', { action: 'patch', id, patch: { coordUrl: v } });
      if (!r.error) { toast('坐标已保存'); renderTab(); }
    });
  }

  function bindPicker(contactId) {
    overlay().innerHTML = `<div class="crm-modal"><div class="box">
      <div class="title-sm" style="margin-bottom:4px">绑定微信联系人</div>
      <input class="input" id="crmBQ" placeholder="搜索联系人（名字 / 备注 / wxid）" style="width:100%;margin-bottom:10px">
      <div class="crm-td" id="crmBL" style="max-height:46vh;overflow-y:auto"></div>
      <div style="display:flex;justify-content:flex-end;margin-top:12px"><button class="btn" onclick="document.getElementById('crmOverlay').innerHTML=''">取消</button></div>
    </div></div>`;
    const load = async (q) => {
      const r = await api('/api/contacts?limit=60&q=' + encodeURIComponent(q || ''));
      $('#crmBL').innerHTML = r.contacts.map(c => `
        <div class="titem" data-u="${esc(c.username)}">
          <div style="font-weight:550">${esc(c.name || c.nick || c.username)}</div>
          <div class="caption muted mono">${esc(c.username)} · ${c.msgs} 条消息</div>
        </div>`).join('') || '<div class="caption muted">没有匹配的联系人。</div>';
      $$('#crmBL .titem').forEach(el => el.onclick = async () => {
        const r2 = await cp('/api/plugin/crm/contact', { action: 'bind', id: contactId, wechatUsername: el.dataset.u });
        if (!r2.error) { toast('已绑定，跳会话可用'); closeOverlay(); renderTab(); }
      });
    };
    $('#crmBQ').oninput = () => load($('#crmBQ').value);
    load('');
  }

  /* ================= 应收 ================= */
  async function vReceivable(body, d) {
    const sum = (lv) => d.receivables.filter(r => r.level === lv).reduce((a, r) => a + r.amount, 0);
    const total = d.receivables.reduce((a, r) => a + r.amount, 0);
    body.innerHTML = `<div class="content">
      <div class="section" style="margin-bottom:14px"><div style="display:flex;align-items:center;gap:10px">
        <h2 style="margin:0">应收账款</h2><span class="caption muted">证据链挂聊天消息 · 催款草稿不代发</span>
      </div></div>
      <div class="section" style="display:grid;grid-template-columns:repeat(4,1fr);gap:10px">
        ${[['应收合计', money(total), ''], ['逾期', money(sum('danger')), 'color:var(--destructive)'], ['待收', money(sum('warning')), 'color:color-mix(in oklab, var(--warning) 75%, var(--foreground))'], ['已收', money(sum('success')), 'color:var(--success)']].map(x => `
        <div class="card" style="padding:11px 14px"><div class="caption muted">${x[0]}</div><div class="mono" style="font-size:18px;font-weight:650;${x[2]}">${x[1]}</div></div>`).join('')}
      </div>
      <div class="section"><div class="card">
        <div class="row" style="grid-template-columns:36px 1.2fr 90px 120px 1.2fr 130px;font-size:var(--text-caption);color:var(--muted-foreground);font-weight:550">
          <span></span><span>商家 · 款项</span><span style="text-align:right">金额</span><span>状态</span><span>核对依据</span><span></span></div>
        ${d.receivables.map(r => `
        <div class="row" style="grid-template-columns:36px 1.2fr 90px 120px 1.2fr 130px;align-items:center">
          <span class="avatar avatar-24" style="display:grid;place-items:center;background:${r.level === 'danger' ? 'color-mix(in oklab, var(--destructive) 12%, transparent);color:var(--destructive)' : 'var(--muted);color:var(--muted-foreground)'};font-size:12px">${esc(r.org[0])}</span>
          <div><div style="font-weight:550">${esc(r.org)}</div><div class="caption muted">${esc(r.kind)}</div></div>
          <div class="mono" style="text-align:right;font-weight:650">${money(r.amount)}</div>
          <div><span class="chip ${r.level === 'danger' ? 'danger' : r.level === 'success' ? 'success' : 'warning'}">${esc(r.status)}</span></div>
          <div class="caption muted">${esc(r.evidence || '—')}</div>
          <div style="display:flex;gap:6px;justify-content:flex-end;flex-wrap:wrap">
            ${(r.status || '').startsWith('已收 · 转账自动核销') ? `<button class="btn btn-sm" data-unsettle="${r.id}">撤销核销</button>` : ''}
            ${(r.status || '').startsWith('自动记账') ? `<button class="btn btn-sm" data-rmrec="${r.id}">删掉这笔</button>` : ''}
            ${r.level === 'danger' ? `<button class="btn btn-sm btn-primary" data-urge="${r.id}">催款草稿</button>` : ''}
            ${r.level !== 'success' && !r.status.startsWith('已收 · 转账自动核销') ? `<button class="btn btn-sm" data-settle="${r.id}">核销</button>` : ''}
          </div>
        </div>`).join('') || '<div class="row" style="display:block;padding:20px;color:var(--faint-foreground)">暂无应收记录。</div>'}
      </div></div>
    </div>`;
    $$('[data-settle]', body).forEach(b => b.onclick = async () => {
      const r = await cp('/api/plugin/crm/receivable', { action: 'settle', id: Number(b.dataset.settle), note: '手动核销' });
      if (!r.error) { toast('已核销'); renderTab(); }
    });
    $$('[data-unsettle]', body).forEach(b => b.onclick = async () => {
      const r = await cp('/api/plugin/crm/receivable', { action: 'unsettle', id: Number(b.dataset.unsettle) });
      if (!r.error) { toast('已撤销核销，恢复待收'); renderTab(); }
    });
    $$('[data-rmrec]', body).forEach(b => b.onclick = async () => {
      const r = await cp('/api/plugin/crm/receivable', { action: 'remove', id: Number(b.dataset.rmrec) });
      if (!r.error) { toast('已删除'); renderTab(); }
    });
    $$('[data-urge]', body).forEach(b => b.onclick = async () => {
      const r = await cp('/api/plugin/crm/ai', { action: 'urge-draft', id: Number(b.dataset.urge) });
      if (r.error) { toast(r.error); return; }
      overlay().innerHTML = `<div class="crm-modal"><div class="box">
        <div class="title-sm" style="margin-bottom:4px">催款草稿（${r.source === 'model' ? '模型' : '本地'}生成 · 不会自动发送）</div>
        <textarea class="input" id="crmUrge" style="width:100%;min-height:110px">${esc(r.draft)}</textarea>
        <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px">
          <button class="btn" onclick="document.getElementById('crmOverlay').innerHTML=''">关闭</button>
          <button class="btn btn-brand" id="crmUrgeCp">复制</button>
        </div></div></div>`;
      $('#crmUrgeCp').onclick = async () => { await navigator.clipboard.writeText($('#crmUrge').value); toast('已复制，可去会话页粘贴（填入微信不发送）'); };
    });
  }

  /* ================= 案例库（Obsidian） ================= */
  async function vCases(body, d) {
    const vault = d.config.obsidianVault || '';
    body.innerHTML = `<div class="content">
      <div class="section" style="margin-bottom:12px">
        <div style="display:flex;align-items:center;gap:10px">
          <h2 style="margin:0">案例库</h2><span class="caption muted">对接 Obsidian vault · markdown 双向同步（零 API）</span>
        </div>
      </div>
      <div class="section">
        <div class="card" style="padding:11px 14px;display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          ${icon('FolderOpen', 15)}
          <input class="input" style="flex:1;min-width:220px" id="crmVault" placeholder="vault 本地路径（如 /Users/you/Documents/Obsidian/博主经营）" value="${esc(vault)}">
          <button class="btn btn-sm" id="crmVaultSave">保存路径</button>
          <button class="btn btn-sm" id="crmVaultImp">${icon('Download', 13)} 从 vault 导入</button>
          <button class="btn btn-sm btn-brand" id="crmCaseNew">+ 案例</button>
        </div>
      </div>
      <div class="section">
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
          ${d.cases.map(k => `
          <div class="card" style="padding:15px 17px">
            <div style="display:flex;align-items:center;gap:9px;margin-bottom:6px">
              <span class="avatar avatar-24" style="display:grid;place-items:center;background:var(--muted);color:var(--muted-foreground);font-size:12px">${esc(k.org[0])}</span>
              <div style="flex:1"><div style="font-weight:600">${esc(k.org)}</div><div class="caption muted">${esc(k.title)}</div></div>
              <span class="chip">${esc(k.date)}</span>
            </div>
            <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin:10px 0">
              ${[['播放', k.play], ['点赞', k.likes], ['转化', k.conv], ['佣金', k.cps]].map(x => `
              <div><div class="caption muted">${x[0]}</div><div class="mono" style="font-weight:650">${esc(x[1] || '—')}</div></div>`).join('')}
            </div>
            <div style="margin:4px 0">${(k.tags || []).map(t => `<span class="chip" style="height:17px;font-size:12px">${esc(t)}</span>`).join(' ')}</div>
            <div style="display:flex;align-items:center;gap:8px;margin-top:8px">
              ${k.notePath ? `<span class="caption mono" style="color:var(--info)">${esc(k.notePath)}</span>` : ''}
              <span class="sp" style="flex:1"></span>
              <button class="btn btn-sm" data-sync="${k.id}">${icon('RefreshCw', 13)} 写回 vault</button>
            </div>
          </div>`).join('') || '<div class="card" style="padding:24px;color:var(--faint-foreground);text-align:center">还没有案例。配置 vault 后点「从 vault 导入」，或手动新建。</div>'}
        </div>
      </div>
    </div>`;

    $('#crmVaultSave').onclick = async () => {
      const r = await cp('/api/plugin/crm/case', { action: 'set-vault', path: $('#crmVault').value.trim() });
      if (!r.error) toast('vault 路径已保存');
    };
    $('#crmVaultImp').onclick = async () => {
      const r = await cp('/api/plugin/crm/case', { action: 'import-vault' });
      if (r.error) { toast(r.error); return; }
      toast('导入完成：' + r.imported + ' 篇新增，' + (r.files.length - r.imported) + ' 篇跳过（已存在或无 frontmatter）');
      renderTab();
    };
    $('#crmCaseNew').onclick = async () => {
      const org = prompt('商家名'); if (!org) return;
      const title = prompt('案例标题（如：香辣烤鱼 · 抖音视频）'); if (title === null) return;
      const r = await cp('/api/plugin/crm/case', { action: 'create', org, title, date: new Date().toISOString().slice(0, 7) });
      if (!r.error) { toast('案例已创建，补数据后可写回 vault'); renderTab(); }
    };
    $$('[data-sync]', body).forEach(b => b.onclick = async () => {
      const r = await cp('/api/plugin/crm/case', { action: 'sync-vault', id: Number(b.dataset.sync) });
      if (r.error) toast(r.error); else { toast('已写回 vault：' + r.notePath); renderTab(); }
    });
  }


  /* ================= 群通知（方向 A · 分栏工作台） ================= */
  const N = { cat: '客户群', stage: '', q: '', active: true, sel: new Set(), tplId: null, body: '', fix: {}, overrides: {}, open: new Set(), groups: [], tpls: [], audiences: [], tasks: [], taskId: null, pollTimer: null, lastSig: '', inited: false };

  function nStyle() {
    if (document.getElementById('crmNotifyStyle')) return;
    const st = document.createElement('style');
    st.id = 'crmNotifyStyle';
    st.textContent = `
.crm-ws { display: grid; grid-template-columns: 360px 1fr; gap: 12px; align-items: start; }
.crm-pane { display: flex; flex-direction: column; min-height: 0; }
.crm-pane-h { padding: 11px 14px 9px; border-bottom: 1px solid var(--surface-border); display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.crm-pane-b { overflow-y: auto; max-height: calc(100dvh - 320px); min-height: 200px; }
.crm-pane-f { padding: 9px 14px; border-top: 1px solid var(--surface-border); display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.crm-grow { display: grid; grid-template-columns: 20px 1fr auto; gap: 9px; align-items: start; padding: 9px 14px; border-bottom: 1px solid var(--surface-border); cursor: pointer; }
.crm-grow:hover { background: var(--surface-hover); }
.crm-grow.sel { background: color-mix(in oklab, var(--brand) 6%, var(--surface)); }
.crm-grow input[type=checkbox] { width: 14px; height: 14px; margin-top: 3px; accent-color: var(--brand); cursor: pointer; }
.crm-grow .gn { font-weight: 550; font-size: var(--text-label); display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.crm-grow .gm { font-size: var(--text-micro); color: var(--faint-foreground); margin-top: 2px; }
.crm-grow .gr { text-align: right; font-size: var(--text-micro); color: var(--muted-foreground); }
.crm-tplchips { display: flex; gap: 6px; flex-wrap: wrap; }
.crm-tplchips button { height: 25px; padding: 0 10px; border-radius: var(--radius-pill); border: 1px solid var(--surface-border); background: var(--surface); color: var(--muted-foreground); font: 500 var(--text-caption)/1 var(--font-ui); cursor: pointer; }
.crm-tplchips button.on { background: color-mix(in oklab, var(--brand) 12%, transparent); border-color: color-mix(in oklab, var(--brand) 35%, var(--border)); color: var(--brand); }
.crm-varchips { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 7px; align-items: center; }
.crm-varchips button { height: 21px; padding: 0 8px; border-radius: 6px; border: 1px dashed color-mix(in oklab, var(--brand) 40%, var(--border)); background: color-mix(in oklab, var(--brand) 6%, transparent); color: var(--brand); font: 500 var(--text-micro)/1 var(--font-mono); cursor: pointer; }
.crm-pv { border-bottom: 1px solid var(--surface-border); }
.crm-pv-h { display: flex; align-items: center; gap: 8px; padding: 8px 14px; cursor: pointer; }
.crm-pv-h:hover { background: var(--surface-hover); }
.crm-pv-h .gn { font-weight: 550; font-size: var(--text-label); flex: 1; display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.crm-pv-b { padding: 0 14px 11px; }
.crm-pv-text { background: var(--muted); border: 1px solid var(--surface-border); border-radius: var(--radius-lg); padding: 8px 11px; font-size: var(--text-body); line-height: 20px; white-space: pre-wrap; }
.crm-pv-text .miss { background: color-mix(in oklab, var(--warning) 18%, transparent); color: var(--warning); border-radius: 4px; padding: 0 4px; font-weight: 600; }
.crm-pv-text .var { color: var(--brand); }
.crm-sendbar { display: flex; align-items: center; gap: 9px; padding: 11px 14px; border-top: 1px solid var(--surface-border); flex-wrap: wrap; }
.crm-qitem { border: 1px solid var(--surface-border); border-radius: var(--radius-lg); padding: 9px 12px; }
.crm-qitem .qh { display: flex; align-items: center; gap: 8px; }
.crm-qitem .qh b { font-size: var(--text-label); flex: 1; }
.crm-qitem .qt { margin-top: 5px; font-size: var(--text-caption); color: var(--muted-foreground); line-height: 17px; max-height: 51px; overflow: hidden; }
.crm-qitem .qf { display: flex; gap: 6px; margin-top: 7px; align-items: center; }
.crm-prog { height: 6px; border-radius: 3px; background: var(--surface-selected); overflow: hidden; flex: 1; }
.crm-prog i { display: block; height: 100%; background: var(--brand); transition: width .3s ease; }
.crm-switch { display: inline-flex; align-items: center; gap: 7px; cursor: pointer; font-size: var(--text-caption); color: var(--muted-foreground); user-select: none; }
.crm-switch .tr { width: 30px; height: 18px; border-radius: 9px; background: var(--surface-selected); position: relative; transition: background .15s; flex: none; }
.crm-switch .tr::after { content: ""; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%; background: var(--surface); transition: left .15s; box-shadow: 0 1px 2px rgb(0 0 0 / .2); }
.crm-switch.on .tr { background: var(--brand); }
.crm-switch.on .tr::after { left: 14px; }
.crm-drawer .dh { padding: 15px 18px; border-bottom: 1px solid var(--surface-border); display: flex; align-items: center; gap: 10px; }
.crm-drawer .db { flex: 1; overflow-y: auto; padding: 16px 18px; display: flex; flex-direction: column; gap: 11px; }
.crm-drawer .df { padding: 12px 18px; border-top: 1px solid var(--surface-border); display: flex; gap: 8px; align-items: center; }
`;
    document.head.appendChild(st);
  }

  function nFiltered() {
    return N.groups.filter(g => {
      if (g.status === 'archived') return false;
      if (N.cat && g.cat !== N.cat) return false;
      if (N.stage && g.stage !== N.stage) return false;
      if (N.active && g.m30 === 0) return false;
      if (N.q && !g.name.includes(N.q)) return false;
      return true;
    });
  }
  function nVarVal(g, k) {
    const fv = N.fix[g.chat] && N.fix[g.chat][k];
    if (fv) return String(fv);
    if (k === 'org') return g.org || g.name;
    if (k === 'project') return g.project || '';
    if (k === 'date') return g.slot || '';
    if (k === 'amount') return g.amt ? Number(g.amt).toLocaleString() : '';
    return '';
  }
  function nRender(g) {
    if (N.overrides[g.chat] !== undefined) return { html: esc(N.overrides[g.chat]), missing: [] };
    const missing = [];
    const html = esc(N.body).replace(/\{\{(\w+)\}\}/g, (m, k) => {
      const v = nVarVal(g, k);
      if (!v) { missing.push(k); return `<span class="miss">⟦${k}·待补⟧</span>`; }
      return `<span class="var">${esc(v)}</span>`;
    });
    return { html, missing };
  }
  function nCheck(g) {
    const r = nRender(g);
    if (r.missing.length) return { level: 'warn', why: '缺变量 ' + r.missing.join(' / ') + '，补齐后才能入队' };
    if (g.cat !== '客户群') return { level: 'warn2', why: '非客户群，确认是否要发' };
    return { level: 'ok', why: '' };
  }
  const NLVL = { ok: ['success', '通过'], warn: ['warning', '待补变量'], warn2: ['warning', '非客户群'], block: ['danger', '拦截'] };
  const nSelGroups = () => N.groups.filter(g => N.sel.has(g.chat));

  async function vNotify(body, d) {
    nStyle();
    let nd;
    try { nd = await api('/api/plugin/crm/notify/bootstrap'); }
    catch (e) { body.innerHTML = `<div class="content"><div class="card" style="padding:20px;color:var(--destructive)">群通知加载失败：${esc(e.message)}</div></div>`; return; }
    N.groups = nd.groups; N.tpls = nd.templates; N.audiences = nd.audiences; N.tasks = nd.tasks;
    if (!N.inited) {
      N.inited = true;
      if (N.tpls.length) { N.tplId = N.tpls[0].id; N.body = N.tpls[0].body; }
    }
    const cats = [...new Set(N.groups.map(g => g.cat))];
    const list = nFiltered();
    const selG = nSelGroups();
    const checks = selG.map(g => ({ g, c: nCheck(g) }));
    const nOk = checks.filter(x => x.c.level !== 'warn').length;
    const nWarn = checks.filter(x => x.c.level === 'warn').length;
    const canSend = selG.length > 0 && nWarn === 0 && N.body.trim();

    body.innerHTML = `<div class="content">
      <div class="section" style="margin-bottom:12px">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
          <h2 style="margin:0">群通知</h2>
          <span class="caption muted">一份模板 × 一组项目群 · 逐群渲染 · 走发送闸门</span>
          <span class="sp" style="flex:1"></span>
          <button class="btn btn-sm" id="crmNHist">${icon('Clock', 13)} 历史任务</button>
          <button class="btn btn-sm" id="crmNTplSave">${icon('Plus', 13)} 存为模板</button>
        </div>
      </div>
      <div class="crm-ws">
        <div class="card crm-pane">
          <div class="crm-pane-h"><b style="font-size:15px">选群</b><span class="caption muted">来自群本体 · 分类/商机/活跃度</span></div>
          <div style="padding:8px 14px;border-bottom:1px solid var(--surface-border);display:flex;flex-direction:column;gap:7px">
            <span class="crm-fchips">${['客户群', ...cats.filter(c => c !== '客户群'), ''].map(c => `<button class="${N.cat === c ? 'on' : ''}" data-ncat="${esc(c)}">${esc(c || '全部')}</button>`).join('')}</span>
            <div style="display:flex;gap:7px;align-items:center;flex-wrap:wrap">
              <select class="input" id="crmNStage" style="height:26px;font-size:12px;padding:0 6px">
                <option value="">全部阶段</option>${STAGES.map(s => `<option ${N.stage === s ? 'selected' : ''}>${s}</option>`).join('')}
              </select>
              <input class="input" id="crmNQ" style="height:26px;font-size:12px;flex:1;min-width:80px" placeholder="搜群名…" value="${esc(N.q)}">
              <label class="crm-switch ${N.active ? 'on' : ''}" id="crmNActive"><span class="tr"></span>30 天活跃</label>
            </div>
            ${N.audiences.length ? `<div style="display:flex;gap:5px;flex-wrap:wrap">${N.audiences.map(a => `<button class="btn btn-sm" data-naud="${a.id}" title="应用命名分组">${icon('Filter', 12)} ${esc(a.name)}</button>`).join('')}</div>` : ''}
          </div>
          <div class="crm-pane-b" id="crmNList">
            ${list.map(g => `
            <div class="crm-grow ${N.sel.has(g.chat) ? 'sel' : ''}" data-nsel="${esc(g.chat)}">
              <input type="checkbox" ${N.sel.has(g.chat) ? 'checked' : ''}>
              <div>
                <div class="gn">${esc(g.name)}${g.stage ? `<span class="chip" style="height:17px">${esc(g.stage)}</span>` : ''}</div>
                <div class="gm">${esc(g.cat)}${g.project ? ' · ' + esc(g.project) : ''} · ${g.members} 人</div>
              </div>
              <div class="gr mono">${g.m30} 条/30天<br>${g.slot ? '档期 ' + esc(g.slot) : '无档期'}</div>
            </div>`).join('') || '<div style="padding:24px;text-align:center;color:var(--faint-foreground)">没有匹配的群</div>'}
          </div>
          <div class="crm-pane-f">
            <span class="caption">已选 <b class="mono">${N.sel.size}</b> 群</span>
            <button class="btn btn-sm" id="crmNAll">全选当前</button>
            <button class="btn btn-sm" id="crmNNone">清空</button>
            <button class="btn btn-sm" id="crmNAud" style="margin-left:auto">存为分组</button>
          </div>
        </div>
        <div class="card crm-pane">
          <div class="crm-pane-h"><b style="font-size:15px">通知内容</b>
            <span class="crm-tplchips" style="margin-left:auto">${N.tpls.map(t => `<button class="${N.tplId === t.id ? 'on' : ''}" data-ntpl="${t.id}">${esc(t.name)}</button>`).join('')}</span>
          </div>
          <div style="padding:11px 14px;border-bottom:1px solid var(--surface-border)">
            <textarea class="input" id="crmNBody" style="width:100%;min-height:74px">${esc(N.body)}</textarea>
            <div class="crm-varchips">
              <span class="caption muted">插入变量：</span>
              ${['org', 'date', 'amount', 'project'].map(v => `<button data-nvar="${v}">{{${v}}}</button>`).join('')}
              <span class="micro faint" style="margin-left:auto">org=群归属 · date=档期 · amount=商机金额</span>
            </div>
          </div>
          <div class="crm-pane-h"><b style="font-size:15px">逐群预览</b><span class="caption muted">${selG.length} 群 · 单群可覆写</span>
            <button class="btn btn-sm" id="crmNExpand" style="margin-left:auto">全部展开</button></div>
          <div class="crm-pane-b" id="crmNPv">
            ${checks.map(({ g, c }) => nPvRow(g, c)).join('') || '<div style="padding:24px;text-align:center;color:var(--faint-foreground)">先在左侧选群</div>'}
          </div>
          <div class="crm-sendbar">
            <span class="chip success">${nOk} 通过</span>
            ${nWarn ? `<span class="chip warning">${nWarn} 待补</span>` : ''}
            <span class="caption muted">入队后逐群确认 · 标题校验 / 读回 / 审计继承内核</span>
            <button class="btn btn-brand" id="crmNEnqueue" style="margin-left:auto" ${canSend ? '' : 'disabled'}>入队发送（${selG.length} 群）</button>
          </div>
        </div>
      </div>
    </div>`;

    $$('[data-ncat]', body).forEach(b => b.onclick = () => { N.cat = b.dataset.ncat; renderTab(); });
    $('#crmNStage').onchange = e => { N.stage = e.target.value; renderTab(); };
    $('#crmNQ').oninput = e => { N.q = e.target.value; nRefreshList(); };
    $('#crmNActive').onclick = () => { N.active = !N.active; renderTab(); };
    $$('[data-naud]', body).forEach(b => b.onclick = () => {
      const a = N.audiences.find(x => x.id === Number(b.dataset.naud));
      if (a && a.filter) { N.cat = a.filter.cat || ''; N.stage = a.filter.stage || ''; N.q = a.filter.q || ''; N.active = a.filter.active !== false; toast('已应用分组「' + a.name + '」'); renderTab(); }
    });
    $$('[data-nsel]', body).forEach(row => row.onclick = () => {
      const id = row.dataset.nsel;
      N.sel.has(id) ? N.sel.delete(id) : N.sel.add(id);
      renderTab();
    });
    $('#crmNAll').onclick = () => { nFiltered().forEach(g => N.sel.add(g.chat)); renderTab(); };
    $('#crmNNone').onclick = () => { N.sel.clear(); renderTab(); };
    $('#crmNAud').onclick = async () => {
      const name = prompt('分组名（如：本月拍摄客户群）'); if (!name) return;
      const r = await cp('/api/plugin/crm/notify', { action: 'audience-save', name, filter: { cat: N.cat, stage: N.stage, q: N.q, active: N.active } });
      if (!r.error) { toast('已存为命名分组'); renderTab(); }
    };
    $$('[data-ntpl]', body).forEach(b => b.onclick = () => {
      const t = N.tpls.find(x => x.id === Number(b.dataset.ntpl));
      N.tplId = t.id; N.body = t.body; N.overrides = {}; renderTab();
    });
    $('#crmNBody').oninput = e => { N.body = e.target.value; N.tplId = null; nRefreshPv(); };
    $$('[data-nvar]', body).forEach(b => b.onclick = () => { N.body += ` {{${b.dataset.nvar}}}`; $('#crmNBody').value = N.body; nRefreshPv(); });
    $('#crmNExpand').onclick = () => { nSelGroups().forEach(g => N.open.add(g.chat)); nRefreshPv(); };
    $('#crmNTplSave').onclick = async () => {
      const name = prompt('模板名'); if (!name) return;
      const r = await cp('/api/plugin/crm/notify', { action: 'template-save', name, body: N.body });
      if (!r.error) { toast('模板已保存'); renderTab(); }
    };
    $('#crmNHist').onclick = nOpenHist;
    $('#crmNEnqueue').onclick = nEnqueue;
    nBindPv(body);
  }

  function nPvRow(g, c) {
    const r = nRender(g);
    const [cls, label] = NLVL[c.level];
    const open = N.open.has(g.chat);
    return `<div class="crm-pv">
      <div class="crm-pv-h" data-nopen="${esc(g.chat)}">
        <span style="color:var(--faint-foreground)">${open ? '▾' : '▸'}</span>
        <span class="gn">${esc(g.name)}${N.overrides[g.chat] !== undefined ? '<span class="chip ai" style="height:17px">已覆写</span>' : ''}</span>
        <span class="chip ${cls}">${label}</span>
      </div>
      ${open ? `<div class="crm-pv-b">
        <div class="crm-pv-text">${r.html}</div>
        ${c.level !== 'ok' ? `<div class="caption" style="color:var(--warning);margin-top:5px">${esc(c.why)}</div>` : ''}
        <div style="display:flex;gap:7px;align-items:center;margin-top:7px;flex-wrap:wrap">
          ${r.missing.map(k => `<input class="input" style="height:26px;width:110px;font-size:12px" placeholder="补 ${k}" data-nfix="${esc(g.chat)}" data-nvar-key="${k}">`).join('')}
          <button class="btn btn-sm" data-nov="${esc(g.chat)}">单群覆写</button>
          <button class="btn btn-sm" data-nai="${esc(g.chat)}">${icon('Sparkles', 12)} AI 改写</button>
          ${N.overrides[g.chat] !== undefined ? `<button class="btn btn-sm" data-novdel="${esc(g.chat)}">恢复模板</button>` : ''}
          <button class="btn btn-sm" data-nrm="${esc(g.chat)}">移出本次</button>
        </div>
      </div>` : ''}
    </div>`;
  }
  function nBindPv(scope) {
    $$('[data-nopen]', scope).forEach(h => h.onclick = () => {
      const id = h.dataset.nopen;
      N.open.has(id) ? N.open.delete(id) : N.open.add(id);
      nRefreshPv();
    });
    $$('[data-nfix]', scope).forEach(inp => inp.onchange = () => {
      N.fix[inp.dataset.nfix] = Object.assign({}, N.fix[inp.dataset.nfix], { [inp.dataset.nvarKey]: inp.value });
      nRefreshPv();
    });
    $$('[data-nov]', scope).forEach(b => b.onclick = () => {
      const g = N.groups.find(x => x.chat === b.dataset.nov);
      const cur = N.overrides[g.chat] !== undefined ? N.overrides[g.chat] : N.body.replace(/\{\{(\w+)\}\}/g, (m, k) => nVarVal(g, k) || '⟦' + k + '⟧');
      overlay().innerHTML = `<div class="crm-modal"><div class="box">
        <div class="title-sm" style="margin-bottom:4px">单群覆写 · ${esc(g.name)}</div>
        <div class="caption muted" style="margin-bottom:9px">只改这一个群的文案，其他群仍用模板。</div>
        <textarea class="input" id="crmNOv" style="width:100%;min-height:100px">${esc(cur)}</textarea>
        <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:11px">
          <button class="btn" onclick="document.getElementById('crmOverlay').innerHTML=''">取消</button>
          <button class="btn btn-primary" id="crmNOvSave">保存覆写</button>
        </div></div></div>`;
      $('#crmNOvSave').onclick = () => { N.overrides[g.chat] = $('#crmNOv').value; closeOverlay(); nRefreshPv(); };
    });
    $$('[data-novdel]', scope).forEach(b => b.onclick = () => { delete N.overrides[b.dataset.novdel]; nRefreshPv(); });
    $$('[data-nai]', scope).forEach(b => b.onclick = async () => {
      const chat = b.dataset.nai;
      const g = N.groups.find(x => x.chat === chat);
      const stashed = N.aiDraft && N.aiDraft[chat];
      if (stashed) { delete N.aiDraft[chat]; nShowAi(chat, g, stashed); return; }
      b.disabled = true;
      const r = await cp('/api/plugin/crm/notify', { action: 'ai-rewrite', chat, body: N.body, fix: N.fix, overrides: N.overrides });
      b.disabled = false;
      if (r.error) { toast(r.error); return; }
      // 慢响应不覆盖用户已切换的界面：存草稿，下次点该群 AI 改写直接取
      if (overlay().innerHTML.trim()) { N.aiDraft = N.aiDraft || {}; N.aiDraft[chat] = r; toast('AI 改写已返回 · 界面已切换未弹窗，再点该群「AI 改写」查看'); return; }
      nShowAi(chat, g, r);
    });
    $$('[data-nrm]', scope).forEach(b => b.onclick = () => { N.sel.delete(b.dataset.nrm); renderTab(); });
  }
  function nShowAi(chat, g, r) {
    overlay().innerHTML = `<div class="crm-modal"><div class="box">
      <div class="title-sm" style="margin-bottom:4px">AI 改写 · ${esc(g.name)}</div>
      <div class="caption muted" style="margin-bottom:9px">${r.source === 'model' ? '模型润色' : '本地回退'} · ${esc(r.note || '')} · 应用后只改这一个群</div>
      <div class="caption muted" style="margin-bottom:4px">原文</div>
      <div class="crm-pv-text" style="margin-bottom:9px">${esc(r.original)}</div>
      <div class="caption muted" style="margin-bottom:4px">改写稿（可再编辑）</div>
      <textarea class="input" id="crmNAi" style="width:100%;min-height:90px">${esc(r.draft)}</textarea>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:11px">
        <button class="btn" onclick="document.getElementById('crmOverlay').innerHTML=''">取消</button>
        <button class="btn btn-brand" id="crmNAiApply">应用覆写</button>
      </div></div></div>`;
    $('#crmNAiApply').onclick = () => { N.overrides[chat] = $('#crmNAi').value; closeOverlay(); nRefreshPv(); toast('已应用为该群覆写，其他群不受影响'); };
  }
  function nRefreshList() {
    const el = $('#crmNList'); if (!el) return;
    const list = nFiltered();
    el.innerHTML = list.map(g => `
      <div class="crm-grow ${N.sel.has(g.chat) ? 'sel' : ''}" data-nsel="${esc(g.chat)}">
        <input type="checkbox" ${N.sel.has(g.chat) ? 'checked' : ''}>
        <div>
          <div class="gn">${esc(g.name)}${g.stage ? `<span class="chip" style="height:17px">${esc(g.stage)}</span>` : ''}</div>
          <div class="gm">${esc(g.cat)}${g.project ? ' · ' + esc(g.project) : ''} · ${g.members} 人</div>
        </div>
        <div class="gr mono">${g.m30} 条/30天<br>${g.slot ? '档期 ' + esc(g.slot) : '无档期'}</div>
      </div>`).join('') || '<div style="padding:24px;text-align:center;color:var(--faint-foreground)">没有匹配的群</div>';
    $$('[data-nsel]', el).forEach(row => row.onclick = () => {
      const id = row.dataset.nsel;
      N.sel.has(id) ? N.sel.delete(id) : N.sel.add(id);
      renderTab();
    });
  }
  function nRefreshPv() {
    const el = $('#crmNPv'); if (!el) return;
    const selG = nSelGroups();
    el.innerHTML = selG.map(g => nPvRow(g, nCheck(g))).join('') || '<div style="padding:24px;text-align:center;color:var(--faint-foreground)">先在左侧选群</div>';
    nBindPv(el);
    const bar = $('.crm-sendbar');
    if (bar) {
      const checks = selG.map(g => nCheck(g));
      const nOk = checks.filter(c => c.level !== 'warn').length;
      const nWarn = checks.filter(c => c.level === 'warn').length;
      const btn = $('#crmNEnqueue');
      bar.querySelector('.chip.success').textContent = nOk + ' 通过';
      let w = bar.querySelector('.chip.warning');
      if (nWarn) { if (!w) { w = document.createElement('span'); w.className = 'chip warning'; bar.insertBefore(w, bar.querySelector('.caption')); } w.textContent = nWarn + ' 待补'; }
      else if (w) w.remove();
      if (btn) { btn.disabled = !(selG.length && !nWarn && N.body.trim()); btn.textContent = `入队发送（${selG.length} 群）`; }
    }
  }

  async function nEnqueue() {
    const selG = nSelGroups();
    const tpl = N.tpls.find(t => t.id === N.tplId);
    const title = (tpl ? tpl.name : '自定义通知') + ' · ' + selG.length + ' 群';
    const r = await cp('/api/plugin/crm/notify', {
      action: 'task-create', title, templateId: N.tplId, body: N.body,
      gids: selG.map(g => g.chat), fix: N.fix, overrides: N.overrides,
      filter: { cat: N.cat, stage: N.stage, q: N.q, active: N.active },
    });
    if (r.error) { toast(r.error); return; }
    const e = await cp('/api/plugin/crm/notify', { action: 'task-enqueue', id: r.id });
    if (e.error) {
      toast(e.error + (e.problems ? '：' + e.problems.map(p => (p.name || p.chat) + ' ' + p.why).join('；') : ''));
      return;
    }
    N.taskId = r.id;
    toast('已入队 ' + e.items.length + ' 条 · 来源 crm-notify · 逐群确认后发送');
    nOpenQueue();
  }

  async function nOpenQueue() {
    const nd = await api('/api/plugin/crm/notify/bootstrap');
    N.tasks = nd.tasks;
    const t = N.tasks.find(x => x.id === N.taskId);
    if (!t) { toast('任务不存在'); return; }
    if (!N.pollTimer) N.pollTimer = setInterval(() => {
      if (document.getElementById('crmNQueueDrawer')) nOpenQueue();
      else { clearInterval(N.pollTimer); N.pollTimer = null; N.lastSig = ''; }
    }, 5000);
    const done = t.items.filter(i => i.status === 'sent').length;
    const fail = t.items.filter(i => i.status === 'failed').length;
    const pend = t.items.filter(i => i.status === 'pending').length;
    const stMap = { pending: ['brand', '待确认'], sending: ['warning', '发送中…'], sent: ['success', '已发'], failed: ['danger', '失败'], cancelled: ['', '已取消'] };
    const sig = t.items.map(i => i.status).join(',') + '|' + t.auto;
    if (sig === N.lastSig && document.getElementById('crmNQueueDrawer')) return;
    N.lastSig = sig;
    overlay().innerHTML = `
    <div class="crm-mask" onclick="if(event.target===this)document.getElementById('crmOverlay').innerHTML=''"></div>
    <div class="crm-drawer" id="crmNQueueDrawer">
      <div class="dh"><div style="flex:1"><div class="title-sm">发送队列 · ${esc(t.title)}</div>
        <div class="caption muted">复用内核 send-queue · 标题校验 / 读回防发错 / 截图审计</div></div>
        <button class="btn btn-sm" onclick="document.getElementById('crmOverlay').innerHTML=''">✕</button></div>
      <div class="db">
        <div class="card" style="padding:9px 12px;display:flex;align-items:center;gap:9px;flex-wrap:wrap">
          <label class="crm-switch ${t.auto ? 'on' : ''}" id="crmNAuto"><span class="tr"></span>后台自动发</label>
          <span class="micro faint">${t.auto ? '内核调度 · 关页继续 · 间隔 ' + (t.autoInterval || '30–60') + 's · 静默不发 · 失败自停' : '开启后由内核串行发送，关页继续'}</span>
          ${t.auto ? `<button class="btn btn-sm" id="crmNStop" style="margin-left:auto;background:var(--destructive);color:#fff;border-color:transparent">急停</button>` : ''}
        </div>
        <div style="display:flex;align-items:center;gap:9px"><div class="crm-prog"><i style="width:${(done + fail) / Math.max(1, t.items.length) * 100}%"></i></div><span class="caption mono">${done + fail}/${t.items.length}</span></div>
        ${t.items.map(i => {
          const st = stMap[i.status] || ['', i.status];
          return `<div class="crm-qitem">
            <div class="qh"><b>${esc(i.chatName || i.chat)}</b><span class="chip ${st[0]}">${st[1]}${i.dryRun ? '（干跑）' : ''}</span></div>
            <div class="qt">${esc(i.text)}</div>
            ${i.reason ? `<div class="caption" style="color:var(--destructive);margin-top:5px">${esc(i.reason)}</div>` : ''}
            <div class="qf">
              ${i.status === 'pending' ? `<button class="btn btn-sm btn-brand" data-nconfirm="${i.queueId}">确认发送</button><button class="btn btn-sm" data-ncancel="${i.queueId}">取消</button>` : ''}
              ${i.status === 'failed' || i.status === 'cancelled' ? `<button class="btn btn-sm" data-nretry="${i.id}">重试</button>` : ''}
              ${i.status === 'sent' ? `<span class="micro faint">读回核对通过 · 截图已存档</span>` : ''}
            </div>
          </div>`;
        }).join('')}
      </div>
      <div class="df">
        <span class="caption muted">${done} 已发 · ${fail} 失败 · ${pend} 待确认</span>
        <button class="btn btn-primary" style="margin-left:auto" onclick="document.getElementById('crmOverlay').innerHTML=''">关闭</button>
      </div>
    </div>`;
    $('#crmNAuto').onclick = async () => {
      const r = await cp('/api/plugin/crm/notify', { action: 'task-patch', id: t.id, patch: { auto: t.auto ? 0 : 1 } });
      if (r.error) { toast(r.error); return; }
      toast(t.auto ? '后台自动发已关' : '后台自动发已开 · 内核串行发送，关页继续');
      N.lastSig = ''; nOpenQueue();
    };
    const stop = $('#crmNStop');
    if (stop) stop.onclick = async () => {
      await cp('/api/plugin/crm/notify', { action: 'task-patch', id: t.id, patch: { auto: 0 } });
      for (const i of t.items) if (i.status === 'pending') await cp('/api/plugin/crm/notify', { action: 'cancel-item', queueId: i.queueId });
      toast('急停：自动发已关，待发已清空');
      N.lastSig = ''; nOpenQueue();
    };
    $$('[data-nconfirm]', overlay()).forEach(b => b.onclick = async () => {
      b.disabled = true;
      const r = await cp('/api/plugin/crm/notify', { action: 'confirm', queueId: b.dataset.nconfirm });
      if (r && r.ok === false) toast(r.reason || '发送失败');
      nOpenQueue();
    });
    $$('[data-ncancel]', overlay()).forEach(b => b.onclick = async () => {
      await cp('/api/plugin/crm/notify', { action: 'cancel-item', queueId: b.dataset.ncancel });
      nOpenQueue();
    });
    $$('[data-nretry]', overlay()).forEach(b => b.onclick = async () => {
      const r = await cp('/api/plugin/crm/notify', { action: 'item-retry', itemId: Number(b.dataset.nretry) });
      if (r.error) toast(r.error); else toast('已重新入队，待确认');
      nOpenQueue();
    });
  }
  async function nOpenHist() {
    const nd = await api('/api/plugin/crm/notify/bootstrap');
    N.tasks = nd.tasks;
    const stMap = { draft: ['', '草稿'], queued: ['brand', '待发送'], done: ['success', '已完成'], partial: ['warning', '部分失败'], cancelled: ['', '已取消'] };
    overlay().innerHTML = `
    <div class="crm-mask" onclick="if(event.target===this)document.getElementById('crmOverlay').innerHTML=''"></div>
    <div class="crm-drawer">
      <div class="dh"><div class="title-sm" style="flex:1">历史通知任务</div>
        <button class="btn btn-sm" onclick="document.getElementById('crmOverlay').innerHTML=''">✕</button></div>
      <div class="db">
        ${N.tasks.map(t => {
          const st = stMap[t.status] || ['', t.status];
          const done = t.items.filter(i => i.status === 'sent').length;
          const fail = t.items.filter(i => i.status === 'failed').length;
          return `<div class="card" style="padding:10px 13px">
            <div style="display:flex;align-items:center;gap:8px">
              <b style="font-size:var(--text-label);flex:1">${esc(t.title)}</b>
              ${t.auto ? '<span class="chip brand">自动发</span>' : ''}
              <span class="chip ${st[0]}">${st[1]}</span>
            </div>
            <div class="caption muted" style="margin:4px 0 7px">${t.gids.length} 群 · ${fmtTs(t.updatedAt)}${t.items.length ? ' · ' + done + '/' + t.items.length + ' 已发' : ''}${fail ? ' · ' + fail + ' 失败' : ''}</div>
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              ${t.status === 'queued' || t.status === 'partial' ? `<button class="btn btn-sm btn-brand" data-nq="${t.id}">打开队列</button>` : ''}
              ${fail ? `<button class="btn btn-sm" data-nrf="${t.id}">补发失败</button>` : ''}
              <button class="btn btn-sm" data-nre="${t.id}">复用</button>
              <button class="btn btn-sm" data-ndel="${t.id}">删除</button>
            </div>
          </div>`;
        }).join('') || '<div style="padding:24px;text-align:center;color:var(--faint-foreground)">还没有通知任务</div>'}
        <div class="micro faint">每条发送关联 sends.jsonl 审计：截图 / 读回 / 耗时</div>
      </div>
    </div>`;
    $$('[data-nq]', overlay()).forEach(b => b.onclick = () => { N.taskId = Number(b.dataset.nq); nOpenQueue(); });
    $$('[data-nrf]', overlay()).forEach(b => b.onclick = async () => {
      const t = N.tasks.find(x => x.id === Number(b.dataset.nrf));
      for (const i of t.items) if (i.status === 'failed') await cp('/api/plugin/crm/notify', { action: 'item-retry', itemId: i.id });
      toast('失败项已重新入队'); N.taskId = t.id; nOpenQueue();
    });
    $$('[data-nre]', overlay()).forEach(b => b.onclick = () => {
      const t = N.tasks.find(x => x.id === Number(b.dataset.nre));
      N.body = t.body; N.tplId = t.templateId; N.sel = new Set(t.gids); N.fix = t.fix || {}; N.overrides = t.overrides || {};
      closeOverlay(); toast('已复用任务内容，可编辑后重新入队'); renderTab();
    });
    $$('[data-ndel]', overlay()).forEach(b => b.onclick = async () => {
      await cp('/api/plugin/crm/notify', { action: 'task-delete', id: Number(b.dataset.ndel) });
      nOpenHist();
    });
  }

  window.__wxPluginTabs.push({ id: 'crm', name: 'CRM', icon: 'Workflow', render: tabCrm });
  if (document.getElementById('appShell')) render();
})();
