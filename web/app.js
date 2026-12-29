'use strict';
/* 个人数据台 · 前端（Multica 设计体系，接真实本地接口） */

const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
const root = $('#root');
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const DAY = 86400;
const WEEK = '日一二三四五六';

/* 桌面壳的 WKWebView 不处理 _blank 新窗口（点「桌面」等链接无反应）：
   桌面环境统一交系统默认浏览器；普通浏览器保持原生行为。 */
document.addEventListener('click', (e) => {
  const a = e.target.closest && e.target.closest('a[target="_blank"]');
  if (!a || !window.__TAURI__ || !window.__TAURI__.core) return;
  e.preventDefault();
  window.__TAURI__.core.invoke('open_external', { url: a.href })
    .catch(() => window.open(a.href, '_blank', 'noopener'));
}, true);

function fmtTime(ts, withDate) {
  if (!ts) return '';
  const d = new Date(ts * 1000), now = new Date();
  if (d.toDateString() === now.toDateString() && withDate !== true) return pad(d.getHours()) + ':' + pad(d.getMinutes());
  const y = d.getFullYear() === now.getFullYear() ? '' : d.getFullYear() + '-';
  return y + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}
function rel(ts) {
  if (!ts) return '—';
  const diff = Math.floor(Date.now() / 1000) - ts;
  if (diff < 0) {
    const left = -diff;
    if (left < 3600) return '还有 ' + Math.max(1, Math.floor(left / 60)) + ' 分钟';
    if (left < DAY) return '还有 ' + Math.floor(left / 3600) + ' 小时';
    return '还有 ' + Math.floor(left / DAY) + ' 天';
  }
  if (diff < 3600) return Math.max(1, Math.floor(diff / 60)) + ' 分钟前';
  if (diff < DAY) return Math.floor(diff / 3600) + ' 小时前';
  if (diff < 30 * DAY) return Math.floor(diff / DAY) + ' 天前';
  return fmtTime(ts, true);
}
function dayKey(ts) { const d = new Date(ts * 1000); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
function dayLabel(ts) {
  const d = new Date(ts * 1000), now = new Date();
  const same = (a, b) => a.toDateString() === b.toDateString();
  if (same(d, now)) return '今天';
  if (same(d, new Date(now.getTime() - DAY * 1000))) return '昨天';
  const y = d.getFullYear() === now.getFullYear() ? '' : d.getFullYear() + '-';
  return y + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' 周' + WEEK[d.getDay()];
}
function highlight(text, q) {
  const t = String(text || '');
  if (!q) return esc(t);
  const i = t.toLowerCase().indexOf(String(q).toLowerCase());
  if (i < 0) return esc(t);
  return esc(t.slice(0, i)) + '<mark class="hl">' + esc(t.slice(i, i + q.length)) + '</mark>' + esc(t.slice(i + q.length));
}
/* 微信经典表情 token → Unicode 字形。渲染后处理：搜索/高亮仍作用于原始 token，
   命中高亮时 token 被 <mark> 拆开则保持字面（不破坏 mark 结构）。 */
const WX_EMOJI = {
  '微笑': '😊', '撇嘴': '😕', '色': '😍', '发呆': '😳', '得意': '😏', '流泪': '😢', '害羞': '😊', '闭嘴': '🤐',
  '睡': '😴', '大哭': '😭', '尴尬': '😅', '发怒': '😡', '调皮': '😜', '呲牙': '😁', '惊讶': '😲', '难过': '😞',
  '酷': '😎', '冷汗': '😓', '抓狂': '😫', '吐': '🤮', '偷笑': '🤭', '可爱': '😊', '白眼': '🙄', '傲慢': '😤',
  '饥饿': '🤤', '困': '😪', '惊恐': '😱', '流汗': '😓', '憨笑': '😄', '大兵': '🫡', '奋斗': '💪', '咒骂': '🤬',
  '疑问': '❓', '嘘': '🤫', '晕': '😵', '折磨': '😖', '衰': '😞', '骷髅': '💀', '敲打': '🔨', '再见': '👋',
  '擦汗': '😅', '抠鼻': '🤏', '鼓掌': '👏', '糗大了': '😳', '坏笑': '😏', '左哼哼': '😤', '右哼哼': '😤', '哈欠': '🥱',
  '鄙视': '😒', '委屈': '🥺', '快哭了': '😢', '阴险': '😈', '亲亲': '😘', '吓': '😨', '可怜': '🥺', '菜刀': '🔪',
  '西瓜': '🍉', '啤酒': '🍺', '篮球': '🏀', '乒乓': '🏓', '咖啡': '☕', '饭': '🍚', '猪头': '🐷', '玫瑰': '🌹',
  '凋谢': '🥀', '示爱': '💗', '爱心': '❤️', '心碎': '💔', '蛋糕': '🎂', '闪电': '⚡', '炸弹': '💣', '刀': '🔪',
  '足球': '⚽', '瓢虫': '🐞', '便便': '💩', '月亮': '🌙', '太阳': '🌞', '礼物': '🎁', '拥抱': '🤗', '强': '👍',
  '弱': '👎', '握手': '🤝', '胜利': '✌️', '抱拳': '🙏', '勾引': '👆', '拳头': '✊', '差劲': '👎', '爱你': '💗',
  'NO': '🙅', 'OK': '👌', '爱情': '💑', '飞吻': '😘', '跳跳': '🤸', '发抖': '🥶', '怄火': '😤', '转圈': '🌀',
  '磕头': '🙇', '回头': '🔙', '跳绳': '🪢', '挥手': '👋', '激动': '🤩', '街舞': '🕺', '献吻': '😘', '左太极': '☯️',
  '右太极': '☯️', '嘿哈': '😆', '捂脸': '🤦', '奸笑': '😏', '机智': '🤓', '皱眉': '😟', '耶': '✌️', '吃瓜': '🍉',
  '加油': '💪', '汗': '😅', '天啊': '😱', 'Emm': '😑', '社会社会': '🤙', '旺柴': '🐶', '好的': '👌', '打脸': '👋',
  '哇': '😮', '翻白眼': '🙄', '666': '👍', '让我看看': '👀', '叹气': '😮‍💨', '苦涩': '😖', '裂开': '💔', '嘴唇': '💋',
  '破涕为笑': '😂', '笑脸': '😄', '流泪': '😢', '得意': '😏', '呲牙': '😁', '微笑': '😊', '拳头': '✊', '胜利': '✌️',
  '抱拳': '🙏', '强': '👍', '握手': '🤝', 'OK': '👌', '爱心': '❤️', '心碎': '💔', '玫瑰': '🌹', '凋谢': '🥀',
  '蛋糕': '🎂', '礼物': '🎁', '太阳': '🌞', '月亮': '🌙', '闪电': '⚡', '炸弹': '💣', '足球': '⚽', '咖啡': '☕',
  '饭': '🍚', '猪头': '🐷', '西瓜': '🍉', '啤酒': '🍺', '便便': '💩', '骷髅': '💀', '外星人': '👽', '机器人': '🤖',
  '猫': '🐱', '狗': '🐶', '老鼠': '🐭', '兔子': '🐰', '老虎': '🐯', '龙': '🐲', '蛇': '🐍', '马': '🐴', '羊': '🐑',
  '猴': '🐵', '鸡': '🐔', '企鹅': '🐧', '鸟': '🐦', '青蛙': '🐸', '乌龟': '🐢', '鱼': '🐟', '虾': '🦐', '蟹': '🦀',
  '章鱼': '🐙', '蜗牛': '🐌', '毛虫': '🐛', '蚂蚁': '🐜', '蜜蜂': '🐝', '瓢虫': '🐞', '蜘蛛': '🕷️', '恐龙': '🦕',
  '鲸鱼': '🐳', '海豚': '🐬', '熊猫': '🐼', '考拉': '🐨', '骆驼': '🐫', '长颈鹿': '🦒', '大象': '🐘', '犀牛': '🦏',
  '河马': '🦛', '牛': '🐮', '斑马': '🦓', '鹿': '🦌', '绵羊': '🐏', '山羊': '🐐', '猪': '🐖', '野猪': '🐗',
  '狼': '🐺', '狐狸': '🦊', '浣熊': '🦝', '狮子': '🦁', '豹': '🐆', '独角兽': '🦄', '蝙蝠': '🦇', '熊': '🐻',
  '刺猬': '🦔', '松鼠': '🐿️', '火鸡': '🦃', '孔雀': '🦚', '鹦鹉': '🦜', '天鹅': '🦢', '鸽子': '🕊️', '鹰': '🦅',
  '鸭子': '🦆', '猫头鹰': '🦉', '海豹': '🦭', '鲨鱼': '🦈', '河豚': '🐡', '热带鱼': '🐠', '蝴蝶': '🦋', '细菌': '🦠',
  '花': '🌸', '樱花': '🌸', '郁金香': '🌷', '向日葵': '🌻', '芙蓉': '🌺', '莲花': '🪷', '蘑菇': '🍄', '栗子': '🌰',
  '面包': '🍞', '面条': '🍜', '米饭': '🍚', '咖喱': '🍛', '寿司': '🍣', '便当': '🍱', '饺子': '🥟', '煎蛋': '🍳',
  '火锅': '🍲', '沙拉': '🥗', '爆米花': '🍿', '冰淇淋': '🍨', '刨冰': '🍧', '派': '🥧', '巧克力': '🍫', '糖果': '🍬',
  '棒棒糖': '🍭', '布丁': '🍮', '蜂蜜': '🍯', '奶瓶': '🍼', '牛奶': '🥛', '茶': '🍵', '清酒': '🍶', '香槟': '🍾',
  '葡萄酒': '🍷', '鸡尾酒': '🍸', '热带饮料': '🍹', '干杯': '🍻', '碰杯': '🥂', '威士忌': '🥃', '苏打': '🥤',
  '珍珠奶茶': '🧋', '果汁': '🧃', '冰块': '🧊', '筷子': '🥢', '餐具': '🍽️', '刀叉': '🍴', '勺子': '🥄',
  '圣诞树': '🎄', '火花': '🎇', '烟火': '🎆', '气球': '🎈', '派对': '🎉', '彩带': '🎊', '七夕': '🎋', '门松': '🎍',
  '人偶': '🎎', '鲤鱼旗': '🎏', '风铃': '🎐', '月见': '🎑', '红包': '🧧', '丝带': '🎀', '入场券': '🎟️', '门票': '🎫',
  '军功章': '🎖️', '奖杯': '🏆', '奖牌': '🏅', '金牌': '🥇', '银牌': '🥈', '铜牌': '🥉', '棒球': '⚾', '垒球': '🥎',
  '排球': '🏐', '橄榄球': '🏈', '网球': '🎾', '飞盘': '🥏', '保龄球': '🎳', '板球': '🏏', '曲棍球': '🏑', '冰球': '🏒',
  '羽毛球': '🏸', '拳击': '🥊', '道服': '🥋', '球门': '🥅', '高尔夫': '⛳', '滑冰': '⛸️', '钓鱼': '🎣', '潜水': '🤿',
  '跑步衫': '🎽', '滑雪': '🎿', '雪橇': '🛷', '冰壶': '🥌', '靶心': '🎯', '悠悠球': '🪀', '风筝': '🪁', '水枪': '🔫',
  '台球': '🎱', '水晶球': '🔮', '魔棒': '🪄', '游戏手柄': '🎮', '摇杆': '🕹️', '老虎机': '🎰', '骰子': '🎲', '拼图': '🧩',
  '泰迪熊': '🧸', '皮纳塔': '🪅', '套娃': '🪆', '黑桃': '♠️', '红心': '♥️', '方块': '♦️', '梅花': '♣️', '象棋': '♟️',
  '小丑牌': '🃏', '麻将': '🀄', '花牌': '🎴', '面具': '🎭', '画框': '🖼️', '调色板': '🎨', '线': '🧵', '针': '🪡',
  '毛线': '🧶', '结': '🪢', '眼镜': '👓', '墨镜': '🕶️', '护目镜': '🥽', '白大褂': '🥼', '救生衣': '🦺', '领带': '👔',
  'T恤': '👕', '牛仔': '👖', '围巾': '🧣', '手套': '🧤', '外套': '🧥', '袜子': '🧦', '连衣裙': '👗', '和服': '👘',
  '纱丽': '🥻', '泳衣': '🩱', '内裤': '🩲', '短裤': '🩳', '比基尼': '👙', '女装': '👚', '钱包': '👛', '手提包': '👜',
  '购物袋': '🛍️', '书包': '🎒', '凉鞋': '🩴', '皮鞋': '👞', '运动鞋': '👟', '登山鞋': '🥾', '平底鞋': '🥿',
  '高跟鞋': '👠', '女凉鞋': '👡', '芭蕾舞鞋': '🩰', '女靴': '👢', '皇冠': '👑', '女帽': '👒', '礼帽': '🎩',
  '毕业帽': '🎓', '棒球帽': '🧢', '军盔': '🪖', '救援盔': '⛑️', '念珠': '📿', '口红': '💄', '戒指': '💍', '宝石': '💎',
  '静音': '🔇', '低音': '🔈', '中音': '🔉', '高音': '🔊', '喇叭': '📢', '扩音': '📣', '铃': '🔔', '静音铃': '🔕',
  '乐谱': '🎼', '音符': '🎵', '多音符': '🎶', '麦克风': '🎙️', '滑块': '🎚️', '旋钮': '🎛️', '话筒': '🎤', '耳机': '🎧',
  '收音机': '📻', '萨克斯': '🎷', '吉他': '🎸', '键盘': '🎹', '小号': '🎺', '小提琴': '🎻', '班卓': '🪕', '鼓': '🥁',
  '长鼓': '🪘', '手机': '📱', '来电': '📲', '电话': '☎️', '听筒': '📞', '传呼': '📟', '传真': '📠', '电池': '🔋',
  '低电': '🪫', '插头': '🔌', '电脑': '💻', '桌面': '🖥️', '打印机': '🖨️', '键盘⌨': '⌨️', '鼠标': '🖱️',
  '轨迹球': '🖲️', '磁盘': '💽', '软盘': '💾', '光盘': '💿', 'DVD': '📀', '算盘': '🧮', '摄像机': '🎥', '胶片': '🎞️',
  '放映': '📽️', '场记': '🎬', '电视': '📺', '相机': '📷', '闪光': '📸', '录像': '📹', '磁带': '📼', '放大镜': '🔍',
  '右放大': '🔎', '蜡烛': '🕯️', '灯泡': '💡', '手电': '🔦', '灯笼': '🏮', '油灯': '🪔', '笔记本': '📔', '闭合书': '📕',
  '打开书': '📖', '绿书': '📗', '蓝书': '📘', '橙书': '📙', '书': '📚', '账本': '📒', '页': '📃', '卷轴': '📜',
  '报纸': '📰', '卷报': '🗞️', '标签页': '📑', '书签': '🔖', '标签': '🏷️', '钱袋': '💰', '硬币': '🪙', '日元': '💴',
  '美元': '💵', '欧元': '💶', '英镑': '💷', '长翅膀钱': '💸', '信用卡': '💳', '收据': '🧾', '图表': '💹', '信封': '✉️',
  '邮件': '📧', '来信': '📨', '发件': '📤', '收件': '📥', '包裹': '📦', '闭信箱': '📫', '开信箱': '📪', '邮筒': '📮',
  '投票': '🗳️', '铅笔': '✏️', '钢笔': '🖋️', '笔': '🖊️', '画笔': '🖌️', '蜡笔': '🖍️', '备忘录': '📝', '公文包': '💼',
  '文件夹': '📁', '开文件夹': '📂', '卡片索引': '🗂️', '日历': '📅', '撕历': '📆', '卡片盒': '🗃️', '文件柜': '🗄️',
  '垃圾桶': '🗑️', '锁': '🔒', '开锁': '🔓', '带笔锁': '🔏', '带钥匙锁': '🔐', '钥匙': '🔑', '老钥匙': '🗝️',
  '锤子': '🔨', '斧头': '🪓', '镐': '⛏️', '锤镐': '⚒️', '锤扳': '🛠️', '匕首': '🗡️', '交叉剑': '⚔️', '回旋镖': '🪃',
  '弓箭': '🏹', '盾牌': '🛡️', '木工锯': '🪚', '扳手': '🔧', '螺丝刀': '🪛', '螺母': '🔩', '齿轮': '⚙️', '夹': '🗜️',
  '天平': '⚖️', '白杖': '🦯', '链接': '🔗', '链条': '⛓️', '钩': '🪝', '工具箱': '🧰', '磁铁': '🧲', '梯子': '🪜',
  '蒸馏': '⚗️', '试管': '🧪', '培养皿': '🧫', 'DNA': '🧬', '显微镜': '🔬', '望远镜': '🔭', '卫星天线': '📡',
  '注射器': '💉', '血滴': '🩸', '药丸': '💊', '创可贴': '🩹', '听诊器': '🩺', '门': '🚪', '电梯': '🛗', '镜子': '🪞',
  '窗户': '🪟', '床': '🛏️', '沙发': '🛋️', '椅子': '🪑', '马桶': '🚽', '柱塞': '🪠', '淋浴': '🚿', '浴缸': '🛁',
  '捕鼠器': '🪤', '剃刀': '🪒', '乳液': '🧴', '别针': '🧷', '扫帚': '🧹', '篮子': '🧺', '纸卷': '🧻', '桶': '🪣',
  '肥皂': '🧼', '泡泡': '🫧', '牙刷': '🪥', '海绵': '🧽', '灭火器': '🧯', '购物车': '🛒', '烟': '🚬', '棺材': '⚰️',
  '骨灰盒': '⚱️', '墓碑': '🪦', '摩艾': '🗿', '标语牌': '🪧', '身份证': '🪪', 'ATM': '🏧', '垃圾入桶': '🚮',
  '饮用水': '🚰', '轮椅': '♿', '男厕': '🚹', '女厕': '🚺', '厕所': '🚻', '婴儿': '🚼', 'WC': '🚾', '护照': '🛂',
  '海关': '🛃', '行李提取': '🛄', '行李寄存': '🛅', '警告': '⚠️', '学童过路': '🚸', '禁止': '⛔', '禁止进入': '🚫',
  '禁止自行车': '🚳', '禁止吸烟': '🚭', '禁止乱扔': '🚯', '禁止行人': '🚷', '手机关': '📵', '未成年': '🔞',
  '放射性': '☢️', '生物危害': '☣️', '上箭头': '⬆️', '右上': '↗️', '右': '➡️', '右下': '↘️', '下': '⬇️',
  '左下': '↙️', '左': '⬅️', '左上': '↖️', '上下': '↕️', '左右': '↔️', '左弯': '↩️', '右弯': '↪️',
  '顺时针': '🔃', '逆时针': '🔄', '返回': '🔙', 'END': '🔚', 'ON': '🔛', 'SOON': '🔜', 'TOP': '🔝',
  '礼拜': '🛐', '原子': '⚛️', 'Om': '🕉️', '大卫之星': '✡️', '法轮': '☸️', '阴阳': '☯️', '拉丁十字': '✝️',
  '东正十字': '☦️', '星月': '☪️', '和平': '☮️', '灯台': '🕎', '六芒星': '🔯', '白羊座': '♈', '金牛': '♉',
  '双子': '♊', '巨蟹': '♋', '狮子': '♌', '处女': '♍', '天秤': '♎', '天蝎': '♏', '射手': '♐', '摩羯': '♑',
  '水瓶': '♒', '双鱼': '♓', '蛇夫': '⛎', '随机': '🔀', '循环': '🔁', '单曲': '🔂', '播放': '▶️', '快进': '⏩',
  '下一首': '⏭️', '播放暂停': '⏯️', '倒退': '◀️', '快退': '⏪', '上一首': '⏮️', '上三角': '🔼', '快上': '⏫',
  '下三角': '🔽', '快下': '⏬', '暂停': '⏸️', '停止': '⏹️', '录音': '⏺️', '弹出': '⏏️', '影院': '🎦', '暗': '🔅',
  '亮': '🔆', '信号': '📶', '振动': '📳', '关机': '📴', '乘': '✖️', '加': '➕', '减': '➖', '除': '➗', '等号': '🟰',
  '问号': '❓', '白问': '❔', '白叹': '❕', '叹': '❗', '波浪': '〰️', '兑换': '💱', '美元符': '💲', '医疗': '⚕️',
  '回收': '♻️', ' Fleur': '⚜️', '三叉戟': '🔱', '姓名牌': '📛', '新手': '🔰', '圆': '⭕', '勾': '✅', '框勾': '☑️',
  '勾✔': '✔️', '叉': '❌', '框叉': '❎', '卷曲': '➰', '双卷': '➿', '波纹': '〽️', '八角': '✳️', '八辐': '✴️',
  '火花❇': '❇️', '版权': '©️', '注册': '®️', '商标': '™️', '红圆': '🔴', '橙圆': '🟠', '黄圆': '🟡', '绿圆': '🟢',
  '蓝圆': '🔵', '紫圆': '🟣', '棕圆': '🟤', '黑圆': '⚫', '白圆': '⚪', '红方': '🟥', '橙方': '🟧', '黄方': '🟨',
  '绿方': '🟩', '蓝方': '🟦', '紫方': '🟪', '棕方': '🟫', '黑方': '⬛', '白方': '⬜', '中黑': '◼️', '中白': '◻️',
  '黑中': '◾', '白中': '◽', '小黑': '▪️', '小白': '▫️', '大橙': '🔶', '大蓝': '🔷', '小橙': '🔸', '小蓝': '🔹',
  '红三角': '🔺', '倒红': '🔻', '钻石': '💠', '单选': '🔘', '白方框': '🔳', '黑方框': '🔲',
};
function emojiHtml(html) {
  return String(html).replace(/\[([^\[\]<>]{1,10})\]/g, (m, tok) => {
    const g = WX_EMOJI[tok];
    return g ? `<span class="wxemoji" title="${m}">${g}</span>` : m;
  });
}
function msgText(text, q) { return linkify(emojiHtml(highlight(text, q))); }
/* 消息里的网页地址可点击：桌面壳经 open_external 交系统浏览器，普通浏览器原生新窗。
   尾部中文标点不进链接。 */
function linkify(html) {
  return String(html).replace(/https?:\/\/[^\s<>"']+/g, (u) => {
    const clean = u.replace(/[。，；！？、）)\]】]+$/, '');
    const tail = u.slice(clean.length);
    return `<a class="msglink" href="${clean}" target="_blank" rel="noopener noreferrer">${clean}</a>${tail}`;
  });
}
/** 品牌标记：对话气泡 + 关系节点，与桌面图标同一套几何 */
function markSvg(px) {
  const s = px || 18;
  return `<svg width="${s}" height="${s}" viewBox="0 0 64 64" aria-hidden="true" style="display:block">
    <path d="M18 42 L18 53 L30 43 Z" fill="currentColor"/>
    <rect x="10" y="13" width="44" height="32" rx="11" fill="currentColor"/>
    <path d="M32 31 L22 26 M32 31 L43 25" style="stroke:var(--primary)" stroke-width="2.6" stroke-linecap="round" fill="none"/>
    <circle cx="22" cy="26" r="3.6" style="fill:var(--primary)"/><circle cx="43" cy="25" r="3.6" style="fill:var(--primary)"/>
    <circle cx="32" cy="31" r="5.6" style="fill:var(--brand)"/></svg>`;
}

function avatar(u, name, size, round) {
  const n = encodeURIComponent(name || '');
  return `<img class="avatar avatar-${size || 28}${round ? ' avatar-round' : ''}" src="/api/avatar?u=${encodeURIComponent(u || '')}&n=${n}" alt="" loading="lazy">`;
}
function stars(n) {
  return '★'.repeat(n || 0) + '<span class="faint">' + '☆'.repeat(3 - (n || 0)) + '</span>';
}
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2200);
}
function toCsv(rows) {
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]);
  const q = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  return '\uFEFF' + [cols.join(','), ...rows.map(r => cols.map(c => q(r[c])).join(','))].join('\n');
}
function download(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  a.download = name; a.click(); URL.revokeObjectURL(a.href);
}

const S = {
  route: 'loading', tab: 'overview', chat: null, snap: null, detail: null,
  dark: localStorage.getItem('wx.theme') === 'dark',
  cfg: null, auth: null, newToken: null,
  chatQuery: '', chatCat: '', chatType: '', chatTag: '', chatStatus: '', chatChannel: '', msgQuery: '',
  sel: new Set(),
  ctQuery: '', ctRel: '', ctTag: '', ctSort: 'msgs', ctOrder: 'desc', ctOffset: 0, ctSel: new Set(),
  repConf: '', repStatus: '',
  step: 0, job: null, doctor: null, settingsSection: 'service',
  graphView: 'graph', relKind: 'group', relQuery: '',
  sesAll: false, taxTab: 'cat', taxonomy: null, psGroup: null, platform: '', caps: {},
  g: null, gctl: null, onto: null, ontoStats: null, gFullHome: null, gLegendOff: localStorage.getItem('wx.gLegendOff') === '1',
  panelOff: localStorage.getItem('wx.panelOff') === '1',
  asideOff: localStorage.getItem('wx.asideOff') === '1',
  needStatus: 'pending', needCat: '',
};

