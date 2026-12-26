'use strict';
/*
 * 个人本体（Personal Ontology）构建。
 *
 * 实体：me / person / group / org / project
 * 关系：me-参与-group、person-在-group、group-归属-org、group-对应-project、person-所属-org
 * 全部由本地消息与联系人事实推导，规则显式可覆盖（data/rules.json），不做黑箱猜测。
 */
const fs = require('fs');
const path = require('path');
const paths = require('../wxkey/paths');

const RULES_FILE = path.join(paths.DATA, 'rules.json');

const DEFAULT_RULES = {
  categories: [
    { name: '客户群', patterns: ['客户', '甲方', '对接', '需求', '实施', '上线', '验收', '沟通群', '服务群', '支持群', '项目', '招标', '投标', 'POC', '试点', '联调', '交付', '对接'] },
    { name: '同事群', patterns: ['内部', '公司', '部门', '全体', '团队', '例会', '日报', '周报', '值班', '通知群'] },
    { name: '同业群', patterns: ['同业', '联盟', '协会', '分会', '沙龙', '行业', '俱乐部'] },
    { name: '家人群', patterns: ['家人', '家庭', '的家', '爸', '妈', '媳妇', '老公', '老婆', '宝宝', '娃', '亲', '家族'] },
  ],
  orgSuffix: ['股份有限公司', '有限责任公司', '有限公司', '集团', '银行', '农商行', '信用社', '医院', '大学', '学院', '学校', '证券', '保险', '基金', '科技', '信息', '软件', '网络', '数据', '数字'],
  genericWords: ['项目群', '工作群', '沟通群', '服务群', '支持群', '对接群', '交流群', '通知群', '内部群', '群', '项目', '沟通', '服务', '支持', '对接', '交流', '内部', '测试'],
  projectCodeRe: '[A-Z]{2,4}[-_]?\\d{4,}',
  staleDays: 90,
  minMsgs: 50,
};

function loadRules() {
  const custom = paths.readJson(RULES_FILE, null);
  const rules = Object.assign({}, DEFAULT_RULES, custom || {});
  // 人工新增的分类若填了匹配词，就参与自动判定；没填的只作为人工可选项
  const extra = require('./manage').categoryRules();
  if (extra.length) {
    const byName = new Map(rules.categories.map(c => [c.name, c]));
    for (const c of extra) byName.set(c.name, { name: c.name, patterns: c.patterns });
    rules.categories = [...byName.values()];
  }
  return rules;
}

function classifyGroup(name, rules, official) {
  if (official) return '公众号';
  for (const c of rules.categories) {
    for (const p of c.patterns) {
      if (name.toUpperCase().includes(p.toUpperCase())) return c.name;
    }
  }
  return '其他群';
}

function inferOrg(name, rules) {
  let s = String(name || '');
  for (const w of rules.genericWords) s = s.split(w).join(' ');
  s = s.replace(/[（(].*?[)）]/g, ' ').replace(/[【】\[\]·・|/\\,，.。:：\-—_]+/g, ' ').trim();
  const parts = s.split(/\s+/).filter(Boolean).sort((a, b) => b.length - a.length);
  const hit = parts.find(p => rules.orgSuffix.some(suf => p.includes(suf)));
  if (hit) return hit;
  return parts[0] && parts[0].length >= 2 ? parts[0] : '';
}

function inferProject(name, rules) {
  const re = new RegExp(rules.projectCodeRe, 'i');
  const m = String(name || '').match(re);
  if (m) return m[0].toUpperCase();
  return '';
}

const DAY = 86400;
// 服务号/通知类账号：默认关系判成「服务号」，避免被误算成同事或客户
const SERVICE_RE = /小助手|福利官|客服|服务号|助手|官方|日报|晚报|新闻|新华社|通讯社|电视台|广播|信用卡|通知|快递|外卖|打车|出行|营业厅|积分/;
const FAMILY_RE = /^妈$|^爸$|^老妈$|^老爸$|媳妇|老婆|老公|儿子|女儿|宝贝|闺女|丈母娘|岳父|^家人-/;

