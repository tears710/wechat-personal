'use strict';
/*
 * 知识图谱渲染层。用 AntV G6 v5（MIT，单文件 UMD，见 vendor/G6-LICENSE.txt）。
 * 选它的理由：布局、交互、插件（小地图 / 提示 / 右键菜单 / 标签避让 / 平行边）都在同一个包里，
 * 不需要再拼三四个库；节点样式可以完全用本项目的 token 表达。
 *
 * 对外只暴露 createController(container, hooks)：
 *   apply(view)  换数据 / 换布局 / 换分组
 *   focus / fit / zoomBy / select / clearStates / search / png / resize / destroy
 * 数据筛选在 buildView 里，纯函数，方便单测和 CLI 复用。
 */
(function () {
  const TYPE_LABEL = { me: '我', group: '群', person: '联系人', org: '机构', project: '项目' };
  const TYPE_COLOR_VAR = { me: '--chart-1', group: '--success', person: '--warning', org: '--info', project: '--priority-high' };
  const REL_COLOR_VAR = {
    '参与': '--success', '在': '--cat-colleague', '认识': '--cat-customer', '归属': '--cat-peer',
    '对应': '--cat-project', '待我回复': '--destructive', '我发起': '--cat-family',
  };
  const REL_LABEL = {
    '参与': '我在群里发言', '在': '这个人在群里', '认识': '我和TA有互动',
    '归属': '群属于某机构', '对应': '群对应某项目', '待我回复': '@我还没回', '我发起': '我常发起话题',
  };
  const CAT_ORDER = ['客户群', '同事群', '同业群', '家人群', '项目群', '其他群', '公众号'];
  const CAT_COLOR_VAR = {
    '客户群': '--cat-customer', '同事群': '--cat-colleague', '同业群': '--cat-peer',
    '家人群': '--cat-family', '项目群': '--cat-project', '其他群': '--cat-other', '公众号': '--cat-official',
  };
  const DAY = 86400;

  function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#888';
  }
  function palette() {
    const p = { types: {}, rels: {} };
    for (const k in TYPE_COLOR_VAR) p.types[k] = cssVar(TYPE_COLOR_VAR[k]);
    for (const k in REL_COLOR_VAR) p.rels[k] = cssVar(REL_COLOR_VAR[k]);
    p.cats = {};
    for (const k in CAT_COLOR_VAR) p.cats[k] = cssVar(CAT_COLOR_VAR[k]);
    p.fg = cssVar('--foreground');
    p.muted = cssVar('--muted-foreground');
    p.surface = cssVar('--surface');
    p.raised = cssVar('--surface-raised');
    p.border = cssVar('--surface-border');
    p.destructive = cssVar('--destructive');
    p.brand = cssVar('--primary');
    return p;
  }

  /* ------------------------------ 数据筛选 ------------------------------ */
  function defaultState() {
    return {
      types: ['me', 'group'],
      rels: Object.keys(REL_COLOR_VAR),
      cats: CAT_ORDER.slice(),
      personLimit: 40,
      active: 'all',
      minMsgs: 0,
      only: { pending: false, pinned: false, tagged: false },
      combo: 'none',
      layout: 'radial',
      ego: null,
      expanded: [],
      query: '',
      labels: 'key',
    };
  }

  function personScore(n) { return (n.directMsgs || 0) * 3 + (n.msgs || 0); }

  /** 从完整本体算出当前要画的东西。返回 {nodes, edges, combos, stats, hidden} */
  function buildView(onto, st) {
    const all = (onto && onto.nodes) || [];
    const allEdges = (onto && onto.edges) || [];
    const types = new Set(st.types);
    const rels = new Set(st.rels);
    const cats = new Set(st.cats);
    const now = Math.floor(Date.now() / 1000);
    const win = st.active === 'all' ? 0 : Number(st.active) * DAY;
    const expanded = new Set(st.expanded || []);

    const passGroup = (n) => {
      if (!cats.has(n.category || '其他群')) return false;
      if (win && !((n.msgs || 0) && (n.lastTs || 0) > now - win)) return false;
      if ((n.msgs || 0) < st.minMsgs) return false;
      if (st.only.pending && !n.pendingMention) return false;
      if (st.only.pinned && !n.pinned) return false;
      if (st.only.tagged && !((n.tags || []).length || n.note)) return false;
      return true;
    };
    const passPerson = (n) => {
      if (win && !((n.lastTs || 0) > now - win)) return false;
      if ((n.msgs || 0) < st.minMsgs) return false;
      if (st.only.pinned && !n.pinned) return false;
      if (st.only.tagged && !((n.tags || []).length || n.note)) return false;
      return true;
    };

    const keep = new Map();
    for (const n of all) {
      if (n.type === 'me') { keep.set(n.id, n); continue; }
      if (!types.has(n.type)) continue;
      if (n.type === 'group' && !passGroup(n)) continue;
      if (n.type === 'person' && !passPerson(n)) continue;
      keep.set(n.id, n);
    }

    // 联系人按互动量截断，避免几千条边糊成一团；手动展开的群成员豁免
    if (types.has('person')) {
      const persons = [...keep.values()].filter(n => n.type === 'person');
      const forced = new Set();
      if (expanded.size) {
        for (const e of allEdges) {
          if (e.type === '在' && expanded.has(e.target)) forced.add(e.source);
        }
      }
      const ranked = persons.sort((a, b) => personScore(b) - personScore(a));
      const allowed = new Set(ranked.slice(0, st.personLimit).map(n => n.id));
      for (const id of forced) allowed.add(id);
      for (const n of persons) if (!allowed.has(n.id)) keep.delete(n.id);
    }

    let edges = allEdges.filter(e => rels.has(e.type) && keep.has(e.source) && keep.has(e.target));

    // 展开某个群时，即使联系人类型没开，也把它的成员拉进来
    if (expanded.size) {
      const extra = new Set();
      for (const e of allEdges) {
        if (e.type === '在' && expanded.has(e.target) && rels.has('在')) extra.add(e.source);
      }
      for (const id of extra) {
        if (keep.has(id)) continue;
        const n = all.find(x => x.id === id);
        if (n) keep.set(id, n);
      }
      edges = allEdges.filter(e => rels.has(e.type) && keep.has(e.source) && keep.has(e.target));
    }

    // 孤立节点（除了我）没有信息量，去掉并如实报告数量
    const linked = new Set();
    edges.forEach(e => { linked.add(e.source); linked.add(e.target); });
    let isolated = 0;
    for (const [id, n] of [...keep]) {
      if (n.type === 'me') continue;
      if (!linked.has(id)) { keep.delete(id); isolated++; }
    }
    edges = edges.filter(e => keep.has(e.source) && keep.has(e.target));

    // ego 网络：从焦点节点按跳数取子图
    if (st.ego && keep.has(st.ego.id)) {
      const adj = new Map();
      const link = (a, b) => { if (!adj.has(a)) adj.set(a, []); adj.get(a).push(b); };
      for (const e of edges) { link(e.source, e.target); link(e.target, e.source); }
      const seen = new Set([st.ego.id]);
      let front = [st.ego.id];
      for (let d = 0; d < (st.ego.depth || 1); d++) {
        const next = [];
        for (const id of front) for (const nb of (adj.get(id) || [])) if (!seen.has(nb)) { seen.add(nb); next.push(nb); }
        front = next;
      }
      for (const id of [...keep.keys()]) if (!seen.has(id)) keep.delete(id);
      edges = edges.filter(e => seen.has(e.source) && seen.has(e.target));
    }

    // 分组：群按分类或机构，联系人按角色
    const combos = [];
    const comboOf = new Map();
    if (st.combo !== 'none') {
      const buckets = new Map();
      for (const n of keep.values()) {
        let key = null, label = null;
        if (n.type === 'group' && st.combo === 'category') { key = 'cat:' + (n.category || '其他群'); label = n.category || '其他群'; }
        else if (n.type === 'group' && st.combo === 'org') { key = 'org:' + (n.org || '未识别'); label = n.org || '未识别'; }
        else if (n.type === 'person' && st.combo === 'role') { key = 'role:' + (n.role || '其他'); label = n.role || '其他'; }
        if (!key) continue;
        comboOf.set(n.id, key);
        if (!buckets.has(key)) buckets.set(key, { id: key, label, count: 0 });
        buckets.get(key).count++;
      }
      for (const b of buckets.values()) if (b.count >= 2) combos.push({ id: b.id, data: { label: b.label, count: b.count } });
      const valid = new Set(combos.map(c => c.id));
      for (const [id, key] of [...comboOf]) if (!valid.has(key)) comboOf.delete(id);
    }

    const nodes = [...keep.values()].map(n => ({
      id: n.id,
      combo: comboOf.get(n.id) || undefined,
      data: Object.assign({}, n, { deg: 0 }),
    }));
    const deg = new Map();
    edges.forEach(e => { deg.set(e.source, (deg.get(e.source) || 0) + 1); deg.set(e.target, (deg.get(e.target) || 0) + 1); });
    nodes.forEach(n => { n.data.deg = deg.get(n.id) || 0; });

    const maxMsgs = Math.max(1, ...nodes.map(n => n.data.msgs || 0));
    const keyLabels = new Set(
      nodes.slice().sort((a, b) => (b.data.type === 'me') - (a.data.type === 'me') || (b.data.msgs || 0) - (a.data.msgs || 0))
        .slice(0, 14).map(n => n.id));
    const q = (st.query || '').trim().toLowerCase();
    const matches = q ? nodes.filter(n => String(n.data.label || '').toLowerCase().includes(q)).map(n => n.id) : [];

    return {
      nodes,
      edges: edges.map(e => ({ id: e.id || (e.source + '|' + e.type + '|' + e.target), source: e.source, target: e.target, data: { type: e.type, weight: e.weight || 1 } })),
      combos,
      matches,
      keyLabels,
      maxMsgs,
      stats: {
        nodes: nodes.length, edges: edges.length,
        byType: nodes.reduce((a, n) => (a[n.data.type] = (a[n.data.type] || 0) + 1, a), {}),
        pending: nodes.filter(n => n.data.pendingMention).length,
        isolated,
        total: all.length,
      },
    };
  }

  /* -------------------------------- 布局 -------------------------------- */
  function layoutOptions(kind, view) {
    // 布局回调拿到的是布局自己的节点对象，不保证带 data，一律按 id 回查
    const deg = new Map(view.nodes.map(n => [n.id, n.data.deg || 0]));
    const size = new Map(view.nodes.map(n => [n.id, nodeSize(n, view)]));
    const weight = new Map(view.edges.map(e => [e.id, e.data.weight || 1]));
    const many = view.nodes.length > 800;
    // 没有有效分组时（例如 ego 子图），聚合视图退化成辐射，避免几个节点挤成一团
    if (kind === 'combo' && !view.combos.length) kind = 'radial';
    const sparse = view.nodes.length < 30;
    // 子图很小时统一用力导向：辐射/网格在几个节点上会叠在一起
    if (sparse) kind = 'force';
    switch (kind) {
      case 'radial':
        return {
          type: 'radial', unitRadius: sparse ? 200 : 260, linkDistance: sparse ? 200 : 260, preventOverlap: true, strictRadial: false,
          nodeSize: (d) => (size.get(d && d.id) || 24) + 14,
          focusNode: meId(view) || undefined, sortBy: 'data',
        };
      case 'grid':
        return { type: 'grid', width: 900, height: 620, preventOverlap: true, nodeSize: 34, sortBy: 'degree' };
      case 'circular':
        return { type: 'circular', ordering: 'degree', nodeSize: 30 };
      case 'combo':
        return {
          type: 'combo-combined', spacing: 40, padding: 18, comboPadding: 16,
          nodeSize: (d) => (size.get(d && d.id) || 24) + 12,
          layout: { type: 'concentric', preventOverlap: true, nodeSize: 30 },
        };
      case 'force':
      default:
        return many
          ? { type: 'force-atlas2', kr: 24, kg: 1.2, mode: 'normal', preventOverlap: true, nodeSize: 26, maxIteration: 260, workerEnabled: true }
          : {
            type: 'd3-force',
            link: { distance: (e) => (sparse ? 170 : 80) + 40 / Math.log(2 + (weight.get(e && e.id) || 1)), strength: 0.3 },
            collide: { radius: (d) => (size.get(d && d.id) || 20) / 2 + (sparse ? 30 : 14), strength: 0.9 },
            manyBody: { strength: -220 },
            center: { x: 0, y: 0 },
          };
    }
  }
  function meId(view) { const m = view.nodes.find(n => n.data.type === 'me'); return m ? m.id : null; }

  function nodeSize(d, view) {
    const n = d.data || {};
    if (n.type === 'me') return 46;
    const ratio = Math.sqrt((n.msgs || 0) / (view.maxMsgs || 1));
    if (n.type === 'group') return 16 + 26 * ratio;
    if (n.type === 'person') return 9 + 15 * ratio;
    return 14 + 10 * ratio;
  }

  /* ------------------------------ 控制器 ------------------------------ */
  function createController(container, hooks) {
    const G6 = window.G6;
    if (!G6) throw new Error('图谱引擎未加载（web/vendor/g6.min.js）');
    let graph = null, view = null, pal = palette(), state = null, selected = null, gen = 0, dead = false;
    let pending = Promise.resolve();

    const showLabel = (d) => {
      if (!state || state.labels === 'all') return true;
      if (state.labels === 'none') return (d.data || {}).type === 'me';
      return (d.data || {}).type === 'me' || (view && view.keyLabels.has(d.id));
    };
    const nodeStyle = (d) => {
      const n = d.data || {};
      const size = nodeSize(d, view);
      const badges = [];
      if (n.pendingMention) badges.push({ text: '待回', placement: 'right-top', fontSize: 9, fill: '#fff', backgroundFill: pal.destructive, backgroundRadius: 6, padding: [1, 3] });
      if (n.pinned) badges.push({ text: '★', placement: 'left-top', fontSize: 10, fill: pal.brand });
      return {
        size,
        fill: n.type === 'group' ? (pal.cats[n.category || '其他群'] || pal.types.group) : (pal.types[n.type] || pal.muted),
        stroke: pal.surface,
        lineWidth: n.type === 'me' ? 3 : 1.5,
        fillOpacity: n.type === 'person' ? 0.9 : 1,
        halo: n.type === 'me',
        haloStroke: pal.types.me,
        haloLineWidth: 14,
        haloStrokeOpacity: 0.14,
        zIndex: n.type === 'me' ? 30 : n.type === 'group' ? 20 : 10,
        labelText: showLabel(d) ? String(n.label || n.id).slice(0, 14) : '',
        labelFill: pal.fg,
        labelFontSize: n.type === 'me' ? 13 : 11,
        labelFontWeight: n.type === 'me' ? 600 : 400,
        labelPlacement: 'bottom',
        labelOffsetY: 3,
        labelBackground: true,
        labelBackgroundFill: pal.surface,
        labelBackgroundOpacity: 0.86,
        labelBackgroundRadius: 3,
        labelPadding: [1, 3],
        labelMaxWidth: 110,
        labelWordWrap: true,
        labelMaxLines: 1,
        labelTextOverflow: 'ellipsis',
        badges,
      };
    };
    const edgeStyle = (d) => {
      const t = (d.data || {}).type;
      const w = (d.data || {}).weight || 1;
      return {
        stroke: pal.rels[t] || pal.border,
        strokeOpacity: t === '在' || t === '认识' ? 0.45 : 0.7,
        lineWidth: Math.min(3, 0.7 + Math.log(1 + w) * 0.35),
        lineDash: t === '待我回复' ? [5, 4] : undefined,
        endArrow: t === '在' || t === '归属' || t === '对应',
        endArrowSize: 7,
        endArrowFill: pal.rels[t] || pal.border,
        labelText: '',
        labelFontSize: 10,
        labelFill: pal.muted,
        labelBackground: true,
        labelBackgroundFill: pal.surface,
        labelBackgroundOpacity: 0.9,
        labelPadding: [1, 3],
        zIndex: t === '待我回复' ? 12 : 1,
      };
    };

    const baseOptions = () => ({
      container,
      autoResize: true,
      autoFit: 'view',
      animation: { duration: 260 },
      padding: 24,
      zoomRange: [0.15, 4],
      data: { nodes: [], edges: [] },
      node: {
        type: (d) => (d.data.type === 'org' ? 'diamond' : d.data.type === 'project' ? 'rect' : 'circle'),
        style: nodeStyle,
        state: {
          selected: { lineWidth: 3, stroke: pal.fg, halo: true, haloStroke: pal.fg, haloLineWidth: 10, haloStrokeOpacity: 0.16, labelFontWeight: 600, labelText: (d) => String((d.data || {}).label || ''), labelOpacity: 1 },
          active: { lineWidth: 2.5, stroke: pal.fg, labelFontWeight: 600, labelText: (d) => String((d.data || {}).label || ''), labelOpacity: 1 },
          inactive: { fillOpacity: 0.12, strokeOpacity: 0.1, labelOpacity: 0, halo: false },
          match: { lineWidth: 3, stroke: pal.brand, halo: true, haloStroke: pal.brand, haloLineWidth: 12, haloStrokeOpacity: 0.2, labelText: (d) => String((d.data || {}).label || ''), labelOpacity: 1 },
        },
      },
      edge: {
        type: 'line',
        style: edgeStyle,
        state: {
          active: { strokeOpacity: 0.95, lineWidth: 2.2, labelText: (d) => (d.data || {}).type || '' },
          inactive: { strokeOpacity: 0.05, labelOpacity: 0 },
          selected: { strokeOpacity: 1, lineWidth: 2.6, labelText: (d) => (d.data || {}).type || '' },
        },
      },
      combo: {
        type: 'rect',
        style: {
          radius: 12,
          fill: pal.raised,
          fillOpacity: 0.5,
          stroke: pal.border,
          lineDash: [4, 4],
          labelText: (d) => `${(d.data || {}).label || ''} ${(d.data || {}).count || ''}`,
          labelFill: pal.muted,
          labelFontSize: 11,
          labelPlacement: 'top',
          labelOffsetY: -2,
          padding: 12,
        },
      },
      behaviors: [
        { type: 'drag-canvas' },
        { type: 'zoom-canvas', sensitivity: 1.2 },
        { type: 'drag-element', hideEdge: 'none', shadow: true },
        { type: 'hover-activate', degree: 1, state: 'active', inactiveState: 'inactive' },
        { type: 'click-select', degree: 0, state: 'selected', neighborState: 'active', unselectedState: 'inactive', multiple: false },
        { type: 'auto-adapt-label', padding: 2, sortNode: { type: 'degree' } },
        { type: 'optimize-viewport-transform', debounce: 120 },
      ],
      plugins: [
        {
          type: 'tooltip', key: 'tip', trigger: 'hover',
          getContent: (evt, items) => {
            const d = items[0]; if (!d) return '';
            const n = d.data || {};
            if (n.type && TYPE_LABEL[n.type]) return tipNode(n);
            if (n.type && REL_LABEL[n.type]) return `<b>${esc(n.type)}</b><div class="muted">${esc(REL_LABEL[n.type])} · 权重 ${n.weight}</div>`;
            return '';
          },
        },
        {
          type: 'minimap', key: 'mini', size: [168, 112], position: 'bottom-right', delay: 120,
          containerStyle: { border: '1px solid ' + pal.border, borderRadius: '10px', background: pal.raised, overflow: 'hidden' },
          maskStyle: { border: '1px solid ' + pal.brand, background: pal.brand, opacity: 0.12 },
        },
        {
          type: 'contextmenu', key: 'menu', trigger: 'contextmenu',
          getItems: (evt) => {
            const id = evt.target && evt.target.id;
            const d = id && graph.getNodeData(id);
            if (!d) return [];
            const n = d.data || {};
            const items = [{ name: '聚焦邻居', value: 'ego' }];
            if (n.type === 'group') items.push({ name: '展开群成员', value: 'expand' }, { name: '打开会话', value: 'chat' }, { name: '修改关系', value: 'rel' });
            if (n.type === 'person') items.push({ name: '打开会话', value: 'chat' }, { name: '修改关系', value: 'rel' });
            items.push({ name: '复制 ID', value: 'copy' });
            return items;
          },
          onClick: (value, target, current) => {
            const id = current && current.id;
            if (id && hooks.onAction) hooks.onAction(value, id);
          },
        },
      ],
      transforms: ['process-parallel-edges'],
    });

    function esc(s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }
    function tipNode(n) {
      const rows = [];
      if (n.type === 'group') {
        rows.push(`${esc(n.category || '')}${n.org ? ' · ' + esc(n.org) : ''}`);
        rows.push(`${n.members || 0} 人 · ${n.msgs || 0} 条 · 近 7 天 ${n.m7 || 0}`);
        if (n.pendingMention) rows.push(`<span style="color:${pal.destructive}">@我还没回</span>`);
      } else if (n.type === 'person') {
        rows.push(`${esc(n.role || '')} · ${n.msgs || 0} 条 · 同群 ${n.groups || 0}`);
      } else if (n.type === 'me') {
        rows.push('你自己 · 图谱中心');
      } else {
        rows.push(`${TYPE_LABEL[n.type] || ''} · 关联 ${n.deg || 0}`);
      }
      rows.push(`<span class="muted">度 ${n.deg || 0} · 双击展开，右键更多</span>`);
      return `<b>${esc(n.label)}</b><div class="muted">${rows.join('<br>')}</div>`;
    }

    function apply(nextView, nextState) {
      pending = doApply(nextView, nextState).catch(e => { if (!dead) throw e; });
      return pending;
    }

    async function doApply(nextView, nextState) {
      const my = ++gen;
      const alive = () => !dead && graph && my === gen;
      view = nextView; state = nextState;
      pal = palette();
      const first = !graph;
      if (first) {
        graph = new G6.Graph(baseOptions());
        graph.on('node:click', (e) => { selected = e.target.id; if (hooks.onSelect) hooks.onSelect(selected); });
        graph.on('canvas:click', () => { selected = null; clearStates(); if (hooks.onSelect) hooks.onSelect(null); });
        graph.on('node:dblclick', (e) => { if (hooks.onAction) hooks.onAction('expand', e.target.id); });
        graph.on('node:contextmenu', (e) => { if (e.preventDefault) e.preventDefault(); });
      } else {
        graph.setOptions({ node: baseOptions().node, edge: baseOptions().edge, combo: baseOptions().combo });
      }
      graph.setData({ nodes: view.nodes, edges: view.edges, combos: view.combos });
      graph.setOptions({
        layout: layoutOptions(state.layout, view),
      });
      try { await graph.render(); }
      catch (e) { if (dead || !/destroyed/.test(e.message)) throw e; }
      if (!alive()) return view.stats;
      if (view.matches.length) await graph.setElementState(Object.fromEntries(view.matches.map(id => [id, 'match'])));
      if (!alive()) return view.stats;
      if (selected && view.nodes.some(n => n.id === selected)) await graph.setElementState(selected, 'selected');
      else selected = null;
      await clampZoom();
      return view.stats;
    }

    // 节点很少时别让 fitView 把图放到满屏都是巨球
    async function clampZoom(max = 1.5) {
      if (dead || !graph) return;
      if (graph.getZoom() > max) await graph.zoomTo(max);
    }

    function clearStates() {
      if (dead || !graph) return;
      const all = {};
      graph.getNodeData().forEach(n => { all[n.id] = []; });
      graph.getEdgeData().forEach(e => { all[e.id] = []; });
      return graph.setElementState(all);
    }

    return {
      apply,
      get graph() { return graph; },
      get view() { return view; },
      async focus(id) { if (dead || !graph || !id) return; await graph.focusElement(id); if (dead || !graph) return; await graph.setElementState(id, 'selected'); selected = id; },
      async fit() { if (dead || !graph) return; await graph.fitView(undefined, { duration: 240 }); await clampZoom(2); },
      async zoomBy(k) { if (graph) await graph.zoomBy(k, { duration: 160 }); },
      async select(id) { if (dead || !graph) return; await clearStates(); if (dead || !graph) return; if (id) { await graph.setElementState(id, 'selected'); selected = id; } },
      clearStates,
      async search(q) {
        if (dead || !graph) return [];
        await clearStates();
        if (dead || !graph) return [];
        const ids = view.nodes.filter(n => String(n.data.label || '').toLowerCase().includes(String(q || '').toLowerCase())).map(n => n.id);
        if (q && ids.length) await graph.setElementState(Object.fromEntries(ids.map(id => [id, 'match'])));
        return ids;
      },
      async png() { return graph ? await graph.toDataURL({ mode: 'overall', type: 'image/png' }) : ''; },
      resize(w, h) { if (graph) { if (w && h) graph.setSize(w, h); else graph.resize(); } },
      destroy() {
        dead = true; gen++;
        const g = graph; graph = null;
        if (!g) return;
        // 先摘插件（小地图有防抖回调），再等上一次 render 落地才销毁
        try { g.setPlugins([]); } catch (e) { /* 正在渲染 */ }
        pending.catch(() => {}).then(() => new Promise(r => setTimeout(r, 200)))
          .then(() => { try { g.destroy(); } catch (e) { /* 已销毁 */ } });
      },
    };
  }

  window.WXGraph = { createController, buildView, defaultState, palette, TYPE_LABEL, TYPE_COLOR_VAR, REL_COLOR_VAR, REL_LABEL, CAT_ORDER, CAT_COLOR_VAR };
})();