async function api(path, opts) {
  const r = await fetch(path, Object.assign({ headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin' }, opts || {}));
  if (r.status === 401) { S.route = 'login'; render(); throw new Error('需要登录'); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || (path + ' ' + r.status));
  return data;
}

/* ------------------------------ 下拉与搜索组件 ------------------------------ */
function ddHtml(id, items, value, opts) {
  const o = opts || {};
  const cur = items.find(i => String(i.v) === String(value)) || items[0] || { label: '' };
  return `<div class="dd ${o.sm ? 'dd-sm' : ''}" id="${id}" data-value="${esc(value == null ? '' : value)}" style="${o.style || ''}">
    <button type="button" class="dd-btn" aria-haspopup="listbox" aria-expanded="false">
      <span class="dd-label">${esc(cur.label)}</span>${icon('ChevronDown', 14)}
    </button>
    <div class="dd-menu" role="listbox" hidden>
      ${items.map(i => `<button type="button" class="dd-opt" role="option" data-v="${esc(i.v)}" aria-selected="${String(i.v) === String(value)}">
        ${icon('Check', 14)}<span>${esc(i.label)}</span><span class="sp"></span>${i.n != null ? `<span class="n">${i.n}</span>` : ''}</button>`).join('')}
    </div></div>`;
}
/** 程序化设置下拉当前值（不触发 onChange） */
function setDd(id, value) {
  const box = document.getElementById(id);
  if (!box) return;
  const opt = [...box.querySelectorAll('.dd-opt')].find(o => o.dataset.v === String(value));
  if (!opt) return;
  box.dataset.value = String(value);
  box.querySelector('.dd-label').textContent = opt.querySelector('span').textContent;
  box.querySelectorAll('.dd-opt').forEach(x => x.setAttribute('aria-selected', String(x === opt)));
}

function bindDd(id, onChange) {
  const box = document.getElementById(id);
  if (!box) return;
  const btn = box.querySelector('.dd-btn'), menu = box.querySelector('.dd-menu');
  btn.onclick = (e) => {
    e.stopPropagation();
    const willOpen = menu.hidden;
    closeAllDd();
    if (willOpen) {
      menu.hidden = false;
      btn.setAttribute('aria-expanded', 'true');
      const r = btn.getBoundingClientRect();
      menu.classList.toggle('up', window.innerHeight - r.bottom < 300);
    }
  };
  btn.onkeydown = (e) => {
    if (e.key === 'Escape' && !menu.hidden) { e.stopPropagation(); closeAllDd(); btn.focus(); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    if (menu.hidden) btn.click();
    const opts = [...menu.querySelectorAll('.dd-opt')];
    if (!opts.length) return;
    if (e.key === 'ArrowDown') opts[0].focus(); else opts[opts.length - 1].focus();
  };
  menu.onkeydown = (e) => {
    const opts = [...menu.querySelectorAll('.dd-opt')];
    const i = opts.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeAllDd(); btn.focus(); }
    else if (e.key === 'ArrowDown' && opts[i + 1]) { e.preventDefault(); opts[i + 1].focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); i > 0 ? opts[i - 1].focus() : btn.focus(); }
    else if (e.key === 'Home' && opts[0]) { e.preventDefault(); opts[0].focus(); }
    else if (e.key === 'End' && opts.length) { e.preventDefault(); opts[opts.length - 1].focus(); }
  };
  menu.querySelectorAll('.dd-opt').forEach(opt => opt.onclick = () => {
    const v = opt.dataset.v;
    box.dataset.value = v;
    box.querySelector('.dd-label').textContent = opt.querySelector('span').textContent;
    menu.querySelectorAll('.dd-opt').forEach(x => x.setAttribute('aria-selected', String(x === opt)));
    closeAllDd();
    onChange(v);
  });
}
function closeAllDd() {
  $$('.dd-menu').forEach(m => m.hidden = true);
  $$('.dd-btn').forEach(b => b.setAttribute('aria-expanded', 'false'));
}
document.addEventListener('click', closeAllDd);

function searchHtml(id, value, placeholder, opts) {
  const o = opts || {};
  return `<div class="search ${o.sm ? 'search-sm' : ''}" style="${o.style || ''}">
    <span class="search-ic">${icon('Search', 14)}</span>
    <input id="${id}" type="text" value="${esc(value || '')}" placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}" autocomplete="off">
    <button class="search-x" ${value ? '' : 'hidden'} aria-label="清除">${icon('X', 12)}</button>
  </div>`;
}
function bindSearch(id, onInput, delay) {
  const el = document.getElementById(id);
  if (!el) return;
  const wrap = el.closest('.search'), x = wrap.querySelector('.search-x');
  let t = null;
  el.oninput = () => { x.hidden = !el.value; clearTimeout(t); t = setTimeout(() => onInput(el.value), delay == null ? 220 : delay); };
  el.onkeydown = (e) => { if (e.key === 'Escape') { el.value = ''; x.hidden = true; onInput(''); } };
  x.onclick = () => { el.value = ''; x.hidden = true; el.focus(); onInput(''); };
}

/* ------------------------------ 侧栏分组收起 ------------------------------ */
const collapsed = new Set(JSON.parse(localStorage.getItem('wx.collapsed') || '[]'));
function paintGroups(scope) {
  $$('.navgroup', scope || root).forEach(h => {
    if (h.dataset.bound) return;
    h.dataset.bound = '1';
    const key = h.textContent.trim();
    const items = [];
    let n = h.nextElementSibling;
    while (n && !n.classList.contains('navgroup')) { items.push(n); n = n.nextElementSibling; }
    h.style.cursor = 'pointer';
    h.style.display = 'flex';
    h.style.alignItems = 'center';
    h.insertAdjacentHTML('beforeend', '<span style="flex:1"></span>' + icon('ChevronDown', 12));
    const apply = () => {
      const off = collapsed.has(key);
      items.forEach(x => x.style.display = off ? 'none' : '');
      const ic = h.querySelector('svg');
      if (ic) ic.style.transform = off ? 'rotate(-90deg)' : '';
    };
    h.onclick = () => {
      if (collapsed.has(key)) collapsed.delete(key); else collapsed.add(key);
      localStorage.setItem('wx.collapsed', JSON.stringify([...collapsed]));
      apply();
    };
    apply();
  });
}

/* --------------------------------- 通用块 -------------------------------- */
function skeleton(kind) {
  const line = (w) => `<div class="sk sk-line ${w}"></div>`;
  if (kind === 'list') return `<div class="card" style="padding:16px">${line('w40')}${Array.from({ length: 6 }, () => '<div class="sk sk-row"></div>').join('')}</div>`;
  return `<div class="kpis">${Array.from({ length: 4 }, () => `<div class="kpi"><div class="sk sk-num"></div>${line('w60')}</div>`).join('')}</div>
    <div class="card" style="padding:16px;margin-top:16px">${line('w40')}${Array.from({ length: 4 }, () => '<div class="sk sk-row"></div>').join('')}</div>`;
}
function stateBlock({ title, desc, actions, err }) {
  return `<div class="state ${err ? 'err' : ''}"><b>${esc(title)}</b><p>${esc(desc || '')}</p>
    ${actions && actions.length ? `<div class="acts">${actions.map(a => `<button class="btn ${a.primary ? 'btn-primary' : ''}" data-act="${a.id}">${esc(a.label)}</button>`).join('')}</div>` : ''}</div>`;
}
function bindActs(map, scope) {
  $$('[data-act]', scope || root).forEach(b => { const fn = map[b.dataset.act]; if (fn) b.onclick = fn; });
}

/* --------------------------------- 登录 --------------------------------- */
function viewLogin(msg) {
  root.innerHTML = `
    <div class="auth-wrap">
      <div class="card auth-card">
        <div class="auth-brand">
          <span class="mark">${markSvg(18)}</span>
          <div><div class="title-sm">个人数据台</div><div class="caption muted">微信本地 · 零外传</div></div>
        </div>
        <h1 class="display-sm" style="margin:0 0 6px">登录</h1>
        <p class="label muted" style="margin:0 0 20px">服务只监听 127.0.0.1，凭据在本机校验，不出机器。</p>
        <form id="f" style="display:flex;flex-direction:column;gap:14px">
          <div class="field">
            <label for="pw">密码</label>
            <input class="input" id="pw" type="password" autocomplete="current-password" placeholder="本机密码"${msg ? ' aria-describedby="loginErr"' : ''} autofocus>
            ${msg ? `<span class="hint" id="loginErr" role="alert" style="color:var(--destructive)">${esc(msg)}</span>` : ''}
          </div>
          <button class="btn btn-primary btn-lg" type="submit">${icon('ArrowRight', 16)} 登录</button>
        </form>
        <hr class="divider" style="margin:20px 0 14px">
        <div class="caption muted" style="display:flex;justify-content:space-between;align-items:center">
          <span>还没有数据？</span>
          <button class="btn btn-sm btn-ghost" id="toSetup">开始初始化 ${icon('ChevronRight', 14)}</button>
        </div>
      </div>
    </div>`;
  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button');
    btn.disabled = true; btn.innerHTML = icon('Loader', 16) + ' 登录中…';
    try {
      const r = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ password: $('#pw').value }) });
      if (!r.ok) { viewLogin(r.error || '登录失败'); return; }
      await boot();
    } catch (err) { viewLogin(err.message); }
  };
  $('#toSetup').onclick = () => { S.route = 'setup'; S.step = 0; render(); };
}

/* -------------------------------- 初始化 -------------------------------- */
const STEPS = [
  { t: '环境自检', d: '微信版本 / SIP / 工具链' },
  { t: '取密钥', d: '克隆容器 · 断点采集' },
  { t: '解密导入', d: '建索引与个人本体' },
  { t: '完成', d: '设置密码并进入' },
];

async function viewSetup() {
  const st = await api('/api/setup/status');
  S.setupStatus = st;
  if (st.hasData && !st.initialized && S.step < 3) S.step = 3;
  const s = S.step;
  root.innerHTML = `
    <div class="setup">
      <div class="steps">
        <div class="auth-brand" style="padding:0 8px 16px">
          <span class="mark">${markSvg(18)}</span>
          <div><div class="title-sm">初始化</div><div class="caption muted">约 5 分钟</div></div>
        </div>
        ${STEPS.map((x, i) => `
          <div class="step ${i < s ? 'done' : ''} ${i === s ? 'on' : ''}">
            <span class="dot">${i < s ? icon('Check', 12) : i + 1}</span>
            <div><div class="st">${x.t}</div><div class="sd">${x.d}</div></div>
          </div>`).join('')}
        <div style="padding:16px 8px 0">
          <button class="btn btn-sm btn-ghost" id="backLogin">${icon('ArrowLeft', 14)} 返回登录</button>
        </div>
      </div>
      <main class="page" style="margin:8px">
        <div class="page-head">
          <div class="crumb">${icon('Database', 15)} 初始化 · 第 ${s + 1} / 4 步</div>
          <div class="sp"></div><span class="caption muted">全程本机，不上传</span>
        </div>
        <div class="page-body"><div class="content narrow">${await setupBody(s, st)}</div></div>
        <div class="page-head" style="border-bottom:0;border-top:1px solid var(--surface-border)">
          <button class="btn" id="prev" ${s === 0 ? 'disabled' : ''}>${icon('ArrowLeft', 15)} 上一步</button>
          <div class="sp"></div><div>${setupActs(s, st)}</div>
        </div>
      </main>
    </div>`;
  $('#backLogin').onclick = () => { S.route = 'login'; render(); };
  $('#prev').onclick = () => { S.step = Math.max(0, S.step - 1); render(); };
  bindSetup();
}

async function setupBody(s, st) {
  if (s === 0) {
    if (!S.doctor) S.doctor = await api('/api/setup/doctor', { method: 'POST' });
    const d = S.doctor;
    return `<div class="section">
      <h2>先确认这台机器能取到密钥</h2>
      <p class="desc">微信 4.x 的库是 SQLCipher 加密的，密钥只在内存里。下面每一项都要通过。</p>
      <div class="card" style="padding:4px 16px">
        ${d.checks.map(c => `<div class="checkline">${icon(c.ok ? 'CheckCircle' : 'AlertCircle', 16)}
          <span>${esc(c.name)}</span><span class="sp"></span>
          <span class="muted caption">${esc(c.detail)}</span>
          <span class="chip ${c.ok ? 'success' : 'danger'}">${c.ok ? '通过' : '未通过'}</span></div>`).join('')}
      </div>
      ${d.warnings && d.warnings.length ? `<div class="banner" style="margin-top:12px">${d.warnings.map(esc).join('；')}</div>` : ''}
    </div>`;
  }
  if (s === 1) {
    const job = S.job;
    const pct = job ? Math.round(job.done / job.total * 100) : (st.keys ? 100 : 0);
    return `<div class="section">
      <h2>采集密钥</h2>
      <p class="desc">会先退出微信，把容器克隆一份，只让重签副本跑在克隆上；原容器全程只读。</p>
      <div class="card" style="padding:14px 16px;margin-bottom:16px;border-color:color-mix(in oklab, var(--warning) 35%, transparent)">
        <div style="display:flex;gap:10px">${icon('AlertTriangle', 18)}
          <div><div class="label" style="font-weight:600">这一步会打断微信约 3–5 分钟</div>
          <div class="caption muted" style="margin-top:2px">期间收不到消息；结束后自动恢复原容器并重启微信。若副本要求登录，需要你扫码一次。</div></div>
        </div>
      </div>
      <div class="card" style="padding:16px">
        <div style="display:flex;justify-content:space-between;margin-bottom:8px">
          <span class="label">进度</span>
          <span class="mono muted caption">${job ? `${job.done}/${job.total} · ${job.current || ''}` : (st.keys ? `已解锁 ${st.keys.dbs} 个库` : '尚未开始')}</span>
        </div>
        <div class="progress"><i style="width:${pct}%"></i></div>
        ${job && job.log.length ? `<div class="card mono caption" style="margin-top:12px;padding:10px 12px;background:var(--surface-hover);max-height:180px;overflow:auto;white-space:pre-wrap">${job.log.slice(-12).map(esc).join('\n')}</div>` : ''}
        ${job && job.status === 'failed' ? `<div class="banner" style="margin-top:12px">失败：${esc(job.error || '')}（已尝试回滚容器）</div>` : ''}
      </div>
    </div>`;
  }
  if (s === 2) {
    const job = S.job;
    const pct = job ? Math.round(job.done / job.total * 100) : (st.hasData ? 100 : 0);
    return `<div class="section">
      <h2>解密并建立索引</h2>
      <p class="desc">逐页解密成标准 SQLite，再抽取消息、联系人、会话，构建个人本体。</p>
      <div class="card" style="padding:16px;margin-bottom:16px">
        <div style="display:flex;justify-content:space-between;margin-bottom:8px">
          <span class="label">导入进度</span><span class="mono muted caption">${pct}%</span>
        </div>
        <div class="progress"><i style="width:${pct}%"></i></div>
        ${job && job.log.length ? `<div class="card mono caption" style="margin-top:12px;padding:10px 12px;background:var(--surface-hover);max-height:180px;overflow:auto;white-space:pre-wrap">${job.log.slice(-12).map(esc).join('\n')}</div>` : ''}
        ${job && job.status === 'failed' ? `<div class="banner" style="margin-top:12px">失败：${esc(job.error || '')}</div>` : ''}
      </div>
      <div class="card" style="padding:4px 16px">
        <div class="checkline">${icon('Database', 15)}<span>解密产物</span><span class="sp"></span>
          <span class="muted caption">${st.decrypted.files} 个文件 · ${(st.decrypted.bytes / 1048576).toFixed(1)} MB</span>
          <span class="chip ${st.decrypted.files ? 'success' : ''}">${st.decrypted.files ? '已就绪' : '等待'}</span></div>
        <div class="checkline">${icon('Network', 15)}<span>索引与本体</span><span class="sp"></span>
          <span class="muted caption">${st.hasData ? '已构建' : '等待'}</span>
          <span class="chip ${st.hasData ? 'success' : ''}">${st.hasData ? '完成' : '等待'}</span></div>
      </div>
    </div>`;
  }
  const s2 = st.stats || {};
  return `<div class="section">
    <h2>数据已就位</h2>
    <p class="desc">最后设一个本机密码。之后打开工作台需要登录；MCP / CLI 用单独的访问令牌。</p>
    <div class="kpis" style="margin-bottom:20px">
      ${[['消息', s2.messages], ['会话', s2.chats], ['联系人', s2.contacts], ['本体节点', s2.nodes]].map(([k, v]) =>
        `<div class="kpi"><div class="k">${k}</div><div class="v">${(v || 0).toLocaleString()}</div></div>`).join('')}
    </div>
    <div class="card" style="padding:16px;display:flex;flex-direction:column;gap:14px;max-width:440px">
      <div class="field"><label for="np">设置密码</label><input class="input" id="np" type="password" placeholder="至少 8 位"></div>
      <div class="field"><label for="np2">确认密码</label><input class="input" id="np2" type="password"></div>
      <div class="caption muted">同时生成 MCP / CLI 访问令牌，可在设置里轮换。</div>
    </div>
  </div>`;
}

function setupActs(s, st) {
  if (s === 0) return `<button class="btn btn-primary" data-act="next">继续 ${icon('ArrowRight', 15)}</button>`;
  if (s === 1) {
    if (S.job && S.job.status === 'running') return `<button class="btn" disabled>${icon('Loader', 15)} 进行中…</button>`;
    if (st.keys || (S.job && S.job.status === 'done')) return `<button class="btn btn-primary" data-act="next">继续 ${icon('ArrowRight', 15)}</button>`;
    return `<button class="btn btn-primary" data-act="runCapture">${icon('KeyRound', 15)} 开始采集</button>`;
  }
  if (s === 2) {
    if (S.job && S.job.status === 'running') return `<button class="btn" disabled>${icon('Loader', 15)} 进行中…</button>`;
    if (st.hasData) return `<button class="btn btn-primary" data-act="next">继续 ${icon('ArrowRight', 15)}</button>`;
    return `<button class="btn btn-primary" data-act="runImport">${icon('Download', 15)} 开始导入</button>`;
  }
  return `<button class="btn btn-primary btn-lg" data-act="finish">${icon('Check', 15)} 进入工作台</button>`;
}

let pollTimer = null;
function bindSetup() {
  bindActs({
    next: () => { S.step = Math.min(3, S.step + 1); S.job = null; render(); },
    runCapture: async () => { await api('/api/setup/run', { method: 'POST', body: JSON.stringify({ step: 'capture' }) }); pollJob(); },
    runImport: async () => { await api('/api/setup/run', { method: 'POST', body: JSON.stringify({ step: 'import' }) }); pollJob(); },
    finish: async () => {
      const a = $('#np').value, b = $('#np2').value;
      if (a.length < 8) return toast('密码至少 8 位');
      if (a !== b) return toast('两次输入不一致');
      const r = await api('/api/setup/finish', { method: 'POST', body: JSON.stringify({ password: a }) });
      S.newToken = r.token;
      await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ password: a }) });
      await boot();
      toast('初始化完成，令牌已生成（设置里可复制）');
    },
  });
}

async function pollJob() {
  clearInterval(pollTimer);
  const tick = async () => {
    const r = await api('/api/setup/job');
    S.job = r.job;
    if (S.route !== 'setup') { clearInterval(pollTimer); return; }
    await viewSetup();
    if (r.job && r.job.status !== 'running') {
      clearInterval(pollTimer);
      toast(r.job.status === 'done' ? '这一步完成了' : ('失败：' + (r.job.error || '')));
    }
  };
  await tick();
  pollTimer = setInterval(tick, 1500);
}

/* -------------------------------- 工作台 -------------------------------- */
const isNarrow = () => window.matchMedia('(max-width: 820px)').matches;
const SETTING_SECTIONS = [['service', '对外服务 MCP / CLI', 'Plug'], ['plugins', '插件', 'Plug'], ['auth', '鉴权与令牌', 'Lock'], ['models', '模型与 AI 后端', 'Sparkles'], ['audit', '日志审计', 'BookOpen'], ['update', '软件更新', 'Download'], ['auto', '自动回复', 'Send'], ['data', '数据与同步', 'Database'], ['look', '外观', 'Sun']];

const TABS = [
  { id: 'overview', name: '概览', icon: 'LayoutDashboard' },
  { id: 'need', name: '需要我', icon: 'Inbox' },
  { id: 'chats', name: '会话', icon: 'MessageSquare' },
  { id: 'contacts', name: '通讯录', icon: 'Users' },
  { id: 'replies', name: '回复', icon: 'Sparkles' },
  { id: 'graph', name: '本体', icon: 'Network' },
  { id: 'settings', name: '设置', icon: 'Settings' },
];

const PANEL_TOGGLE_HTML = `<button class="btn btn-sm btn-icon btn-ghost collapse-btn" id="panelToggle" title="收起/展开侧栏 ⌘\\" aria-label="收起或展开侧栏">${icon('ChevronsUpDown', 15)}</button>`;

async function viewApp() {
  const tab = TABS.find(t => t.id === S.tab) || (window.__wxPluginTabs || []).find(t => t.id === S.tab) || TABS[0];
  if (isNarrow()) S.panelOff = true; /* 窄屏面板是浮层，默认收起 */
  root.innerHTML = `
    <div class="app ${S.panelOff ? 'panel-off' : ''} ${S.asideOff ? 'aside-off' : ''}" id="appShell">
      <nav class="rail" aria-label="主导航">
        <span class="mark">${markSvg(18)}</span>
        ${TABS.filter(t => t.id !== 'settings').map(t => `<button data-tab="${t.id}" class="${t.id === S.tab ? 'on' : ''}" title="${t.name}" aria-label="${t.name}">${icon(t.icon, 18)}</button>`).join('')}
        <span class="sp"></span>
        ${(window.__wxPluginTabs || []).map(t => `<button data-tab="${t.id}" class="${t.id === S.tab ? 'on' : ''}" title="${t.name}" aria-label="${t.name}">${icon(t.icon, 18)}</button>`).join('')}
        ${TABS.filter(t => t.id === 'settings').map(t => `<button data-tab="${t.id}" class="${t.id === S.tab ? 'on' : ''}" title="${t.name}" aria-label="${t.name}">${icon(t.icon, 18)}</button>`).join('')}
        <button id="themeBtn" title="切换主题" aria-label="切换主题">${icon(S.dark ? 'Sun' : 'Moon', 18)}</button>
        <button id="logoutBtn" title="退出登录" aria-label="退出登录">${icon('LogOut', 18)}</button>
      </nav>
      <div class="panel" id="panel"></div>
      <main class="page">
        <div class="page-head">
          ${S.panelOff ? PANEL_TOGGLE_HTML : ''}
          <div class="crumb">${icon(tab.icon, 15)} <span style="color:var(--foreground);font-weight:550">${tab.name}</span></div>
          <div class="sp"></div>
          <button class="btn btn-sm" id="redactBtn">${icon((S.cfg && S.cfg.redact !== 'off') ? 'EyeOff' : 'Eye', 14)} 脱敏：${{ off: '关', light: '轻', demo: '演示' }[(S.cfg && S.cfg.redact) || 'off']}</button>
          <span class="chip success" id="liveChip">${icon('Activity', 12)} 实时</span>
          <button class="btn btn-sm btn-icon" id="searchBtn" title="搜索 ⌘K" aria-label="搜索">${icon('Search', 15)}</button>
          <div class="acct-sw" id="acctSw"></div>
        </div>
        <div class="page-body" id="pageBody"></div>
      </main>
    </div>`;
  $$('.rail button[data-tab]').forEach(b => b.onclick = () => { S.tab = b.dataset.tab; render(); });
  $('#themeBtn').onclick = toggleTheme;
  $('#logoutBtn').onclick = async () => { await api('/api/auth/logout', { method: 'POST' }); S.route = 'login'; render(); };
  $('#redactBtn').onclick = async () => {
    const cur = (S.cfg && S.cfg.redact) || 'off';
    const next = { off: 'light', light: 'demo', demo: 'off' }[cur];
    S.cfg = (await api('/api/config', { method: 'POST', body: JSON.stringify({ redact: next }) })).config;
    toast('脱敏：' + { off: '关', light: '轻', demo: '演示' }[next]);
    render();
  };
  $('#searchBtn').onclick = openSearch;
  const pt0 = $('#panelToggle'); if (pt0) pt0.onclick = togglePanel;
  syncScrim();
  await renderTab();
}

async function renderTab() {
  const body = $('#pageBody'), panel = $('#panel');
  if (!body) return;
  const t = TABS.find(x => x.id === S.tab) || (window.__wxPluginTabs || []).find(x => x.id === S.tab) || TABS[0];
  const crumb = document.querySelector('.page-head .crumb');
  if (crumb) {
    const sub = S.tab === 'settings' ? (SETTING_SECTIONS.find(x => x[0] === S.settingsSection) || [])[1]
      : S.tab === 'graph' ? ({ graph: '图谱', relations: '关系', persona: '人设' })[S.graphView] : '';
    crumb.innerHTML = `${icon(t.icon, 15)} <span style="color:var(--foreground);font-weight:550">${t.name}</span>`
      + (sub ? ` <span class="caption muted">· ${sub}</span>` : '');
  }
  const acctEl = document.getElementById('acctSw');
  if (acctEl && typeof window.__wxAcctMount === 'function') window.__wxAcctMount(acctEl);
  if (S.gctl && !(S.tab === 'graph' && S.graphView === 'graph')) {
    const full = $('#gw');
    if (full && full.classList.contains('gfull')) { full.classList.remove('gfull'); document.body.classList.remove('gfull-on'); S.gFullHome = null; }
    S.gctl.destroy(); S.gctl = null;
  }
  body.innerHTML = `<div class="content">${skeleton(S.tab === 'chats' ? 'list' : 'kpi')}</div>`;
  try {
    if (S.tab === 'overview') await tabOverview(panel, body);
    else if (S.tab === 'need') await tabNeed(panel, body);
    else if (S.tab === 'chats') await tabChats(panel, body);
    else if (S.tab === 'contacts') await tabContacts(panel, body);
    else if (S.tab === 'replies') await tabReplies(panel, body);
    else if (S.tab === 'graph') await tabGraph(panel, body);
    else {
      const pt = (window.__wxPluginTabs || []).find(x => x.id === S.tab);
      if (pt && typeof pt.render === 'function') await pt.render(panel, body);
      else await tabSettings(panel, body);
    }
  } catch (e) {
    panel.innerHTML = '';
    body.innerHTML = `<div class="content">${stateBlock({ err: true, title: '这一页没加载出来', desc: e.message, actions: [{ id: 'retry', label: '重试', primary: true }] })}</div>`;
    bindActs({ retry: () => renderTab() }, body);
  }
  /* 收起控件统一放在侧栏标题右侧；侧栏收起时回落到页头保证能再展开 */
  if (!S.panelOff) {
    const pt = panel.querySelector('.panel-title');
    if (pt) { if (!pt.querySelector('#panelToggle')) pt.insertAdjacentHTML('beforeend', PANEL_TOGGLE_HTML); }
    else if (!document.getElementById('panelToggle')) document.querySelector('.page-head').insertAdjacentHTML('afterbegin', PANEL_TOGGLE_HTML);
  }
  const tg = document.getElementById('panelToggle'); if (tg) tg.onclick = togglePanel;
}

/* --------------------------------- 概览 --------------------------------- */
async function tabOverview(panel, body) {
  const ins = await api('/api/insights');
  const snap = await api('/api/overview');
  S.snap = snap;
  if (ins.empty || snap.empty) {
    panel.innerHTML = '';
    body.innerHTML = `<div class="content">${stateBlock({ title: '还没有数据', desc: '先完成初始化，把本机微信数据导进来。', actions: [{ id: 'setup', label: '去初始化', primary: true }] })}</div>`;
    bindActs({ setup: () => { S.route = 'setup'; S.step = 0; render(); } }, body);
    return;
  }
  const t = ins.today;
  const hours = ins.rhythm;
  const maxH = Math.max(1, ...hours.mine, ...hours.theirs);
  const waitRow = (w) => `
    <div class="checkline" style="padding:10px 16px">
      ${avatar(w.chat, w.chatName, 28)}
      <div style="min-width:0;flex:1">
        <div class="label" style="font-weight:550;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(w.chatName)}</div>
        <div class="caption muted" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(w.quote)}</div>
      </div>
      <span class="chip">${esc(w.kind)}</span>
      <span class="waited">${Math.round(w.waited / 3600)}h</span>
      <button class="btn btn-sm" data-goto="${esc(w.chat)}">去回复</button>
    </div>`;

  await chatListPanel(panel, { title: '最近会话', limit: 40 });

  body.innerHTML = `<div class="content">
    ${S.cfg && S.cfg.redact !== 'off' ? '<div class="banner">脱敏已开启：页面与导出均为脱敏数据；此模式下禁止自动发送与填充。</div>' : ''}
    <div class="section">
      <div class="today">
        <div><div class="caption muted">需要我处理</div><div class="big">${t.needMe}</div></div>
        <div class="sep"></div>
        <div class="metric"><span class="v">${t.unread}</span><span class="k">条未读</span></div>
        <div class="metric"><span class="v">${t.myMsgs7}</span><span class="k">近 7 天我发出</span></div>
        <div class="metric"><span class="v">${hours.bestHour}:00</span><span class="k">最佳回复时段</span></div>
        <span style="flex:1"></span>
        <button class="btn btn-primary" data-act="goNeed">${icon('Inbox', 15)} 去处理</button>
      </div>
    </div>

    <div class="grid2">
      <div class="section">
        <h2>谁在等我</h2>
        <p class="desc">按等待时长排序。超过 48 小时算高优先。</p>
        <div class="card">${ins.waiting.length ? ins.waiting.map(waitRow).join('')
          : '<div class="state" style="padding:28px"><b>没有人在等你</b><p>该回的都回了。</p></div>'}</div>
      </div>
      <div class="section">
        <h2>我的注意力去哪了</h2>
        <p class="desc">近 7 天我发出的 ${ins.attentionTotal} 条消息，按会话分布。</p>
        <div class="card" style="padding:12px 16px">
          ${ins.attention.length ? ins.attention.map(a => `
            <div class="bar-row">
              ${avatar(a.chat, a.name, 24, !a.isGroup)}
              <span class="nm">${esc(a.name)}</span>
              <span class="track"><i style="width:${Math.min(100, a.share)}%"></i></span>
              <span class="pv">${a.share}%</span>
            </div>`).join('') : '<div class="caption muted" style="padding:12px 0">近 7 天我没发过消息。</div>'}
        </div>
      </div>
    </div>

    <div class="grid2">
      <div class="section">
        <h2>关系温度</h2>
        <p class="desc">近 7 天对比前 7 天的双向消息量。</p>
        <div class="card" style="padding:4px 16px">
          ${ins.warming.map(m => `<div class="checkline">${icon('ArrowUp', 14)}<span>${esc(m.name)}</span><span class="sp"></span>
            <span class="caption muted mono">${m.prior} → ${m.recent}</span><span class="delta up mono">+${m.delta}</span></div>`).join('')}
          ${ins.cooling.map(m => `<div class="checkline">${icon('ArrowDown', 14)}<span>${esc(m.name)}</span><span class="sp"></span>
            <span class="caption muted mono">${m.prior} → ${m.recent}</span><span class="delta down mono">${m.delta}</span></div>`).join('')}
          ${!ins.warming.length && !ins.cooling.length ? '<div class="caption muted" style="padding:14px 0">近两周没有明显变化。</div>' : ''}
        </div>
      </div>
      <div class="section">
        <h2>群的覆盖</h2>
        <p class="desc">${ins.coverage.groups} 个群里，我在 ${ins.coverage.spoke} 个发过言。</p>
        <div class="card" style="padding:12px 16px">
          <div class="bar-row"><span class="nm">我参与过</span><span class="track"><i style="width:${ins.coverage.groups ? ins.coverage.spoke / ins.coverage.groups * 100 : 0}%"></i></span>
            <span class="pv">${ins.coverage.spoke}</span></div>
          <div class="bar-row"><span class="nm">从未发言</span><span class="track"><i style="width:${ins.coverage.groups ? ins.coverage.silent / ins.coverage.groups * 100 : 0}%;background:var(--chart-4)"></i></span>
            <span class="pv">${ins.coverage.silent}</span></div>
          <div class="caption muted" style="margin:10px 0 6px">沉寂但近 7 天仍活跃的群</div>
          ${ins.coverage.silentBusy.length ? ins.coverage.silentBusy.map(g => `
            <div class="checkline" style="cursor:pointer" data-goto="${esc(g.chat)}"><span class="caption">${esc(g.name)}</span><span class="sp"></span>
              <span class="caption muted mono">${g.recent} 条</span></div>`).join('')
            : '<div class="caption muted">没有这类群。</div>'}
        </div>
      </div>
    </div>

    <div class="section">
      <h2>什么时候回最合适</h2>
      <p class="desc">近 30 天按小时统计。深色是我，浅色是对方；两边都活跃的时段回复最不容易被淹。</p>
      <div class="card" style="padding:16px">
        <div class="dual">${hours.mine.map((v, i) => `<div class="col" title="${i}:00 我 ${v} / 对方 ${hours.theirs[i]}">
          <i class="me" style="height:${Math.max(2, v / maxH * 100)}%"></i><i class="them" style="height:${Math.max(2, hours.theirs[i] / maxH * 100)}%"></i></div>`).join('')}</div>
        <div class="mono micro faint" style="display:flex;justify-content:space-between;margin-top:6px"><span>0</span><span>6</span><span>12</span><span>18</span><span>23</span></div>
        <div class="legend"><span><i style="background:var(--chart-1)"></i>我</span><span><i style="background:var(--chart-4)"></i>对方</span>
          <span>建议时段 ${hours.bestHour}:00 前后</span></div>
      </div>
    </div>
  </div>`;
  bindActs({ goNeed: () => { S.tab = 'need'; render(); } }, body);
  $$('[data-goto]', body).forEach(b => {
    const go = () => { S.chat = b.dataset.goto; S.tab = 'chats'; render(); };
    b.onclick = go;
    if (b.tagName !== 'BUTTON') {
      b.tabIndex = 0; b.setAttribute('role', 'button');
      b.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } };
    }
  });
}