function buildOntology(model, opts = {}) {
  const rules = loadRules();
  const chatOv = opts.chatOverrides || {};
  const contactOv = opts.contactOverrides || {};
  const now = Math.floor(Date.now() / 1000);
  const nodes = new Map();
  const edges = new Map();

  const nid = (type, key) => type + ':' + key;
  const putNode = (node) => { nodes.set(node.id, Object.assign(nodes.get(node.id) || {}, node)); };
  const putEdge = (source, target, type, weight) => {
    const id = source + '|' + type + '|' + target;
    const prev = edges.get(id);
    edges.set(id, { id, source, target, type, weight: (prev ? prev.weight : 0) + (weight || 1) });
  };

  const self = model.self;
  putNode({ id: nid('me', self.wxid), type: 'me', key: self.wxid, label: self.name, names: self.names });

  const contactIndex = new Map(model.contacts.map(c => [c.username, c]));
  const groups = model.chats.filter(c => c.isGroup);
  const directs = model.chats.filter(c => !c.isGroup);

  // 群节点 + 分类 + 活跃度
  for (const g of groups) {
    const msgs = model.msgs.get(g.username) || [];
    const inWin = (days) => msgs.filter(m => m.ts > now - days * DAY).length;
    const mine = msgs.filter(m => m.sender === self.wxid);
    const lastAt = msgs.filter(m => m.mention);
    const lastMention = lastAt.length ? lastAt[lastAt.length - 1] : null;
    const repliedAfter = lastMention ? msgs.some(m => m.ts > lastMention.ts && m.sender === self.wxid) : true;
    const ov = chatOv[g.username] || {};
    const autoCategory = classifyGroup(g.name, rules, g.official);
    const category = ov.category || autoCategory;
    const org = ov.org || inferOrg(g.name, rules);
    const project = ov.project || inferProject(g.name, rules);
    const tags = ov.tags || [];
    const status = ov.status || 'active';
    putNode({
      id: nid('group', g.username), type: 'group', key: g.username, label: g.name,
      remark: g.remark, category, autoCategory, org, project, tags, status,
      manualCategory: !!ov.category, note: ov.note || '', pinned: !!ov.pinned,
      members: g.members.length, msgs: msgs.length,
      m7: inWin(7), m30: inWin(30), m90: inWin(90),
      mine90: mine.filter(m => m.ts > now - 90 * DAY).length,
      lastTs: g.lastTs, unread: g.unread,
      lastMentionAt: lastMention ? lastMention.ts : 0,
      lastMentionText: lastMention ? lastMention.text.slice(0, 120) : '',
      pendingMention: !!lastMention && !repliedAfter,
    });
    putEdge(nid('me', self.wxid), nid('group', g.username), '参与', mine.length || 1);
    if (lastMention && !repliedAfter) putEdge(nid('me', self.wxid), nid('group', g.username), '待我回复', 3);
    if (mine.length >= 20) putEdge(nid('me', self.wxid), nid('group', g.username), '我发起', Math.min(10, Math.round(mine.length / 20)));
    if (org) {
      putNode({ id: nid('org', org), type: 'org', key: org, label: org });
      putEdge(nid('group', g.username), nid('org', org), '归属', 1);
    }
    if (project) {
      putNode({ id: nid('project', project), type: 'project', key: project, label: project });
      putEdge(nid('group', g.username), nid('project', project), '对应', 1);
    }
  }

  // 联系人节点（只保留与我有过互动或同群的）
  const personMsgs = new Map();
  for (const [chatUser, msgs] of model.msgs) {
    const g = model.chats.find(c => c.username === chatUser);
    const isGroup = !!g && g.isGroup;
    const counts = new Map();
    for (const m of msgs) {
      if (!m.sender || m.sender === self.wxid) continue;
      counts.set(m.sender, (counts.get(m.sender) || 0) + 1);
    }
    for (const [u, n] of counts) {
      const rec = personMsgs.get(u) || { total: 0, groups: new Set(), directs: 0, last: 0 };
      rec.total += n;
      if (isGroup) rec.groups.add(chatUser); else rec.directs += n;
      rec.last = Math.max(rec.last, msgs[msgs.length - 1]?.ts || 0);
      personMsgs.set(u, rec);
    }
  }

  const mergeTags = (u, ov) => {
    const a = (ov && ov.tags) || [];
    const b = ((chatOv[u] || {}).tags) || [];
    return [...new Set([...a, ...b])];
  };

  for (const [u, rec] of personMsgs) {
    const c = contactIndex.get(u) || {};
    const ov = contactOv[u] || {};
    const chatOvU = chatOv[u] || {};
    const label = c.remark || c.nick || u;
    const role = ov.relation || (FAMILY_RE.test(label) ? '家人'
      : SERVICE_RE.test(label) ? '服务号'
      : rec.directs > 0 ? (rec.groups.size > 1 ? '同事' : '客户')
      : rec.groups.size >= 1 ? '群友' : '其他');
    putNode({
      id: nid('person', u), type: 'person', key: u, label,
      nick: c.nick || '', alias: c.alias || '', role,
      msgs: rec.total, groups: rec.groups.size, directMsgs: rec.directs, lastTs: rec.last,
      tags: mergeTags(u, ov), org: ov.org || chatOvU.org || '', note: ov.note || chatOvU.note || '',
      pinned: !!(ov.pinned || chatOvU.pinned), manualRelation: !!ov.relation,
    });
    putEdge(nid('me', self.wxid), nid('person', u), '认识', rec.total);
    for (const g of rec.groups) {
      if (!nodes.has(nid('group', g))) continue;
      putEdge(nid('person', u), nid('group', g), '在', 1);
    }
  }

  // 直聊会话也进本体（作为 person 的属性）
  for (const d of directs) {
    const msgs = model.msgs.get(d.username) || [];
    if (!msgs.length) continue;
    if (!nodes.has(nid('person', d.username))) {
      const ovd = contactOv[d.username] || {};
      const ovc = chatOv[d.username] || {};
      const baseRole = ovd.relation || (FAMILY_RE.test(d.name) ? '家人'
        : (d.official || SERVICE_RE.test(d.name)) ? '服务号' : '客户');
      putNode({
        id: nid('person', d.username), type: 'person', key: d.username,
        label: d.name, role: baseRole, msgs: msgs.length, groups: 0,
        directMsgs: msgs.length, lastTs: d.lastTs,
        tags: mergeTags(d.username, ovd), org: ovd.org || ovc.org || '',
        note: ovd.note || ovc.note || '', pinned: !!(ovd.pinned || ovc.pinned),
        manualRelation: !!ovd.relation,
      });
      putEdge(nid('me', self.wxid), nid('person', d.username), '认识', msgs.length);
    }
  }

  const all = { nodes: [...nodes.values()], edges: [...edges.values()] };
  const graph = prune(all, rules, now);
  return {
    version: 1,
    builtAt: new Date().toISOString(),
    rules,
    self,
    ontology: all,
    graph,
    stats: {
      nodes: all.nodes.length,
      edges: all.edges.length,
      groups: all.nodes.filter(n => n.type === 'group').length,
      persons: all.nodes.filter(n => n.type === 'person').length,
      orgs: all.nodes.filter(n => n.type === 'org').length,
      projects: all.nodes.filter(n => n.type === 'project').length,
      graphNodes: graph.nodes.length,
      graphEdges: graph.edges.length,
      pendingMentions: all.nodes.filter(n => n.type === 'group' && n.pendingMention).length,
    },
  };
}

