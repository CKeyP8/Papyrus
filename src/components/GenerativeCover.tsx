import React, { useId, useMemo } from 'react';

/**
 * Default cover for items without an image: a quiet geometric pattern seeded by the
 * title, so the same item always gets the same cover, offline, with no network.
 */
const PALETTE = [
  { bg: '#2D5A8C', fg: '#F4F1EA', acc: '#9EC1E8' }, // harbor
  { bg: '#1E2B3C', fg: '#EDE6D8', acc: '#D9A54A' }, // night
  { bg: '#E3DACB', fg: '#1E2633', acc: '#2D5A8C' }, // sand
  { bg: '#5B6F62', fg: '#F2EFE6', acc: '#CFE0C9' }, // sage
  { bg: '#A9583E', fg: '#FBF3EA', acc: '#F2C9A8' }, // clay
  { bg: '#D3DEEA', fg: '#1A2740', acc: '#2D5A8C' }, // mist
  { bg: '#3D3651', fg: '#EFE9F5', acc: '#B8A8E0' } // plum
];

function hash(text: string) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function coverPalette(seed: string) {
  return PALETTE[hash(seed) % PALETTE.length];
}

export const GenerativeCover: React.FC<{ seed: string; wide?: boolean }> = ({ seed, wide = false }) => {
  const shapes = useMemo(() => {
    const p = coverPalette(seed);
    const h0 = hash(seed + '|pattern');
    const r = random(h0);
    const w = wide ? 320 : 200;
    const h = wide ? 180 : 300;
    const out: React.ReactNode[] = [];
    const kind = h0 % 3;
    if (kind === 0) {
      const cx = r() * w,
        cy = r() * h;
      for (let i = 1; i < 16; i++)
        out.push(
          <circle key={i} cx={cx} cy={cy} r={i * 22} fill="none" stroke={p.acc} strokeOpacity={Math.max(0.06, 0.5 - i * 0.03)} strokeWidth={1.4} />
        );
    } else if (kind === 1) {
      const angle = Math.round(r() * 60 - 30);
      for (let i = -14; i < 34; i++)
        out.push(
          <rect key={i} x={i * 18} y={-200} width={4 + r() * 6} height={700} fill={p.acc} fillOpacity={0.12 + r() * 0.25} transform={`rotate(${angle} ${w / 2} ${h / 2})`} />
        );
    } else {
      for (let x = 12; x < w; x += 20)
        for (let y = 12; y < h; y += 20) {
          const z = r();
          if (z > 0.35) out.push(<circle key={x + ':' + y} cx={x} cy={y} r={1 + z * 4} fill={p.acc} fillOpacity={0.15 + z * 0.45} />);
        }
    }
    return { p, w, h, out };
  }, [seed, wide]);
  const uid = useId();
  const id = `fade-${uid.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  return (
    <svg
      viewBox={`0 0 ${shapes.w} ${shapes.h}`}
      preserveAspectRatio="xMidYMid slice"
      className="absolute inset-0 w-full h-full"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0.4" stopColor="#000" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity="0.38" />
        </linearGradient>
      </defs>
      <rect width={shapes.w} height={shapes.h} fill={shapes.p.bg} />
      {shapes.out}
      <rect width={shapes.w} height={shapes.h} fill={`url(#${id})`} />
    </svg>
  );
};
