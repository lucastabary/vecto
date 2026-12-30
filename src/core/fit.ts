import { type Cubic, pointAt } from './bezier';
import { type Vec, add, dist, dot, len, mul, normalize, sub } from './geom';
import { type Anchor, type SubPath } from './path';

/**
 * Least-squares fit of a cubic spline to a polyline, after Schneider,
 * "An Algorithm for Automatically Fitting Digitized Curves" (Graphics Gems, 1990).
 *
 * End tangents are fixed, which leaves two unknowns per segment (the handle
 * lengths). Parameters start as normalised arc length and are improved with
 * Newton steps; if the error stays too high, the run is split at the worst point.
 */
export function fitRun(points: Vec[], startTangent: Vec, endTangent: Vec, tolerance: number): Cubic[] {
  const first = points[0];
  const last = points[points.length - 1];
  if (points.length === 2) {
    const d = dist(first, last) / 3;
    return [[first, add(first, mul(startTangent, d)), add(last, mul(endTangent, d)), last]];
  }

  let params = chordLengths(points);
  let worst = { index: 0, error: Infinity };
  for (let iteration = 0; iteration < 5; iteration++) {
    const curve = solveHandles(points, params, startTangent, endTangent);
    worst = maxError(points, params, curve);
    if (worst.error <= tolerance) return [curve];
    if (worst.error > tolerance * 6) break; // too far off for reparameterisation to help
    params = params.map((t, i) => newtonStep(curve, points[i], t));
  }

  const k = worst.index;
  let tangent = normalize(sub(points[k - 1], points[k + 1]));
  if (len(tangent) === 0) tangent = normalize(sub(points[k - 1], points[k]));
  return [
    ...fitRun(points.slice(0, k + 1), startTangent, tangent, tolerance),
    ...fitRun(points.slice(k), mul(tangent, -1), endTangent, tolerance),
  ];
}

function chordLengths(points: Vec[]): number[] {
  const out = [0];
  for (let i = 1; i < points.length; i++) out.push(out[i - 1] + dist(points[i], points[i - 1]));
  const total = out[out.length - 1];
  return out.map((l) => l / total);
}

/** Solve the 2x2 normal equations for the two handle lengths. */
function solveHandles(points: Vec[], params: number[], t1: Vec, t2: Vec): Cubic {
  const p0 = points[0];
  const p3 = points[points.length - 1];
  let c00 = 0;
  let c01 = 0;
  let c11 = 0;
  let x0 = 0;
  let x1 = 0;
  points.forEach((p, i) => {
    const t = params[i];
    const u = 1 - t;
    const b1 = 3 * u * u * t;
    const b2 = 3 * u * t * t;
    const a1 = mul(t1, b1);
    const a2 = mul(t2, b2);
    const rest = sub(p, add(mul(p0, u * u * u + b1), mul(p3, t * t * t + b2)));
    c00 += dot(a1, a1);
    c01 += dot(a1, a2);
    c11 += dot(a2, a2);
    x0 += dot(a1, rest);
    x1 += dot(a2, rest);
  });
  const det = c00 * c11 - c01 * c01;
  const chord = dist(p0, p3);
  let l1 = Math.abs(det) > 1e-12 ? (x0 * c11 - x1 * c01) / det : 0;
  let l2 = Math.abs(det) > 1e-12 ? (c00 * x1 - c01 * x0) / det : 0;
  // Degenerate or backwards handles: fall back to the usual one-third heuristic.
  if (l1 < 1e-6 * chord || l2 < 1e-6 * chord) l1 = l2 = chord / 3;
  return [p0, add(p0, mul(t1, l1)), add(p3, mul(t2, l2)), p3];
}

function maxError(points: Vec[], params: number[], curve: Cubic): { index: number; error: number } {
  let index = Math.floor(points.length / 2);
  let error = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const d = dist(pointAt(curve, params[i]), points[i]);
    if (d > error) {
      error = d;
      index = i;
    }
  }
  return { index, error };
}

/** One Newton-Raphson step on (B(t) - p) . B'(t) = 0. */
function newtonStep([p0, p1, p2, p3]: Cubic, p: Vec, t: number): number {
  const u = 1 - t;
  const d = sub(pointAt([p0, p1, p2, p3], t), p);
  const a = sub(p1, p0);
  const b = sub(p2, p1);
  const c = sub(p3, p2);
  const d1 = mul(add(add(mul(a, u * u), mul(b, 2 * u * t)), mul(c, t * t)), 3);
  const d2 = mul(add(mul(sub(b, a), u), mul(sub(c, b), t)), 6);
  const denominator = dot(d1, d1) + dot(d, d2);
  if (Math.abs(denominator) < 1e-12) return t;
  return Math.min(1, Math.max(0, t - dot(d, d1) / denominator));
}

/**
 * Indices where a stroke turns sharply. Directions are measured over a distance
 * `reach` rather than between consecutive samples, to ignore sensor jitter.
 */
