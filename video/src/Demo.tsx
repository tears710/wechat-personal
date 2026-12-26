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
    keys: [K(0, 960, 540, 1.00), K(24, 960, 540, 1.00), K(120, 900, 400, 1.35), K(240, 900, 400, 1.35)],
    caption: '需要我处理的，先摆在最前面', sub: '未读 · 近 7 天我发出 · 最佳回复时段' },
  { id: 'channel', from: 390, dur: 240, tex: 'textures/live/03-chats-official.png',
    keys: [K(0, 662, 400, 1.45), K(30, 662, 400, 1.45), K(140, 1020, 480, 1.15), K(240, 1020, 480, 1.15)],
    caption: '公众号、小程序通知，单独成一类', sub: '判定规则显式：gh_ 前缀 · 服务通知号 · appmsg 类型' },
  { id: 'thread', from: 630, dur: 180, tex: 'textures/live/05-thread.png',
    keys: [K(0, 1000, 520, 1.05), K(150, 1000, 520, 1.12), K(180, 1000, 520, 1.12)],
    caption: '会话内搜索，图片视频文件都能看', sub: '图片是微信 V2 加密容器，破了不了就如实标注' },
  { id: 'graph', from: 810, dur: 300, tex: 'textures/live/09-graph.png',
    keys: [K(0, 960, 540, 1.00), K(30, 960, 540, 1.00), K(150, 1080, 560, 1.30), K(300, 1080, 560, 1.30)],
    caption: '关系与动作，长成一张可查的图', sub: '五种视图 · 邻居聚焦 · 双击展开群成员' },
  { id: 'needme', from: 1110, dur: 180, tex: 'textures/live/07-needme.png',
    keys: [K(0, 1000, 470, 1.30), K(120, 960, 540, 1.02), K(180, 960, 540, 1.02)],
    caption: '谁在等我，按等待时长排', sub: '五类意图 + 紧急度；一键填草稿，不发送' },
  { id: 'models', from: 1290, dur: 240, tex: 'textures/live/12-models.png',
    keys: [K(0, 900, 470, 1.15), K(36, 900, 470, 1.15), K(150, 900, 610, 1.15), K(240, 900, 610, 1.15)],
    caption: '51 个渠道预置，选中就填好', sub: '协议 · Base URL · 环境变量名，密钥仍你自己填' },
  { id: 'auth', from: 1530, dur: 180, tex: 'textures/live/14-auth.png',
    keys: [K(0, 960, 540, 1.05), K(150, 960, 540, 1.12), K(180, 960, 540, 1.12)],
    caption: '令牌带前缀校验和，必须过期', sub: '按能力授权 · 可轮换 · 吊销留审计' },
  { id: 'outro', from: 1710, dur: 180 },
];

export const TOTAL = 1890;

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
              <span style={{ fontSize: 48, lineHeight: '60px', color: LOOK.fg, fontWeight: 500 }}>{t}</span>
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
        keys={[K(0, 1180, 520, 1.15), K(120, 1180, 520, 1.22), K(150, 1180, 520, 1.22)]} />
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
  { peak: 33, src: 'fs-503815.mp3', lagSec: 1.495, vol: 2.2, dur: 100, note: '开场字距收拢的铺垫（素材峰值 -11.9dB，需增益）' },
  { peak: 54, src: 'fs-879272.mp3', lagSec: 0.015, vol: 0.55, note: '字标落定' },
  { peak: 174, src: 'fs-475896.mp3', lagSec: 0.145, vol: 0.42, note: '概览页推近起步' },
  { peak: 270, src: 'fs-879272.mp3', lagSec: 0.015, vol: 0.30, note: 'KPI 带落定' },
  { peak: 420, src: 'fs-802119.mp3', lagSec: 0.505, vol: 0.34, note: '切到渠道页的转场' },
  { peak: 452, src: 'fs-815493.mp3', lagSec: 0.165, vol: 0.50, dur: 12, note: '渠道筛选选中（真实机械开关拟音）' },
  { peak: 530, src: 'fs-475896.mp3', lagSec: 0.145, vol: 0.30, note: '横移到公众号列表' },
  { peak: 660, src: 'fs-802119.mp3', lagSec: 0.505, vol: 0.30, note: '切到会话页' },
  { peak: 840, src: 'fs-802119.mp3', lagSec: 0.505, vol: 0.32, note: '切到图谱' },
  { peak: 900, src: 'fs-844398.mp3', lagSec: 0.665, vol: 3.0, dur: 45, note: '图谱全貌揭示的光效音（素材峰值 -18.8dB，需大增益）' },
  { peak: 962, src: 'fs-475896.mp3', lagSec: 0.145, vol: 0.34, note: '推近到图谱中心' },
  { peak: 1140, src: 'fs-802119.mp3', lagSec: 0.505, vol: 0.30, note: '切到需要我' },
  { peak: 1176, src: 'fs-815493.mp3', lagSec: 0.165, vol: 0.42, dur: 12, note: '选中一条待回复' },
  { peak: 1320, src: 'fs-802119.mp3', lagSec: 0.505, vol: 0.30, note: '切到模型渠道' },
  { peak: 1400, src: 'fs-475896.mp3', lagSec: 0.145, vol: 0.28, note: '下移到路由表' },
  { peak: 1560, src: 'fs-802119.mp3', lagSec: 0.505, vol: 0.28, note: '切到鉴权' },
  { peak: 1740, src: 'fs-475896.mp3', lagSec: 0.145, vol: 0.36, note: '收尾三句起' },
  { peak: 1826, src: 'fs-428073.mp3', lagSec: 0.495, vol: 0.55, dur: 70, note: '字标落定的低频重量' },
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
