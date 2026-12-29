import { AbsoluteFill, Sequence, Img, staticFile, interpolate, useCurrentFrame, Easing, Audio, useVideoConfig } from 'remotion';
import { PageCam, CamKey } from './lib/PageCam';
import { BigCaption } from './lib/BigCaption';
import { LOOK, MOTION } from './lib/Look';

const FPS = 30;
const PAGE_H = 1080;
const camEase = Easing.bezier(...MOTION.camEase);
const enterEase = Easing.bezier(...MOTION.ease);

// 所有页面纹理都是演示实例（虚构数据）的真实截图，1920 CSS @2x。
// 每个 key 带 persp 但没有旋转：走 PageCam 的 CSS zoom 高清栅格化路径，
// 同时保持正视机位（信息密集页不倾斜）。
const K = (frame: number, cx: number, cy: number, zoom: number): CamKey => ({ frame, cx, cy, zoom, persp: 1400, rotX: 0, rotY: 0, rotZ: 0 });

/** 取景按键：left 是画面左边界在页面里的 x，cx 由它推导，左边界在整段插值里恒定。
 *  全片一律 left=0：整个应用完整入画，任何缩放都切不到侧栏或头像。
 *  曾把「内容区起点」当左边界，但那个数取自 1440 宽截图，而纹理是 1920 宽——
 *  坐标系混用让它落进侧栏内部，把消息头像切成半圆。这是真 bug，不是调参问题。
 *  cy 夹在 [540/zoom, 1080-540/zoom]，保证上下也不露白。 */
const F = (frame: number, left: 0, zoom: number, cy: number): CamKey => {
  const half = 540 / zoom;
  const clampedCy = Math.min(Math.max(cy, half), 1080 - half);
  // 交 left 给 PageCam 逐帧现算 cx；只交 cx 的话插值会漂
  return { ...K(frame, left + 960 / zoom, clampedCy, zoom), left };
};

type Shot = {
  id: string; from: number; dur: number;
  tex?: string; keys?: CamKey[];
  caption?: string; sub?: string;
};

