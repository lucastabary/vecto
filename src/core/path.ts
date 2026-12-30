import { type Cubic, cubicBounds, flatten, nearest, split } from './bezier';
import {
  type Box,
  type Matrix,
  type Vec,
  add,
  apply,
  dist,
  len,
  mul,
  normalize,
  sub,
  unionBox,
} from './geom';

/**
 * A point the path goes through. Handles are absolute positions; `null` means
 * the handle is retracted, so a segment between two `null` handles is straight.
 * `smooth` only drives editing: it keeps the two handles collinear.
 */
export interface Anchor {
  readonly p: Vec;
  readonly in: Vec | null;
  readonly out: Vec | null;
  readonly smooth: boolean;
  /** Corner rounding, applied by `corners.ts`. Absent for a plain anchor. */
  readonly radius?: number;
}

export interface SubPath {
  readonly anchors: readonly Anchor[];
  readonly closed: boolean;
}

export type FillRule = 'nonzero' | 'evenodd';

export const corner = (p: Vec): Anchor => ({ p, in: null, out: null, smooth: false });

export const segmentCount = (s: SubPath): number =>
  s.anchors.length < 2 ? 0 : s.closed ? s.anchors.length : s.anchors.length - 1;

export function segment(s: SubPath, i: number): Cubic {
  const a = s.anchors[i];
  const b = s.anchors[(i + 1) % s.anchors.length];
  return [a.p, a.out ?? a.p, b.in ?? b.p, b.p];
}

export const segments = (s: SubPath): Cubic[] =>
  Array.from({ length: segmentCount(s) }, (_, i) => segment(s, i));

export function pathBounds(subpaths: readonly SubPath[]): Box | null {
  let box: Box | null = null;
  for (const s of subpaths) {
    for (const { p } of s.anchors) box = unionBox(box, { minX: p.x, minY: p.y, maxX: p.x, maxY: p.y });
    for (const c of segments(s)) box = unionBox(box, cubicBounds(c));
  }
  return box;
}

export const mapAnchor = (a: Anchor, f: (p: Vec) => Vec): Anchor => ({
  ...a,
  p: f(a.p),
  in: a.in && f(a.in),
  out: a.out && f(a.out),
});

export const transformPath = (subpaths: readonly SubPath[], m: Matrix): SubPath[] =>
  subpaths.map((s) => ({ ...s, anchors: s.anchors.map((a) => mapAnchor(a, (p) => apply(m, p))) }));

export const reversePath = (s: SubPath): SubPath => ({
  ...s,
  anchors: s.anchors.toReversed().map((a) => ({ ...a, in: a.out, out: a.in })),
});

/** Insert an anchor on segment `i` at parameter `t` without changing the drawn curve. */
export function insertAnchor(s: SubPath, i: number, t: number): SubPath {
  const j = (i + 1) % s.anchors.length;
  const a = s.anchors[i];
  const b = s.anchors[j];
  const [left, right] = split(segment(s, i), t);
  const anchors = [...s.anchors];
  if (!a.out && !b.in) {
    anchors.splice(i + 1, 0, corner(left[3]));
  } else {
    anchors[i] = { ...a, out: a.out && left[1] };
    anchors[j] = { ...b, in: b.in && right[2] };
    anchors.splice(i + 1, 0, { p: left[3], in: left[2], out: right[1], smooth: true });
  }
  return { ...s, anchors };
}

/** Remove anchors by index. Returns null when nothing drawable is left. */
export function removeAnchors(s: SubPath, indices: ReadonlySet<number>): SubPath | null {
  const anchors = s.anchors.filter((_, i) => !indices.has(i));
  if (anchors.length < 2) return null;
  // Two anchors only enclose an area when at least one side is curved.
  const encloses = anchors.length > 2 || anchors.some((a) => a.in || a.out);
  return { anchors, closed: s.closed && encloses };
}

export const toCorner = (s: SubPath, i: number): SubPath => replaceAnchor(s, i, corner(s.anchors[i].p));

/** Give an anchor collinear handles, parallel to the chord between its neighbours. */
export function toSmooth(s: SubPath, i: number): SubPath {
  const n = s.anchors.length;
  const a = s.anchors[i];
  const prev = s.closed || i > 0 ? s.anchors[(i - 1 + n) % n] : null;
  const next = s.closed || i < n - 1 ? s.anchors[(i + 1) % n] : null;
  const tangent = normalize(sub(next?.p ?? a.p, prev?.p ?? a.p));
  if (len(tangent) === 0) return s;
  return replaceAnchor(s, i, {
    p: a.p,
    in: prev && sub(a.p, mul(tangent, dist(a.p, prev.p) / 3)),
    out: next && add(a.p, mul(tangent, dist(a.p, next.p) / 3)),
    smooth: true,
  });
}