/* -------------------------------- 需要我 -------------------------------- */
async function tabNeed(panel, body) {
  const d = await api('/api/needme?status=' + S.needStatus + '&category=' + encodeURIComponent(S.needCat));
  const all = await api('/api/needme?status=all');
  const cats = ['', '催办', '待确认', '请求', '提问', '点名'];
  const count = (c) => (all.items || []).filter(i => i.status === 'pending' && (!c || i.category === c)).length;

  panel.innerHTML = `
    <div class="panel-head">
      <div class="panel-title"><span class="title-sm">需要我</span><span class="caption muted">${count('')}</span></div>
      <div class="seg" id="nstat">${[['pending', '待处理'], ['approved', '已处理'], ['all', '全部']].map(([v, l]) =>
        `<button data-v="${v}" class="${S.needStatus === v ? 'on' : ''}">${l}</button>`).join('')}</div>
    </div>
    <div class="panel-body">
      <div class="navgroup">类型</div>
      ${cats.map(c => `<button class="navitem ${S.needCat === c ? 'on' : ''}" data-nc="${c}">
        ${icon(c ? 'Tag' : 'Inbox', 15)} ${c || '全部'}<span class="sp"></span><span class="caption muted">${count(c)}</span></button>`).join('')}
      <div class="navgroup">识别口径</div>
      <div class="caption muted" style="padding:0 8px">群里只认 @我；单聊认提问、请求、待确认、催办。紧急度看措辞与等待时长，超过 48 小时升高。</div>
      <div class="navgroup">跟进时限</div>
      <div class="caption muted" style="padding:0 8px">超过时限仍无响应，默认不再跟进、不进队列。</div>
      <div style="display:flex;gap:6px;padding:6px 8px;align-items:center">
        <input class="input" id="needWait" type="number" min="1" max="2160" value="${(S.cfg && S.cfg.need && S.cfg.need.maxWaitHours) || 120}" style="width:72px;height:26px">
        <span class="caption muted">小时</span><span class="sp"></span>
        <button class="btn btn-sm" id="needWaitSave">保存</button>
      </div>
    </div>`;
  $('#nstat').onclick = (e) => { const b = e.target.closest('button'); if (b) { S.needStatus = b.dataset.v; renderTab(); } };
  $$('[data-nc]', panel).forEach(b => b.onclick = () => { S.needCat = b.dataset.nc; renderTab(); });
  $('#needWaitSave').onclick = async () => {
    const h = Number($('#needWait').value);
    if (!h || h < 1) return toast('时限至少 1 小时');
    S.cfg = (await api('/api/config', { method: 'POST', body: JSON.stringify({ need: { maxWaitHours: h } }) })).config;
    await api('/api/sync', { method: 'POST' });
    toast('已保存：超过 ' + S.cfg.need.maxWaitHours + ' 小时未响应不再跟进');
    renderTab();
  };

  const canFill = S.cfg && S.cfg.redact === 'off';
  body.innerHTML = `<div class="content narrow">
    <div class="section">
      <div class="card" style="padding:10px 14px;margin-bottom:14px;display:flex;gap:8px;align-items:center">
        ${icon('ShieldCheck', 16)}<span class="caption muted">「去回复」只把草稿填进微信输入框，不发送；最后一下回车由你按。</span></div>
      ${d.items.length ? d.items.map(i => `
        <div class="need" data-id="${i.id}">
          <div class="need-head">
            ${avatar(i.chat, i.chatName, 32)}
            <div style="min-width:0;flex:1">
              <div class="label" style="font-weight:600">${esc(i.chatName)} <span class="muted caption">· ${esc(i.fromLabel || '')}</span></div>
              <div style="margin-top:5px;white-space:pre-wrap">${esc(i.quote)}</div>
            </div>
            <div style="text-align:right;flex:none">
              <div><span class="urg ${i.urgency}">${i.urgency}</span> <span class="chip">${esc(i.category)}</span></div>
              <div class="waited" style="margin-top:4px">等了 ${Math.round(i.waited / 3600)} 小时</div>
            </div>
          </div>
          <div class="need-body">
            ${i.draft ? `<div class="card" style="padding:10px 12px;background:var(--surface-hover);border:1px solid color-mix(in oklab, var(--brand) 26%, transparent);border-radius:var(--radius-lg);white-space:pre-wrap">${esc(i.draft)}</div>`
              : '<div class="caption muted">没有命中可用证据，不出草稿。可以点「去回复」自己写。</div>'}
            ${(i.evidence || []).length ? `<div class="caption muted" style="margin-top:8px">依据 ${i.evidence.length} 条历史原文 · ${esc({ strong: '证据充分', weak: '证据偏弱', none: '未命中' }[i.confidence])}</div>` : ''}
          </div>
          <div class="need-foot">
            <button class="btn btn-sm btn-primary" data-a="fill" ${canFill ? '' : 'disabled'}>${icon('Send', 13)} 去回复</button>
            <button class="btn btn-sm" data-a="copy" ${i.draft ? '' : 'disabled'}>${icon('Copy', 13)} 复制草稿</button>
            <button class="btn btn-sm" data-a="open">打开会话</button>
            <button class="btn btn-sm" data-a="approve">已处理</button>
            <button class="btn btn-sm btn-ghost" data-a="reject">忽略</button>
          </div>
        </div>`).join('') : stateBlock({ title: '没有需要你处理的内容', desc: '该回的都回了。有新消息会自动出现在这里。', actions: [{ id: 'sync', label: '重新识别', primary: true }] })}
    </div></div>`;
  bindActs({ sync: async () => { await api('/api/sync', { method: 'POST' }); toast('已重新识别'); renderTab(); } }, body);
  $$('.need[data-id]', body).forEach(card => {
    const item = d.items.find(x => x.id === card.dataset.id);
    $$('[data-a]', card).forEach(b => b.onclick = async () => {
      const a = b.dataset.a;
      if (a === 'open') { S.chat = item.chat; S.tab = 'chats'; render(); return; }
      if (a === 'copy') { await navigator.clipboard.writeText(item.draft || ''); toast('已复制'); return; }
      if (a === 'fill') {
        b.disabled = true; b.innerHTML = icon('Loader', 13) + ' 打开微信…';
        const r = await api('/api/assist/fill', { method: 'POST', body: JSON.stringify({ chat: item.chat, text: item.draft || '' }) });
        toast(r.ok ? ('已填入「' + r.chatName + '」，确认后回车发送') : ('未完成：' + r.reason));
        renderTab(); return;
      }
      await api('/api/replies', { method: 'POST', body: JSON.stringify({ id: item.id, action: a }) });
      toast(a === 'approve' ? '已标记处理' : '已忽略'); renderTab();
    });
  });
}

function chatRow(c) {
  return `<button class="row ${c.username === S.chat ? 'on' : ''} ${c.unread ? 'unread' : ''}" data-chat="${esc(c.username)}">
    ${avatar(c.username, c.name, 28, !c.isGroup)}
    <div class="rmain">
      <div class="rname">${c.pendingMention ? '<span style="color:var(--warning)">●</span> ' : ''}${esc(c.name)}</div>
      <div class="rsub">${esc(c.isGroup ? (c.category || '') : (CHANNEL_LABEL[c.channel] || c.category || ''))} · ${(c.msgs || 0).toLocaleString()} 条${(c.tags || []).length ? ' · ' + c.tags.map(esc).join(' / ') : ''}</div>
    </div>
    <div style="text-align:right"><div class="rtime">${fmtTime(c.lastTs)}</div>${c.unread ? `<span class="count">${c.unread > 99 ? '99+' : c.unread}</span>` : ''}</div>
  </button>`;
}
function bindChatRows(scope) {
  $$('[data-chat]', scope).forEach(b => b.onclick = () => {
    if (S.chat !== b.dataset.chat) S.msgQuery = '';
    S.chat = b.dataset.chat; S.tab = 'chats'; render();
  });
}

const CHANNEL_LABEL = { group: '群', direct: '单聊', official: '公众号', miniapp: '小程序通知', system: '系统', wecom: '企业微信' };

/* --------------------------- 分类与标签管理 --------------------------- */
async function openTaxonomy(tab) {
  S.taxTab = tab || S.taxTab || 'cat';
  const d = await api('/api/taxonomy');
  S.taxonomy = d;
  const isCat = S.taxTab === 'cat';
  const cats = d.categories || [];
  const tags = d.tags || [];
  openDrawer(`
    <button class="btn btn-sm btn-ghost close">关闭</button>
    <h3 style="margin:0 0 4px">分类与标签</h3>
    <div class="sub">分类回答「这是什么关系」，标签是你自己的口径。AI 先判，人工可覆盖；填了匹配词的人工分类也会参与自动判定。</div>
    <div class="seg" id="taxTab" style="margin:12px 0">
      <button data-v="cat" class="${isCat ? 'on' : ''}">群分类 ${cats.length}</button>
      <button data-v="tag" class="${isCat ? '' : 'on'}">标签 ${tags.length}</button>
    </div>
    ${isCat ? `
      <div class="card" style="overflow-x:auto;margin-bottom:14px">
        <table class="table"><thead><tr><th>分类</th><th>会话</th><th>人工</th><th>匹配词（参与 AI 判定）</th><th></th></tr></thead>
        <tbody>${cats.map(c => `<tr>
          <td><span class="chip ${c.builtin ? '' : 'brand'}">${esc(c.name)}</span>${c.builtin ? '' : ' <span class="caption faint">自定义</span>'}</td>
          <td class="mono caption">${c.count}</td>
          <td class="mono caption">${c.manual || 0}</td>
          <td><input class="input" data-patterns="${esc(c.name)}" value="${esc((c.patterns || []).join(', '))}" placeholder="逗号分隔，留空则只能人工选" style="height:26px;font-size:var(--text-caption)"></td>
          <td style="text-align:right;white-space:nowrap">
            <button class="btn btn-sm" data-catsave="${esc(c.name)}">保存</button>
            <button class="btn btn-sm" data-catrename="${esc(c.name)}">改名</button>
            ${c.builtin ? '' : `<button class="btn btn-sm btn-danger" data-catdel="${esc(c.name)}">删除</button>`}
          </td></tr>`).join('')}</tbody></table>
      </div>
      <div class="field"><label>新增分类</label>
        <div style="display:flex;gap:8px">
          <input class="input" id="ncName" placeholder="如 供应商群" style="width:150px">
          <input class="input" id="ncPat" placeholder="匹配词，逗号分隔（可留空）" style="flex:1">
          <button class="btn btn-primary btn-sm" data-act="catAdd">添加</button>
        </div>
        <div class="caption faint" style="margin-top:6px">内置分类不能删，但可以改匹配词或改名；删除自定义分类时会问你要不要迁到别的分类。</div>
      </div>` : `
      <div class="card" style="overflow-x:auto;margin-bottom:14px">
        <table class="table"><thead><tr><th>标签</th><th>会话</th><th>联系人</th><th>颜色</th><th>备注</th><th></th></tr></thead>
        <tbody>${tags.map(t => `<tr>
          <td><span class="chip ${esc(t.color)}">${esc(t.tag)}</span></td>
          <td class="mono caption">${t.chats}</td>
          <td class="mono caption">${t.contacts}</td>
          <td>${ddHtml('tc_' + cssId(t.tag), (d.colors || []).map(c => ({ v: c, label: c })), t.color, { sm: true, style: 'width:92px' })}</td>
          <td><input class="input" data-tnote="${esc(t.tag)}" value="${esc(t.note || '')}" placeholder="这个标签什么意思" style="height:26px;font-size:var(--text-caption)"></td>
          <td style="text-align:right;white-space:nowrap">
            <button class="btn btn-sm" data-tagsave="${esc(t.tag)}">保存</button>
            <button class="btn btn-sm" data-tagrename="${esc(t.tag)}">改名/合并</button>
            <button class="btn btn-sm btn-danger" data-tagdel="${esc(t.tag)}">删除</button>
          </td></tr>`).join('') || '<tr><td colspan="6" class="caption muted" style="padding:16px">还没有标签</td></tr>'}</tbody></table>
      </div>
      <div class="field"><label>新增标签</label>
        <div style="display:flex;gap:8px">
          <input class="input" id="ntName" placeholder="如 CBS" style="width:150px">
          <input class="input" id="ntNote" placeholder="备注（可留空）" style="flex:1">
          <button class="btn btn-primary btn-sm" data-act="tagAdd">添加</button>
        </div>
        <div class="caption faint" style="margin-top:6px">改名会把所有会话和联系人上的旧标签一起换掉；改成已存在的名字就是合并。删除会从所有对象上摘掉。</div>
      </div>`}`);
  const drawer = $('#drawer');
  $('#taxTab').onclick = (e) => { const b = e.target.closest('button'); if (b) openTaxonomy(b.dataset.v); };
  const post = async (path, body) => {
    try { await api(path, { method: 'POST', body: JSON.stringify(body) }); }
    catch (e) { toast(e.message); return false; }
    return true;
  };
  bindActs({
    catAdd: async () => {
      const name = $('#ncName').value.trim();
      if (!name) return toast('先填分类名');
      if (await post('/api/taxonomy/category', { op: 'add', name, patterns: $('#ncPat').value })) { toast('已添加'); openTaxonomy('cat'); renderTab(); }
    },
    tagAdd: async () => {
      const name = $('#ntName').value.trim();
      if (!name) return toast('先填标签名');
      if (await post('/api/taxonomy/tag', { op: 'add', name, note: $('#ntNote').value })) { toast('已添加'); openTaxonomy('tag'); renderTab(); }
    },
  }, drawer);
  $$('[data-catsave]', drawer).forEach(b => b.onclick = async () => {
    const name = b.dataset.catsave;
    const input = drawer.querySelector(`[data-patterns="${cssQ(name)}"]`);
    if (await post('/api/taxonomy/category', { name, patterns: input.value })) { toast('已保存匹配词，下次构建生效'); openTaxonomy('cat'); }
  });
  $$('[data-catrename]', drawer).forEach(b => b.onclick = async () => {
    const from = b.dataset.catrename;
    const to = prompt('把「' + from + '」改名为：', from);
    if (!to || to === from) return;
    if (await post('/api/taxonomy/category', { name: from, rename: to })) { toast('已改名'); openTaxonomy('cat'); renderTab(); }
  });
  $$('[data-catdel]', drawer).forEach(b => b.onclick = async () => {
    const name = b.dataset.catdel;
    const to = prompt('删除「' + name + '」。已用它的会话迁到哪个分类？留空则回到 AI 判定：', '');
    if (to === null) return;
    if (await post('/api/taxonomy/category', { op: 'delete', name, moveTo: to })) { toast('已删除'); openTaxonomy('cat'); renderTab(); }
  });
  $$('[data-tagsave]', drawer).forEach(b => b.onclick = async () => {
    const name = b.dataset.tagsave;
    const dd = drawer.querySelector('#tc_' + cssId(name));
    const note = drawer.querySelector(`[data-tnote="${cssQ(name)}"]`);
    if (await post('/api/taxonomy/tag', { name, color: dd ? dd.dataset.value : undefined, note: note ? note.value : '' })) { toast('已保存'); openTaxonomy('tag'); }
  });
  $$('[data-tagrename]', drawer).forEach(b => b.onclick = async () => {
    const from = b.dataset.tagrename;
    const to = prompt('把标签「' + from + '」改名为（填已存在的名字就是合并）：', from);
    if (!to || to === from) return;
    if (await post('/api/taxonomy/tag', { name: from, rename: to })) { toast('已改名/合并'); openTaxonomy('tag'); renderTab(); }
  });
  $$('[data-tagdel]', drawer).forEach(b => b.onclick = async () => {
    const name = b.dataset.tagdel;
    if (!confirm('删除标签「' + name + '」？会从所有会话和联系人上摘掉。')) return;
    if (await post('/api/taxonomy/tag', { op: 'delete', name })) { toast('已删除'); openTaxonomy('tag'); renderTab(); }
  });
  tags.forEach(t => bindDd('tc_' + cssId(t.tag), () => {}));
}

function cssId(s) { return String(s).replace(/[^A-Za-z0-9_-]/g, '_'); }
function cssQ(s) { return String(s).replace(/["\\]/g, '\\$&'); }

/* --------------------------------- 会话 --------------------------------- */
/** 共享会话列表面板：概览「最近会话」与会话页同一组件同一行为（搜索/筛选/角标/选中/跳转）。 */
async function chatListPanel(panel, { title, limit, foot } = {}) {
  const qs = new URLSearchParams({ q: S.chatQuery, cat: S.chatCat, type: S.chatType, tag: S.chatTag, status: S.chatStatus, channel: S.chatChannel });
  const data = await api('/api/chats?' + qs);
  const all = data.chats || [];
  const list = limit ? all.slice(0, limit) : all;
  panel.innerHTML = `
    <div class="panel-head">
      <div class="panel-title"><span class="title-sm">${esc(title)}</span><span class="caption muted">${data.total}</span></div>
      ${searchHtml('cq', S.chatQuery, '搜索会话', { sm: true })}
      <div class="filterbar">
        ${ddHtml('cchan', [{ v: '', label: '全部渠道' }].concat((data.channelList || []).map(c => ({ v: c.id, label: c.label, n: (data.channels || {})[c.id] || 0 }))), S.chatChannel, { sm: true, style: 'flex:1' })}
        ${ddHtml('ccat', [{ v: '', label: '全部分类' }].concat((data.categories || []).filter(c => c.count || c.manual).map(c => ({ v: c.name, label: c.name, n: c.count }))), S.chatCat, { sm: true, style: 'flex:1' })}
      </div>
      <div class="filterbar">
        ${ddHtml('ctag', [{ v: '', label: '全部标签' }].concat((data.tags || []).map(t => ({ v: t.tag, label: t.tag, n: t.chats }))), S.chatTag, { sm: true, style: 'flex:1' })}
        ${ddHtml('cstatus', [['', '全部状态'], ['active', '正常'], ['archived', '已归档'], ['ignored', '已忽略']].map(([v, l]) => ({ v, label: l })), S.chatStatus, { sm: true, style: 'flex:1' })}
        <button class="btn btn-sm btn-icon" data-act="taxonomy" title="分类与标签管理" aria-label="分类与标签管理">${icon('Tag', 14)}</button>
      </div>
    </div>
    <div class="panel-body">${list.map(chatRow).join('') || '<div class="state" style="padding:28px 12px"><b>没有匹配的会话</b><p>换个词或清掉筛选。</p><div class="acts"><button class="btn btn-sm" data-act="clear">清除筛选</button></div></div>'}</div>
    ${foot ? '<div class="panel-foot" id="selFoot"></div>' : ''}`;
  bindChatRows(panel);
  bindActs({
    clear: () => { S.chatQuery = S.chatCat = S.chatType = S.chatTag = S.chatStatus = S.chatChannel = ''; renderTab(); },
    taxonomy: () => openTaxonomy(),
  }, panel);
  bindSearch('cq', (v) => { S.chatQuery = v; renderTab(); });
  bindDd('cchan', (v) => { S.chatChannel = v; S.chatCat = ''; renderTab(); });
  bindDd('ccat', (v) => { S.chatCat = v; renderTab(); });
  bindDd('ctag', (v) => { S.chatTag = v; renderTab(); });
  bindDd('cstatus', (v) => { S.chatStatus = v; renderTab(); });
  return { data, list };
}

async function tabChats(panel, body) {
  const { list } = await chatListPanel(panel, { title: '会话', foot: true });
  if (!S.taxonomy) S.taxonomy = await api('/api/taxonomy');
  if (!S.chat && list.length) S.chat = list[0].username;
  const detail = S.chat ? await api('/api/chat?username=' + encodeURIComponent(S.chat) + '&limit=200&q=' + encodeURIComponent(S.msgQuery)) : { chat: null, msgs: [] };
  S.detail = detail;
  paintSelFoot();

  if (!detail.chat) {
    body.innerHTML = `<div class="content">${stateBlock({ title: '选一个会话', desc: '左侧点任意会话查看消息。' })}</div>`;
    return;
  }
  const c = detail.chat;
  body.innerHTML = `
    <div style="flex:1 1 auto;min-width:0;min-height:0;display:flex;flex-direction:column">
      <div class="msgsearch">
        ${searchHtml('mq', S.msgQuery, '在这个会话里搜消息', { sm: true, style: 'width:260px' })}
        <span class="hitcount" id="mhits">${S.msgQuery ? `命中 ${detail.total} 条` : `共 ${detail.total} 条`}</span>
        ${S.msgQuery ? '<button class="btn btn-sm btn-ghost" data-act="clearMq">清除</button>' : ''}
        <span style="flex:1"></span>
        <button class="btn btn-sm" data-act="manage">${icon('Settings', 14)} 管理</button>
        <button class="btn btn-sm btn-icon btn-ghost" data-act="aside" title="收起/展开右栏 ⌘⌥\\" aria-label="收起或展开右栏">${icon('ChevronsUpDown', 14)}</button>
      </div>
      <div class="thread" id="thread"></div>
      <div class="composer">
        <input class="input" id="replyInput" placeholder="回复 ${esc(c.name)}…（Enter 发送）" aria-label="回复内容">
        <button class="btn btn-primary" id="replySend">${icon('Send', 14)} 发送</button>
      </div>
      <div class="caption muted" id="replyStatus" style="padding:0 20px 10px"></div>
    </div>
    <div class="aside">
      <div style="display:flex;gap:10px;align-items:center;margin-bottom:14px">
        ${avatar(c.username, c.name, 40, !c.is_group)}
        <div style="min-width:0"><div class="title-sm" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(c.name)}</div>
          <div class="caption muted">${esc(c.category || '')} · ${(c.msg_count || 0).toLocaleString()} 条 · 成员 ${c.members}</div></div>
      </div>
      <div id="relBox" class="card" style="padding:10px 12px;margin-bottom:14px;background:var(--surface-hover)"><span class="caption muted">关系分析加载中…</span></div>
      <div class="field" style="margin-bottom:12px"><label>标签</label>
        <div class="tagbox">${(JSON.parse(c.tags || '[]')).map(t => `<span class="chip">${esc(t)}</span>`).join('') || '<span class="faint caption">未打标</span>'}</div></div>
      <div class="field" style="margin-bottom:12px"><label>机构 / 项目</label>
        <div class="caption">${esc(c.org || '—')} ${c.project ? '· ' + esc(c.project) : ''}</div></div>
      <div class="field" style="margin-bottom:16px"><label>备注</label>
        <div class="caption muted" style="white-space:pre-wrap">${esc(c.note || '—')}</div></div>
      <button class="btn btn-sm" data-act="manage" style="width:100%">编辑属性</button>
      <hr class="divider" style="margin:16px 0">
      <div class="caption muted" style="margin-bottom:8px">近期总结</div>
      <div style="display:flex;gap:6px;margin-bottom:10px">
        <button class="btn btn-sm" data-act="sum7" style="flex:1">近 7 天</button>
        <button class="btn btn-sm" data-act="sum30" style="flex:1">近 30 天</button>
      </div>
      <div id="sumBox"></div>
      <hr class="divider" style="margin:14px 0">
      <div class="caption muted" style="margin-bottom:8px">回复建议</div>
      <div id="sugBox"><button class="btn btn-sm" data-act="suggest" style="width:100%">${icon('Sparkles', 14)} 生成建议</button></div>
    </div>`;
  const doSend = async () => {
    const inp = $('#replyInput');
    const text = inp.value.trim();
    if (!text) return;
    const st = $('#replyStatus');
    st.textContent = '发送中…';
    $('#replySend').disabled = true;
    try {
      const en = await api('/api/send', { method: 'POST', body: JSON.stringify({ chat: c.username, text, source: 'composer', raw: true, expectTs: c.last_ts }) });
      const r = await api('/api/send/confirm', { method: 'POST', body: JSON.stringify({ id: en.item.id }) });
      if (r.ok) {
        inp.value = '';
        st.textContent = r.dryRun ? '干跑：已记录，未真发' : '已发送';
        toast(r.dryRun ? '干跑：已记录未真发' : '已发送');
        setTimeout(() => renderTab(), 1500);
      } else {
        st.textContent = '未发送：' + (r.reason || '未知原因');
      }
    } catch (e) { st.textContent = '未发送：' + e.message; }
    $('#replySend').disabled = false;
  };
  $('#replySend').onclick = doSend;
  $('#replyInput').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); doSend(); } };
  bindActs({
    clearMq: () => { S.msgQuery = ''; renderTab(); },
    aside: () => toggleAside(),
    sum7: () => runSummary(c.username, 7),
    sum30: () => runSummary(c.username, 30),
    manage: () => openChatDrawer(c.username),
    suggest: async () => {
      const box = $('#sugBox');
      box.innerHTML = '<div class="caption muted">检索历史中…</div>';
      const incoming = [...detail.msgs].reverse().find(m => m.senderName !== (S.snap && S.snap.self && S.snap.self.name));
      const r = await api('/api/suggest', { method: 'POST', body: JSON.stringify({ chat: c.username, text: incoming ? incoming.text : '' }) });
      const CONF = { strong: '证据充分', weak: '证据偏弱', none: '未命中' };
      box.innerHTML = `<div class="card" style="padding:10px 12px;background:var(--surface-hover)">
        <div class="caption muted" style="margin-bottom:6px">${CONF[r.confidence] || r.confidence}</div>
        <div class="caption" style="white-space:pre-wrap">${esc(r.draft || r.note || '没有命中可用证据，未生成草稿。')}</div>
        ${r.draft ? `<div style="display:flex;gap:6px;margin-top:10px">
          <button class="btn btn-sm btn-primary" data-act="copyDraft">${icon('Copy', 13)} 复制</button>
          <button class="btn btn-sm" data-act="sendDraft">${icon('Send', 13)} 发送</button></div>` : ''}
      </div>`;
      bindActs({
        copyDraft: async () => { await navigator.clipboard.writeText(r.draft); toast('已复制'); },
        sendDraft: async () => {
          const q = await api('/api/send', { method: 'POST', body: JSON.stringify({ chat: c.username, text: r.draft, source: 'manual' }) });
          toast('已入队：' + q.item.chatName + '（去回复页确认）');
        },
      }, box);
    },
  }, body);
  paintThread(false);
  loadRelationBox($('#relBox'), c.is_group ? 'group' : 'person', c.username);
  bindSearch('mq', async (v) => {
    S.msgQuery = v;
    const r = await api('/api/chat?username=' + encodeURIComponent(S.chat) + '&limit=200&q=' + encodeURIComponent(S.msgQuery));
    S.detail = r;
    const hits = $('#mhits');
    if (hits) hits.textContent = S.msgQuery ? `命中 ${r.total} 条` : `共 ${r.total} 条`;
    paintThread(false);
  }, 240);
}

