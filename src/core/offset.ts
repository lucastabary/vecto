import { type Cubic, endTangent, pointAt, split, startTangent, tangentAt } from './bezier';
import { fitRun } from './fit';
import { type Vec, add, dist, dot, mul, sub } from './geom';
import { type Anchor, type SubPath, segments } from './path';

/*
 * Raw offset contours. They may cross themselves, but every part of them (the
 * strip swept along a segment, the wedge at a corner) turns the same way round.
 * Winding numbers therefore only add up, and the nonzero rule fills exactly the
 * points within the offset distance. The caller resolves the crossings.
 *
 * Contours must keep their inside on the right when going forward, as clockwise
 * paths do with y pointing down; holes then go the other way.
 */

export type Join = 'round' | 'miter';

const MITER_LIMIT = 4;
const cross = (a: Vec, b: Vec): number => a.x * b.y - a.y * b.x;
/** Unit normal that points to the outside, on the left of the direction of travel. */
const outward = (t: Vec): Vec => ({ x: t.y, y: -t.x });

/** Offset of a piece of the path, with the directions at both ends. */
interface Span {
  readonly from: Vec;
  readonly to: Vec;
  readonly start: Vec;
  readonly end: Vec;
  readonly curves: readonly Cubic[];
  /** Replaces the offset curves of a fold. */
  readonly apex?: Vec;
}

/** Intersection of two lines, given by a point and a direction. */
function meet(a: Vec, u: Vec, b: Vec, v: Vec): Vec | null {
  const det = cross(u, v);
  return Math.abs(det) < 1e-9 ? null : add(a, mul(u, cross(sub(b, a), v) / det));
}

const line = (a: Vec, b: Vec): Cubic => [a, a, b, b];
const isLine = (c: Cubic): boolean => dist(c[0], c[1]) === 0 && dist(c[2], c[3]) === 0;

/** Total turning of the control polygon, an upper bound for the curve's. */
function turning(c: Cubic): number {
  const legs = [sub(c[1], c[0]), sub(c[2], c[1]), sub(c[3], c[2])].filter((v) => dot(v, v) > 1e-18);
  let sum = 0;
  for (let i = 1; i < legs.length; i++) {
    sum += Math.abs(Math.atan2(cross(legs[i - 1], legs[i]), dot(legs[i - 1], legs[i])));
  }
  return sum;
}

function spansOf(c: Cubic, d: number, depth = 0): Span[] {
  if (dist(c[0], c[3]) < 1e-9 && turning(c) < 1e-9) return [];
  const start = startTangent(c);
  const end = endTangent(c);
  const shift = (p: Vec, t: Vec) => add(p, mul(outward(t), d));
  if (isLine(c)) {
    return [{ from: c[0], to: c[3], start, end, curves: [line(shift(c[0], start), shift(c[3], end))] }];
  }
  if (turning(c) > 0.9 && depth < 7) return split(c, 0.5).flatMap((half) => spansOf(half, d, depth + 1));

  const n = 12;
  const base = Array.from({ length: n + 1 }, (_, i) => pointAt(c, i / n));
  const moved = base.map((p, i) => shift(p, i === 0 ? start : i === n ? end : tangentAt(c, i / n)));
  // On the inside of a bend tighter than the distance, the offset runs backwards.
  const forward = base
    .slice(1)
    .filter((p, i) => dot(sub(moved[i + 1], moved[i]), sub(p, base[i])) > 0).length;
  if (forward === n) {
    const points = moved.filter((q, i) => i === 0 || dist(q, moved[i - 1]) > 1e-9);
    const curves = points.length > 1 ? fitRun(points, start, mul(end, -1), Math.max(0.005, d * 3e-3)) : [];
    return [{ from: c[0], to: c[3], start, end, curves }];
  }
  if (forward === 0) {
    // Entirely folded: the strip is the triangle under the point where the end normals meet.
    const apex = meet(c[0], outward(start), c[3], outward(end));
    if (apex) return [{ from: c[0], to: c[3], start, end, curves: [], apex }];
  }
  if (depth < 7) return split(c, 0.5).flatMap((half) => spansOf(half, d, depth + 1));
  // Small enough to be replaced by its chord: this part ends up inside the shape anyway.
  return dist(c[0], c[3]) < 1e-9 ? [] : spansOf(line(c[0], c[3]), d);
}

