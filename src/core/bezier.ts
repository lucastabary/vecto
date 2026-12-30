import { type Box, type Vec, boxOf, dist, lerp, normalize, sub } from './geom';

/** Cubic Bézier segment: start, two control points, end. */
export type Cubic = readonly [Vec, Vec, Vec, Vec];

export function pointAt([p0, p1, p2, p3]: Cubic, t: number): Vec {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;
  return {
    x: a * p0.x + b * p1.x + c * p2.x + d * p3.x,
    y: a * p0.y + b * p1.y + c * p2.y + d * p3.y,
  };
}

/** First direction that is defined: retracted handles sit on their anchor. */
const direction = (from: Vec, ...others: Vec[]): Vec =>
  normalize(sub(others.find((p) => dist(from, p) > 1e-9) ?? from, from));

/** Unit tangents. They are well defined at the ends even without handles. */
export const startTangent = ([p0, p1, p2, p3]: Cubic): Vec => direction(p0, p1, p2, p3);
export const endTangent = ([p0, p1, p2, p3]: Cubic): Vec => {
  const t = direction(p3, p2, p1, p0);
  return { x: -t.x, y: -t.y };
};
export const tangentAt = (c: Cubic, t: number): Vec =>
  t <= 0 ? startTangent(c) : t >= 1 ? endTangent(c) : startTangent(split(c, t)[1]);

/** De Casteljau subdivision: both halves trace exactly the original curve. */
export function split([p0, p1, p2, p3]: Cubic, t: number): [Cubic, Cubic] {
  const a = lerp(p0, p1, t);
  const b = lerp(p1, p2, t);
  const c = lerp(p2, p3, t);
  const d = lerp(a, b, t);
  const e = lerp(b, c, t);
  const m = lerp(d, e, t);
  return [
    [p0, a, d, m],
    [m, e, c, p3],
  ];
}

/** Parameters in ]0, 1[ where one coordinate of the curve is stationary. */
function extrema(p0: number, p1: number, p2: number, p3: number): number[] {
  // B'(t) / 3 = a t^2 + b t + c
  const a = -p0 + 3 * p1 - 3 * p2 + p3;
  const b = 2 * (p0 - 2 * p1 + p2);
  const c = p1 - p0;
  let roots: number[] = [];
  if (Math.abs(a) < 1e-9) {
    if (Math.abs(b) > 1e-9) roots = [-c / b];
  } else {
    const disc = b * b - 4 * a * c;
    if (disc >= 0) {
      const s = Math.sqrt(disc);
      roots = [(-b + s) / (2 * a), (-b - s) / (2 * a)];
    }
  }
  return roots.filter((t) => t > 0 && t < 1);
}

/** Tight bounds, unlike the bounds of the control polygon. */
export function cubicBounds(c: Cubic): Box {
  const [p0, p1, p2, p3] = c;
  const ts = [...extrema(p0.x, p1.x, p2.x, p3.x), ...extrema(p0.y, p1.y, p2.y, p3.y)];
  return boxOf([p0, p3, ...ts.map((t) => pointAt(c, t))])!;
}

/**
 * Closest point on the curve. The distance can have several local minima, so
 * sample coarsely first, then refine around the best sample.
 */
export function nearest(c: Cubic, p: Vec): { t: number; point: Vec; distance: number } {
  const samples = 24;
  let best = 0;
  let bestDistance = Infinity;
  for (let i = 0; i <= samples; i++) {
    const d = dist(pointAt(c, i / samples), p);
    if (d < bestDistance) {
      bestDistance = d;
      best = i;
    }
  }
  let lo = Math.max(0, (best - 1) / samples);
  let hi = Math.min(1, (best + 1) / samples);
  for (let i = 0; i < 30; i++) {
    const a = lo + (hi - lo) / 3;
    const b = hi - (hi - lo) / 3;
    if (dist(pointAt(c, a), p) < dist(pointAt(c, b), p)) hi = b;
    else lo = a;
  }
  const t = (lo + hi) / 2;
  const point = pointAt(c, t);
  return { t, point, distance: dist(point, p) };
}

const isStraight = ([p0, p1, p2, p3]: Cubic): boolean =>
  p0.x === p1.x && p0.y === p1.y && p2.x === p3.x && p2.y === p3.y;

/** Polyline approximation, without the start point. */
export function flatten(c: Cubic, tolerance: number): Vec[] {
  if (isStraight(c)) return [c[3]];
  const [p0, p1, p2, p3] = c;
  // Wang's formula: segment count that bounds the chordal error by `tolerance`.
  const dd = Math.max(
    Math.hypot(p0.x - 2 * p1.x + p2.x, p0.y - 2 * p1.y + p2.y),
    Math.hypot(p1.x - 2 * p2.x + p3.x, p1.y - 2 * p2.y + p3.y),
  );
  const n = Math.min(200, Math.max(1, Math.ceil(Math.sqrt((0.75 * dd) / tolerance))));
  return Array.from({ length: n }, (_, i) => pointAt(c, (i + 1) / n));
}