export const SHOTS: Shot[] = [
  { id: 'open', from: 0, dur: 150 },
  { id: 'overview', from: 150, dur: 240, tex: 'textures/live/01-overview.png',
    // 推近
    keys: [F(0, 0, 1.00, 540), F(24, 0, 1.00, 540), F(120, 0, 1.45, 400), F(240, 0, 1.45, 400)],
    caption: '需要我处理的，先摆在最前面', sub: '未读 · 近 7 天我发出 · 最佳回复时段' },
  { id: 'channel', from: 390, dur: 240, tex: 'textures/live/03-chats-official.png',
    // 纵向下移：完整侧栏始终在画内，从筛选区读到文章列表
    keys: [F(0, 0, 1.30, 300), F(30, 0, 1.30, 300), F(150, 0, 1.30, 760), F(240, 0, 1.30, 760)],
    caption: '公众号、小程序通知，单独成一类', sub: '判定规则显式：gh_ 前缀 · 服务通知号 · appmsg 类型' },
  { id: 'thread', from: 630, dur: 180, tex: 'textures/live/05-thread.png',
    // 拉远：从一条命中退回整段上下文，右栏完整入画
    keys: [F(0, 0, 1.60, 430), F(24, 0, 1.60, 430), F(150, 0, 1.21, 540), F(180, 0, 1.21, 540)],
    caption: '会话内搜索，定位到具体那一句', sub: '命中数实时显示，关键词在原文里高亮' },
  { id: 'graph', from: 810, dur: 300, tex: 'textures/live/09-graph.png',
    keys: [F(0, 0, 1.00, 540), F(30, 0, 1.00, 540), F(150, 0, 1.25, 560), F(300, 0, 1.25, 560)],
    caption: '关系与动作，长成一张可查的图', sub: '五种视图 · 邻居聚焦 · 双击展开群成员' },
  { id: 'needme', from: 1110, dur: 180, tex: 'textures/live/07-needme.png',
    // 纵向上移：从草稿特写回到队列头部（与渠道页的下移方向相反）
    keys: [F(0, 0, 1.55, 700), F(30, 0, 1.55, 700), F(150, 0, 1.55, 420), F(180, 0, 1.55, 420)],
    caption: '谁在等我，按等待时长排', sub: '五类意图 + 紧急度；一键填草稿，不发送' },
  { id: 'models', from: 1290, dur: 210, tex: 'textures/live/12-models.png',
    // 拉远：预置特写 → 表单与路由表
    keys: [F(0, 0, 1.90, 260), F(30, 0, 1.90, 260), F(140, 0, 1.75, 640), F(210, 0, 1.75, 640)],
    caption: '51 个渠道预置，选中就填好', sub: '协议 · Base URL · 环境变量名，密钥仍你自己填' },
  { id: 'agents', from: 1500, dur: 180, tex: 'textures/live/13-agent-backends.png',
    keys: [F(0, 0, 1.55, 300), F(30, 0, 1.55, 300), F(150, 0, 1.62, 700), F(180, 0, 1.62, 700)],
    caption: '渠道直连优先，CLI 兜底是显式开关', sub: '默认百炼直连 · 无渠道回本地启发式并标注来源' },
  { id: 'auth', from: 1680, dur: 150, tex: 'textures/live/14-auth.png',
    // 静止正视：表格屏，给足阅读时间
    keys: [F(0, 0, 1.55, 480), F(150, 0, 1.55, 480)],
    caption: '令牌带前缀校验和，必须过期', sub: '按能力授权 · 可轮换 · 吊销留审计' },
  { id: 'notify', from: 1830, dur: 240, tex: 'textures/live/16-crm-notify.png',
    // 推近：从选群器到逐群预览的缺变量拦截
    keys: [F(0, 0, 1.00, 540), F(30, 0, 1.00, 540), F(150, 0, 1.45, 430), F(240, 0, 1.45, 430)],
    caption: '一份模板，发给一组项目群', sub: '逐群渲染 · 缺变量拦截 · 入队走发送闸门' },
  { id: 'media', from: 2070, dur: 240, tex: 'textures/live/17-thread-media.png',
    // 纵向下移：图片下载钮 → 表情字形 → 视频封面
    keys: [F(0, 0, 1.35, 420), F(30, 0, 1.35, 420), F(150, 0, 1.35, 760), F(240, 0, 1.35, 760)],
    caption: '图片视频表情，都在会话里', sub: '附件可下载 · 表情成字形 · 加密图诚实标注' },
  { id: 'links', from: 2310, dur: 180, tex: 'textures/live/18-thread-links.png',
    keys: [F(0, 0, 1.30, 400), F(30, 0, 1.30, 400), F(120, 0, 1.30, 640), F(180, 0, 1.30, 640)],
    caption: '网页地址，点得出去', sub: '消息链接可点 · 卡片打开网页 · 桌面交系统浏览器' },
  { id: 'outro', from: 2490, dur: 180 },
];

export const TOTAL = 2670;

/* ------------------------------- 开场 ------------------------------- */
export const Open: React.FC<{ dur: number }> = ({ dur }) => {
  const f = useCurrentFrame();
  // 单主角：字标。字距收拢 → 落定 → hold 满 1s 以上（R1/Q5）
  const settle = interpolate(f, [3, 3 + MOTION.enter], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: enterEase });
  const ls = interpolate(settle, [0, 1], [0.34, -0.012]);
  const rise = interpolate(settle, [0, 1], [26, 0]);
  const subT = interpolate(f, [39, 39 + MOTION.enter], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: enterEase });
  const out = interpolate(f, [dur - 14, dur], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return (
    <AbsoluteFill style={{ background: LOOK.canvas, justifyContent: 'center', alignItems: 'center', fontFamily: LOOK.fontUi, opacity: out }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 28, transform: `translateY(${rise}px)`, opacity: settle }}>
        <Img src={staticFile('mark.svg')} style={{ width: 96, height: 96 }} />
        <div style={{ fontSize: 108, fontWeight: 650, color: LOOK.fg, letterSpacing: `${ls}em`, lineHeight: '120px' }}>个人数据台</div>
      </div>
      <div style={{ marginTop: 26, fontSize: 44, color: LOOK.muted, opacity: subT, letterSpacing: '0.02em' }}>
        本机微信数据 · 零外传 · 人在环路
      </div>
      <div style={{ marginTop: 40, fontSize: 34, color: LOOK.faint, opacity: interpolate(f, [63, 87], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }), fontFamily: LOOK.fontMono }}>
        功能演示 · 画面数据全部虚构
      </div>
    </AbsoluteFill>
  );
};