function paintThread(keepScroll) {
  const box = $('#thread');
  if (!box) return;
  const d = S.detail;
  const prevH = box.scrollHeight, prevTop = box.scrollTop;
  const selfName = (S.snap && S.snap.self && S.snap.self.name) || null;
  let last = '';
  const html = d.msgs.map(m => {
    const k = dayKey(m.ts);
    const sep = k !== last ? `<div class="daysep">${dayLabel(m.ts)}</div>` : '';
    last = k;
    const me = selfName && m.senderName === selfName;
    if (m.kind === 'system' || m.kind === 'system_name' || !m.sender) {
      return sep + `<div class="sysmsg">${msgText(m.text, S.msgQuery)} <span class="mono faint">${fmtTime(m.ts)}</span></div>`;
    }
    const media = ['image', 'video', 'voice', 'app', 'link', 'file'].includes(m.kind)
      ? `<div class="mmedia" data-mchat="${esc(S.chat)}" data-mts="${m.ts}" data-mkind="${esc(m.kind)}"><span class="caption muted">加载附件…</span></div>` : '';
    return sep + `<div class="msg ${me ? 'me' : ''}">
      ${avatar(m.sender, m.senderName, 28, true)}
      <div class="bub"><span class="t">${m.senderName ? esc(m.senderName) + ' · ' : ''}${fmtTime(m.ts)}</span>${msgText(m.text, S.msgQuery)}${m.mention ? ' <span class="chip warning">@我</span>' : ''}${media}</div>
    </div>`;
  }).join('');
  box.innerHTML = (d.hasMore ? '<div class="loadmore"><button class="btn btn-sm" id="loadOlder">加载更早的消息</button></div>' : '') +
    (html || `<div class="state" style="padding:28px"><b>${S.msgQuery ? '没有匹配的消息' : '这个会话没有文本消息'}</b><p>${S.msgQuery ? '换个词试试。' : '可能是纯图片 / 语音会话。'}</p></div>`);
  const lo = $('#loadOlder');
  if (lo) lo.onclick = async () => {
    lo.disabled = true; lo.textContent = '加载中…';
    const r = await api('/api/chat?username=' + encodeURIComponent(S.chat) + '&limit=200&before=' + d.msgs[0].ts + '&q=' + encodeURIComponent(S.msgQuery));
    d.msgs = [...r.msgs, ...d.msgs]; d.hasMore = r.hasMore;
    paintThread(true);
  };
  box.scrollTop = keepScroll ? box.scrollHeight - prevH + prevTop : box.scrollHeight;
  loadMedia(box);
}

async function loadMedia(scope) {
  const nodes = $$('.mmedia', scope).slice(0, 24);
  await Promise.all(nodes.map(async (el) => {
    if (el.dataset.done) return;
    el.dataset.done = '1';
    const chat = el.dataset.mchat, ts = el.dataset.mts;
    const src = `/api/media/file?chat=${encodeURIComponent(chat)}&ts=${ts}`;
    const dl = (name, label) => `<a class="btn btn-sm" href="${src}" download="${esc(name)}">${icon('Download', 13)} ${label}</a>`;
    try {
      const info = await api(`/api/media?chat=${encodeURIComponent(chat)}&ts=${ts}`);
      if (info.status === 'ready' && info.kind === 'video') {
        el.innerHTML = `<video class="mvideo" controls preload="metadata" ${info.thumb ? `poster="${src}&thumb=1"` : ''} src="${src}"></video>
          <div class="mtools">${dl('chat-video-' + ts + '.mp4', '下载视频')}</div>`;
      } else if (info.status === 'ready' && info.kind === 'image') {
        const ext = info.mime === 'image/png' ? 'png' : 'jpg';
        el.innerHTML = `<img class="mimg" src="${src}" alt="聊天图片" loading="lazy">
          <div class="mtools">${dl('chat-image-' + ts + '.' + ext, '下载图片')}</div>`;
      } else if (info.status === 'thumb_only') {
        el.innerHTML = `<img class="mimg" src="${src}&thumb=1" alt="视频封面" loading="lazy"><div class="caption muted">${esc(info.reason)}</div>
          <div class="mtools">${dl('chat-thumb-' + ts + '.jpg', '下载封面')}</div>`;
      } else if (info.status === 'ready' && info.kind === 'file') {
        el.innerHTML = `<a class="btn btn-sm" href="${src}" download="${esc(info.name || 'file')}">${icon('Download', 13)} ${esc(info.title || info.name || '下载文件')}</a>`;
      } else if (el.dataset.mkind === 'link' || el.dataset.mkind === 'app') {
        const lk = await api(`/api/msglink?chat=${encodeURIComponent(chat)}&ts=${ts}`);
        if (lk.url && /^https?:\/\//.test(lk.url)) {
          el.innerHTML = `<a class="btn btn-sm" href="${esc(lk.url)}" target="_blank" rel="noopener noreferrer">${icon('ExternalLink', 13)} 打开网页</a>
            <span class="caption muted">${esc(lk.title || lk.url)}</span>`;
        } else {
          el.innerHTML = `<span class="chip">${esc(info.kind)}</span> <span class="caption muted">${esc(info.reason || '卡片无网页地址')}</span>`;
        }
      } else {
        const jump = (info.kind === 'image' || info.kind === 'video')
          ? ` <button class="btn btn-sm" data-mgoto="${esc(chat)}">${icon('MessageSquare', 12)} 去会话查看</button>` : '';
        el.innerHTML = `<span class="chip">${esc(info.kind)}</span> <span class="caption muted">${esc(info.reason || '不可预览')}</span>${jump}`;
      }
    } catch (e) { el.innerHTML = '<span class="caption muted">附件读取失败</span>'; }
  }));
  $$('[data-mgoto]', scope).forEach(b => b.onclick = () => {
    S.chat = b.dataset.mgoto; S.tab = 'chats'; S.msgQuery = ''; render();
  });
}

function paintSelFoot() {
  const foot = $('#selFoot');
  if (!foot) return;
  if (!S.sel.size) { foot.innerHTML = '<span class="caption muted">勾选会话可批量打标</span>'; return; }
  const cats = (S.taxonomy && S.taxonomy.categories) || [];
  const tags = (S.taxonomy && S.taxonomy.tags) || [];
  foot.innerHTML = `<div class="selbar" style="margin:0;flex-wrap:wrap">
    <span>已选 ${S.sel.size}</span>
    ${ddHtml('bCat', [{ v: '', label: '设为分类…' }].concat(cats.map(c => ({ v: c.name, label: c.name }))), '', { sm: true, style: 'width:120px' })}
    ${ddHtml('bTag', [{ v: '', label: '加标签…' }].concat(tags.map(t => ({ v: t.tag, label: t.tag }))), '', { sm: true, style: 'width:110px' })}
    <button class="btn btn-sm" data-act="bResetCat" title="清除人工分类，回到 AI 判定">撤销分类</button>
    <button class="btn btn-sm" data-act="bArch">归档</button>
    <button class="btn btn-sm" data-act="bClear">取消</button></div>`;
  const bulk = async (patch) => {
    const r = await api('/api/manage/bulk', { method: 'POST', body: JSON.stringify({ kind: 'chat', usernames: [...S.sel], patch }) });
    toast('已更新 ' + r.updated + ' 个'); S.sel.clear(); renderTab();
  };
  bindDd('bCat', (v) => { if (v) bulk({ category: v }); });
  bindDd('bTag', (v) => { if (v) bulk({ tags: [v] }); });
  bindActs({
    bResetCat: async () => {
      const r = await api('/api/chats/reset-category', { method: 'POST', body: JSON.stringify({ keys: [...S.sel] }) });
      toast('已撤销 ' + r.updated + ' 个的人工分类'); S.sel.clear(); renderTab();
    },
    bArch: () => bulk({ status: 'archived' }),
    bClear: () => { S.sel.clear(); paintSelFoot(); },
  }, foot);
}

/* -------------------------------- 管理抽屉 -------------------------------- */
function syncScrim() {
  const panelOpen = isNarrow() && !S.panelOff;
  const drawerOpen = !$('#drawer').hidden;
  $('#scrim').hidden = !(panelOpen || drawerOpen);
}
function closeDrawer() {
  const d = $('#drawer');
  d.hidden = true; d.innerHTML = '';
  if (d._prev && document.contains(d._prev)) { d._prev.focus(); d._prev = null; }
  syncScrim();
}
function openDrawer(html) {
  const d = $('#drawer');
  const ae = document.activeElement;
  d._prev = ae && ae !== document.body && document.contains(ae) ? ae : null;
  d.innerHTML = html; d.hidden = false; $('#scrim').hidden = false;
  d.querySelector('.close').onclick = closeDrawer;
  const first = d.querySelector('input, textarea, select, .close');
  if (first) first.focus();
  d.onkeydown = (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); closeDrawer(); return; }
    if (e.key !== 'Tab') return;
    const items = $$('button:not([disabled]), input:not([disabled]), select, textarea, a[href]', d)
      .filter(el => el.offsetParent !== null);
    if (!items.length) return;
    const f = items[0], last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === f) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); f.focus(); }
  };
}
$('#scrim').onclick = () => { closeDrawer(); if (isNarrow() && !S.panelOff) togglePanel(); };
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDrawer(); });

async function openChatDrawer(u) {
  const d = await api('/api/chat?username=' + encodeURIComponent(u) + '&limit=1');
  const c = d.chat;
  const tags = JSON.parse(c.tags || '[]');
  openDrawer(`
    <button class="btn btn-sm btn-ghost close">关闭</button>
    <div style="display:flex;gap:10px;align-items:center;margin-bottom:4px">${avatar(u, c.name, 40, !c.is_group)}<h3 style="margin:0">${esc(c.name)}</h3></div>
    <div class="sub">${esc(u)} · ${(c.msg_count || 0).toLocaleString()} 条 · 成员 ${c.members}</div>
    <div class="field"><label>名称</label>
      <div style="display:flex;gap:6px;align-items:center">
        <input class="input" id="mname" value="${esc(c.name)}" style="flex:1">
        <button class="btn btn-sm" id="msug">AI 建议</button>
      </div>
      ${/@chatroom$/.test(u) && c.name === u ? '<div class="caption muted" style="margin-top:4px">迁移只带消息不带群名：可手动填写，或让 AI 读群消息起候选名。</div>' : ''}
      <div class="caption muted" id="msugwhy" style="margin-top:4px"></div></div>
    <div class="field"><label>标签</label>
      <div class="tagbox" id="tb">${tags.map((t, i) => `<span class="chip">${esc(t)}<button data-i="${i}" aria-label="移除标签">×</button></span>`).join('')}
        <input id="tn" placeholder="新标签"><button class="btn btn-sm" id="ta">＋</button></div></div>
    <div class="field"><label>分类</label>
      ${ddHtml('mcat', [{ v: '', label: '跟随自动（' + (c.auto_category || c.category || '—') + '）' }]
        .concat(['客户群', '同事群', '同业群', '家人群', '其他群', '公众号', '单聊'].map(x => ({ v: x, label: x }))),
        c.manual_category ? c.category : '', { style: 'width:100%' })}</div>
    <div class="field"><label>机构</label><input class="input" id="morg" value="${esc(c.org || '')}"></div>
    <div class="field"><label>项目</label><input class="input" id="mproj" value="${esc(c.project || '')}"></div>
    <div class="field"><label>备注</label><textarea class="input" id="mnote">${esc(c.note || '')}</textarea></div>
    <div class="field"><label>状态</label>
      <div class="seg" id="mst">${[['active', '正常'], ['archived', '归档'], ['ignored', '忽略']].map(([v, l]) =>
        `<button data-v="${v}" class="${(c.status || 'active') === v ? 'on' : ''}">${l}</button>`).join('')}</div></div>
    <div class="actions"><button class="btn btn-primary" id="msave">保存</button></div>`);
  let cur = tags.slice(), status = c.status || 'active';
  const paint = () => {
    $$('#tb .chip').forEach(n => n.remove());
    cur.forEach((t, i) => $('#tb').insertAdjacentHTML('afterbegin', `<span class="chip">${esc(t)}<button data-i="${i}" aria-label="移除标签">×</button></span>`));
    $$('#tb .chip button').forEach(b => b.onclick = () => { cur.splice(Number(b.dataset.i), 1); paint(); });
  };
  paint();
  const add = () => { const v = $('#tn').value.trim(); if (v && !cur.includes(v)) cur.push(v); $('#tn').value = ''; paint(); };
  $('#ta').onclick = add;
  $('#tn').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } };
  $('#mst').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; status = b.dataset.v; $$('#mst button').forEach(x => x.classList.toggle('on', x === b)); };
  $('#msug').onclick = async () => {
    const why = $('#msugwhy');
    why.textContent = 'AI 读群消息中…';
    $('#msug').disabled = true;
    try {
      const r = await api('/api/chat/rename-suggest', { method: 'POST', body: JSON.stringify({ chat: u }) });
      if (r.error) { why.textContent = r.error; return; }
      $('#mname').value = r.name || '';
      why.textContent = r.reason ? '依据：' + r.reason : '';
    } catch (e) { why.textContent = e.message; }
    finally { $('#msug').disabled = false; }
  };
  $('#msave').onclick = async () => {
    await api('/api/manage/chat', { method: 'POST', body: JSON.stringify({ username: u, patch: {
      tags: cur, status, category: $('#mcat').dataset.value, org: $('#morg').value.trim(),
      project: $('#mproj').value.trim(), note: $('#mnote').value.trim(),
      name: $('#mname').value.trim() === c.name ? undefined : $('#mname').value.trim(),
    } }) });
    toast('已保存'); closeDrawer(); renderTab();
  };
}

async function runSummary(chat, days) {
  const box = $('#sumBox');
  if (!box) return;
  box.innerHTML = '<div class="caption muted">正在总结…</div>';
  const useModel = !!(S.models && S.models.active);
  const r = await api('/api/summarize', { method: 'POST', body: JSON.stringify({ chat, days, useModel }) });
  if (r.empty) { box.innerHTML = '<div class="caption muted">这段时间没有消息。</div>'; return; }
  const d10 = (t) => new Date(t * 1000).toISOString().slice(5, 10);
  box.innerHTML = `<div class="card" style="padding:10px 12px;background:var(--surface-hover)">
    <div class="caption muted" style="margin-bottom:6px">${r.counts.messages} 条 · 我 ${r.counts.mine} 条 · ${r.mode === 'model' ? '模型 ' + esc(r.model || '') : '本地抽取'}</div>
    ${r.summary ? `<div class="caption" style="white-space:pre-wrap">${esc(r.summary)}</div>` : `
      ${r.topics.length ? `<div class="tagbox" style="margin-bottom:8px">${r.topics.map(t => `<span class="chip">${esc(t.text)}</span>`).join('')}</div>` : ''}
      ${r.key.length ? `<div class="caption muted" style="margin-bottom:4px">关键句</div>${r.key.slice(0, 5).map(k =>
        `<div class="caption" style="padding:4px 0;border-bottom:1px solid var(--surface-border)"><span class="mono faint">${d10(k.ts)} ${esc(k.who)}</span><br>${esc(k.text)}</div>`).join('')}` : ''}
      ${r.todos.length ? `<div class="caption muted" style="margin:8px 0 4px">待我处理</div>${r.todos.map(t => `<div class="caption" style="padding:4px 0">${esc(t.text)}</div>`).join('')}` : ''}`}
    ${r.modelError ? `<div class="caption" style="color:var(--destructive);margin-top:6px">模型失败：${esc(r.modelError)}（已回落本地）</div>` : ''}
    <div class="caption faint" style="margin-top:8px">${esc(r.note || '')}</div>
  </div>`;
}

/* -------------------------------- 通讯录 -------------------------------- */
async function tabContacts(panel, body) {
  const PAGE = 50;
  const qs = new URLSearchParams({ q: S.ctQuery, relation: S.ctRel, tag: S.ctTag, sort: S.ctSort, order: S.ctOrder, limit: String(PAGE), offset: String(S.ctOffset) });
  const data = await api('/api/contacts?' + qs);
  const tags = (await api('/api/tags')).tags || [];
  const list = data.contacts || [];
  const rels = ['', '客户', '同事', '家人', '群友', '服务号', '其他'];

  panel.innerHTML = `
    <div class="panel-head"><div class="panel-title"><span class="title-sm">通讯录</span><span class="caption muted">${data.total.toLocaleString()}</span></div>
      ${searchHtml('ctq', S.ctQuery, '搜索姓名 / 微信号', { sm: true })}</div>
    <div class="panel-body">
      <div class="navgroup">按关系</div>
      ${rels.map(r => `<button class="navitem ${S.ctRel === r ? 'on' : ''}" data-rel="${r}">${icon(r ? 'Tag' : 'Users', 15)} ${r || '全部'}</button>`).join('')}
      <div class="navgroup">按标签</div>
      <button class="navitem ${!S.ctTag ? 'on' : ''}" data-tag="">${icon('Tag', 15)} 全部</button>
      ${tags.map(t => `<button class="navitem ${S.ctTag === t.tag ? 'on' : ''}" data-tag="${esc(t.tag)}">${icon('Tag', 15)} ${esc(t.tag)}<span class="sp"></span><span class="caption muted">${t.contacts}</span></button>`).join('')}
    </div>`;
  $$('[data-rel]', panel).forEach(b => b.onclick = () => { S.ctRel = b.dataset.rel; S.ctOffset = 0; renderTab(); });
  $$('[data-tag]', panel).forEach(b => b.onclick = () => { S.ctTag = b.dataset.tag; S.ctOffset = 0; renderTab(); });
  bindSearch('ctq', (v) => { S.ctQuery = v; S.ctOffset = 0; renderTab(); });

  body.innerHTML = `<div class="content">
    <div class="section">
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:12px">
        <h2 style="margin:0">联系人</h2><span class="caption muted">${list.length} / ${data.total.toLocaleString()}</span>
        <span style="flex:1"></span>
        ${ddHtml('ctsort', [['msgs', '按消息量'], ['last', '按最后互动'], ['name', '按姓名']].map(([v, l]) => ({ v, label: l })), S.ctSort, { sm: true, style: 'width:132px' })}
        <button class="btn btn-sm" id="ctorder">${S.ctOrder === 'desc' ? '↓ 降序' : '↑ 升序'}</button>
        <button class="btn btn-sm" id="ctexport">${icon('Download', 14)} 导出</button>
      </div>
      <div id="ctSel"></div>
      <div class="card" style="overflow-x:auto">
        <table class="table">
          <thead><tr><th style="width:32px"><input type="checkbox" id="ctAll" aria-label="全选"></th><th>姓名</th><th>关系</th><th>机构</th><th>标签</th><th style="text-align:right">消息</th><th>最后互动</th><th>备注</th></tr></thead>
          <tbody>${list.map(c => `<tr data-u="${esc(c.username)}" tabindex="0" style="cursor:pointer">
            <td><input type="checkbox" data-cs="${esc(c.username)}" ${S.ctSel.has(c.username) ? 'checked' : ''} aria-label="选择"></td>
            <td><div style="display:flex;gap:8px;align-items:center">${avatar(c.username, c.name, 28, true)}
              <div style="min-width:0"><div style="font-weight:550">${esc(c.name)}</div><div class="caption muted mono">${esc(c.alias || c.nick || c.username)}</div></div></div></td>
            <td><span class="chip ${c.relation === '客户' ? 'brand' : c.relation === '家人' ? 'success' : c.relation === '服务号' ? '' : 'info'}">${esc(c.relation || '—')}</span></td>
            <td class="muted">${esc(c.org || '—')}</td>
            <td>${(c.tags || []).map(x => `<span class="chip">${esc(x)}</span>`).join('') || '<span class="faint">—</span>'}</td>
            <td class="mono" style="text-align:right">${(c.msgs || 0).toLocaleString()}</td>
            <td class="muted caption">${rel(c.lastTs)}</td>
            <td><div class="note-cell" title="${esc(c.note || '')}">${esc(c.note || '')}</div></td>
          </tr>`).join('') || `<tr><td colspan="8">${stateBlock({ title: '没有匹配的联系人', desc: '换个词或清掉筛选。', actions: [{ id: 'ctClear', label: '清除筛选' }] })}</td></tr>`}</tbody>
        </table>
        ${data.total > PAGE ? `<div class="pager"><span class="info">第 ${S.ctOffset + 1}–${Math.min(S.ctOffset + PAGE, data.total)} / ${data.total.toLocaleString()}</span>
          <button class="btn btn-sm" id="ctPrev" ${S.ctOffset === 0 ? 'disabled' : ''}>上一页</button>
          <button class="btn btn-sm" id="ctNext" ${S.ctOffset + PAGE >= data.total ? 'disabled' : ''}>下一页</button></div>` : ''}
      </div>
    </div></div>`;
  bindActs({ ctClear: () => { S.ctQuery = S.ctRel = S.ctTag = ''; S.ctOffset = 0; renderTab(); } }, body);
  bindDd('ctsort', (v) => { S.ctSort = v; S.ctOffset = 0; renderTab(); });
  $('#ctorder').onclick = () => { S.ctOrder = S.ctOrder === 'desc' ? 'asc' : 'desc'; renderTab(); };
  $('#ctexport').onclick = () => download('contacts.csv', toCsv(list.map(c => ({ 姓名: c.name, 关系: c.relation, 机构: c.org, 标签: (c.tags || []).join('|'), 消息: c.msgs, 备注: c.note }))));
  const pv = $('#ctPrev'), nx = $('#ctNext');
  if (pv) pv.onclick = () => { S.ctOffset = Math.max(0, S.ctOffset - PAGE); renderTab(); };
  if (nx) nx.onclick = () => { S.ctOffset += PAGE; renderTab(); };
  $('#ctAll').onchange = (e) => { if (e.target.checked) list.forEach(c => S.ctSel.add(c.username)); else S.ctSel.clear(); renderTab(); };
  $$('tbody tr[data-u]', body).forEach(tr => {
    const openRow = () => openContactDrawer(list.find(c => c.username === tr.dataset.u));
    tr.onclick = (e) => {
      if (e.target.matches('input[type=checkbox]')) {
        const u = e.target.dataset.cs;
        if (e.target.checked) S.ctSel.add(u); else S.ctSel.delete(u);
        paintCtSel(); e.stopPropagation(); return;
      }
      openRow();
    };
    tr.onkeydown = (e) => {
      if (e.target.matches('input[type=checkbox]')) return;
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openRow(); }
    };
  });
  paintCtSel();

  function paintCtSel() {
    const box = $('#ctSel');
    if (!S.ctSel.size) { box.innerHTML = ''; return; }
    box.innerHTML = `<div class="selbar"><span>已选 ${S.ctSel.size} 人</span>
      <input id="ctTagIn" placeholder="加标签…"><button class="btn btn-sm" data-act="ctAdd">打标</button>
      ${ddHtml('ctRelIn', rels.slice(1).map(r => ({ v: r, label: r })), rels[1], { sm: true, style: 'width:104px' })}
      <button class="btn btn-sm" data-act="ctRel">设关系</button><span class="sp"></span>
      <button class="btn btn-sm" data-act="ctNone">取消</button></div>`;
    const bulk = async (patch) => {
      const r = await api('/api/manage/bulk', { method: 'POST', body: JSON.stringify({ kind: 'contact', usernames: [...S.ctSel], patch }) });
      toast('已更新 ' + r.updated + ' 人'); S.ctSel.clear(); renderTab();
    };
    bindActs({
      ctAdd: () => { const v = $('#ctTagIn').value.trim(); if (v) bulk({ tags: [v] }); },
      ctRel: () => bulk({ relation: $('#ctRelIn').dataset.value }),
      ctNone: () => { S.ctSel.clear(); renderTab(); },
    }, box);
  }
}

function openContactDrawer(c) {
  if (!c) return;
  const RELS = ['', '客户', '同事', '家人', '群友', '服务号', '其他'];
  openDrawer(`
    <button class="btn btn-sm btn-ghost close">关闭</button>
    <div style="display:flex;gap:10px;align-items:center;margin-bottom:4px">${avatar(c.username, c.name, 40, true)}<h3 style="margin:0">${esc(c.name)}</h3></div>
    <div class="sub">${esc(c.username)}${c.alias ? ' · ' + esc(c.alias) : ''} · ${(c.msgs || 0).toLocaleString()} 条</div>
    <div id="relBox" class="card" style="padding:10px 12px;margin-bottom:14px;background:var(--surface-hover)"><span class="caption muted">关系分析加载中…</span></div>
    <div class="field"><label>标签</label><div class="tagbox" id="tb">${(c.tags || []).map((t, i) => `<span class="chip">${esc(t)}<button data-i="${i}" aria-label="移除标签">×</button></span>`).join('')}
      <input id="tn" placeholder="新标签"><button class="btn btn-sm" id="ta">＋</button></div></div>
    <div class="field"><label>关系</label>${ddHtml('mrel', RELS.map(r => ({ v: r, label: r || '跟随自动' })), c.relation || '', { style: 'width:100%' })}</div>
    <div class="field"><label>机构</label><input class="input" id="morg" value="${esc(c.org || '')}"></div>
    <div class="field"><label>备注</label><textarea class="input" id="mnote">${esc(c.note || '')}</textarea></div>
    <div class="actions"><button class="btn btn-primary" id="msave">保存</button><button class="btn" id="mopen">打开会话</button></div>`);
  loadRelationBox($('#relBox'), 'person', c.username);
  let cur = (c.tags || []).slice();
  const paint = () => {
    $$('#tb .chip').forEach(n => n.remove());
    cur.forEach((t, i) => $('#tb').insertAdjacentHTML('afterbegin', `<span class="chip">${esc(t)}<button data-i="${i}" aria-label="移除标签">×</button></span>`));
    $$('#tb .chip button').forEach(b => b.onclick = () => { cur.splice(Number(b.dataset.i), 1); paint(); });
  };
  paint();
  const add = () => { const v = $('#tn').value.trim(); if (v && !cur.includes(v)) cur.push(v); $('#tn').value = ''; paint(); };
  $('#ta').onclick = add;
  $('#tn').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } };
  $('#msave').onclick = async () => {
    await api('/api/manage/contact', { method: 'POST', body: JSON.stringify({ username: c.username, patch: {
      tags: cur, relation: $('#mrel').dataset.value, org: $('#morg').value.trim(), note: $('#mnote').value.trim(),
    } }) });
    toast('已保存'); closeDrawer(); renderTab();
  };
  $('#mopen').onclick = () => { S.chat = c.username; S.tab = 'chats'; closeDrawer(); render(); };
}

/* --------------------------------- 雷达 --------------------------------- */
async function tabRadar(panel, body) {
  const d = await api('/api/mentions');
  const list = d.mentions || [];
  panel.innerHTML = `<div class="panel-head"><div class="panel-title"><span class="title-sm">雷达</span><span class="caption muted">${list.length}</span></div></div>
    <div class="panel-body"><div class="navgroup">说明</div>
      <div class="caption muted" style="padding:0 8px">只统计 source 里 atuserlist 命中我，或正文 @ 我的别名。点条目跳到会话。</div></div>`;
  body.innerHTML = `<div class="content narrow"><div class="section">
    <h2>@我 · 近 60 天</h2>
    <div class="card">${list.length ? list.map(m => `
      <div class="checkline" style="padding:12px 16px;cursor:pointer" data-open="${esc(m.chat)}">
        ${icon('Bell', 16)}
        <div style="min-width:0"><div class="label" style="font-weight:550">${esc(m.chatName)} <span class="muted caption">· ${esc(m.fromLabel)}</span></div>
          <div class="caption muted">${esc(m.text)}</div></div>
        <span class="sp"></span><span class="caption muted mono">${fmtTime(m.ts, true)}</span>
      </div>`).join('') : stateBlock({ title: '没有 @我 的消息', desc: '近 60 天群里没人 @ 你。' })}</div>
  </div></div>`;
  $$('[data-open]', body).forEach(n => n.onclick = () => { S.chat = n.dataset.open; S.tab = 'chats'; render(); });
}

