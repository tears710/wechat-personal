// 视觉系统直接取自产品 web/tokens.css，不另造一套宣传片皮肤。
export const LOOK = {
  canvas: 'oklch(0.988087 0 0)',
  shell: 'oklch(0.964435 0.001327 286.375)',
  surface: 'oklch(1 0 0)',
  border: 'oklch(0.92 0.004 286.32)',
  fg: 'oklch(0.141 0.005 285.823)',
  muted: 'oklch(0.505 0.016 285.938)',
  faint: 'oklch(0.606 0.016 285.938)',
  brand: 'oklch(0.56079497 0.19449888 256.41258418)',
  success: 'oklch(0.55 0.16 145)',
  primary: 'oklch(0.21 0.006 285.885)',
  fontUi: '"Inter", -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", sans-serif',
  fontMono: '"Geist Mono", "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
  radius: 12,
  shadow: '0 16px 40px rgb(15 23 42 / 0.14), 0 3px 10px rgb(15 23 42 / 0.08)',
};

// 动效性格：专业信赖预设（低能量、严肃）——主时长 21f，无过冲、无 squash。
export const MOTION = {
  enter: 21,
  ease: [0, 0, 0.2, 1] as [number, number, number, number],
  camEase: [0.33, 0, 0.15, 1] as [number, number, number, number],
  hold: 30,      // 关键信息落定后 ≥1s
  rest: 15,      // 批量动作收尾 0.5s
};