/* ------------------------------- 收尾 ------------------------------- */
export const Outro: React.FC<{ dur: number }> = ({ dur }) => {
  const f = useCurrentFrame();
  const lines = ['数据与凭据只落本机，服务只监听 127.0.0.1', '网页 · MCP · CLI 读同一份数据，用同一套令牌', 'AI 草稿只填输入框，发送始终由你决定'];
  const out = interpolate(f, [dur - 14, dur], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const markT = interpolate(f, [96, 96 + MOTION.enter], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: enterEase });
  return (
    <AbsoluteFill style={{ background: LOOK.canvas, justifyContent: 'center', alignItems: 'center', fontFamily: LOOK.fontUi, opacity: out }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 22, alignItems: 'flex-start' }}>
        {lines.map((t, i) => {
          const t0 = 10 + i * 22;
          const p = interpolate(f, [t0, t0 + MOTION.enter], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: enterEase });
          return (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 18, opacity: p, transform: `translateX(${(1 - p) * 22}px)` }}>
              <span style={{ width: 9, height: 9, borderRadius: 3, background: i === 2 ? LOOK.success : LOOK.brand, flex: 'none' }} />
              <span style={{ fontSize: 60, lineHeight: '74px', color: LOOK.fg, fontWeight: 500 }}>{t}</span>
            </div>
          );
        })}
      </div>
      <div style={{ marginTop: 56, display: 'flex', alignItems: 'center', gap: 20, opacity: markT }}>
        <Img src={staticFile('mark.svg')} style={{ width: 64, height: 64 }} />
        <span style={{ fontSize: 64, fontWeight: 650, color: LOOK.fg, letterSpacing: '-0.01em' }}>个人数据台</span>
      </div>
      <div style={{ marginTop: 20, fontSize: 34, color: LOOK.faint, fontFamily: LOOK.fontMono, opacity: markT }}>
        github.com/tears710/wechat-personal
      </div>
    </AbsoluteFill>
  );
};

/* ---------------------- 页面镜头（可参数化） ---------------------- */
export const PAGE_SHOT_DEFAULTS = { caption: '', sub: '', tex: '', duration: 180 };
export const PageShot: React.FC<{ tex: string; keys: CamKey[]; caption?: string; sub?: string; duration?: number; detail?: boolean }> = ({
  tex, keys, caption = '', sub = '', duration = 180, detail = false,
}) => (
  <AbsoluteFill>
    <PageCam src={tex} pageH={PAGE_H} keys={keys} ease={camEase} />
    {detail ? (
      <Sequence from={150} durationInFrames={150} name="graph-detail">
        <GraphDetail />
      </Sequence>
    ) : null}
    {caption ? <BigCaption text={caption} sub={sub} duration={duration} /> : null}
  </AbsoluteFill>
);

