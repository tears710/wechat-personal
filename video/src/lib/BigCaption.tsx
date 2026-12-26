import { interpolate, useCurrentFrame, Easing } from 'remotion';
import { LOOK, MOTION } from './Look';

/** 叙事主字幕：60px（≥5.2% 帧高，满足 Q11），产品字体，浅底配 scrim 保证对比。
 *  不用模板的 22px 信息条——那是低于字幕线的风格件。 */
export const BigCaption: React.FC<{ text: string; duration: number; sub?: string }> = ({ text, duration, sub }) => {
  const f = useCurrentFrame();
  const ease = Easing.bezier(...MOTION.ease);
  const inT = interpolate(f, [0, MOTION.enter], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: ease });
  const outT = interpolate(f, [duration - 12, duration], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const o = Math.min(inT, outT);
  return (
    <div style={{
      position: 'absolute', left: 0, right: 0, bottom: 0,
      padding: '140px 96px 64px',
      background: 'linear-gradient(to top, oklch(0.988087 0 0 / 0.97) 0%, oklch(0.988087 0 0 / 0.92) 46%, oklch(0.988087 0 0 / 0) 100%)',
      opacity: o, transform: `translateY(${(1 - inT) * 18}px)`,
      fontFamily: LOOK.fontUi,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
        <span style={{ width: 10, height: 10, borderRadius: 3, background: LOOK.brand, flex: 'none' }} />
        <span style={{ fontSize: 60, lineHeight: '72px', fontWeight: 600, color: LOOK.fg, letterSpacing: '-0.01em' }}>{text}</span>
      </div>
      {sub ? <div style={{ fontSize: 36, lineHeight: '48px', color: LOOK.muted, marginTop: 10, marginLeft: 30 }}>{sub}</div> : null}
    </div>
  );
};
