/** Points, axis-aligned boxes and affine maps. Everything here is pure. */

export interface Vec {
  readonly x: number;
  readonly y: number;
}

export const vec = (x: number, y: number): Vec => ({ x, y });
export const add = (a: Vec, b: Vec): Vec => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y });
export const mul = (a: Vec, k: number): Vec => ({ x: a.x * k, y: a.y * k });
export const dot = (a: Vec, b: Vec): number => a.x * b.x + a.y * b.y;
export const len = (a: Vec): number => Math.hypot(a.x, a.y);
export const dist = (a: Vec, b: Vec): number => Math.hypot(a.x - b.x, a.y - b.y);
export const lerp = (a: Vec, b: Vec, t: number): Vec => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
});
export const normalize = (a: Vec): Vec => {
  const l = len(a);
  return l > 1e-12 ? { x: a.x / l, y: a.y / l } : { x: 0, y: 0 };
};

/** Project `p` onto the nearest ray from `origin` whose angle is a multiple of `step`. */
export function constrainAngle(origin: Vec, p: Vec, step = Math.PI / 4): Vec {
  const d = sub(p, origin);
  const angle = Math.round(Math.atan2(d.y, d.x) / step) * step;
  const axis = vec(Math.cos(angle), Math.sin(angle));
  return add(origin, mul(axis, dot(d, axis)));
}

export interface Box {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

export const boxOf = (points: readonly Vec[]): Box | null => {
  if (points.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
};

export const unionBox = (a: Box | null, b: Box | null): Box | null => {
  if (!a) return b;
  if (!b) return a;
  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
  };
};

export const inflate = (b: Box, m: number): Box => ({
  minX: b.minX - m,
  minY: b.minY - m,
  maxX: b.maxX + m,
  maxY: b.maxY + m,
});

export const boxContains = (b: Box, p: Vec): boolean =>
  p.x >= b.minX && p.x <= b.maxX && p.y >= b.minY && p.y <= b.maxY;

export const boxesOverlap = (a: Box, b: Box): boolean =>
  a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;

export const boxCenter = (b: Box): Vec => vec((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2);

/** Affine map: x' = a*x + c*y + e, y' = b*x + d*y + f (same layout as SVG and canvas). */
export interface Matrix {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
  readonly e: number;
  readonly f: number;
}

export const apply = (m: Matrix, p: Vec): Vec => ({
  x: m.a * p.x + m.c * p.y + m.e,
  y: m.b * p.x + m.d * p.y + m.f,
});

/** Apply `n` first, then `m`. */
export const compose = (m: Matrix, n: Matrix): Matrix => ({
  a: m.a * n.a + m.c * n.b,
  b: m.b * n.a + m.d * n.b,
  c: m.a * n.c + m.c * n.d,
  d: m.b * n.c + m.d * n.d,
  e: m.a * n.e + m.c * n.f + m.e,
  f: m.b * n.e + m.d * n.f + m.f,
});

export const determinant = (m: Matrix): number => m.a * m.d - m.b * m.c;

export const translation = (t: Vec): Matrix => ({ a: 1, b: 0, c: 0, d: 1, e: t.x, f: t.y });

export const scaling = (sx: number, sy: number, o: Vec): Matrix => ({
  a: sx,
  b: 0,
  c: 0,
  d: sy,
  e: o.x - sx * o.x,
  f: o.y - sy * o.y,
});

export const rotation = (angle: number, o: Vec): Matrix => {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { a: c, b: s, c: -s, d: c, e: o.x - c * o.x + s * o.y, f: o.y - s * o.x - c * o.y };
};