/* --------------------------------- 回复 --------------------------------- */
async function tabReplies(panel, body) {
  const rep = await api('/api/replies');
  const q = await api('/api/send/queue');
  let items = rep.items || [];
  if (S.repConf) items = items.filter(i => i.confidence === S.repConf);
  if (S.repStatus) items = items.filter(i => i.status === S.repStatus);
  const CONF = { strong: '证据充分', weak: '证据偏弱', none: '未命中' };
  const STAT = { pending: '待处理', approved: '已采用', rejected: '已驳回', edited: '已改写' };
  const canSend = S.cfg && S.cfg.send && S.cfg.send.mode !== 'off' && S.cfg.redact === 'off';

  panel.innerHTML = `
    <div class="panel-head"><div class="panel-title"><span class="title-sm">回复</span><span class="caption muted">${(rep.items || []).length}</span></div></div>
    <div class="panel-body">
      <div class="navgroup">状态</div>
      ${[['', '全部'], ['pending', '待处理'], ['approved', '已采用'], ['rejected', '已驳回']].map(([v, l]) =>
        `<button class="navitem ${S.repStatus === v ? 'on' : ''}" data-rs="${v}">${icon('Inbox', 15)} ${l}</button>`).join('')}
      <div class="navgroup">证据强度</div>
      ${[['', '全部'], ['strong', '证据充分'], ['weak', '证据偏弱'], ['none', '未命中']].map(([v, l]) =>
        `<button class="navitem ${S.repConf === v ? 'on' : ''}" data-rc="${v}">${icon('Sparkles', 15)} ${l}</button>`).join('')}
    </div>
    <div class="panel-foot"><button class="btn btn-sm" id="rebuild" style="width:100%">${icon('RefreshCw', 14)} 重新生成</button></div>`;
  $$('[data-rs]', panel).forEach(b => b.onclick = () => { S.repStatus = b.dataset.rs; renderTab(); });
  $$('[data-rc]', panel).forEach(b => b.onclick = () => { S.repConf = b.dataset.rc; renderTab(); });
  $('#rebuild').onclick = async () => { await api('/api/sync', { method: 'POST' }); toast('已重建'); renderTab(); };

  const queueHtml = (q.items || []).length ? `<div class="section"><h2>发送队列 · 今日 ${q.today}/${q.config.dailyLimit}</h2>
    <div class="card" style="padding:12px"><div class="queue">${q.items.slice(0, 6).map(i => `
      <div class="qitem"><div style="min-width:0">
        <div class="qm">${esc(i.chatName)} · <span class="qstat ${i.status}">${{ pending: '待确认', sent: '已发送', failed: '失败', cancelled: '已取消' }[i.status] || i.status}</span>${i.mergedCount > 1 ? ` · <span class="chip brand">合并 ${i.mergedCount} 条</span>` : ''}${i.reason ? ' · ' + esc(i.reason) : ''}</div>
        <div class="qt">${esc(i.text)}</div>
        ${i.mergedCount > 1 ? `<details style="margin-top:6px"><summary class="caption muted" style="cursor:pointer">合并的原文 ${i.mergedCount} 条${i.coversAll === false ? ' · 草稿未覆盖全部，请核对' : ''}</summary>
          ${(i.quotes || []).map(q => `<div class="caption" style="padding:3px 0 3px 8px;border-left:2px solid var(--surface-border);margin-top:4px">${esc(q.text)}</div>`).join('')}</details>` : ''}</div>
        ${i.status === 'pending' ? `<div style="display:flex;gap:6px"><button class="btn btn-sm btn-primary" data-send="${i.id}">确认发送</button>
          <button class="btn btn-sm" data-cancel="${i.id}">取消</button></div>` : ''}
      </div>`).join('')}</div></div></div>` : '';

  body.innerHTML = `<div class="content narrow">
    ${queueHtml}
    <div class="section">
      <div class="card" style="padding:10px 14px;margin-bottom:14px;display:flex;gap:8px;align-items:center">
        ${icon('ShieldCheck', 16)}<span class="caption muted">${esc(rep.redline || '草稿只由命中原文拼装；发送需人工确认。')}</span></div>
      ${items.length ? items.map(i => `
        <div class="card" style="margin-bottom:14px;overflow:hidden" data-id="${i.id}">
          <div style="padding:12px 16px;border-bottom:1px solid var(--surface-border);display:flex;gap:10px;align-items:flex-start">
            <div style="min-width:0"><div class="label" style="font-weight:600">${esc(i.chatName)} <span class="muted caption">· ${esc(i.fromLabel || '')}</span></div>
              <div class="caption muted">${fmtTime(i.ts, true)} · ${i.mention ? '@我' : ''}${i.question ? ' 提问' : ''}</div>
              <div style="margin-top:6px;white-space:pre-wrap">${esc(i.quote)}</div></div>
            <span style="flex:1"></span>
            <div style="text-align:right"><span class="chip ${i.confidence === 'strong' ? 'success' : i.confidence === 'weak' ? 'warning' : ''}">${CONF[i.confidence]}</span>
              <div class="caption muted" style="margin-top:4px">${STAT[i.status] || i.status}</div></div>
          </div>
          <div style="padding:14px 16px">
            ${i.draft ? `<div class="card" style="padding:10px 12px;background:var(--surface-hover);border:1px solid color-mix(in oklab, var(--brand) 26%, transparent);border-radius:var(--radius-lg);white-space:pre-wrap">${esc(i.draft)}</div>`
              : '<div class="caption muted">没有命中可用证据，不出草稿，留给人判断。</div>'}
            ${(i.evidence || []).length ? `<div class="evbox" style="margin-top:12px"><div class="caption muted" style="margin-bottom:6px">命中原文 ${i.evidence.length} 条</div>
              ${i.evidence.map((e, k) => `<div class="caption evline ${k >= 2 ? 'ev-hidden' : ''}" style="padding:6px 0 6px 10px;border-left:2px solid var(--surface-border);margin-bottom:4px">
                <span class="mono faint">${esc(e.chatName)} · ${fmtTime(e.ts, true)}</span><br>${esc(e.text)}</div>`).join('')}
              ${i.evidence.length > 2 ? '<button class="btn btn-sm btn-ghost" data-more>展开全部</button>' : ''}</div>` : ''}
          </div>
          <div style="padding:10px 16px;border-top:1px solid var(--surface-border);display:flex;gap:6px;flex-wrap:wrap">
            <button class="btn btn-sm btn-primary" data-a="copy" ${i.draft ? '' : 'disabled'}>${icon('Copy', 13)} 采用并复制</button>
            <button class="btn btn-sm" data-a="send" ${i.draft && canSend ? '' : 'disabled'}>${icon('Send', 13)} 发送到微信</button>
            <button class="btn btn-sm" data-a="approve">已回复</button>
            <button class="btn btn-sm btn-ghost" data-a="reject">驳回</button>
            ${i.status !== 'pending' ? '<button class="btn btn-sm btn-ghost" data-a="reset">撤销</button>' : ''}
          </div>
        </div>`).join('') : stateBlock({ title: '没有待回复事件', desc: '群里只认 @我，单聊只认有来回的提问。', actions: [{ id: 'goRadar', label: '看需要我', primary: true }] })}
    </div></div>`;
  bindActs({ goRadar: () => { S.tab = 'need'; render(); } }, body);
  $$('[data-more]', body).forEach(b => b.onclick = () => {
    const box = b.closest('.evbox');
    const hidden = $$('.ev-hidden', box).length > 0;
    $$('.evline', box).forEach((n, k) => n.classList.toggle('ev-hidden', k >= 2 && !hidden));
    b.textContent = hidden ? '收起' : '展开全部';
  });
  $$('[data-send]', body).forEach(b => b.onclick = async () => {
    b.disabled = true; b.textContent = '发送中…';
    const r = await api('/api/send/confirm', { method: 'POST', body: JSON.stringify({ id: b.dataset.send }) });
    toast(r.ok ? '已发送并核对' : ('未发送：' + r.reason)); renderTab();
  });
  $$('[data-cancel]', body).forEach(b => b.onclick = async () => {
    await api('/api/send/cancel', { method: 'POST', body: JSON.stringify({ id: b.dataset.cancel }) }); toast('已取消'); renderTab();
  });
  $$('.card[data-id]', body).forEach(card => {
    const item = (rep.items || []).find(x => x.id === card.dataset.id);
    $$('[data-a]', card).forEach(b => b.onclick = async () => {
      const a = b.dataset.a;
      if (a === 'copy') { await navigator.clipboard.writeText(item.draft); toast('已复制，去微信粘贴发送'); return; }
      if (a === 'send') {
        await api('/api/send', { method: 'POST', body: JSON.stringify({ chat: item.chat, text: item.draft, source: 'reply', expectTs: item.ts }) });
        toast('已入队'); renderTab(); return;
      }
      await api('/api/replies', { method: 'POST', body: JSON.stringify({ id: item.id, action: a }) });
      toast('已更新'); renderTab();
    });
  });
}

/* ------------------------------ 关系摘要块 ------------------------------ */
async function loadRelationBox(box, kind, key) {
  if (!box) return;
  try {
    const r = await api(`/api/relation?kind=${kind}&key=${encodeURIComponent(key)}`);
    if (r.error) { box.innerHTML = `<span class="caption muted">${esc(r.error)}</span>`; return; }
    const metrics = kind === 'group'
      ? `我占比 ${r.share}% · @我 ${r.mentions} 次 · 活跃 ${r.activeDays} 天`
      : `双向 ${r.balance}% · 我回复中位 ${r.replyMedian == null ? '—' : r.replyMedian + ' 秒'} · 共同群 ${r.sharedGroups}`;
    box.innerHTML = `
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
        <span class="caption muted">与我的关系</span><span style="flex:1"></span>
        <span class="chip ${r.score >= 70 ? 'success' : r.score >= 45 ? 'brand' : ''}">${esc(r.band)} ${r.score}</span>
      </div>
      <div class="caption">${r.manual.relation ? `<span class="chip brand">${esc(r.manual.relation)}</span> ` : ''}${kind === 'group' ? esc(r.role) : esc(r.relation || '')} <span class="mono">${stars(r.manual.importance)}</span></div>
      <div class="caption muted" style="margin-top:4px">${metrics}</div>
      ${r.manual.note ? `<div class="caption muted" style="margin-top:4px">${esc(r.manual.note)}</div>` : ''}
      <button class="btn btn-sm" style="width:100%;margin-top:8px" data-act="editRel">修改关系</button>`;
    bindActs({ editRel: () => openRelationDrawer(kind, key) }, box);
  } catch (e) {
    box.innerHTML = `<span class="caption muted">关系分析不可用</span>`;
  }
}

async function openRelationDrawer(kind, key) {
  const r = await api(`/api/relation?kind=${kind}&key=${encodeURIComponent(key)}`);
  if (r.error) return toast(r.error);
  const rows = kind === 'group'
    ? [['消息总数', r.total], ['我的发言', `${r.mine}（${r.share}%）`], ['近 30 天', r.m30],
       ['@我 / 已回', `${r.mentions} / ${r.mentionsReplied}`], ['我发起话题', r.myStarts],
       ['活跃天数', r.activeDays], ['我的角色', r.role], ['最后互动', rel(r.last)]]
    : [['消息总数', r.total], ['我 / 对方', `${r.mine} / ${r.theirs}`], ['双向平衡', r.balance + '%'],
       ['我回复中位', r.replyMedian == null ? '—' : r.replyMedian + ' 秒'],
       ['对方回复中位', r.theirMedian == null ? '—' : r.theirMedian + ' 秒'],
       ['共同群', r.sharedGroups], ['我发起占比', r.initiator == null ? '—' : r.initiator + '%'],
       ['活跃天数', r.activeDays], ['最后互动', rel(r.last)]];
  openDrawer(`
    <button class="btn btn-sm btn-ghost close">关闭</button>
    <div style="display:flex;gap:10px;align-items:center;margin-bottom:4px">${avatar(key, r.name, 40, kind === 'person')}<h3 style="margin:0">${esc(r.name)}</h3></div>
    <div class="sub">${kind === 'group' ? '群' : '联系人'} · 自动强度 ${r.score} / 100 · ${esc(r.band)}</div>
    <div class="card" style="padding:4px 14px;margin-bottom:16px">
      ${rows.map(([k, v]) => `<div class="checkline" style="padding:7px 0"><span class="caption muted">${esc(k)}</span><span class="sp"></span><span class="caption mono">${esc(String(v))}</span></div>`).join('')}
    </div>
    <div class="caption muted" style="margin-bottom:12px">以上由聊天记录自动算出，不可编辑。下面是你的人工判定，会覆盖自动结论。</div>
    <div class="field"><label>关系标签</label>
      <input class="input" id="rRel" value="${esc(r.manual.relation || '')}" placeholder="如 核心客户 / 老同学 / 家人"></div>
    <div class="field"><label>重要度</label>
      <div class="seg" id="rImp">${[0, 1, 2, 3].map(n => `<button data-v="${n}" class="${(r.manual.importance || 0) === n ? 'on' : ''}">${n === 0 ? '不设' : '★'.repeat(n)}</button>`).join('')}</div></div>
    <div class="field"><label>关系备注</label>
      <textarea class="input" id="rNote" placeholder="怎么认识的、什么事找TA、注意事项">${esc(r.manual.note || '')}</textarea></div>
    <div class="actions"><button class="btn btn-primary" id="rSave">保存</button>
      <button class="btn" id="rClear">清除人工判定</button></div>`);
  let imp = r.manual.importance || 0;
  $('#rImp').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; imp = Number(b.dataset.v); $$('#rImp button').forEach(x => x.classList.toggle('on', x === b)); };
  const save = async (patch) => {
    await api('/api/relation', { method: 'POST', body: JSON.stringify(Object.assign({ kind, key }, patch)) });
    toast('已保存'); closeDrawer(); renderTab();
  };
  $('#rSave').onclick = () => save({ relation: $('#rRel').value.trim(), importance: imp, note: $('#rNote').value.trim() });
  $('#rClear').onclick = () => save({ relation: '', importance: 0, note: '' });
}

/* --------------------------------- 本体 --------------------------------- */

function loadScript(src) {
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.onload = res; s.onerror = () => rej(new Error('脚本加载失败：' + src));
    document.head.appendChild(s);
  });
}
/** G6 1.3MB 只在首次进本体页时加载，其余页签省掉解析成本 */
async function ensureGraphLibs() {
  if (!window.G6) await loadScript('/vendor/g6.min.js');
  if (!window.WXGraph) await loadScript('/graph.js');
}

async function tabGraph(panel, body) {
  if (S.graphView === 'relations') return tabRelations(panel, body);
  if (S.graphView === 'persona') return tabPersona(panel, body);
  await ensureGraphLibs();
  if (!window.WXGraph) throw new Error('图谱模块未加载（web/graph.js）');
  if (!S.g) S.g = WXGraph.defaultState();
  const g = S.g;
  if (!S.onto) {
    const o = await api('/api/ontology');
    S.onto = o.ontology || { nodes: [], edges: [] };
    S.ontoStats = o.stats || {};
  }
  const onto = S.onto;
  if (!onto.nodes.length) {
    panel.innerHTML = '';
    body.innerHTML = `<div class="content">${stateBlock({ title: '还没有本体数据', desc: '先在 设置 → 服务 里跑一次构建。' })}</div>`;
    return;
  }
  const view = WXGraph.buildView(onto, g);
  const typeCount = {}, catCount = {}, relCount = {};
  onto.nodes.forEach(n => { typeCount[n.type] = (typeCount[n.type] || 0) + 1; if (n.type === 'group') catCount[n.category || '其他群'] = (catCount[n.category || '其他群'] || 0) + 1; });
  onto.edges.forEach(e => { relCount[e.type] = (relCount[e.type] || 0) + 1; });
  const pal = WXGraph.palette();
  const VIEWS = [
    { v: 'radial', label: '辐射（我在中心）', layout: 'radial', combo: 'none' },
    { v: 'cat', label: '分类聚合', layout: 'combo', combo: 'category' },
    { v: 'org', label: '机构聚合', layout: 'combo', combo: 'org' },
    { v: 'role', label: '角色聚合', layout: 'combo', combo: 'role' },
    { v: 'force', label: '力导向', layout: 'force', combo: 'none' },
    { v: 'grid', label: '网格（按消息量）', layout: 'grid', combo: 'none' },
    { v: 'circle', label: '圆形', layout: 'circular', combo: 'none' },
  ];
  const curView = (VIEWS.find(v => v.layout === g.layout && v.combo === g.combo) || VIEWS[0]).v;
  const LABELS = [{ v: 'key', label: '标签：关键节点' }, { v: 'all', label: '标签：全部' }, { v: 'none', label: '标签：关闭' }];

  panel.innerHTML = `<div class="panel-head">
      <div class="panel-title"><span class="title-sm">本体</span><span class="caption muted">${view.stats.nodes}</span></div>
      <div class="seg" id="gv"><button data-v="graph" class="on">图谱</button><button data-v="relations">关系</button><button data-v="persona">人设</button></div>
    </div>
    <div class="panel-body">
      <div class="navgroup">视图</div>
      <div style="padding:0 8px 6px">${ddHtml('gView', VIEWS.map(v => ({ v: v.v, label: v.label })), curView, { sm: true })}</div>
      <div style="padding:0 8px 6px">${ddHtml('gLabels', LABELS, g.labels, { sm: true })}</div>
      <div class="navgroup">实体类型</div>
      ${Object.entries(WXGraph.TYPE_LABEL).map(([k, v]) => `<label class="navitem" style="cursor:pointer">
        <input type="checkbox" data-gtype="${k}" ${g.types.includes(k) ? 'checked' : ''} ${k === 'me' ? 'disabled' : ''}>
        <i class="gdot" style="background:${k === 'group' ? pal.cats['其他群'] : pal.types[k]}"></i> ${v}
        <span class="sp"></span><span class="caption muted">${typeCount[k] || 0}</span></label>`).join('')}
      ${g.types.includes('person') ? `<div class="navblock">
        <div class="caption muted" style="display:flex;justify-content:space-between"><span>联系人上限</span><span class="mono">${g.personLimit}</span></div>
        <input type="range" id="gPL" min="10" max="600" step="10" value="${g.personLimit}">
        <div class="caption faint">按互动量取前 N，双击群可临时展开其成员。</div></div>` : ''}
      <div class="navgroup">群分类</div>
      ${WXGraph.CAT_ORDER.filter(c => catCount[c]).map(c => `<label class="navitem" style="cursor:pointer">
        <input type="checkbox" data-gcat="${esc(c)}" ${g.cats.includes(c) ? 'checked' : ''}> ${esc(c)}
        <span class="sp"></span><span class="caption muted">${catCount[c]}</span></label>`).join('')}
      <div class="navgroup">关系</div>
      ${Object.keys(WXGraph.REL_COLOR_VAR).map(r => `<label class="navitem" style="cursor:pointer" title="${esc(WXGraph.REL_LABEL[r])}">
        <input type="checkbox" data-grel="${esc(r)}" ${g.rels.includes(r) ? 'checked' : ''}>
        <i class="gline" style="background:${pal.rels[r]}"></i> ${esc(r)}
        <span class="sp"></span><span class="caption muted">${relCount[r] || 0}</span></label>`).join('')}
      <div class="navgroup">筛选</div>
      <div style="padding:0 8px 6px"><div class="seg" id="gAct">
        ${[['all', '全部'], ['7', '7 天'], ['30', '30 天'], ['90', '90 天']].map(([v, l]) => `<button data-v="${v}" class="${g.active === v ? 'on' : ''}">${l}</button>`).join('')}
      </div></div>
      <div class="navitem"><span class="caption">最少消息</span><span class="sp"></span>
        <input class="input" id="gMin" type="number" min="0" value="${g.minMsgs}" style="width:64px;height:26px"></div>
      <label class="navitem" style="cursor:pointer"><input type="checkbox" data-gonly="pending" ${g.only.pending ? 'checked' : ''}> 只看待我回复</label>
      <label class="navitem" style="cursor:pointer"><input type="checkbox" data-gonly="pinned" ${g.only.pinned ? 'checked' : ''}> 只看置顶</label>
      <label class="navitem" style="cursor:pointer"><input type="checkbox" data-gonly="tagged" ${g.only.tagged ? 'checked' : ''}> 只看已打标</label>
      <div style="padding:8px"><button class="btn btn-sm" style="width:100%" data-act="gReset">重置视图</button></div>
    </div>`;

  const egoNode = g.ego ? onto.nodes.find(n => n.id === g.ego.id) : null;
  body.innerHTML = `<div class="content gpage">
    <div class="gbar">
      ${searchHtml('gQ', g.query, '搜索节点，回车定位', { sm: true })}
      ${egoNode ? `<span class="chip brand">聚焦：${esc(egoNode.label)} · ${g.ego.depth} 跳</span>
        <div class="seg" id="gDepth">${[1, 2, 3].map(d => `<button data-v="${d}" class="${g.ego.depth === d ? 'on' : ''}">${d} 跳</button>`).join('')}</div>
        <button class="btn btn-sm btn-ghost" data-act="gEgoOff">退出聚焦</button>` : ''}
      <span class="sp"></span>
      <span class="caption muted" id="gStat">${view.stats.nodes} 节点 / ${view.stats.edges} 边${view.stats.pending ? ' · 待回复 ' + view.stats.pending : ''}${view.stats.isolated ? ' · 已隐藏孤立 ' + view.stats.isolated : ''}</span>
      <button class="btn btn-sm btn-ghost" data-act="gZoomOut" title="缩小">${icon('Minus', 14)}</button>
      <button class="btn btn-sm btn-ghost" data-act="gZoomIn" title="放大">${icon('Plus', 14)}</button>
      <button class="btn btn-sm" data-act="gFit">${icon('Maximize', 13)} 适应</button>
      <button class="btn btn-sm" data-act="gFull">${icon('Expand', 13)} 全屏</button>
      <button class="btn btn-sm" data-act="gPng">${icon('Image', 13)} PNG</button>
      <button class="btn btn-sm" data-act="gJson">${icon('Download', 13)} JSON</button>
    </div>
    <div class="graphwrap" id="gw">
      <div class="glegend ${S.gLegendOff ? 'off' : ''}" id="gLegend">
        <button class="glegend-toggle" data-act="gLegend" title="${S.gLegendOff ? '展开图例' : '收起图例'}">${icon('ChevronDown', 12)} 图例</button>
        <div class="glegend-body">
        ${view.stats.byType.me ? `<span><i style="background:${pal.types.me}"></i>我</span>` : ''}
        ${WXGraph.CAT_ORDER.filter(c => view.nodes.some(n => n.data.type === 'group' && (n.data.category || '其他群') === c)).map(c => `<span><i style="background:${pal.cats[c]}"></i>${esc(c)} ${view.nodes.filter(n => n.data.type === 'group' && (n.data.category || '其他群') === c).length}</span>`).join('')}
        ${['person', 'org', 'project'].filter(k => view.stats.byType[k]).map(k => `<span><i style="background:${pal.types[k]}"></i>${WXGraph.TYPE_LABEL[k]} ${view.stats.byType[k]}</span>`).join('')}
        <hr class="divider" style="margin:4px 0">
        ${Object.keys(WXGraph.REL_COLOR_VAR).filter(r => view.edges.some(e => e.data.type === r)).map(r => `<span title="${esc(WXGraph.REL_LABEL[r])}"><i class="gline" style="background:${pal.rels[r]}"></i>${esc(r)}</span>`).join('')}
        </div>
      </div>
      ${view.stats.nodes ? '' : `<div class="gempty">${stateBlock({ title: '当前筛选没有节点', desc: '放宽筛选，或点左下「重置视图」。' })}</div>`}
    </div>
    <p class="caption muted" style="margin-top:8px">滚轮缩放 · 拖拽画布 · 拖动节点固定位置 · 悬停高亮邻居 · 单击看详情 · 双击展开 · 右键更多。共 ${onto.nodes.length} 个实体，按筛选取子图。</p>
  </div>`;

  $('#gv').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; S.graphView = b.dataset.v; renderTab(); };
  bindSearch('gQ', (v) => { S.g.query = v; if (S.gctl) S.gctl.search(v); }, 200);
  $('#gQ').onkeydown = async (e) => {
    if (e.key !== 'Enter') return;
    const ids = await S.gctl.search($('#gQ').value.trim());
    if (!ids.length) return toast('没有匹配的节点');
    await S.gctl.focus(ids[0]);
    openGraphNode(ids[0]);
  };
  bindDd('gView', (v) => { const x = VIEWS.find(o => o.v === v); S.g.layout = x.layout; S.g.combo = x.combo; repaintGraph(); });
  bindDd('gLabels', (v) => { S.g.labels = v; repaintGraph(); });
  $('#gAct').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; S.g.active = b.dataset.v; repaintGraph(true); };
  const pl = $('#gPL'); if (pl) pl.oninput = () => { S.g.personLimit = Number(pl.value); pl.previousElementSibling.lastElementChild.textContent = pl.value; };
  if (pl) pl.onchange = () => repaintGraph();
  $('#gMin').onchange = (e) => { S.g.minMsgs = Number(e.target.value) || 0; repaintGraph(); };
  $$('input[data-gtype]', panel).forEach(cb => cb.onchange = () => {
    const k = cb.dataset.gtype;
    S.g.types = cb.checked ? [...new Set([...S.g.types, k])] : S.g.types.filter(x => x !== k);
    repaintGraph(true);
  });
  $$('input[data-gcat]', panel).forEach(cb => cb.onchange = () => {
    const c = cb.dataset.gcat;
    S.g.cats = cb.checked ? [...S.g.cats, c] : S.g.cats.filter(x => x !== c);
    repaintGraph();
  });
  $$('input[data-grel]', panel).forEach(cb => cb.onchange = () => {
    const r = cb.dataset.grel;
    S.g.rels = cb.checked ? [...S.g.rels, r] : S.g.rels.filter(x => x !== r);
    repaintGraph();
  });
  $$('input[data-gonly]', panel).forEach(cb => cb.onchange = () => { S.g.only[cb.dataset.gonly] = cb.checked; repaintGraph(); });
  if ($('#gDepth')) $('#gDepth').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; S.g.ego.depth = Number(b.dataset.v); repaintGraph(true); };
  bindActs({
    gLegend: () => { S.gLegendOff = !S.gLegendOff; localStorage.setItem('wx.gLegendOff', S.gLegendOff ? '1' : '0'); $('#gLegend').classList.toggle('off', S.gLegendOff); },
    gReset: () => { S.g = WXGraph.defaultState(); S.gctl = null; renderTab(); },
    gEgoOff: () => { S.g.ego = null; repaintGraph(true); },
    gFit: () => S.gctl && S.gctl.fit(),
    gZoomIn: () => S.gctl && S.gctl.zoomBy(1.25),
    gZoomOut: () => S.gctl && S.gctl.zoomBy(0.8),
    gFull: () => {
      const wrap = $('#gw');
      const on = !wrap.classList.contains('gfull');
      if (on) {
        // 全屏时把画布挂到 body 下，避免受父级裁剪/变换影响
        S.gFullHome = { parent: wrap.parentNode, next: wrap.nextSibling };
        document.body.appendChild(wrap);
      } else if (S.gFullHome) {
        S.gFullHome.parent.insertBefore(wrap, S.gFullHome.next);
        S.gFullHome = null;
      }
      wrap.classList.toggle('gfull', on);
      document.body.classList.toggle('gfull-on', on);
      setTimeout(() => S.gctl && S.gctl.resize(), 60);
      setTimeout(() => S.gctl && S.gctl.fit(), 220);
    },
    gPng: async () => {
      try {
        const url = await S.gctl.png();
        const a = document.createElement('a');
        a.href = url; a.download = 'ontology-graph.png'; a.click();
        toast('已导出 PNG');
      } catch (e) { toast('导出失败：' + e.message); }
    },
    gJson: () => {
      const v = S.gctl.view;
      download('ontology-view.json', JSON.stringify({ exportedAt: new Date().toISOString(), state: S.g, nodes: v.nodes, edges: v.edges }, null, 2));
      toast('已导出当前视图');
    },
  }, document);

  if (S.gctl) { S.gctl.destroy(); S.gctl = null; }
  S.gctl = WXGraph.createController($('#gw'), {
    onSelect: (id) => { if (id) openGraphNode(id); else closeDrawer(); },
    onAction: (act, id) => graphAction(act, id),
  });
  await S.gctl.apply(view, S.g);
}