class Pen {
  readonly anchors: Anchor[] = [];

  lineTo(p: Vec): void {
    const last = this.anchors.at(-1);
    if (!last || dist(last.p, p) > 1e-9) this.anchors.push({ p, in: null, out: null, smooth: false });
  }

  curveTo([, a, b, p]: Cubic): void {
    const last = this.anchors.length - 1;
    this.anchors[last] = { ...this.anchors[last], out: a };
    this.anchors.push({ p, in: b, out: null, smooth: false });
  }

  /** Arc around `center`, turning clockwise from one normal to the other. */
  arc(center: Vec, radius: number, from: Vec, sweep: number): void {
    const steps = Math.ceil(sweep / (Math.PI / 2) - 1e-9);
    const step = sweep / steps;
    const k = (4 / 3) * Math.tan(step / 4) * radius;
    const start = Math.atan2(from.y, from.x);
    const at = (angle: number) => {
      const n = { x: Math.cos(angle), y: Math.sin(angle) };
      return { p: add(center, mul(n, radius)), t: { x: -n.y, y: n.x } };
    };
    for (let i = 0; i < steps; i++) {
      const a = at(start + i * step);
      const b = at(start + (i + 1) * step);
      this.lineTo(a.p);
      this.curveTo([a.p, add(a.p, mul(a.t, k)), sub(b.p, mul(b.t, k)), b.p]);
    }
  }
}

function contour(spans: readonly Span[], d: number, join: Join): SubPath | null {
  if (spans.length === 0) return null;
  const pen = new Pen();
  spans.forEach((span, i) => {
    if (span.apex) {
      pen.lineTo(span.from);
      pen.lineTo(span.apex);
      pen.lineTo(span.to);
    }
    for (const c of span.curves) {
      pen.lineTo(c[0]);
      if (isLine(c)) pen.lineTo(c[3]);
      else pen.curveTo(c);
    }
    const next = spans[(i + 1) % spans.length];
    const p = span.to;
    const turn = Math.atan2(cross(span.end, next.start), dot(span.end, next.start));
    if (Math.abs(turn) < 1e-3) return;
    const sharpTurn = Math.abs(turn) > Math.PI - 1e-6;
    if (turn < 0 && !sharpTurn) {
      // Inner corner: going through the vertex keeps each strip whole.
      pen.lineTo(p);
      return;
    }
    const n1 = outward(span.end);
    const n2 = outward(next.start);
    const miter = 1 / Math.cos(turn / 2);
    if (join === 'miter' && !sharpTurn && miter <= MITER_LIMIT) {
      pen.lineTo(add(p, mul(add(n1, n2), d / (1 + dot(n1, n2)))));
    } else {
      pen.arc(p, d, n1, Math.abs(turn));
    }
  });
  // The last point repeats the first one when the contour ends on a smooth joint.
  const [first] = pen.anchors;
  const last = pen.anchors[pen.anchors.length - 1];
  if (pen.anchors.length > 2 && dist(first.p, last.p) < 1e-6) {
    pen.anchors.pop();
    pen.anchors[0] = { ...first, in: last.in };
  }
  return { anchors: pen.anchors, closed: true };
}

/** Contour at a distance `d` outside a closed path. */
export const outsetContour = (s: SubPath, d: number, join: Join): SubPath | null =>
  contour(segments(s).flatMap((c) => spansOf(c, d)), d, join);

/** Contour around a path seen as a line of width `2 * d`, with round caps and joins. */
export function strokeContour(s: SubPath, d: number): SubPath | null {
  const there = segments(s);
  const back = there.toReversed().map(([a, b, c, e]): Cubic => [e, c, b, a]);
  return contour([...there, ...back].flatMap((c) => spansOf(c, d)), d, 'round');
}

/** Disc, for a stroke reduced to a point. */
export function discContour(center: Vec, radius: number): SubPath {
  const pen = new Pen();
  pen.arc(center, radius, { x: 1, y: 0 }, 2 * Math.PI);
  const last = pen.anchors.pop()!;
  pen.anchors[0] = { ...pen.anchors[0], in: last.in };
  return { anchors: pen.anchors, closed: true };
}
