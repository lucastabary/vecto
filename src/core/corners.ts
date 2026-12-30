import { type Cubic, endTangent, pointAt, split, startTangent } from './bezier';
import { type Vec, add, dist, dot, lerp, mul } from './geom';
import { type Anchor, type SubPath, segment, segmentCount } from './path';

/*
 * Rounded corners are live: anchors keep their position and a radius, and the
 * outline that gets drawn, hit, combined or exported is derived from them here.
 */

const isLine = (s: SubPath, i: number): boolean =>
  !s.anchors[i].out && !s.anchors[(i + 1) % s.anchors.length].in;

const STEPS = 32;

function lengths(c: Cubic): number[] {
  const out = [0];
  let previous = c[0];
  for (let i = 1; i <= STEPS; i++) {
    const p = pointAt(c, i / STEPS);
    out.push(out[i - 1] + dist(previous, p));
    previous = p;
  }
  return out;
}

/** Parameter at a given arc length from the start. */
function parameterAt(table: readonly number[], length: number): number {
  const i = table.findIndex((l) => l >= length);
  if (i <= 0) return i === 0 ? 0 : 1;
  return (i - 1 + (length - table[i - 1]) / (table[i] - table[i - 1] || 1)) / STEPS;
}

/** The part of a segment left once a length has been cut off at each end. */
function trim(s: SubPath, i: number, start: number, end: number): { curve: Cubic; line: boolean } {
  const curve = segment(s, i);
  if (start === 0 && end === 0) return { curve, line: isLine(s, i) };
  if (isLine(s, i)) {
    const total = dist(curve[0], curve[3]);
    const a = lerp(curve[0], curve[3], start / total);
    const b = lerp(curve[3], curve[0], end / total);
    return { curve: [a, a, b, b], line: true };
  }
  const table = lengths(curve);
  const t0 = parameterAt(table, start);
  const t1 = parameterAt(table, table[STEPS] - end);
  const head = split(curve, t1)[0];
  return { curve: t1 > 0 ? split(head, Math.min(1, t0 / t1))[1] : head, line: false };
}

function roundSubPath(s: SubPath): SubPath {
  const n = s.anchors.length;
  const count = segmentCount(s);
  if (count < 2 || !s.anchors.some((a) => a.radius)) return s;

  const total = Array.from({ length: count }, (_, i) =>
    isLine(s, i) ? dist(s.anchors[i].p, s.anchors[(i + 1) % n].p) : lengths(segment(s, i))[STEPS],
  );
  const inner = (i: number) => s.closed || (i > 0 && i < n - 1);

  /** Distance from the corner to the start of the arc; 0 keeps the corner. */
  const cuts = s.anchors.map((a, i) => {
    if (!a.radius || !inner(i)) return 0;
    const before = (i - 1 + n) % n;
    const arriving = endTangent(segment(s, before));
    const leaving = startTangent(segment(s, i));
    const turn = Math.acos(Math.min(1, Math.max(-1, dot(arriving, leaving))));
    if (turn < 0.01) return 0;
    // Two rounded neighbours share the segment between them.
    const share = (j: number) => (s.anchors[j].radius && inner(j) ? 0.5 : 1);
    const room = Math.min(total[before] * share(before), total[i] * share((i + 1) % n));
    return Math.min(a.radius * Math.tan(turn / 2), room);
  });

  const parts = Array.from({ length: count }, (_, i) => trim(s, i, cuts[i], cuts[(i + 1) % n]));
  const anchors: Anchor[] = [];
  s.anchors.forEach((a, i) => {
    const before = s.closed || i > 0 ? parts[(i - 1 + count) % count] : null;
    const after = i < count ? parts[i] : null;
    const handleIn = before && !before.line ? before.curve[2] : null;
    const handleOut = after && !after.line ? after.curve[1] : null;
    if (cuts[i] === 0 || !before || !after) {
      anchors.push({ p: a.p, in: handleIn, out: handleOut, smooth: a.smooth });
      return;
    }
    const p = before.curve[3];
    const q = after.curve[0];
    // A side used up entirely by its two arcs has no direction left: take the original one.
    const u = dist(before.curve[0], p) > 1e-9 ? endTangent(before.curve) : endTangent(segment(s, (i - 1 + n) % n));
    const v = dist(q, after.curve[3]) > 1e-9 ? startTangent(after.curve) : startTangent(segment(s, i));
    const turn = Math.acos(Math.min(1, Math.max(-1, dot(u, v))));
    // Exact tangent-to-tangent arc when both sides are straight, close to it otherwise.
    const handle = (4 / 3) * Math.tan(turn / 4) * (cuts[i] / Math.tan(turn / 2));
    const toward = (from: Vec, d: Vec, k: number) => add(from, mul(d, k));
    anchors.push(
      { p, in: handleIn, out: toward(p, u, handle), smooth: false },
      { p: q, in: toward(q, v, -handle), out: handleOut, smooth: false },
    );
  });
  return { anchors, closed: s.closed };
}

const cache = new WeakMap<readonly SubPath[], readonly SubPath[]>();

/** Outline with its rounded corners applied. Returns the input when there are none. */
export function roundCorners(subpaths: readonly SubPath[]): readonly SubPath[] {
  let out = cache.get(subpaths);
  if (!out) {
    const rounded = subpaths.map(roundSubPath);
    out = rounded.some((s, i) => s !== subpaths[i]) ? rounded : subpaths;
    cache.set(subpaths, out);
  }
  return out;
}