export const replaceAnchor = (s: SubPath, i: number, a: Anchor): SubPath => ({
  ...s,
  anchors: s.anchors.with(i, a),
});

/** Move one handle. A smooth anchor turns its other handle to stay collinear, keeping its length. */
export function moveHandle(a: Anchor, side: 'in' | 'out', to: Vec, breakSmooth: boolean): Anchor {
  const other = side === 'in' ? 'out' : 'in';
  const opposite = a[other];
  if (breakSmooth || !a.smooth || !opposite) {
    return { ...a, [side]: to, smooth: a.smooth && !breakSmooth };
  }
  const direction = normalize(sub(a.p, to));
  const turned = len(direction) === 0 ? opposite : add(a.p, mul(direction, dist(opposite, a.p)));
  return { ...a, [side]: to, [other]: turned };
}

export interface PathHit {
  readonly sub: number;
  readonly segment: number;
  readonly t: number;
  readonly point: Vec;
  readonly distance: number;
}

export function nearestOnPath(subpaths: readonly SubPath[], p: Vec): PathHit | null {
  let best: PathHit | null = null;
  subpaths.forEach((s, i) =>
    segments(s).forEach((c, j) => {
      const hit = nearest(c, p);
      if (!best || hit.distance < best.distance) best = { sub: i, segment: j, ...hit };
    }),
  );
  return best;
}

export function flattenSubPath(s: SubPath, tolerance: number): Vec[] {
  if (s.anchors.length === 0) return [];
  return [s.anchors[0].p, ...segments(s).flatMap((c) => flatten(c, tolerance))];
}

/** Point-in-path test. Open subpaths are implicitly closed, as canvas and SVG do when filling. */
export function containsPoint(
  subpaths: readonly SubPath[],
  p: Vec,
  rule: FillRule,
  tolerance = 0.25,
): boolean {
  let winding = 0;
  let crossings = 0;
  for (const s of subpaths) {
    const points = flattenSubPath(s, tolerance);
    for (let i = 0; i < points.length; i++) {
      const a = points[i];
      const b = points[(i + 1) % points.length];
      if (a.y > p.y === b.y > p.y) continue;
      const x = a.x + ((p.y - a.y) / (b.y - a.y)) * (b.x - a.x);
      if (x <= p.x) continue;
      crossings++;
      winding += b.y > a.y ? 1 : -1;
    }
  }
  return rule === 'evenodd' ? crossings % 2 === 1 : winding !== 0;
}

const fmt = (n: number): string => String(Math.round(n * 1000) / 1000 || 0);
const pt = (p: Vec): string => `${fmt(p.x)} ${fmt(p.y)}`;

/** SVG path data. */
export function toPathData(subpaths: readonly SubPath[]): string {
  const parts: string[] = [];
  for (const s of subpaths) {
    if (s.anchors.length === 0) continue;
    parts.push(`M${pt(s.anchors[0].p)}`);
    const n = segmentCount(s);
    for (let i = 0; i < n; i++) {
      const a = s.anchors[i];
      const b = s.anchors[(i + 1) % s.anchors.length];
      const straight = !a.out && !b.in;
      if (straight && s.closed && i === n - 1) continue; // drawn by Z
      parts.push(straight ? `L${pt(b.p)}` : `C${pt(a.out ?? a.p)} ${pt(b.in ?? b.p)} ${pt(b.p)}`);
    }
    if (s.closed) parts.push('Z');
  }
  return parts.join('');
}

export const rectPath = (b: Box): SubPath => ({
  closed: true,
  anchors: [
    corner({ x: b.minX, y: b.minY }),
    corner({ x: b.maxX, y: b.minY }),
    corner({ x: b.maxX, y: b.maxY }),
    corner({ x: b.minX, y: b.maxY }),
  ],
});

/** Handle length, relative to the radius, of the usual 4-segment circle approximation. */
const KAPPA = 0.5522847498;

export function ellipsePath(b: Box): SubPath {
  const cx = (b.minX + b.maxX) / 2;
  const cy = (b.minY + b.maxY) / 2;
  const kx = ((b.maxX - b.minX) / 2) * KAPPA;
  const ky = ((b.maxY - b.minY) / 2) * KAPPA;
  const node = (x: number, y: number, dx: number, dy: number): Anchor => ({
    p: { x, y },
    in: { x: x - dx, y: y - dy },
    out: { x: x + dx, y: y + dy },
    smooth: true,
  });
  return {
    closed: true,
    anchors: [
      node(cx, b.minY, kx, 0),
      node(b.maxX, cy, 0, ky),
      node(cx, b.maxY, -kx, 0),
      node(b.minX, cy, 0, -ky),
    ],
  };
}