export function findCorners(points: readonly Vec[], reach: number, minTurn = Math.PI / 3): number[] {
  const turns = points.map((p, i) => {
    let a = i;
    let b = i;
    while (a > 0 && dist(points[a], p) < reach) a--;
    while (b < points.length - 1 && dist(points[b], p) < reach) b++;
    if (dist(points[a], p) < reach || dist(points[b], p) < reach) return 0;
    const cos = dot(normalize(sub(p, points[a])), normalize(sub(points[b], p)));
    return Math.acos(Math.min(1, Math.max(-1, cos)));
  });
  const corners: number[] = [];
  turns.forEach((turn, i) => {
    if (turn < minTurn) return;
    const previous = corners[corners.length - 1];
    if (previous !== undefined && dist(points[previous], points[i]) < reach) {
      if (turn > turns[previous]) corners[corners.length - 1] = i;
    } else {
      corners.push(i);
    }
  });
  return corners;
}

/** Turn a hand-drawn polyline into an editable open path. */
export function fitPath(raw: readonly Vec[], tolerance: number): SubPath | null {
  const points = raw.filter((p, i) => i === 0 || dist(p, raw[i - 1]) > 1e-6);
  if (points.length < 2) return null;

  const cuts = [0, ...findCorners(points, tolerance * 4), points.length - 1];
  const anchors: Anchor[] = [];
  for (let r = 0; r < cuts.length - 1; r++) {
    const run = points.slice(cuts[r], cuts[r + 1] + 1);
    if (run.length < 2) continue;
    // Average the end tangents over a few samples: the first ones are the noisiest.
    const k = Math.min(3, run.length - 1);
    let start = normalize(sub(run[k], run[0]));
    let end = normalize(sub(run[run.length - 1 - k], run[run.length - 1]));
    if (len(start) === 0) start = normalize(sub(run[1], run[0]));
    if (len(end) === 0) end = normalize(sub(run[run.length - 2], run[run.length - 1]));
    fitRun(run, start, end, tolerance).forEach((c, i) => {
      if (anchors.length === 0) {
        anchors.push({ p: c[0], in: null, out: c[1], smooth: false });
      } else {
        const joint = anchors[anchors.length - 1];
        anchors[anchors.length - 1] = { ...joint, out: c[1], smooth: i > 0 };
      }
      anchors.push({ p: c[3], in: c[2], out: null, smooth: false });
    });
  }
  return { anchors, closed: false };
}

export interface Sample {
  readonly p: Vec;
  readonly pressure: number;
}

/**
 * Outline of a pressure-sensitive stroke. SVG has no variable-width stroke, so
 * the brush yields a closed, filled shape: both offset sides fitted, plus round caps.
 */
export function brushOutline(raw: readonly Sample[], width: number, tolerance: number): SubPath | null {
  const samples: Sample[] = [];
  for (const s of raw) {
    const previous = samples[samples.length - 1];
    if (previous && dist(previous.p, s.p) < tolerance * 0.5) continue;
    // Exponential smoothing: raw pressure is noisy enough to make the edge wobble.
    const pressure = previous ? previous.pressure * 0.7 + s.pressure * 0.3 : s.pressure;
    samples.push({ p: s.p, pressure });
  }
  if (samples.length < 2) return null;

  const radius = (s: Sample) => (width / 2) * (0.15 + 0.85 * Math.min(1, Math.max(0, s.pressure)));
  const left: Vec[] = [];
  const right: Vec[] = [];
  samples.forEach((s, i) => {
    const before = samples[Math.max(0, i - 1)].p;
    const after = samples[Math.min(samples.length - 1, i + 1)].p;
    let t = normalize(sub(after, before));
    if (len(t) === 0) t = normalize(sub(after, s.p));
    const n = { x: -t.y, y: t.x };
    left.push(add(s.p, mul(n, radius(s))));
    right.push(sub(s.p, mul(n, radius(s))));
  });

  const there = fitPath(left, tolerance);
  const back = fitPath(right.toReversed(), tolerance);
  if (!there || !back) return null;

  // A half circle is well approximated by one cubic with handles of 4/3 r.
  const cap = (from: Anchor, to: Anchor, direction: Vec, r: number): [Anchor, Anchor] => [
    { ...from, out: add(from.p, mul(direction, (4 / 3) * r)) },
    { ...to, in: add(to.p, mul(direction, (4 / 3) * r)) },
  ];
  const a = [...there.anchors];
  const b = [...back.anchors];
  const n = samples.length;
  const forward = normalize(sub(samples[n - 1].p, samples[n - 2].p));
  const backward = normalize(sub(samples[0].p, samples[1].p));
  [a[a.length - 1], b[0]] = cap(a[a.length - 1], b[0], forward, radius(samples[n - 1]));
  [b[b.length - 1], a[0]] = cap(b[b.length - 1], a[0], backward, radius(samples[0]));
  return { anchors: [...a, ...b], closed: true };
}