/** 可视化裁剪：群只留项目/客户/同事/同业且（90 天活跃 或 历史>50），联系人只留同事/客户 */
function prune(all, rules, now) {
  const keepCats = new Set(['客户群', '同事群', '同业群', '项目群']);
  const nodes = new Map(all.nodes.map(n => [n.id, n]));
  const graphNodes = new Set();
  for (const n of all.nodes) {
    if (n.type === 'me') { graphNodes.add(n.id); continue; }
    if (n.type === 'group') {
      const active = (n.m90 || 0) > 0 || (n.msgs || 0) > rules.minMsgs;
      if (n.category === '公众号') continue;
      if (active && (keepCats.has(n.category) || n.pendingMention)) graphNodes.add(n.id);
      continue;
    }
    if (n.type === 'person') continue;   // 联系人下面按互动量再筛，见 personIds
    if (n.type === 'org' || n.type === 'project') graphNodes.add(n.id);
  }
  // 联系人只看有实质互动的：单聊过或群里发过足够多的消息，按互动量取前 300
  const personScore = (n) => (n.directMsgs || 0) * 3 + (n.msgs || 0);
  const personIds = all.nodes
    .filter(n => n.type === 'person' && (n.role === '同事' || n.role === '客户'))
    .filter(n => (n.directMsgs || 0) > 0 || (n.msgs || 0) >= 30)
    .sort((a, b) => personScore(b) - personScore(a))
    .slice(0, 300)
    .map(n => n.id);
  for (const id of personIds) graphNodes.add(id);

  let edges = all.edges.filter(e => graphNodes.has(e.source) && graphNodes.has(e.target));
  // org/project 节点若无边则丢弃
  const used = new Set();
  edges.forEach(e => { used.add(e.source); used.add(e.target); });
  for (const id of [...graphNodes]) {
    const n = nodes.get(id);
    if ((n.type === 'org' || n.type === 'project') && !used.has(id)) graphNodes.delete(id);
  }
  edges = edges.filter(e => graphNodes.has(e.source) && graphNodes.has(e.target)).slice(0, 4000);
  return { nodes: [...graphNodes].map(id => nodes.get(id)), edges };
}

module.exports = { buildOntology, loadRules, classifyGroup, inferOrg, inferProject, DEFAULT_RULES };