/** 只重画图和统计，不重建左侧面板（除非结构变了） */
async function repaintGraph(structural) {
  if (structural) return renderTab();
  const view = WXGraph.buildView(S.onto, S.g);
  const st = $('#gStat');
  if (st) st.textContent = `${view.stats.nodes} 节点 / ${view.stats.edges} 边${view.stats.pending ? ' · 待回复 ' + view.stats.pending : ''}${view.stats.isolated ? ' · 已隐藏孤立 ' + view.stats.isolated : ''}`;
  if (S.gctl) await S.gctl.apply(view, S.g);
}

async function graphAction(act, id) {
  const n = (S.onto.nodes || []).find(x => x.id === id);
  if (!n) return;
  if (act === 'ego') { S.g.ego = { id, depth: 1 }; return renderTab(); }
  if (act === 'expand') {
    if (n.type !== 'group') { S.g.ego = { id, depth: 1 }; return renderTab(); }
    S.g.expanded = [...new Set([...(S.g.expanded || []), id])];
    if (!S.g.rels.includes('在')) S.g.rels.push('在');
    toast('已展开「' + n.label + '」的成员');
    return repaintGraph();
  }
  if (act === 'chat') { S.tab = 'chats'; S.chat = n.key; render(); return; }
  if (act === 'rel') return openRelationDrawer(n.type === 'group' ? 'group' : 'person', n.key);
  if (act === 'copy') {
    try { await navigator.clipboard.writeText(n.key || n.id); toast('已复制 ' + (n.key || n.id)); }
    catch (e) { toast(n.key || n.id); }
  }
}

function openGraphNode(id) {
  const n = (S.onto.nodes || []).find(x => x.id === id);
  if (!n) return;
  const kind = n.type === 'group' ? 'group' : n.type === 'person' ? 'person' : null;
  const rows = [];
  if (n.type === 'group') {
    rows.push(['分类', n.category + (n.manualCategory ? '（人工）' : '')], ['机构', n.org || '—'], ['项目', n.project || '—'],
      ['成员', n.members], ['消息', n.msgs], ['近 7 / 30 天', `${n.m7} / ${n.m30}`], ['我的发言(90天)', n.mine90],
      ['最后活跃', rel(n.lastTs)], ['@我未回', n.pendingMention ? '是' : '否']);
  } else if (n.type === 'person') {
    rows.push(['角色', n.role + (n.manualRelation ? '（人工）' : '')], ['消息', n.msgs], ['单聊消息', n.directMsgs || 0],
      ['共同群', n.groups || 0], ['机构', n.org || '—'], ['最后互动', rel(n.lastTs)]);
  } else {
    rows.push(['类型', WXGraph.TYPE_LABEL[n.type] || n.type], ['关联数', (S.onto.edges || []).filter(e => e.source === id || e.target === id).length]);
  }
  const neighbors = (S.onto.edges || []).filter(e => e.source === id || e.target === id).slice(0, 12);
  openDrawer(`
    <button class="btn btn-sm btn-ghost close">关闭</button>
    <div style="display:flex;gap:10px;align-items:center;margin-bottom:4px">
      ${kind ? avatar(n.key, n.label, 40, kind === 'person') : `<span class="gdot" style="width:14px;height:14px;background:${WXGraph.palette().types[n.type]}"></span>`}
      <h3 style="margin:0">${esc(n.label)}</h3></div>
    <div class="sub">${esc(WXGraph.TYPE_LABEL[n.type] || n.type)}${n.tags && n.tags.length ? ' · ' + n.tags.map(esc).join(' / ') : ''}</div>
    <div class="card" style="padding:4px 14px;margin-bottom:14px">
      ${rows.map(([k, v]) => `<div class="checkline" style="padding:7px 0"><span class="caption muted">${esc(k)}</span><span class="sp"></span><span class="caption mono">${esc(String(v == null ? '—' : v))}</span></div>`).join('')}
    </div>
    ${n.note ? `<div class="caption muted" style="margin-bottom:12px">${esc(n.note)}</div>` : ''}
    ${kind ? '<div class="card" id="gRelBox" style="padding:12px 14px;margin-bottom:14px"></div>' : ''}
    <div class="actions" style="margin-bottom:14px">
      <button class="btn btn-primary btn-sm" data-act="nEgo">聚焦邻居</button>
      ${n.type === 'group' ? '<button class="btn btn-sm" data-act="nExpand">展开成员</button>' : ''}
      ${kind ? '<button class="btn btn-sm" data-act="nChat">打开会话</button>' : ''}
      <button class="btn btn-sm" data-act="nCopy">复制 ID</button>
    </div>
    <div class="caption muted" style="margin-bottom:6px">直接关联（${neighbors.length}）</div>
    <div class="card" style="padding:4px 10px">
      ${neighbors.map(e => {
        const otherId = e.source === id ? e.target : e.source;
        const o = (S.onto.nodes || []).find(x => x.id === otherId);
        return `<button class="row" data-goto="${esc(otherId)}" style="width:100%">
          <i class="gline" style="background:${WXGraph.palette().rels[e.type] || '#888'}"></i>
          <div class="rmain"><div class="rname">${esc(o ? o.label : otherId)}</div><div class="rsub">${esc(e.type)}</div></div>
        </button>`;
      }).join('') || '<div class="caption faint" style="padding:8px">没有关联</div>'}
    </div>`);
  bindActs({
    nEgo: () => graphAction('ego', id),
    nExpand: () => graphAction('expand', id),
    nChat: () => graphAction('chat', id),
    nCopy: () => graphAction('copy', id),
  }, $('#drawer'));
  $$('[data-goto]', $('#drawer')).forEach(b => b.onclick = async () => {
    const target = b.dataset.goto;
    closeDrawer();
    if (S.gctl) { await S.gctl.focus(target); }
    openGraphNode(target);
  });
  if (kind) loadRelationBox($('#gRelBox'), kind, n.key);
}

async function tabRelations(panel, body) {
  const kind = S.relKind || 'group';
  const d = await api(`/api/relations?kind=${kind}&q=${encodeURIComponent(S.relQuery || '')}&limit=200`);
  const items = d.items || [];
  panel.innerHTML = `<div class="panel-head">
      <div class="panel-title"><span class="title-sm">本体</span><span class="caption muted">${d.total}</span></div>
      <div class="seg" id="gv"><button data-v="graph">图谱</button><button data-v="relations" class="on">关系</button><button data-v="persona">人设</button></div>
      <div class="seg" id="rk"><button data-v="group" class="${kind === 'group' ? 'on' : ''}">群 ↔ 我</button><button data-v="person" class="${kind === 'person' ? 'on' : ''}">联系人 ↔ 我</button></div>
      ${searchHtml('rq', S.relQuery, '搜索名称', { sm: true })}
    </div>
    <div class="panel-body">${items.slice(0, 60).map(x => `
      <button class="row" data-rel="${esc(x.key)}">
        ${avatar(x.key, x.name, 28, kind === 'person')}
        <div class="rmain"><div class="rname">${esc(x.name)}</div>
          <div class="rsub">${esc(x.band)} ${x.score}${x.manual.relation ? ' · ' + esc(x.manual.relation) : ''}</div></div>
        <span class="mono caption">${stars(x.manual.importance)}</span>
      </button>`).join('')}</div>`;
  $('#gv').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; S.graphView = b.dataset.v; renderTab(); };
  $('#rk').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; S.relKind = b.dataset.v; renderTab(); };
  bindSearch('rq', (v) => { S.relQuery = v; renderTab(); });
  $$('[data-rel]', panel).forEach(b => b.onclick = () => openRelationDrawer(kind, b.dataset.rel));

  const cols = kind === 'group'
    ? ['对象', '强度', '自动判定', '我占比', '@我', '活跃天', '我的标签', '重要度', '']
    : ['对象', '强度', '自动判定', '双向', '我回复中位', '共同群', '我的标签', '重要度', ''];
  body.innerHTML = `<div class="content">
    <div class="section">
      <h2>${kind === 'group' ? '群 ↔ 我' : '联系人 ↔ 我'}</h2>
      <p class="desc">强度由聊天记录算出：参与度、双向平衡、回复时延、共同群、新鲜度。人工标签与重要度会覆盖自动结论。</p>
      <div class="card" style="overflow-x:auto">
        <table class="table"><thead><tr>${cols.map(c => `<th>${c}</th>`).join('')}</tr></thead>
        <tbody>${items.map(x => `<tr data-rel="${esc(x.key)}" tabindex="0" style="cursor:pointer">
          <td><div style="display:flex;gap:8px;align-items:center">${avatar(x.key, x.name, 28, kind === 'person')}
            <div style="min-width:0"><div style="font-weight:550">${esc(x.name)}</div>
            <div class="caption muted">${kind === 'group' ? esc(x.category || '') + ' · ' + x.members + ' 人' : esc(x.relation || '')}</div></div></div></td>
          <td><span class="chip ${x.score >= 70 ? 'success' : x.score >= 45 ? 'brand' : ''}">${x.score}</span> <span class="caption muted">${esc(x.band)}</span></td>
          <td class="caption">${kind === 'group' ? esc(x.role) : (x.initiator == null ? '—' : (x.initiator > 55 ? '我常主动' : x.initiator < 45 ? '对方常主动' : '轮流发起'))}</td>
          <td class="mono caption">${kind === 'group' ? x.share + '%' : x.balance + '%'}</td>
          <td class="mono caption">${kind === 'group' ? x.mentions : (x.replyMedian == null ? '—' : x.replyMedian + 's')}</td>
          <td class="mono caption">${kind === 'group' ? x.activeDays : x.sharedGroups}</td>
          <td>${x.manual.relation ? `<span class="chip brand">${esc(x.manual.relation)}</span>` : '<span class="faint">—</span>'}</td>
          <td class="mono caption">${stars(x.manual.importance)}</td>
          <td style="text-align:right"><button class="btn btn-sm">修改</button></td>
        </tr>`).join('') || `<tr><td colspan="9">${stateBlock({ title: '没有匹配的对象', desc: '换个关键词。' })}</td></tr>`}</tbody></table>
      </div>
    </div></div>`;
  $$('tbody tr[data-rel]', body).forEach(tr => {
    const open = () => openRelationDrawer(kind, tr.dataset.rel);
    tr.onclick = open;
    tr.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } };
  });
}

/* --------------------------------- 人设 --------------------------------- */
async function tabPersona(panel, body) {
  const p = await api('/api/persona');
  S.pfList = (await api('/api/promptfiles')).files;
  const name = S.pfName || 'IDENTITY';
  const meta = S.pfList.find(f => f.name === name) || S.pfList[0];
  S.pfVersions = meta ? meta.versions : [];
  const cur = await api('/api/promptfile?name=' + name + (S.pfVer ? '&version=' + S.pfVer : ''));
  S.pfText = cur.text; S.pfVer = cur.version;
  const pr = p.profile;
  const style = p.styleManual || p.styleAuto;
  panel.innerHTML = `<div class="panel-head">
      <div class="panel-title"><span class="title-sm">本体</span><span class="caption muted">v${p.version}</span></div>
      <div class="seg" id="gv"><button data-v="graph">图谱</button><button data-v="relations">关系</button><button data-v="persona" class="on">人设</button></div>
      <button class="btn btn-sm" id="evolve" style="width:100%">${icon('RefreshCw', 14)} 立即进化</button>
    </div>
    <div class="panel-body">
      <div class="navgroup">语料</div>
      <div class="caption muted" style="padding:0 8px">${pr.msgs.toLocaleString()} 条我发出的消息 · ${(pr.chars / 1000).toFixed(1)}k 字</div>
      <div class="navgroup">进化历史</div>
      ${(p.history || []).slice(0, 12).map(h => `<div style="padding:6px 8px">
        <div class="caption" style="font-weight:550">v${h.version} · ${esc((h.at || '').slice(5, 16).replace('T', ' '))}</div>
        <div class="caption muted">${h.changes.map(esc).join('；')}</div></div>`).join('')}
    </div>`;
  $('#gv').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; S.graphView = b.dataset.v; renderTab(); };
  $('#evolve').onclick = async () => { await api('/api/persona/evolve', { method: 'POST' }); toast('已按最新语料进化'); renderTab(); };

  const confirmed = p.facts.filter(f => f.pinned || f.confirmed);
  const candidates = p.facts.filter(f => !(f.pinned || f.confirmed));
  const factRow = (f) => `
    <div class="fact" data-f="${f.id}">
      <div class="ft">${esc(f.text)}
        <div class="fm">${f.manual ? '人工写入' : '自动候选 · 出现 ' + f.n + ' 次'}${f.pinned ? ' · 已锁定' : ''}${f.confirmed && !f.manual ? ' · 已确认' : ''}</div></div>
      <button class="btn btn-sm btn-ghost" data-fa="pin" title="${f.pinned ? '解锁' : '锁定'}">${icon('Lock', 13)}</button>
      ${!f.confirmed ? `<button class="btn btn-sm" data-fa="ok">确认</button>` : ''}
      <button class="btn btn-sm btn-ghost" data-fa="del">${icon('X', 13)}</button>
    </div>`;

  body.innerHTML = `<div class="content">
    <div class="section">
      <h2>说话风格</h2>
      <p class="desc">由我的消息自动算出。改写成你自己的说法后，自动进化不再覆盖这段。</p>
      <div class="persona-style" id="styleBox">${esc(style)}</div>
      <div style="display:flex;gap:8px;margin-top:10px">
        <button class="btn btn-sm" data-act="editStyle">${icon('Bold', 13)} 改写</button>
        ${p.styleManual ? '<button class="btn btn-sm btn-ghost" data-act="resetStyle">恢复自动</button>' : ''}
        <span style="flex:1"></span>
        <span class="caption muted">${p.styleManual ? '人工版本' : '自动版本'} · 生成于 ${esc((p.generatedAt || '').slice(0, 16).replace('T', ' '))}</span>
      </div>
    </div>

    <div class="grid2">
      <div class="section">
        <h2>画像指标</h2>
        <div class="card" style="padding:4px 16px">
          ${[['中位句长', pr.medianLen + ' 字'], ['平均句长', pr.avgLen + ' 字'],
             ['短句占比（≤12字）', pr.shortShare + '%'], ['长文占比（>60字）', pr.longShare + '%'],
             ['无句末标点', pr.punctuation.none + '%'], ['问号结尾', pr.punctuation.question + '%'],
             ['表情使用率', pr.emojiRate + '%'], ['礼貌词使用率', pr.politeRate + '%'],
             ['活跃高峰', pr.peakHours.map(h => h + ':00').join(' / ')]]
            .map(([k, v]) => `<div class="checkline"><span class="caption muted">${k}</span><span class="sp"></span><span class="caption mono">${esc(String(v))}</span></div>`).join('')}
        </div>
      </div>
      <div class="section">
        <h2>分场景语气</h2>
        <div class="card" style="overflow-x:auto">
          <table class="table"><thead><tr><th>场景</th><th style="text-align:right">样本</th><th style="text-align:right">平均字数</th><th style="text-align:right">礼貌词</th><th style="text-align:right">表情</th></tr></thead>
          <tbody>${Object.entries(pr.byRelation).sort((a, b) => b[1].n - a[1].n).map(([k, v]) =>
            `<tr><td>${esc(k)}</td><td class="mono" style="text-align:right">${v.n}</td><td class="mono" style="text-align:right">${v.avgLen}</td>
             <td class="mono" style="text-align:right">${v.politeRate}%</td><td class="mono" style="text-align:right">${v.emojiRate}%</td></tr>`).join('')}</tbody></table>
        </div>
      </div>
    </div>

    <div class="section">
      <h2>用词习惯</h2>
      <div class="card" style="padding:14px 16px">
        <div class="caption muted" style="margin-bottom:6px">口头禅</div>
        <div class="tagbox">${p.phrases.map(x => `<span class="chip">${esc(x.text)}<span class="n mono">${x.n}</span></span>`).join('')}</div>
        <div class="caption muted" style="margin:12px 0 6px">常用表情</div>
        <div class="tagbox">${(pr.topEmoji || []).map(x => `<span class="chip">[${esc(x.text)}]<span class="n mono">${x.n}</span></span>`).join('')}</div>
        <div class="caption muted" style="margin:12px 0 6px">领域词</div>
        <div class="tagbox">${p.domains.map(x => `<span class="chip brand">${esc(x.text)}</span>`).join('')}</div>
      </div>
    </div>

    <div class="section">
      <h2>事实记忆</h2>
      <p class="desc">确认或锁定的条目不会被自动进化覆盖，也会写进导出的 Skill。自动候选来自我的自述句。</p>
      <div class="card" style="padding:4px 16px;margin-bottom:12px">
        ${confirmed.length ? confirmed.map(factRow).join('') : '<div class="caption muted" style="padding:14px 0">还没有确认的事实。从下面候选里挑，或自己写一条。</div>'}
      </div>
      <div style="display:flex;gap:8px;margin-bottom:14px">
        <input class="input" id="factNew" placeholder="写一条关于我的事实，如「我负责银企直联对接」">
        <button class="btn btn-primary" data-act="addFact" style="flex:none">${icon('Plus', 14)} 写入</button>
      </div>
      ${candidates.length ? `<div class="caption muted" style="margin-bottom:6px">自动候选 ${candidates.length} 条</div>
        <div class="card" style="padding:4px 16px">${candidates.map(factRow).join('')}</div>` : ''}
    </div>

    <div class="section">
      <h2>提示词文件</h2>
      <p class="desc">IDENTITY / SOUL / MEMORY 三份 Markdown，参照 openclaw 的身份文件结构。可编辑、存版本、随时切回旧版。</p>
      <div class="card" style="padding:14px 16px">
        <div class="pf-tabs" id="pfTabs">${(S.pfList || []).map(f => `<button class="btn btn-sm ${(S.pfName || 'IDENTITY') === f.name ? 'btn-primary' : ''}" data-pf="${f.name}">${f.name}.md</button>`).join('')}</div>
        <div style="display:flex;gap:8px;align-items:center;margin-bottom:8px">
          ${ddHtml('pfVer', (S.pfVersions || []).map(v => ({ v: v.id, label: (v.at || '').slice(5, 16).replace('T', ' ') + ' · ' + (v.note || '') })), S.pfVer || '', { sm: true, style: 'flex:1' })}
          <button class="btn btn-sm" data-act="pfSwitch">切到此版本</button>
          <button class="btn btn-sm" data-act="pfRegen">${icon('RefreshCw', 13)} 按语料重生成</button>
        </div>
        <textarea class="input pf-editor" id="pfText">${esc(S.pfText || '')}</textarea>
        <div style="display:flex;gap:8px;margin-top:10px">
          <input class="input" id="pfNote" placeholder="版本说明，如「收紧承诺边界」" style="flex:1">
          <button class="btn btn-primary btn-sm" data-act="pfSave">保存为新版本</button>
        </div>
      </div>
    </div>

    <div class="section">
      <h2>装到别处用</h2>
      <p class="desc">导出成一个包：Skill 约束 + 结构化人设 + MCP 配置。外部 agent 装上后按「我」的口径说话。</p>
      <div class="card" style="padding:14px 16px">
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">
          <button class="btn btn-primary btn-sm" data-act="export">${icon('Download', 14)} 导出人设包</button>
          <button class="btn btn-sm" data-act="copySkill">${icon('Copy', 14)} 复制 SKILL.md</button>
          <button class="btn btn-sm" data-act="copyMcp">${icon('Plug', 14)} 复制 MCP 配置</button>
        </div>
        <div class="card mono caption" style="padding:10px 12px;background:var(--surface-hover);white-space:pre-wrap">node bin/wx persona
node bin/wx persona-export --out ~/my-persona
node bin/wx persona-fact --text "我负责银企直联对接" --pin</div>
        <div class="caption muted" style="margin-top:8px">MCP 工具：<span class="mono">get_persona</span> / <span class="mono">recall_memory</span> / <span class="mono">add_persona_fact</span>（写需 write 作用域）。</div>
        <div id="exportOut" class="caption muted" style="margin-top:8px"></div>
      </div>
    </div>
  </div>`;

  bindActs({
    editStyle: () => {
      const box = $('#styleBox');
      box.innerHTML = `<textarea class="input" id="styleTa" style="min-height:96px">${esc(style)}</textarea>
        <div style="display:flex;gap:8px;margin-top:8px"><button class="btn btn-sm btn-primary" id="styleSave">保存</button>
        <button class="btn btn-sm" id="styleCancel">取消</button></div>`;
      $('#styleSave').onclick = async () => { await api('/api/persona/style', { method: 'POST', body: JSON.stringify({ text: $('#styleTa').value }) }); toast('已保存人工版本'); renderTab(); };
      $('#styleCancel').onclick = () => renderTab();
    },
    resetStyle: async () => { await api('/api/persona/style', { method: 'POST', body: JSON.stringify({ text: '' }) }); toast('已恢复自动'); renderTab(); },
    addFact: async () => {
      const v = $('#factNew').value.trim();
      if (!v) return toast('先写内容');
      try { await api('/api/persona/fact', { method: 'POST', body: JSON.stringify({ text: v, pinned: true }) }); toast('已写入并锁定'); renderTab(); }
      catch (e) { toast(e.message); }
    },
    export: async () => {
      const r = await api('/api/persona/export', { method: 'POST', body: JSON.stringify({}) });
      $('#exportOut').textContent = '已导出 v' + r.version + ' 到 ' + r.dir + '（' + r.files.join(' / ') + '）';
      toast('人设包已导出');
    },
    copySkill: async () => { const r = await api('/api/persona/skill'); await navigator.clipboard.writeText(r.markdown); toast('SKILL.md 已复制'); },
    pfSave: async () => {
      await api('/api/promptfile', { method: 'POST', body: JSON.stringify({ name, text: $('#pfText').value, note: $('#pfNote').value }) });
      S.pfVer = null; toast('已存为新版本'); renderTab();
    },
    pfSwitch: async () => {
      await api('/api/promptfile/switch', { method: 'POST', body: JSON.stringify({ name, version: $('#pfVer').dataset.value }) });
      S.pfVer = $('#pfVer').dataset.value; toast('已切换版本'); renderTab();
    },
    pfRegen: async () => {
      const r = await api('/api/promptfile/regenerate', { method: 'POST', body: JSON.stringify({ name }) });
      toast('已生成新版本（未切换）'); S.pfVer = r.result.version; renderTab();
    },
    copyMcp: async () => {
      await navigator.clipboard.writeText(JSON.stringify({ mcpServers: { 'my-persona': { url: 'http://127.0.0.1:8788/mcp', headers: { Authorization: 'Bearer <令牌>' } } } }, null, 2));
      toast('MCP 配置已复制');
    },
  }, body);

  $$('[data-pf]', body).forEach(b => b.onclick = () => { S.pfName = b.dataset.pf; S.pfVer = null; renderTab(); });
  bindDd('pfVer', (v) => { S.pfVer = v; renderTab(); });
  $$('.fact[data-f]', body).forEach(row => {
    const id = row.dataset.f;
    const f = p.facts.find(x => x.id === id);
    $$('[data-fa]', row).forEach(b => b.onclick = async () => {
      const a = b.dataset.fa;
      if (a === 'del') { await api('/api/persona/fact/remove', { method: 'POST', body: JSON.stringify({ id }) }); toast('已移除'); }
      else if (a === 'pin') { await api('/api/persona/fact/patch', { method: 'POST', body: JSON.stringify({ id, patch: { pinned: !f.pinned, confirmed: true } }) }); toast(f.pinned ? '已解锁' : '已锁定'); }
      else { await api('/api/persona/fact/patch', { method: 'POST', body: JSON.stringify({ id, patch: { confirmed: true } }) }); toast('已确认'); }
      renderTab();
    });
  });
}