/* --------------------------- 图谱详情插入 --------------------------- */
export const GraphDetail: React.FC = () => {
  const f = useCurrentFrame();
  // 全片唯一一次交叉淡入：3f，两张纹理布局不同，越短越不容易读成双影
  const o = interpolate(f, [0, 3], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return (
    <AbsoluteFill style={{ opacity: o }}>
      <PageCam src="textures/live/10-graph-detail.png" pageH={PAGE_H} ease={camEase}
        keys={[F(0, 0, 1.25, 560), F(120, 0, 1.30, 540), F(150, 0, 1.30, 540)]} />
    </AbsoluteFill>
  );
};

/* -------------------------------- 主片 -------------------------------- */
export const Demo: React.FC = () => {
  const { fps } = useVideoConfig();
  return (
    <AbsoluteFill style={{ background: LOOK.canvas }}>
      {SHOTS.map((s) => (
        <Sequence key={s.id} from={s.from} durationInFrames={s.dur} name={s.id}>
          {s.id === 'open' ? <Open dur={s.dur} />
            : s.id === 'outro' ? <Outro dur={s.dur} />
            : (
              <PageShot tex={s.tex!} keys={s.keys!} caption={s.caption} sub={s.sub} duration={s.dur} detail={s.id === 'graph'} />
            )}
        </Sequence>
      ))}
      <SfxTrack />
    </AbsoluteFill>
  );
};

/* ------------------------- 音效：逐帧钉帧表 -------------------------
 * 每条 = 帧号 + 音源 + 音量 + 对应画面动作。
 * from = 目标峰值帧 − 音源峰值滞后 − 输出管线偏移（S5）。
 * 峰值滞后逐文件实测「源文件最大振幅时刻」，不用清单里的能量窗口峰（两者可差 0.26s）。
 * 尖锐瞬态（Low Thud / quick whoosh）可做到帧级对齐；fs-802119 是低音量宽带噪声扫频，
 * 没有可分辨的攻击点，互相关在这个电平上分辨不出滞后（试过，残差在两组值之间跳），
 * 所以只按实测振幅峰放置，不声称帧级精确。
 * 输出偏移按本管线实测（见 OUT_OFFSET）。
 */
export const OUT_OFFSET = 1.3;   // AAC priming ≈2048 samples @48k ≈1.28f@30fps，渲染后回测
const lag = (sec: number) => sec * FPS;
export const at = (peakFrame: number, srcLagSec: number) => Math.max(0, Math.round(peakFrame - lag(srcLagSec) - OUT_OFFSET));

type Cue = { peak: number; src: string; lagSec: number; vol: number; dur?: number; note: string };
export const CUES: Cue[] = [
  { peak: 20, src: 'fs-503815.mp3', lagSec: 1.542, vol: 1.2, dur: 100, note: '开场铺垫（素材峰值 -11.9dB 需增益，但压到落地音之下）' },
  // 字标在 f34 落定（实测帧差），不是 f54
  { peak: 34, src: 'fs-879272.mp3', lagSec: 0.010, vol: 1.0, note: '字标落定（要压过铺垫）' },
  { peak: 174, src: 'fs-475896.mp3', lagSec: 0.147, vol: 0.42, note: '概览推近起步' },
  { peak: 270, src: 'fs-879272.mp3', lagSec: 0.010, vol: 0.28, note: 'KPI 带落定' },
  { peak: 420, src: 'fs-802119.mp3', lagSec: 0.241, vol: 0.34, note: '切到渠道页' },
  { peak: 530, src: 'fs-475896.mp3', lagSec: 0.147, vol: 0.30, note: '横移到文章列表' },
  { peak: 660, src: 'fs-802119.mp3', lagSec: 0.241, vol: 0.30, note: '切到会话搜索' },
  { peak: 684, src: 'fs-475896.mp3', lagSec: 0.147, vol: 0.26, note: '沿搜索结果下移' },
  { peak: 840, src: 'fs-802119.mp3', lagSec: 0.241, vol: 0.32, note: '切到图谱' },
  { peak: 962, src: 'fs-475896.mp3', lagSec: 0.147, vol: 0.34, note: '推近到图谱中心' },
  { peak: 1140, src: 'fs-802119.mp3', lagSec: 0.241, vol: 0.30, note: '切到需要我' },
  { peak: 1230, src: 'fs-475896.mp3', lagSec: 0.147, vol: 0.24, note: '拉远回整个队列' },
  { peak: 1320, src: 'fs-802119.mp3', lagSec: 0.241, vol: 0.30, note: '切到模型渠道' },
  { peak: 1400, src: 'fs-475896.mp3', lagSec: 0.147, vol: 0.26, note: '下移到路由表' },
  { peak: 1530, src: 'fs-802119.mp3', lagSec: 0.241, vol: 0.30, note: '切到智能体后端' },
  { peak: 1710, src: 'fs-802119.mp3', lagSec: 0.241, vol: 0.28, note: '切到鉴权（静止阅读屏）' },
  { peak: 1830, src: 'fs-802119.mp3', lagSec: 0.241, vol: 0.30, note: '切到群通知' },
  { peak: 1950, src: 'fs-475896.mp3', lagSec: 0.147, vol: 0.26, note: '推近逐群预览' },
  { peak: 2070, src: 'fs-802119.mp3', lagSec: 0.241, vol: 0.30, note: '切到媒体会话' },
  { peak: 2190, src: 'fs-475896.mp3', lagSec: 0.147, vol: 0.26, note: '下移到表情与视频' },
  { peak: 2310, src: 'fs-802119.mp3', lagSec: 0.241, vol: 0.28, note: '切到链接卡片' },
  { peak: 2520, src: 'fs-475896.mp3', lagSec: 0.147, vol: 0.36, note: '收尾三句起' },
  { peak: 2616, src: 'fs-428073.mp3', lagSec: 0.629, vol: 0.55, dur: 70, note: '收尾字标落定的低频重量' },
];

export const SfxTrack: React.FC = () => (
  <>
    {CUES.map((c, i) => (
      <Sequence key={i} from={at(c.peak, c.lagSec)} durationInFrames={c.dur} name={`sfx:${c.note}`}>
        <Audio src={staticFile(`audio/sfx/${c.src}`)} volume={c.vol} />
      </Sequence>
    ))}
  </>
);
