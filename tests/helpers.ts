import type { Vec } from '../src/core/geom';
import { type SubPath, flattenSubPath } from '../src/core/path';

/** Small seeded generator (mulberry32), so that random tests are reproducible. */
export function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Signed area by the shoelace formula, summed over subpaths. */
export const area = (subpaths: readonly SubPath[]): number =>
  subpaths.reduce((total, s) => {
    const pts = flattenSubPath(s, 0.001);
    return (
      total +
      pts.reduce((sum, p, i) => {
        const q = pts[(i + 1) % pts.length];
        return sum + (p.x * q.y - q.x * p.y) / 2;
      }, 0)
    );
  }, 0);

export const distanceToPolyline = (p: Vec, line: readonly Vec[]): number => {
  let best = Infinity;
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i];
    const b = line[i + 1];
    const l2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
    const t = l2 === 0 ? 0 : ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / l2;
    const u = Math.min(1, Math.max(0, t));
    best = Math.min(best, Math.hypot(a.x + u * (b.x - a.x) - p.x, a.y + u * (b.y - a.y) - p.y));
  }
  return best;
};
