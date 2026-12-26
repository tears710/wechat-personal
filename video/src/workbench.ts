import { Demo, SHOTS, TOTAL, PageShot, Open, Outro, CUES, at } from './Demo';

const capSchema = [
  { type: 'textarea' as const, key: 'caption', label: '主字幕（60px）', default: '' },
  { type: 'textarea' as const, key: 'sub', label: '副标题（36px）', default: '' },
];

export const WORKBENCH = {
  name: '个人数据台 · 功能演示',
  fps: 30, width: 1920, height: 1080,
  total: TOTAL,
  background: 'oklch(0.988087 0 0)',
  shots: SHOTS.map((s) => {
    if (s.id === 'open') return { id: s.id, label: 'S1 字标开场', from: s.from, duration: s.dur, component: Open, props: { dur: s.dur }, durationProp: 'dur' };
    if (s.id === 'outro') return { id: s.id, label: 'S9 本地优先收尾', from: s.from, duration: s.dur, component: Outro, props: { dur: s.dur }, durationProp: 'dur' };
    return {
      id: s.id, label: s.caption || s.id, from: s.from, duration: s.dur,
      component: PageShot,
      props: { tex: s.tex, keys: s.keys, caption: s.caption, sub: s.sub, duration: s.dur, detail: s.id === 'graph' },
      schema: capSchema, durationProp: 'duration',
    };
  }),
  transitions: [],
  captions: [],
  overlays: [],
  sfx: CUES.map((c) => ({ from: at(c.peak, c.lagSec), duration: c.dur ?? 90, src: `audio/sfx/${c.src}`, volume: c.vol, label: c.note })),
  bgm: [],
  order: ['transitions', 'captions', 'overlays'] as const,
  original: Demo,
};
