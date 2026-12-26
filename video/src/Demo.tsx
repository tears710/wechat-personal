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

type Shot = {
  id: string; from: number; dur: number;
  tex?: string; keys?: CamKey[];
  caption?: string; sub?: string;
};

export const SHOTS: Shot[] = [
  { id: 'open', from: 0, dur: 150 },
  { id: 'overview', from: 150, dur: 240, tex: 'textures/live/01-overview.png',
    // 推近：cx 让左边界正好落在内容区起点，不切出侧栏残字
    keys: [K(0, 960, 540, 1.00), K(24, 960, 540, 1.00), K(120, 1040, 400, 1.35), K(240, 1040, 400, 1.35)],
    caption: '需要我处理的，先摆在最前面', sub: '未读 · 近 7 天我发出 · 最佳回复时段' },
  { id: 'channel', from: 390, dur: 240, tex: 'textures/live/03-chats-official.png',
    // 横移：左栏筛选 → 右侧文章列表
    keys: [K(0, 662, 400, 1.45), K(30, 662, 400, 1.45), K(140, 1094, 500, 1.25), K(240, 1094, 500, 1.25)],
    caption: '公众号、小程序通知，单独成一类', sub: '判定规则显式：gh_ 前缀 · 服务通知号 · appmsg 类型' },
  { id: 'thread', from: 630, dur: 180, tex: 'textures/live/05-thread.png',
    // 纵向下移：跟着搜索结果往下读，和推近区分开
    keys: [K(0, 1094, 450, 1.25), K(24, 1094, 450, 1.25), K(150, 1094, 630, 1.25), K(180, 1094, 630, 1.25)],
    caption: '会话内搜索，定位到具体那一句', sub: '命中数实时显示，关键词在原文里高亮' },
  { id: 'graph', from: 810, dur: 300, tex: 'textures/live/09-graph.png',
    keys: [K(0, 960, 540, 1.00), K(30, 960, 540, 1.00), K(150, 1080, 560, 1.30), K(300, 1080, 560, 1.30)],
    caption: '关系与动作，长成一张可查的图', sub: '五种视图 · 邻居聚焦 · 双击展开群成员' },
  { id: 'needme', from: 1110, dur: 180, tex: 'textures/live/07-needme.png',
    // 拉远：从一条请求退回整个队列
    keys: [K(0, 794, 470, 2.05), K(120, 960, 540, 1.05), K(180, 960, 540, 1.05)],
    caption: '谁在等我，按等待时长排', sub: '五类意图 + 紧急度；一键填草稿，不发送' },
  { id: 'models', from: 1290, dur: 210, tex: 'textures/live/12-models.png',
    // 纵向下移：预置 → 路由表；cx 对准内容列，右侧留白不进画
    keys: [K(0, 794, 380, 2.05), K(30, 794, 380, 2.05), K(140, 794, 700, 2.05), K(210, 794, 700, 2.05)],
    caption: '51 个渠道预置，选中就填好', sub: '协议 · Base URL · 环境变量名，密钥仍你自己填' },
  { id: 'agents', from: 1500, dur: 180, tex: 'textures/live/13-agent-backends.png',
    keys: [K(0, 794, 560, 2.05), K(140, 794, 560, 2.12), K(180, 794, 560, 2.12)],
    caption: '没配渠道，就走本机智能体', sub: '默认 qodercli，回退 qoderclicn / Codex / Claude Code' },
  { id: 'auth', from: 1680, dur: 150, tex: 'textures/live/14-auth.png',
    // 静止正视：这一屏是表格，给足阅读时间，不加机位戏
    keys: [K(0, 794, 480, 2.05), K(150, 794, 480, 2.05)],
    caption: '令牌带前缀校验和，必须过期', sub: '按能力授权 · 可轮换 · 吊销留审计' },
  { id: 'outro', from: 1830, dur: 180 },
];

export const TOTAL = 2010;