/* --------------------------------- 设置 --------------------------------- */
async function tabSettings(panel, body) {
  const st = await api('/api/status');
  S.platform = st.platform; S.caps = st.capabilities || {};
  const cfg = st.config || {};
  const [snd, tokensR, logR, scopesR, policyR, sessionsR, modelsR, auditR, rcR, updR, chatsR] = await Promise.all([
    api('/api/send/queue'), api('/api/auth/tokens'), api('/api/send/log'), api('/api/scopes'),
    api('/api/auth/policy'), api('/api/auth/sessions'), api('/api/models'),
    api('/api/audit?limit=100&q=' + encodeURIComponent(S.auditQ || '')),
    api('/api/replyconfig'), api('/api/update'), api('/api/chats'),
  ]);
  const tokens = tokensR.tokens || [];
  const logs = logR.log.slice(0, 10);
  S.scopeGroups = scopesR.groups;
  S.authPolicy = policyR;
  S.sessions = sessionsR.sessions || [];
  S.models = modelsR;
  S.audit = auditR;
  S.rc = rcR;
  S.upd = updR;
  S.rcChats = chatsR.chats || [];
  S.rcEff = {};
  await Promise.all(Object.keys(S.rc.chats || {}).map(async (u) => {
    S.rcEff[u] = await api('/api/replyconfig/effective?chat=' + encodeURIComponent(u));
  }));
  const secs = SETTING_SECTIONS;
  panel.innerHTML = `<div class="panel-head"><div class="panel-title"><span class="title-sm">设置</span></div></div>
    <div class="panel-body">${secs.map(([id, l, ic]) => `<button class="navitem ${S.settingsSection === id ? 'on' : ''}" data-sec="${id}">${icon(ic, 15)} ${l}</button>`).join('')}</div>`;
  $$('[data-sec]', panel).forEach(b => b.onclick = () => { S.settingsSection = b.dataset.sec; renderTab(); });

  const sec = S.settingsSection;
  let html = '';
  if (sec === 'service') {
    html = `
      <div class="section"><h2>对外服务</h2>
        <p class="desc">同一份本地数据，三种入口：页面、MCP、CLI。都只监听回环地址，用独立令牌鉴权。</p>
        <div class="card" style="padding:16px;margin-bottom:12px">
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px">${icon('Plug', 16)}<span class="title-sm">MCP Server</span><span class="chip success">运行中</span></div>
          <div class="card mono caption" style="padding:10px 12px;background:var(--surface-hover)">http://127.0.0.1:${st.server.port}/mcp · transport: streamable-http</div>
          <div class="caption muted" style="margin:10px 0 6px">在宿主里这样配（令牌在「鉴权与令牌」生成）：</div>
          <div class="card mono caption" style="padding:10px 12px;background:var(--surface-hover);white-space:pre-wrap">{ "mcpServers": { "wechat": {
  "url": "http://127.0.0.1:${st.server.port}/mcp",
  "headers": { "Authorization": "Bearer &lt;令牌&gt;" } } } }</div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:10px">
            ${['search_messages', 'list_chats', 'get_thread', 'list_contacts', 'get_mentions', 'suggest_reply', 'get_ontology', 'tag_chat'].map(t => `<span class="chip mono">${t}</span>`).join('')}
          </div>
        </div>
        <div class="card" style="padding:16px">
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px">${icon('Terminal', 16)}<span class="title-sm">CLI</span></div>
          <div class="card mono caption" style="padding:10px 12px;background:var(--surface-hover);white-space:pre-wrap">node bin/wx login --token &lt;令牌&gt;
node bin/wx search "联调" --limit 20
node bin/wx chats --tag CBS --json
node bin/wx suggest --chat &lt;会话id&gt;
node bin/wx export --type messages --out ./out.csv</div>
        </div>
      </div>`;
  } else if (sec === 'auth') {
    const pol = S.authPolicy || {};
    const ses = S.sessions || [];
    const STATE_LABEL = { active: '生效中', expiring: '即将到期', expired: '已过期', revoked: '已吊销' };
    const STATE_CHIP = { active: 'success', expiring: 'warning', expired: '', revoked: 'danger' };
    html = `
      <div class="section"><h2>鉴权与令牌</h2>
        <p class="desc">页面登录用本机密码；MCP / CLI 用个人访问令牌。做法对齐 GitLab / GitHub：固定前缀 + 校验和、明文只显示一次、必须有过期时间、支持轮换与吊销、记录最近使用。</p>
        ${S.newToken ? `<div class="banner" style="margin-bottom:12px">新令牌（只显示这一次）：<span class="mono">${esc(S.newToken)}</span>
          <button class="btn btn-sm" data-act="copyTok" style="margin-left:8px">复制</button></div>` : ''}
        <div class="card" style="padding:4px 16px;margin-bottom:12px">
          <div class="checkline">${icon('Lock', 15)}<span>页面登录</span><span class="sp"></span>
            <span class="caption muted">密码至少 ${pol.minPassword || 10} 位 · 失败 5 次起指数锁定</span>
            <button class="btn btn-sm" data-act="chpw">修改密码</button></div>
          <div class="checkline">${icon('ShieldCheck', 15)}<span>会话</span><span class="sp"></span>
            <span class="caption muted">${pol.sessionTtlHours || 12} 小时 · 空闲 ${pol.idleMinutes || 30} 分钟失效 · Cookie HttpOnly + SameSite=Strict</span></div>
          <div class="checkline">${icon('KeyRound', 15)}<span>令牌策略</span><span class="sp"></span>
            <span class="caption muted">前缀 <span class="mono">${esc(pol.tokenPrefix || 'wxp_')}</span> · 默认 ${pol.defaultTtlDays || 90} 天 · 最长 ${pol.maxTtlDays || 365} 天</span></div>
          ${pol.lock && pol.lock.locked ? `<div class="checkline"><span style="color:var(--destructive)">登录已锁定</span><span class="sp"></span>
            <span class="caption">${Math.ceil(pol.lock.lockedMs / 1000)} 秒后解锁</span></div>` : ''}
        </div>

        <h3 class="title-sm" style="margin:18px 0 8px">登录会话</h3>
        <div class="card" style="overflow-x:auto;margin-bottom:8px">
          <table class="table"><thead><tr><th>设备</th><th>来源</th><th>登录时间</th><th>最近活动</th><th>到期</th><th></th></tr></thead>
          <tbody>${(S.sesAll ? ses : ses.slice(0, 6)).map(x => `<tr>
            <td>${esc(x.device)}${x.current ? ' <span class="chip brand">当前</span>' : ''}</td>
            <td class="mono caption muted">${esc(x.ip || '—')}</td>
            <td class="caption muted">${rel(new Date(x.created).getTime() / 1000)}</td>
            <td class="caption muted">${rel(new Date(x.seen).getTime() / 1000)}</td>
            <td class="caption muted">${rel(new Date(x.expires).getTime() / 1000)}</td>
            <td style="text-align:right">${x.current ? '' : `<button class="btn btn-sm btn-danger" data-sesrevoke="${esc(x.id)}">下线</button>`}</td>
          </tr>`).join('') || '<tr><td colspan="6" class="caption muted" style="padding:16px">没有活动会话</td></tr>'}</tbody></table>
        </div>
        <div style="display:flex;gap:8px;align-items:center">
          <button class="btn btn-sm" data-act="sesOthers">下线其他全部会话</button>
          ${ses.length > 6 ? `<button class="btn btn-sm btn-ghost" data-act="sesToggle">${S.sesAll ? '只看最近 6 个' : '显示全部 ' + ses.length + ' 个'}</button>` : ''}
        </div>

        <h3 class="title-sm" style="margin:22px 0 8px">访问令牌</h3>
        <div class="card" style="overflow-x:auto">
          <table class="table"><thead><tr><th>名称 / 用途</th><th>能力</th><th>令牌</th><th>状态</th><th>到期</th><th>最近使用</th><th></th></tr></thead>
          <tbody>${tokens.map(t => `<tr>
            <td><div style="font-weight:550">${esc(t.name)}</div>${t.description ? `<div class="caption muted">${esc(t.description)}</div>` : ''}</td>
            <td>${t.scopes.slice(0, 3).map(x => `<span class="chip">${esc(x)}</span>`).join(' ')}${t.scopes.length > 3 ? ` <span class="caption muted">+${t.scopes.length - 3}</span>` : ''}</td>
            <td class="mono caption muted">${esc(t.prefix)}${t.legacy ? '<div class="caption" style="color:var(--warning)">旧格式，建议轮换</div>' : ''}</td>
            <td><span class="chip ${STATE_CHIP[t.state] || ''}">${STATE_LABEL[t.state] || t.state}</span></td>
            <td class="caption muted">${t.expiresAt ? new Date(t.expiresAt).toLocaleDateString('zh-CN') : '永不过期'}</td>
            <td class="caption muted">${t.lastUsed ? rel(new Date(t.lastUsed).getTime() / 1000) : '未使用'}${t.lastUsedIp ? `<div class="mono faint">${esc(t.lastUsedIp)}</div>` : ''}</td>
            <td style="text-align:right;white-space:nowrap">
              ${t.state === 'revoked' || t.state === 'expired'
                ? `<button class="btn btn-sm btn-danger" data-purge="${t.id}">清除</button>`
                : `<button class="btn btn-sm" data-rotate="${t.id}">轮换</button>
                   <button class="btn btn-sm btn-danger" data-revoke="${t.id}">吊销</button>`}
            </td></tr>`).join('')
              || '<tr><td colspan="7" class="muted caption" style="padding:16px">还没有令牌</td></tr>'}</tbody></table>
        </div>
        <div style="margin-top:14px">
          <div class="grid2" style="max-width:620px">
            <div class="field"><label>名称</label><input class="input" id="tkName" placeholder="如 mcp-claude"></div>
            <div class="field"><label>有效期（天，最长 ${pol.maxTtlDays || 365}）</label><input class="input" id="tkDays" type="number" min="1" max="${pol.maxTtlDays || 365}" value="${pol.defaultTtlDays || 90}"></div>
          </div>
          <div class="field" style="max-width:620px"><label>用途说明</label><input class="input" id="tkDesc" placeholder="给谁用、干什么，便于日后清理"></div>
          <div style="display:flex;gap:8px;align-items:center;margin-bottom:10px">
            <button class="btn btn-sm" data-act="tkRead">只读预设</button>
            <button class="btn btn-sm" data-act="tkAll">全选</button>
            <button class="btn btn-sm" data-act="tkNone">清空</button>
            <span style="flex:1"></span>
            <button class="btn btn-primary btn-sm" data-act="newTok">${icon('Plus', 14)} 生成令牌</button>
          </div>
          <div class="scope-grid" id="scopeGrid">
            ${(S.scopeGroups || []).map(g => `<div class="scope-group"><h6>${esc(g.name)}</h6>
              ${g.items.map(i => `<label class="scope-item"><input type="checkbox" data-scope="${i.key}" ${['chats.read','messages.read','contacts.read','mentions.read','insights.read','ontology.read','persona.read'].includes(i.key) ? 'checked' : ''}> ${esc(i.name)}</label>`).join('')}
            </div>`).join('')}
          </div>
          <div class="caption muted" style="margin-top:8px">每个能力单独授权；令牌只能调它被授权的路由。轮换会发新令牌并让旧令牌进入 60 分钟宽限期，吊销立即失效但保留记录供审计。</div>
        </div>
      </div>`;
  } else if (sec === 'models') {
    const mv = S.models || { providers: [], routes: {}, fallback: [], protocols: [], purposes: [] };
    const cur = mv.providers.find(p => p.id === S.mdPick) || mv.providers[0] || {};
    const opts = (arr, v) => arr.map(x => ({ v: x.v, label: x.label }));
    html = `
      <div class="section"><h2>自定义模型</h2>
        <p class="desc">对齐业界约定：Provider ID 永久、一个 Provider 只说一种协议、Base URL 自带版本前缀、凭据用引用（钥匙串 / 环境变量 / 本机），接口不回传明文。</p>
        <div class="card" style="padding:14px 16px;margin-bottom:12px;max-width:620px">
          <div class="caption muted" style="margin-bottom:8px">从内置渠道开始（${(mv.presets || []).length} 个，选中即填好协议与 Base URL，密钥仍要你自己填）</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            ${ddHtml('psGroup', (mv.presetGroups || []).map(g => ({ v: g, label: g })), S.psGroup || (mv.presetGroups || [])[0], { sm: true, style: 'width:130px' })}
            ${ddHtml('psPick', [{ v: '', label: '选一个渠道…' }].concat((mv.presets || []).filter(p => p.group === (S.psGroup || (mv.presetGroups || [])[0])).map(p => ({ v: p.id, label: p.name }))), '', { sm: true, style: 'flex:1;min-width:200px' })}
            <button class="btn btn-sm" data-act="psApply">套用</button>
          </div>
          <div class="caption faint" style="margin-top:8px" id="psHint">本地推理与自建网关不需要密钥；官方渠道会给出申请地址。</div>
        </div>
        <div class="card" style="padding:16px;display:flex;flex-direction:column;gap:12px;max-width:620px">
          ${ddHtml('mdPick', [{ v: '', label: '＋ 新建 Provider' }].concat(mv.providers.map(p => ({ v: p.id, label: p.name + ' · ' + p.id }))), cur.id || '', { style: 'width:100%' })}
          <div class="grid2">
            <div class="field"><label>Provider ID（永久）</label><input class="input" id="mdId2" value="${esc(cur.id || '')}" placeholder="bailian" ${cur.id ? 'readonly' : ''}></div>
            <div class="field"><label>显示名</label><input class="input" id="mdName" value="${esc(cur.name || '')}" placeholder="百炼兼容"></div>
          </div>
          <div class="field"><label>API 协议</label>
            ${ddHtml('mdProto', opts((mv.protocols || []).map(p => ({ v: p.id, label: p.name })), cur.protocol), cur.protocol || 'openai-completions', { style: 'width:100%' })}</div>
          <div class="field"><label>Base URL（含版本前缀）</label><input class="input" id="mdUrl" value="${esc(cur.baseUrl || '')}" placeholder="https://dashscope.aliyuncs.com/compatible-mode/v1"></div>
          <div class="grid2">
            <div class="field"><label>凭据方式</label>
              ${ddHtml('mdKeyKind', [{ v: 'keychain', label: '系统钥匙串（推荐）' }, { v: 'env', label: '环境变量引用' }, { v: 'inline', label: '本机文件 0600' }], cur.keyKind || 'keychain', { style: 'width:100%' })}</div>
            <div class="field"><label>凭据 / 变量名</label><input class="input" id="mdKey" type="password" placeholder="${cur.keyHint ? '已存 ' + esc(cur.keyHint) + '，留空不改' : 'sk-… 或 DASHSCOPE_API_KEY'}"></div>
          </div>
          <div class="field"><label>模型 ID（可先填一个，再点发现）</label><input class="input" id="mdModel" value="${esc((cur.models && cur.models[0] && cur.models[0].id) || '')}" placeholder="qwen-plus"></div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn btn-primary btn-sm" data-act="saveModel">保存</button>
            <button class="btn btn-sm" data-act="discoverModel">${icon('Search', 13)} 发现模型</button>
            <button class="btn btn-sm" data-act="testModel">${icon('Zap', 13)} 测试连通</button>
            ${cur.id ? '<button class="btn btn-sm btn-danger" data-act="delModel">删除</button>' : ''}
          </div>
          ${cur.lastTest ? `<div class="caption" style="color:${cur.lastTest.ok ? 'var(--muted-foreground)' : 'var(--destructive)'}">上次测试：${cur.lastTest.ok ? '可用 ' + cur.lastTest.ms + 'ms · ' + esc(cur.lastTest.model || '') : '失败 ' + esc(cur.lastTest.error || '')}</div>` : ''}
          ${(cur.models || []).length ? `<div><div class="caption muted" style="margin-bottom:6px">模型目录 ${cur.models.length} 个</div>
            <div class="tagbox">${cur.models.slice(0, 24).map(m => `<button class="chip" data-setdefault="${esc(m.id)}" title="设为默认">${esc(m.label || m.id)}</button>`).join('')}</div></div>` : ''}
        </div>
      </div>
      <div class="section">
        <h2>按用途路由</h2>
        <p class="desc">不同用途走不同模型；未设置的用途回落 default。失败时按回退链依次重试。</p>
        <div class="card" style="overflow-x:auto">
          <table class="table"><thead><tr><th>用途</th><th>Provider</th><th>模型</th></tr></thead>
          <tbody>${(mv.purposes || ['default']).map(pu => {
            const r = (mv.routes || {})[pu] || {};
            const prov = mv.providers.find(p => p.id === r.provider);
            return `<tr><td>${esc({ default: '默认', summary: '会话总结', draft: '回复草稿', persona: '人设' }[pu] || pu)}</td>
              <td>${ddHtml('rt_' + pu, [{ v: '', label: '未设置' }].concat(mv.providers.map(p => ({ v: p.id, label: p.name }))), r.provider || '', { sm: true, style: 'width:150px' })}</td>
              <td>${ddHtml('rm_' + pu, [{ v: '', label: '自动取首个' }].concat(((prov && prov.models) || []).map(m => ({ v: m.id, label: m.label || m.id }))), r.model || '', { sm: true, style: 'width:190px' })}</td></tr>`;
          }).join('')}</tbody></table>
        </div>
        <div style="display:flex;gap:8px;align-items:center;margin-top:12px">
          <span class="caption muted">回退链</span>
          <input class="input" id="fbIds" value="${esc((mv.fallback || []).join(','))}" placeholder="provider id，逗号分隔" style="flex:1">
          <button class="btn btn-sm" data-act="saveFallback">保存回退</button>
        </div>
        <div class="row" style="margin-top:8px;align-items:center">
          <label class="caption" style="display:flex;align-items:center;gap:6px;cursor:pointer">
            <input type="checkbox" id="cliFb" ${mv.cliFallback ? 'checked' : ''}> 渠道全挂/未配渠道时允许回退本机智能体 CLI（qodercli 等，慢）
          </label>
          <button class="btn btn-sm" data-act="saveCliFb">保存</button>
        </div>
        <div class="caption muted" style="margin-top:6px">默认关闭：未配渠道时 AI 回本地启发式并标注来源，不静默起 CLI 进程。</div>
        <div class="caption muted" style="margin-top:10px">模型侧计费走 provider 账户；带 -tp 后缀的模型走 Token Plan 额度，改计费方式不会回写这里的配置。</div>
      </div>
      <div class="section">
        <h2>AI 执行后端</h2>
        <p class="desc">没有配置任何渠道时，会话总结 / 回复草稿 / 人设进化走本机已登录的智能体 CLI，用它们自己的账号与额度，本项目不再存一份密钥。渠道全部失败时也会退到这里。</p>
        ${(() => {
          const av = mv.agents || { backends: [], config: {} };
          const ac = av.config || {};
          return `
        <div class="card" style="padding:4px 16px;margin-bottom:12px;max-width:720px">
          <div class="checkline"><span>启用智能体兜底</span><span class="sp"></span><input type="checkbox" id="agOn" ${ac.enabled ? 'checked' : ''}></div>
          <div class="checkline"><span>默认后端</span><span class="sp"></span>
            ${ddHtml('agPick', (av.backends || []).map(b => ({ v: b.id, label: b.name + (b.installed ? '' : '（未安装）') })), ac.active || 'qodercli', { sm: true, style: 'width:200px' })}</div>
          <div class="checkline"><span>回退顺序</span><span class="sp"></span>
            <input class="input" id="agFb" value="${esc((ac.fallback || []).join(','))}" placeholder="后端 id，逗号分隔" style="width:240px;height:26px"></div>
          <div class="checkline"><span>指定模型（留空用后端默认）</span><span class="sp"></span>
            <input class="input" id="agModel" value="${esc(ac.model || '')}" placeholder="如 gpt-5.2-codex" style="width:200px;height:26px"></div>
          <div class="checkline"><span>超时</span><span class="sp"></span>
            <input class="input" id="agTimeout" type="number" value="${Math.round((ac.timeoutMs || 120000) / 1000)}" style="width:70px;height:26px"><span class="caption muted">秒</span></div>
        </div>
        <div class="card" style="overflow-x:auto;max-width:720px">
          <table class="table"><thead><tr><th>后端</th><th>状态</th><th>调用形态</th><th></th></tr></thead>
          <tbody>${(av.backends || []).map(b => `<tr>
            <td>${esc(b.name)}${b.active ? ' <span class="chip brand">默认</span>' : ''}${b.inFallback ? ' <span class="chip">回退</span>' : ''}</td>
            <td>${b.installed ? `<span class="chip success">已安装</span><div class="caption faint mono">${esc(b.path)}</div>` : '<span class="chip">未安装</span>'}</td>
            <td class="caption muted">${esc(b.note || '')}</td>
            <td style="text-align:right"><button class="btn btn-sm" data-agtest="${b.id}" ${b.installed ? '' : 'disabled'}>测试</button></td>
          </tr>`).join('')}</tbody></table>
        </div>
        <div style="display:flex;gap:8px;margin-top:12px">
          <button class="btn btn-primary btn-sm" data-act="agSave">保存后端配置</button>
          <span class="caption muted" style="align-self:center">${av.ready ? '当前链路可用' : '当前链路没有已安装的后端'}</span>
        </div>
        <div class="caption faint" style="margin-top:10px">未登录的后端会在测试里报「Not logged in」，需要你在终端里跑一次它自己的登录流程；本项目不代持这些账号。</div>`;
        })()}
      </div>`;
  } else if (sec === 'audit') {
    const a = S.audit || { total: 0, items: [] };
    html = `
      <div class="section"><h2>日志审计</h2>
        <p class="desc">所有写操作与敏感读取（导出 / 媒体 / 审计本身）都留一条记录，含主体、动作、对象、结果。</p>
        <div style="display:flex;gap:8px;margin-bottom:12px;align-items:center">
          ${searchHtml('auq', S.auditQ || '', '搜索动作 / 对象', { sm: true, style: 'width:240px' })}
          <span class="caption muted">共 ${a.total} 条</span><span style="flex:1"></span>
          <button class="btn btn-sm" data-act="auditExport">${icon('Download', 13)} 导出 CSV</button>
        </div>
        <div class="card" style="overflow-x:auto">
          <table class="table"><thead><tr><th>时间</th><th>主体</th><th>动作</th><th>对象</th><th>结果</th></tr></thead>
          <tbody>${a.items.map(x => `<tr><td class="mono caption">${esc((x.at || '').slice(5, 19).replace('T', ' '))}</td>
            <td class="caption">${esc(x.actor || '')}</td><td class="mono caption">${esc(x.action || '')}</td>
            <td class="caption muted">${esc(x.target || x.need || '')}</td>
            <td>${x.ok === false ? '<span class="chip danger">失败</span>' : '<span class="chip success">ok</span>'}</td></tr>`).join('')
            || '<tr><td colspan="5" class="caption muted" style="padding:16px">还没有记录</td></tr>'}</tbody></table>
        </div>
      </div>`;
  } else if (sec === 'update') {
    const u = S.upd || { config: {}, current: '' };
    const c = u.config || {};
    const r = S.updResult;
    html = `
      <div class="section"><h2>软件更新</h2>
        <p class="desc">两条通道，替换前都要你确认。release 走 GitHub Releases 产物并校验 Ed25519 签名；source 走 git fast-forward。</p>
        <div class="card" style="padding:4px 16px;margin-bottom:12px">
          <div class="checkline"><span>当前版本</span><span class="sp"></span><span class="mono caption">${esc(u.current || '')}</span></div>
          <div class="checkline"><span>通道</span><span class="sp"></span>
            ${ddHtml('upMode', [{ v: 'release', label: 'GitHub 产物' }, { v: 'source', label: '源码 git pull' }], c.mode || 'release', { sm: true, style: 'width:150px' })}</div>
          <div class="checkline"><span>仓库 owner/name</span><span class="sp"></span><input class="input" id="upRepo" value="${esc(c.repo || '')}" placeholder="owner/name" style="width:240px;height:26px"></div>
          <div class="checkline"><span>分支（源码通道）</span><span class="sp"></span><input class="input" id="upBranch" value="${esc(c.branch || 'main')}" style="width:120px;height:26px"></div>
          <div class="checkline"><span>检查间隔</span><span class="sp"></span><input class="input" id="upIv" type="number" value="${c.intervalHours || 24}" style="width:64px;height:26px"><span class="caption muted">小时</span></div>
          <div class="checkline"><span>自动下载（仍不自动安装）</span><span class="sp"></span><input type="checkbox" id="upAuto" ${c.autoDownload ? 'checked' : ''}></div>
          <div class="checkline"><span>代理（可选）</span><span class="sp"></span><input class="input" id="upProxy" value="${esc(c.proxy || '')}" placeholder="http://127.0.0.1:7897" style="width:200px;height:26px"></div>
          <div class="checkline"><span>Ed25519 公钥</span><span class="sp"></span><input class="input" id="upKey" value="${esc(c.publicKey || '')}" placeholder="base64 SPKI；留空则拒绝安装" style="width:240px;height:26px"></div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn btn-primary btn-sm" data-act="upSave">保存配置</button>
          <button class="btn btn-sm" data-act="upCheck">${icon('RefreshCw', 13)} 检查更新</button>
          ${r && r.available && c.mode === 'release' ? '<button class="btn btn-sm" data-act="upDown">下载并校验</button>' : ''}
          ${r && r.available && c.mode === 'source' ? '<button class="btn btn-sm btn-danger" data-act="upApply">拉取源码（需重启）</button>' : ''}
        </div>
        ${r ? `<div class="card" style="padding:12px 16px;margin-top:12px">
          <div class="caption">${r.skipped ? esc(r.skipped) : (r.available ? `有新版 ${esc(r.latest || '')}${r.behind != null ? '（落后 ' + r.behind + ' 个提交）' : ''}` : '已是最新')}</div>
          ${r.verified ? `<div class="caption" style="color:${r.verified.ok ? 'var(--success)' : 'var(--destructive)'}">签名：${r.verified.ok ? '通过' : esc(r.verified.reason || '失败')}</div>` : ''}
          ${r.error ? `<div class="caption" style="color:var(--destructive)">${esc(r.error)}</div>` : ''}
          ${r.notes ? `<div class="caption muted" style="margin-top:6px;white-space:pre-wrap">${esc(r.notes)}</div>` : ''}
        </div>` : ''}
        ${u.staged ? `<div class="caption muted" style="margin-top:10px">已暂存 ${esc(u.staged.version)}：${(u.staged.files || []).map(f => esc(f.name)).join(' / ')}（未安装）</div>` : ''}
      </div>`;
  } else if (sec === 'auto') {
    const rc = S.rc || { guard: {}, execution: {}, failover: {}, chats: {} };
    const g = rc.guard;
    const ovKeys = Object.keys(rc.chats || {});
    const nameOf = (u) => { const c = (S.rcChats || []).find(x => x.username === u); return c ? c.name : u; };
    const num = (id, v, w) => `<input class="input" id="${id}" type="number" value="${v}" style="width:${w || 64}px;height:26px">`;
    html = `
      <div class="section"><h2>自动回复</h2>
        <p class="desc">结构参照 agent-twins：全局闸门 + 按会话覆盖，缺省字段继承全局。干跑只记录不真发。</p>
        ${S.caps && S.caps.computerUse === false ? `<div class="banner" style="margin-bottom:12px">当前系统（${esc(S.platform || '')}）不支持自动填草稿——它依赖 macOS 辅助功能与 Vision OCR。回复建议、闸门配置与审计照常可用，草稿手动复制即可。</div>` : ''}
        <div class="card" style="padding:4px 16px;margin-bottom:12px">
          <div class="checkline">${icon('Send', 15)}<span>全局模式</span><span class="sp"></span>
            ${ddHtml('rcMode', [['off', '关闭（只出草稿）'], ['confirm', '需人工确认'], ['auto', '自动']].map(([v, l]) => ({ v, label: l })), rc.mode, { sm: true, style: 'width:170px' })}</div>
          <div class="checkline">${icon('Eye', 15)}<span>干跑（不真发，只记审计）</span><span class="sp"></span>
            <label class="caption" style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="rcDry" ${rc.dryRun ? 'checked' : ''}> 开启</label></div>
        </div>
        <div class="card" style="padding:4px 16px;margin-bottom:12px">
          <div class="checkline"><span>静默时段</span><span class="sp"></span>${num('gQs', (g.quietHours || [23, 8])[0], 56)}${num('gQe', (g.quietHours || [23, 8])[1], 56)}<span class="caption muted">点</span></div>
          <div class="checkline"><span>最小间隔 / 每日上限</span><span class="sp"></span>${num('gGap', g.minIntervalSeconds)}${num('gCap', g.dailyLimit)}<span class="caption muted">秒 / 条</span></div>
          <div class="checkline"><span>草稿字数上限</span><span class="sp"></span>${num('gMax', g.maxChars, 72)}</div>
          <div class="checkline"><span>聚合窗口 / 窗口内最多条数</span><span class="sp"></span>${num('gAgg', g.aggregateWindowSeconds)}${num('gAggN', g.aggregateMaxMsgs)}<span class="caption muted">秒 / 条</span></div>
          <div class="checkline"><span>首响延迟（不足则不抢答）</span><span class="sp"></span>${num('gFirst', g.firstResponseMinutes, 72)}<span class="caption muted">分钟，0=关</span></div>
          <div class="checkline"><span>群内必须 @我</span><span class="sp"></span><input type="checkbox" id="gMention" ${g.requireMention ? 'checked' : ''}></div>
          <div class="checkline"><span>敏感词硬门</span><span class="sp"></span><input class="input" id="gBlock" value="${esc((g.blockPatterns || []).join(','))}" style="width:240px;height:26px"></div>
        </div>
        <div class="card" style="padding:4px 16px;margin-bottom:12px">
          <div class="checkline"><span>执行并发（全局 / 单会话）</span><span class="sp"></span>${num('eGlobal', rc.execution.globalConcurrency, 56)}${num('eChat', rc.execution.perChatConcurrency, 56)}</div>
          <div class="checkline"><span>熔断阈值 / 冷却</span><span class="sp"></span>${num('fTh', rc.failover.breakerThreshold, 56)}${num('fCd', rc.failover.breakerCooldownSec, 72)}<span class="caption muted">次 / 秒</span></div>
        </div>
        <div style="display:flex;gap:8px;margin-bottom:16px">
          <button class="btn btn-primary btn-sm" data-act="rcSave">保存全局</button>
          <button class="btn btn-sm btn-danger" data-act="kill">急停并清空队列</button>
          <span style="flex:1"></span><span class="caption muted">今日已发 ${snd.today}</span>
        </div>
      </div>
      <div class="section">
        <h2>按会话覆盖</h2>
        <p class="desc">只写与全局不同的字段；留空即继承。内外群按群名推断，判不出的标 unknown 等你选。</p>
        <div class="card" style="overflow-x:auto">
          <table class="table"><thead><tr><th>会话</th><th>生效模式</th><th>内外群</th><th>覆盖项</th><th></th></tr></thead>
          <tbody>${ovKeys.length ? ovKeys.map(u => {
            const o = rc.chats[u];
            const eff = (S.rcEff || {})[u] || {};
            return `<tr><td>${esc(nameOf(u))}</td>
              <td><span class="chip">${esc(eff.mode || o.mode || 'inherit')}</span> <span class="caption muted">${eff.modeFrom === 'chat' ? '会话' : '全局'}</span></td>
              <td>${esc(o.groupType || eff.groupType || 'unknown')}</td>
              <td class="caption muted">${Object.keys(o.guard || {}).join(' / ') || '—'}${o.enabled === false ? ' · 已停用' : ''}</td>
              <td style="text-align:right"><button class="btn btn-sm" data-rcedit="${esc(u)}">编辑</button>
                <button class="btn btn-sm btn-ghost" data-rcdel="${esc(u)}">清除</button></td></tr>`;
          }).join('') : '<tr><td colspan="5" class="caption muted" style="padding:16px">还没有会话级覆盖，全部走全局闸门。</td></tr>'}</tbody></table>
        </div>
        <div style="display:flex;gap:8px;margin-top:12px;align-items:center">
          ${ddHtml('rcAdd', [{ v: '', label: '选一个会话…' }].concat((S.rcChats || []).slice(0, 200).map(c => ({ v: c.username, label: c.name }))), '', { sm: true, style: 'flex:1' })}
          <button class="btn btn-sm btn-primary" data-act="rcAddGo">${icon('Plus', 13)} 添加覆盖</button>
        </div>
      </div>
      <div class="section"><h2>发送审计</h2>
        <div class="card" style="padding:4px 16px">${logs.length ? logs.map(l => `<div class="checkline">
          <span class="mono caption">${esc(l.event)}</span><span class="sp"></span>
          <span class="caption muted">${esc(l.chatName || l.chat || '')}${l.reason ? ' · ' + esc(l.reason) : ''}</span>
          <span class="mono caption faint">${l.durationMs != null ? l.durationMs + 'ms · ' : ''}${esc((l.at || '').slice(11, 19))}</span></div>`).join('')
          : '<div class="caption muted" style="padding:14px 0">还没有发送记录</div>'}</div>
      </div>`;
  } else if (sec === 'plugins') {
    const plg = await api('/api/plugins');
    S.plugins = plg.plugins || [];
    html = `
      <div class="section"><h2>插件</h2>
        <p class="desc">场景化能力的载体：本地目录加载，业务数据放各自的插件库；路由按 <span class="mono">/api/plugin/&lt;id&gt;/</span> 派发 scope，写操作全程审计。</p>
        <div class="card" style="padding:4px 16px;margin-bottom:12px">
          ${S.plugins.map(p => `
          <div class="checkline" style="align-items:flex-start;padding:12px 0;border-bottom:1px solid var(--surface-border);cursor:default">
            ${icon('Plug', 15)}
            <div style="flex:1;min-width:0">
              <div><span style="font-weight:550">${esc(p.name)}</span> <span class="caption mono muted">v${esc(p.version)}</span>
                <span class="chip ${p.enabled ? 'success' : ''}" style="margin-left:6px">${p.enabled ? '已启用' : '已停用'}</span>
                ${p.error ? `<span class="chip danger">${esc(p.error)}</span>` : ''}</div>
              <div class="caption muted" style="margin-top:2px">${esc(p.description || '')}</div>
              <div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:6px">
                ${p.scopes.map(s => `<span class="chip mono" style="height:17px;font-size:12px">${esc(s)}</span>`).join('')}
                ${p.mcp ? `<span class="chip" style="height:17px;font-size:12px">MCP × ${p.mcp}</span>` : ''}
                ${p.pages.length ? `<span class="chip" style="height:17px;font-size:12px">页面 × ${p.pages.length}</span>` : ''}
                ${p.hooks.length ? `<span class="chip" style="height:17px;font-size:12px">钩子 ${p.hooks.join(' ')}</span>` : ''}
              </div>
            </div>
            <button class="btn btn-sm ${p.enabled ? '' : 'btn-brand'}" data-plug="${esc(p.id)}" data-on="${p.enabled ? 0 : 1}">${p.enabled ? '停用' : '启用'}</button>
          </div>`).join('')}
        </div>
        <div class="card" style="padding:13px 16px">
          <div class="caption muted">市场（P3 规划）：外部插件从远端 index 安装，Ed25519 验签 + scope 确认 + 分阶段落盘，复用软件更新器的签名链路。当前安装方式：把插件目录放进 <span class="mono">plugins/</span>（本地开发模式）。</div>
        </div>
      </div>`;
  } else if (sec === 'data') {
    html = `
      <div class="section"><h2>数据与同步</h2>
        <div class="card" style="padding:4px 16px;margin-bottom:12px">
          <div class="checkline">${icon('KeyRound', 15)}<span>密钥</span><span class="sp"></span><span class="caption muted">${st.keys ? st.keys.dbs + ' 个库 · 主口令已取得' : '未取得'}</span></div>
          <div class="checkline">${icon('Database', 15)}<span>解密产物</span><span class="sp"></span><span class="caption muted">${st.decrypted.files} 文件 / ${(st.decrypted.bytes / 1048576).toFixed(1)} MB</span></div>
          <div class="checkline">${icon('RefreshCw', 15)}<span>实时轮次 / 上轮耗时</span><span class="sp"></span><span class="caption muted mono">${(st.live && st.live.seq) || 0} · ${(st.live && st.live.lastMs) || '—'} ms</span></div>
          <div class="checkline">${icon('Activity', 15)}<span>微信进程</span><span class="sp"></span><span class="chip ${st.wechatRunning ? 'success' : ''}">${st.wechatRunning ? '运行中' : '未运行'}</span></div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn btn-primary btn-sm" data-act="sync">立即同步一轮</button>
          <a class="btn btn-sm" href="/api/export?type=chats" download="chats.csv">导出会话 CSV</a>
          <a class="btn btn-sm" href="/api/export?type=contacts" download="contacts.csv">导出联系人 CSV</a>
          <button class="btn btn-sm" data-act="resetup">重新初始化</button>
        </div>
        <div class="caption muted" style="margin-top:12px">新消息延迟取决于微信自身 WAL checkpoint；链路本身一轮约 2 秒。</div>
      </div>`;
  } else {
    html = `
      <div class="section"><h2>外观</h2>
        <div class="card" style="padding:4px 16px">
          <div class="checkline">${icon(S.dark ? 'Moon' : 'Sun', 15)}<span>主题</span><span class="sp"></span>
            <div class="seg" id="themeSeg"><button data-v="light" class="${!S.dark ? 'on' : ''}">浅色</button><button data-v="dark" class="${S.dark ? 'on' : ''}">深色</button></div></div>
          <div class="checkline">${icon('Eye', 15)}<span>脱敏级别</span><span class="sp"></span>
            <div class="seg" id="redactSeg">${[['off', '关'], ['light', '轻'], ['demo', '演示']].map(([v, l]) =>
              `<button data-v="${v}" class="${(cfg.redact || 'off') === v ? 'on' : ''}">${l}</button>`).join('')}</div></div>
        </div>
        <div class="caption muted" style="margin-top:12px">设计令牌取自 Multica 桌面端：三层表面、8px 半径阶梯、角色化字号、36px 行高。</div>
      </div>`;
  }
  body.innerHTML = `<div class="content narrow">${html}</div>`;

  $$('[data-plug]').forEach(b => b.onclick = async () => {
    try {
      const r = await api('/api/plugins/toggle', { method: 'POST', body: JSON.stringify({ id: b.dataset.plug, on: b.dataset.on === '1' }) });
      toast(r.restartRequired ? '已切换 · 重启服务后完全生效' : '已切换');
    } catch (e) { toast(e.message); }
    renderTab();
  });

  bindActs({
    copyTok: async () => { await navigator.clipboard.writeText(S.newToken); toast('已复制'); },
    chpw: () => openPasswordDrawer(),
    newTok: async () => {
      const picked = $$('input[data-scope]:checked', body).map(x => x.dataset.scope);
      if (!picked.length) return toast('至少选一个能力');
      const r = await api('/api/auth/tokens', { method: 'POST', body: JSON.stringify({
        name: $('#tkName').value || 'default', scopes: picked,
        description: $('#tkDesc').value.trim(), expiresInDays: Number($('#tkDays').value) || undefined,
      }) });
      S.newToken = r.token; toast('令牌已生成'); renderTab();
    },
    tkRead: () => $$('input[data-scope]', body).forEach(x => x.checked = x.dataset.scope.endsWith('.read')),
    tkAll: () => $$('input[data-scope]', body).forEach(x => x.checked = true),
    tkNone: () => $$('input[data-scope]', body).forEach(x => x.checked = false),
    saveModel: async () => {
      const id = $('#mdId2').value.trim();
      await api('/api/models', { method: 'POST', body: JSON.stringify({
        id: id || undefined, name: $('#mdName').value, protocol: $('#mdProto').dataset.value,
        baseUrl: $('#mdUrl').value, model: $('#mdModel').value,
        keyKind: $('#mdKeyKind').dataset.value, apiKey: $('#mdKey').value,
        envName: $('#mdKeyKind').dataset.value === 'env' ? $('#mdKey').value : undefined,
      }) });
      S.mdPick = id || S.mdPick; S.models = await api('/api/models'); toast('已保存'); renderTab();
    },
    discoverModel: async () => {
      const id = $('#mdPick').dataset.value;
      if (!id) return toast('先保存 Provider');
      try { const r = await api('/api/models/discover', { method: 'POST', body: JSON.stringify({ id }) }); toast('发现 ' + r.count + ' 个模型'); }
      catch (e) { toast(e.message); }
      S.models = await api('/api/models'); renderTab();
    },
    saveFallback: async () => {
      await api('/api/models/fallback', { method: 'POST', body: JSON.stringify({ ids: $('#fbIds').value.split(',').map(x => x.trim()).filter(Boolean) }) });
      S.models = await api('/api/models'); toast('回退链已保存'); renderTab();
    },
    saveCliFb: async () => {
      await api('/api/models/clifallback', { method: 'POST', body: JSON.stringify({ on: $('#cliFb').checked }) });
      S.models = await api('/api/models'); toast($('#cliFb').checked ? 'CLI 兜底已开启' : 'CLI 兜底已关闭'); renderTab();
    },
    testModel: async () => {
      const r = await api('/api/models/test', { method: 'POST', body: JSON.stringify({ id: $('#mdPick').dataset.value || null }) });
      toast(r.ok ? ('可用 · ' + r.ms + 'ms · ' + r.sample) : ('失败：' + r.error));
      renderTab();
    },
    delModel: async () => { await api('/api/models/remove', { method: 'POST', body: JSON.stringify({ id: $('#mdPick').dataset.value }) }); S.mdPick = null; S.models = await api('/api/models'); toast('已删除'); renderTab(); },
    psApply: async () => {
      const id = $('#psPick').dataset.value;
      const p = ((S.models || {}).presets || []).find(x => x.id === id);
      if (!p) return toast('先选一个渠道');
      S.mdPick = '';
      await renderTab();
      $('#mdId2').value = p.id;
      $('#mdName').value = p.name;
      $('#mdUrl').value = p.baseUrl;
      setDd('mdProto', p.protocol);
      if (p.env) { setDd('mdKeyKind', 'env'); $('#mdKey').value = p.env; }
      else { setDd('mdKeyKind', 'inline'); $('#mdKey').value = ''; }
      if (p.models && p.models[0]) $('#mdModel').value = p.models[0];
      toast('已套用「' + p.name + '」，填好密钥后保存');
    },
    agSave: async () => {
      await api('/api/agents/config', { method: 'POST', body: JSON.stringify({
        enabled: $('#agOn').checked, active: $('#agPick').dataset.value,
        fallback: $('#agFb').value.split(',').map(x => x.trim()).filter(Boolean),
        model: $('#agModel').value.trim(), timeoutMs: (Number($('#agTimeout').value) || 120) * 1000,
      }) });
      S.models = await api('/api/models'); toast('已保存'); renderTab();
    },
    upSave: async () => {
      await api('/api/update/config', { method: 'POST', body: JSON.stringify({
        mode: $('#upMode').dataset.value, repo: $('#upRepo').value.trim(), branch: $('#upBranch').value.trim(),
        intervalHours: Number($('#upIv').value), autoDownload: $('#upAuto').checked, publicKey: $('#upKey').value.trim(), proxy: $('#upProxy').value.trim(),
      }) });
      S.upd = await api('/api/update'); toast('已保存'); renderTab();
    },
    upCheck: async () => { S.updResult = await api('/api/update/check', { method: 'POST' }); toast('检查完成'); renderTab(); },
    upDown: async () => {
      try { const r = await api('/api/update/download', { method: 'POST', body: JSON.stringify({ result: S.updResult }) }); toast('已暂存 ' + r.version + '（未安装）'); }
      catch (e) { toast(e.message); }
      S.upd = await api('/api/update'); renderTab();
    },
    upApply: async () => {
      try { const r = await api('/api/update/apply-source', { method: 'POST' }); toast('已拉取，需重启服务'); }
      catch (e) { toast(e.message); }
      renderTab();
    },
    auditExport: () => download('audit.csv', toCsv((S.audit.items || []).map(x => ({ 时间: x.at, 主体: x.actor, 动作: x.action, 对象: x.target || '', 结果: x.ok === false ? '失败' : 'ok' })))),
    rcSave: async () => {
      await api('/api/replyconfig', { method: 'POST', body: JSON.stringify({
        mode: $('#rcMode').dataset.value, dryRun: $('#rcDry').checked,
        guard: {
          quietHours: [Number($('#gQs').value), Number($('#gQe').value)],
          minIntervalSeconds: Number($('#gGap').value), dailyLimit: Number($('#gCap').value),
          maxChars: Number($('#gMax').value), aggregateWindowSeconds: Number($('#gAgg').value),
          aggregateMaxMsgs: Number($('#gAggN').value), firstResponseMinutes: Number($('#gFirst').value),
          requireMention: $('#gMention').checked,
          blockPatterns: $('#gBlock').value.split(',').map(x => x.trim()).filter(Boolean),
        },
        execution: { globalConcurrency: Number($('#eGlobal').value), perChatConcurrency: Number($('#eChat').value) },
        failover: { breakerThreshold: Number($('#fTh').value), breakerCooldownSec: Number($('#fCd').value) },
      }) });
      toast('全局闸门已保存'); renderTab();
    },
    rcAddGo: () => { const u = $('#rcAdd').dataset.value; if (u) openReplyOverride(u); else toast('先选会话'); },
    saveSend: async () => {
      S.cfg = (await api('/api/config', { method: 'POST', body: JSON.stringify({ send: {
        mode: $('#smode').dataset.value, dailyLimit: Number($('#scap').value), minIntervalSec: Number($('#sgap').value),
        window: [Number($('#sfrom').value), Number($('#sto').value)],
      } }) })).config;
      toast('策略已保存'); renderTab();
    },
    sesToggle: () => { S.sesAll = !S.sesAll; renderTab(); },
    sesOthers: async () => {
      if (!confirm('下线除当前之外的全部会话？')) return;
      const r = await api('/api/auth/sessions/revoke-others', { method: 'POST' });
      toast('已下线 ' + r.removed + ' 个'); renderTab();
    },
    kill: async () => { const r = await api('/api/send/kill', { method: 'POST' }); toast('已急停，取消 ' + r.cancelled + ' 条'); S.cfg = await api('/api/config'); renderTab(); },
    sync: async () => { const r = await api('/api/live/check', { method: 'POST' }); toast(r.changed ? '已同步 ' + r.ms + 'ms' : '没有变化'); renderTab(); },
    resetup: () => { S.route = 'setup'; S.step = 0; S.job = null; render(); },
  }, body);
  $$('[data-revoke]', body).forEach(b => b.onclick = async () => {
    if (!confirm('吊销这个令牌？调用方会立即失效，记录保留供审计。')) return;
    await api('/api/auth/tokens/revoke', { method: 'POST', body: JSON.stringify({ id: b.dataset.revoke }) });
    toast('已吊销'); renderTab();
  });
  $$('[data-purge]', body).forEach(b => b.onclick = async () => {
    await api('/api/auth/tokens/revoke', { method: 'POST', body: JSON.stringify({ id: b.dataset.purge, purge: true }) });
    toast('已清除记录'); renderTab();
  });
  $$('[data-rotate]', body).forEach(b => b.onclick = async () => {
    const grace = prompt('旧令牌保留多少分钟宽限期？（0 表示立即失效）', '60');
    if (grace === null) return;
    try {
      const r = await api('/api/auth/tokens/rotate', { method: 'POST', body: JSON.stringify({ id: b.dataset.rotate, graceMinutes: Number(grace) }) });
      S.newToken = r.token;
      toast('已轮换，旧令牌 ' + r.graceMinutes + ' 分钟后失效');
    } catch (e) { toast(e.message); }
    renderTab();
  });
  $$('[data-sesrevoke]', body).forEach(b => b.onclick = async () => {
    await api('/api/auth/sessions/revoke', { method: 'POST', body: JSON.stringify({ id: b.dataset.sesrevoke }) });
    toast('已下线'); renderTab();
  });
  $$('[data-agtest]', body).forEach(b => b.onclick = async () => {
    b.disabled = true; b.textContent = '测试中…';
    try {
      const r = await api('/api/agents/test', { method: 'POST', body: JSON.stringify({ id: b.dataset.agtest }) });
      toast(r.ok ? b.dataset.agtest + ' 可用 ' + r.ms + 'ms · ' + r.sample : b.dataset.agtest + ' 失败：' + r.error);
    } catch (e) { toast(e.message); }
    renderTab();
  });
  bindDd('upMode', () => {});
  bindDd('psGroup', (v) => { S.psGroup = v; renderTab(); });
  bindDd('psPick', (v) => {
    const p = ((S.models || {}).presets || []).find(x => x.id === v);
    const hint = $('#psHint');
    if (hint) hint.textContent = p ? [p.protocol, p.baseUrl || '（手填 Base URL）', p.keyUrl ? '申请密钥：' + p.keyUrl : '无需密钥', p.note || ''].filter(Boolean).join(' · ') : '本地推理与自建网关不需要密钥；官方渠道会给出申请地址。';
  });
  bindDd('agPick', () => {});
  bindDd('mdPick', (v) => { S.mdPick = v || null; renderTab(); });
  bindDd('mdProto', () => {});
  bindDd('mdKeyKind', () => {});
  for (const pu of (S.models.purposes || [])) {
    bindDd('rt_' + pu, async (v) => {
      await api('/api/models/route', { method: 'POST', body: JSON.stringify({ purpose: pu, provider: v || null, model: ($('#rm_' + pu) || {}).dataset ? $('#rm_' + pu).dataset.value : '' }) });
      S.models = await api('/api/models'); toast('路由已保存'); renderTab();
    });
    bindDd('rm_' + pu, async (v) => {
      const prov = $('#rt_' + pu).dataset.value;
      if (!prov) return toast('先选 Provider');
      await api('/api/models/route', { method: 'POST', body: JSON.stringify({ purpose: pu, provider: prov, model: v }) });
      S.models = await api('/api/models'); toast('路由已保存'); renderTab();
    });
  }
  $$('[data-setdefault]', body).forEach(b => b.onclick = async () => {
    const id = $('#mdPick').dataset.value;
    await api('/api/models/route', { method: 'POST', body: JSON.stringify({ purpose: 'default', provider: id, model: b.dataset.setdefault }) });
    S.models = await api('/api/models'); toast('已设为默认'); renderTab();
  });
  bindDd('rcMode', () => {});
  bindDd('rcAdd', () => {});
  $$('[data-rcedit]', body).forEach(b => b.onclick = () => openReplyOverride(b.dataset.rcedit));
  $$('[data-rcdel]', body).forEach(b => b.onclick = async () => {
    await api('/api/replyconfig/chat/remove', { method: 'POST', body: JSON.stringify({ chat: b.dataset.rcdel }) });
    toast('已清除覆盖'); renderTab();
  });
  bindSearch('auq', (v) => { S.auditQ = v; renderTab(); });
  const ts = $('#themeSeg');
  if (ts) ts.onclick = (e) => { const b = e.target.closest('button'); if (!b) return; if ((b.dataset.v === 'dark') !== S.dark) toggleTheme(); };
  const rs = $('#redactSeg');
  if (rs) rs.onclick = async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    S.cfg = (await api('/api/config', { method: 'POST', body: JSON.stringify({ redact: b.dataset.v }) })).config;
    toast('脱敏已切换'); renderTab();
  };
}