/* ------------------------------- 开场 ------------------------------- */
export const Open: React.FC<{ dur: number }> = ({ dur }) => {
  const f = useCurrentFrame();
  // 单主角：字标。字距收拢 → 落定 → hold 满 1s 以上（R1/Q5）
  const settle = interpolate(f, [12, 12 + MOTION.enter], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: enterEase });
  const ls = interpolate(settle, [0, 1], [0.34, -0.012]);
  const rise = interpolate(settle, [0, 1], [26, 0]);
  const subT = interpolate(f, [48, 48 + MOTION.enter], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: enterEase });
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
      <div style={{ marginTop: 40, fontSize: 34, color: LOOK.faint, opacity: interpolate(f, [72, 96], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }), fontFamily: LOOK.fontMono }}>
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
  // 全片唯一一次交叉淡入：6f 盖住两张纹理的错位（Q2 配套）
  const o = interpolate(f, [0, 6], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return (
    <AbsoluteFill style={{ opacity: o }}>
      <PageCam src="textures/live/10-graph-detail.png" pageH={PAGE_H} ease={camEase}
        keys={[K(0, 1080, 560, 1.30), K(120, 1180, 520, 1.36), K(150, 1180, 520, 1.36)]} />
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
 * 峰值滞后来自 audio-manifest.json 的实测；输出偏移按本管线实测（见 OUT_OFFSET）。
 */
export const OUT_OFFSET = 1.3;   // AAC priming ≈2048 samples @48k ≈1.28f@30fps，渲染后回测
const lag = (sec: number) => sec * FPS;
export const at = (peakFrame: number, srcLagSec: number) => Math.max(0, Math.round(peakFrame - lag(srcLagSec) - OUT_OFFSET));

type Cue = { peak: number; src: string; lagSec: number; vol: number; dur?: number; note: string };
export const CUES: Cue[] = [
  { peak: 20, src: 'fs-503815.mp3', lagSec: 1.495, vol: 1.2, dur: 100, note: '开场铺垫（素材峰值 -11.9dB 需增益，但压到落地音之下）' },
  // 字标在 f34 落定（实测帧差），不是 f54
  { peak: 34, src: 'fs-879272.mp3', lagSec: 0.015, vol: 1.0, note: '字标落定（要压过铺垫）' },
  { peak: 174, src: 'fs-475896.mp3', lagSec: 0.145, vol: 0.42, note: '概览推近起步' },
  { peak: 270, src: 'fs-879272.mp3', lagSec: 0.015, vol: 0.28, note: 'KPI 带落定' },
  { peak: 420, src: 'fs-802119.mp3', lagSec: 0.505, vol: 0.34, note: '切到渠道页' },
  { peak: 530, src: 'fs-475896.mp3', lagSec: 0.145, vol: 0.30, note: '横移到文章列表' },
  { peak: 660, src: 'fs-802119.mp3', lagSec: 0.505, vol: 0.30, note: '切到会话搜索' },
  { peak: 684, src: 'fs-475896.mp3', lagSec: 0.145, vol: 0.26, note: '沿搜索结果下移' },
  { peak: 840, src: 'fs-802119.mp3', lagSec: 0.505, vol: 0.32, note: '切到图谱' },
  { peak: 962, src: 'fs-475896.mp3', lagSec: 0.145, vol: 0.34, note: '推近到图谱中心' },
  { peak: 1140, src: 'fs-802119.mp3', lagSec: 0.505, vol: 0.30, note: '切到需要我' },
  { peak: 1230, src: 'fs-475896.mp3', lagSec: 0.145, vol: 0.24, note: '拉远回整个队列' },
  { peak: 1320, src: 'fs-802119.mp3', lagSec: 0.505, vol: 0.30, note: '切到模型渠道' },
  { peak: 1400, src: 'fs-475896.mp3', lagSec: 0.145, vol: 0.26, note: '下移到路由表' },
  { peak: 1530, src: 'fs-802119.mp3', lagSec: 0.505, vol: 0.30, note: '切到智能体后端' },
  { peak: 1710, src: 'fs-802119.mp3', lagSec: 0.505, vol: 0.28, note: '切到鉴权（静止阅读屏）' },
  { peak: 1860, src: 'fs-475896.mp3', lagSec: 0.145, vol: 0.36, note: '收尾三句起' },
  { peak: 1956, src: 'fs-428073.mp3', lagSec: 0.495, vol: 0.55, dur: 70, note: '收尾字标落定的低频重量' },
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