async function openReplyOverride(u) {
  const eff = await api('/api/replyconfig/effective?chat=' + encodeURIComponent(u));
  const rc = S.rc || { chats: {} };
  const o = (rc.chats || {})[u] || {};
  const og = o.guard || {};
  const f = (k, label, ph, w) => `<div class="field"><label>${label}</label>
    <input class="input" id="ov_${k}" type="number" value="${og[k] != null ? og[k] : ''}" placeholder="继承 ${eff.guard[k]}${ph ? ' ' + ph : ''}"></div>`;
  openDrawer(`
    <button class="btn btn-sm btn-ghost close">关闭</button>
    <h3>${esc(eff.username)}</h3>
    <div class="sub">只填与全局不同的字段；留空即继承。当前生效模式 ${esc(eff.mode)}（${eff.modeFrom === 'chat' ? '会话' : '全局'}）</div>
    <div class="field"><label>启用</label>
      <label class="caption" style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="ovEnabled" ${o.enabled === false ? '' : 'checked'}> 允许对这个会话自动回复</label></div>
    <div class="field"><label>模式</label>
      ${ddHtml('ovMode', [['inherit', '继承全局'], ['off', '关闭'], ['confirm', '需确认'], ['auto', '自动']].map(([v, l]) => ({ v, label: l })), o.mode || 'inherit', { style: 'width:100%' })}</div>
    <div class="field"><label>内外群</label>
      ${ddHtml('ovType', [['unknown', '未判定'], ['internal', '内部'], ['external', '外部/客户']].map(([v, l]) => ({ v, label: l })), o.groupType || eff.groupType, { style: 'width:100%' })}
      <div class="caption muted" style="margin-top:4px">按群名推断为 ${esc(eff.groupType)}${eff.groupTypeFrom === 'inferred' ? '（推断）' : '（人工）'}</div></div>
    <div class="field"><label>我在群里的显示名</label><input class="input" id="ovRobot" value="${esc(o.robotDisplayName || '')}" placeholder="${eff.detectedAlias ? '自动检测：' + esc(eff.detectedAlias) : '未检出，可手填'}">
      <div class="caption muted" style="margin-top:4px">${eff.detectedAlias ? `自动检测「${esc(eff.detectedAlias)}」（${eff.detectedAliasVotes || 0} 票：被 @ 后 30 分钟内我接着发言）` : '本机没存群昵称，样本不足未检出'}${eff.robotDisplayNameFrom === 'chat' ? ' · 当前用人工值' : ''}</div></div>
    ${f('firstResponseMinutes', '首响延迟（分钟）', '0=关')}
    ${f('aggregateWindowSeconds', '聚合窗口（秒）')}
    ${f('minIntervalSeconds', '最小间隔（秒）')}
    ${f('dailyLimit', '每日上限（条）')}
    ${f('maxChars', '字数上限')}
    <div class="field"><label>备注</label><textarea class="input" id="ovNote">${esc(o.note || '')}</textarea></div>
    <div class="actions"><button class="btn btn-primary" id="ovSave">保存覆盖</button></div>`);
  bindDd('ovMode', () => {});
  bindDd('ovType', () => {});
  $('#ovSave').onclick = async () => {
    const guard = {};
    for (const k of ['firstResponseMinutes', 'aggregateWindowSeconds', 'minIntervalSeconds', 'dailyLimit', 'maxChars']) {
      const v = $('#ov_' + k).value;
      if (v !== '') guard[k] = Number(v);
    }
    await api('/api/replyconfig/chat', { method: 'POST', body: JSON.stringify({ chat: u, patch: {
      enabled: $('#ovEnabled').checked, mode: $('#ovMode').dataset.value,
      groupType: $('#ovType').dataset.value, robotDisplayName: $('#ovRobot').value.trim(),
      note: $('#ovNote').value.trim(), guard,
    } }) });
    toast('覆盖已保存'); closeDrawer(); renderTab();
  };
}

function openPasswordDrawer() {
  openDrawer(`
    <button class="btn btn-sm btn-ghost close">关闭</button>
    <h3>修改密码</h3><div class="sub">只影响页面登录，MCP / CLI 令牌不变。</div>
    <div class="field"><label>当前密码</label><input class="input" id="p0" type="password"></div>
    <div class="field"><label>新密码</label><input class="input" id="p1" type="password" placeholder="至少 8 位"></div>
    <div class="field"><label>确认新密码</label><input class="input" id="p2" type="password"></div>
    <div class="actions"><button class="btn btn-primary" id="psave">保存</button></div>`);
  $('#psave').onclick = async () => {
    if ($('#p1').value !== $('#p2').value) return toast('两次输入不一致');
    try {
      await api('/api/auth/password', { method: 'POST', body: JSON.stringify({ prev: $('#p0').value, password: $('#p1').value }) });
      toast('已修改'); closeDrawer();
    } catch (e) { toast(e.message); }
  };
}

/* ------------------------------- 全局搜索 ------------------------------- */
function openSearch() {
  openDrawer(`
    <button class="btn btn-sm btn-ghost close">关闭</button>
    <h3>搜索</h3><div class="sub">会话 / 联系人 / 消息，回车打开第一条。</div>
    <div class="field">${searchHtml('gq', '', '输入关键词')}</div>
    <div id="gres"></div>`);
  const box = $('#gres');
  bindSearch('gq', (value) => {
    const q = value.trim();
    if (!q) { box.innerHTML = ''; return; }
    (async () => {
      const d = await api('/api/search/all?q=' + encodeURIComponent(q));
      const grp = (title, arr, render) => arr.length ? `<div class="navgroup">${title}</div>${arr.map(render).join('')}` : '';
      box.innerHTML = grp('会话', d.chats, c => `<button class="navitem" data-open="${esc(c.username)}">${icon('MessageSquare', 15)} ${esc(c.name)}</button>`)
        + grp('联系人', d.contacts, c => `<button class="navitem" data-ct="${esc(c.username)}">${icon('Users', 15)} ${esc(c.name)}</button>`)
        + grp('消息', d.messages, m => `<button class="navitem" data-open="${esc(m.chat)}" style="height:auto;padding:8px">
            <span style="min-width:0"><span class="caption">${esc((m.text || '').slice(0, 46))}</span>
            <span class="caption muted" style="display:block">${esc(m.chatName)} · ${fmtTime(m.ts, true)}</span></span></button>`)
        || '<div class="caption muted" style="padding:12px 0">没有匹配结果</div>';
      $$('[data-open]', box).forEach(b => b.onclick = () => { S.chat = b.dataset.open; S.tab = 'chats'; closeDrawer(); render(); });
      $$('[data-ct]', box).forEach(b => b.onclick = () => { S.ctQuery = $('#gq').value; S.tab = 'contacts'; closeDrawer(); render(); });
    })();
  }, 220);
  $('#gq').onkeydown = (e) => { if (e.key === 'Enter') { const f = box.querySelector('.navitem'); if (f) f.click(); } };
}
document.addEventListener('keydown', (e) => {
  if (!(e.metaKey || e.ctrlKey) || S.route !== 'app') return;
  if (e.key.toLowerCase() === 'k') { e.preventDefault(); openSearch(); return; }
  // ⌘1…⌘8 直达各页，和侧栏顺序一致
  const n = Number(e.key);
  if (n >= 1 && n <= TABS.length) { e.preventDefault(); S.tab = TABS[n - 1].id; render(); }
});

function togglePanel() {
  S.panelOff = !S.panelOff;
  localStorage.setItem('wx.panelOff', S.panelOff ? '1' : '0');
  const shell = $('#appShell');
  if (shell) shell.classList.toggle('panel-off', S.panelOff);
  const tg = document.getElementById('panelToggle');
  if (tg) {
    if (S.panelOff) document.querySelector('.page-head').prepend(tg);
    else {
      const pt = document.querySelector('#panel .panel-title');
      if (pt) pt.appendChild(tg); else document.querySelector('.page-head').prepend(tg);
    }
  }
  syncScrim();
}
function toggleAside() {
  S.asideOff = !S.asideOff;
  localStorage.setItem('wx.asideOff', S.asideOff ? '1' : '0');
  const shell = $('#appShell');
  if (shell) shell.classList.toggle('aside-off', S.asideOff);
}
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === '\\' && S.route === 'app') {
    e.preventDefault();
    if (e.altKey) toggleAside(); else togglePanel();
  }
});

/* --------------------------------- 主题 --------------------------------- */
function toggleTheme() {
  S.dark = !S.dark;
  document.documentElement.classList.toggle('dark', S.dark);
  localStorage.setItem('wx.theme', S.dark ? 'dark' : 'light');
  render();
}

/* --------------------------------- SSE --------------------------------- */
let es = null;
function connectSse() {
  if (es) { es.close(); es = null; }
  if (new URLSearchParams(location.search).has('noSSE')) return;
  es = new EventSource('/api/live/stream');
  es.addEventListener('open', () => {
    const chip = $('#liveChip');
    if (chip) { chip.className = 'chip success'; chip.innerHTML = icon('Activity', 12) + ' 实时'; }
  });
  es.addEventListener('change', () => {
    toast('有新数据');
    if (!['overview', 'need', 'replies'].includes(S.tab)) return;
    // 正在输入或下拉展开时别整页重渲染：会销毁焦点。等下一轮再来。
    const ae = document.activeElement;
    const typing = ae && root.contains(ae) && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.isContentEditable);
    const ddOpen = document.querySelector('.dd-btn[aria-expanded="true"]');
    if (typing || ddOpen) return;
    renderTab();
  });
  es.addEventListener('error', () => {
    const chip = $('#liveChip');
    if (chip) { chip.className = 'chip'; chip.innerHTML = icon('Activity', 12) + ' 离线'; }
  });
}

/* --------------------------------- 启动 --------------------------------- */
function render() {
  if (S.route === 'login') viewLogin();
  else if (S.route === 'setup') viewSetup();
  else if (S.route === 'app') viewApp();
}

async function boot() {
  document.documentElement.classList.toggle('dark', S.dark);
  const a = await api('/api/auth/status');
  S.auth = a;
  if (!a.initialized) S.route = 'setup';
  else if (!a.authenticated) S.route = 'login';
  else if (!a.hasData) S.route = 'setup';
  else { S.route = 'app'; S.cfg = await api('/api/config'); }
  render();
  if (S.route === 'app') connectSse();
}

boot().catch(e => {
  root.innerHTML = `<div class="auth-wrap">${stateBlock({ err: true, title: '启动失败', desc: e.message, actions: [{ id: 'r', label: '重试', primary: true }] })}</div>`;
  bindActs({ r: () => boot() });
});
