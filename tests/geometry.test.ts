import { describe, expect, test } from 'vitest';
import { type Cubic, cubicBounds, flatten, nearest, pointAt, split } from '../src/core/bezier';
import { brushOutline, findCorners, fitPath } from '../src/core/fit';
import { type Vec, constrainAngle, dist, vec } from '../src/core/geom';
import {
  containsPoint,
  corner,
  ellipsePath,
  flattenSubPath,
  insertAnchor,
  moveHandle,
  pathBounds,
  rectPath,
  removeAnchors,
  reversePath,
  toPathData,
  toSmooth,
} from '../src/core/path';
import { area, distanceToPolyline, rng } from './helpers';

const seeds = Array.from({ length: 50 }, (_, i) => i + 1);
const randomCubic = (seed: number): Cubic => {
  const r = rng(seed);
  const p = () => vec(r() * 200 - 100, r() * 200 - 100);
  return [p(), p(), p(), p()];
};

describe('cubic Béziers', () => {
  test.each(seeds)('split traces the same curve (seed %i)', (seed) => {
    const c = randomCubic(seed);
    const t = rng(seed + 1000)();
    const [left, right] = split(c, t);
    for (let s = 0; s <= 1; s += 0.1) {
      expect(dist(pointAt(left, s), pointAt(c, s * t))).toBeLessThan(1e-9);
      expect(dist(pointAt(right, s), pointAt(c, t + s * (1 - t)))).toBeLessThan(1e-9);
    }
  });

  test.each(seeds)('bounds are tight (seed %i)', (seed) => {
    const c = randomCubic(seed);
    const b = cubicBounds(c);
    const points = Array.from({ length: 5001 }, (_, i) => pointAt(c, i / 5000));
    expect(Math.min(...points.map((p) => p.x))).toBeCloseTo(b.minX, 2);
    expect(Math.max(...points.map((p) => p.x))).toBeCloseTo(b.maxX, 2);
    expect(Math.min(...points.map((p) => p.y))).toBeCloseTo(b.minY, 2);
    expect(Math.max(...points.map((p) => p.y))).toBeCloseTo(b.maxY, 2);
  });

  test.each(seeds)('nearest matches brute force (seed %i)', (seed) => {
    const c = randomCubic(seed);
    const r = rng(seed + 2000);
    const p = vec(r() * 200 - 100, r() * 200 - 100);
    let brute = Infinity;
    for (let i = 0; i <= 5000; i++) brute = Math.min(brute, dist(pointAt(c, i / 5000), p));
    expect(nearest(c, p).distance).toBeLessThanOrEqual(brute + 0.01);
  });

  test.each(seeds)('flatten stays within tolerance (seed %i)', (seed) => {
    const c = randomCubic(seed);
    const line = [c[0], ...flatten(c, 0.25)];
    for (let i = 0; i <= 300; i++) {
      expect(distanceToPolyline(pointAt(c, i / 300), line)).toBeLessThanOrEqual(0.25);
    }
  });
});

describe('paths', () => {
  const box = { minX: 0, minY: 0, maxX: 100, maxY: 60 };

  test('primitives have the right bounds and area', () => {
    expect(pathBounds([rectPath(box)])).toEqual(box);
    expect(area([rectPath(box)])).toBeCloseTo(6000);
    const b = pathBounds([ellipsePath(box)])!;
    expect(b.minX).toBeCloseTo(0);
    expect(b.maxY).toBeCloseTo(60);
    expect(Math.abs(area([ellipsePath(box)]) / (Math.PI * 50 * 30) - 1)).toBeLessThan(1e-3);
  });

  test('inserting an anchor keeps the outline', () => {
    const e = ellipsePath(box);
    for (let i = 0; i < 4; i++) {
      const next = insertAnchor(e, i, 0.3);
      expect(next.anchors).toHaveLength(5);
      expect(area([next])).toBeCloseTo(area([e]), 1);
    }
    const r = insertAnchor(rectPath(box), 3, 0.5); // the closing segment
    expect(r.anchors[4]).toEqual(corner(vec(0, 30)));
  });

  test('removing anchors keeps, opens or drops the path', () => {
    const r = rectPath(box);
    expect(removeAnchors(r, new Set([0]))).toMatchObject({ closed: true });
    expect(removeAnchors(r, new Set([0, 1]))).toMatchObject({ closed: false });
    expect(removeAnchors(r, new Set([0, 1, 2]))).toBeNull();
    expect(removeAnchors(ellipsePath(box), new Set([0, 2]))).toMatchObject({ closed: true });
  });

  test('fill rules differ on nested contours', () => {
    const outer = rectPath({ minX: 0, minY: 0, maxX: 100, maxY: 100 });
    const inner = rectPath({ minX: 25, minY: 25, maxX: 75, maxY: 75 });
    const p = vec(50, 50);
    expect(containsPoint([outer, inner], p, 'nonzero')).toBe(true);
    expect(containsPoint([outer, inner], p, 'evenodd')).toBe(false);
    expect(containsPoint([outer, reversePath(inner)], p, 'nonzero')).toBe(false);
    expect(containsPoint([outer, inner], vec(10, 10), 'evenodd')).toBe(true);
    expect(containsPoint([outer, inner], vec(150, 50), 'nonzero')).toBe(false);
  });

  test('smooth anchors keep collinear handles', () => {
    const a = toSmooth(rectPath(box), 1).anchors[1];
    const moved = moveHandle(a, 'out', vec(130, 40), false);
    const cross =
      (moved.out!.x - a.p.x) * (moved.in!.y - a.p.y) - (moved.out!.y - a.p.y) * (moved.in!.x - a.p.x);
    expect(cross).toBeCloseTo(0);
    expect(dist(moved.in!, a.p)).toBeCloseTo(dist(a.in!, a.p));
    const broken = moveHandle(a, 'out', vec(130, 40), true);
    expect(broken.in).toEqual(a.in);
    expect(broken.smooth).toBe(false);
  });

  test('path data is compact', () => {
    expect(toPathData([rectPath(box)])).toBe('M0 0L100 0L100 60L0 60Z');
    expect(toPathData([ellipsePath(box)])).toMatch(/^M50 0C[^LZ]*Z$/);
  });

  test('angles are constrained to multiples of 45 degrees', () => {
    const p = constrainAngle(vec(0, 0), vec(10, 1));
    expect(p.x).toBeCloseTo(10);
    expect(p.y).toBeCloseTo(0);
  });
});

describe('curve fitting', () => {
  /** Noisy sine-like stroke, sampled like a stylet would. */
  const stroke = (seed: number, noise: number): { raw: Vec[]; clean: Vec[] } => {
    const r = rng(seed);
    const phase = r() * 6;
    const amplitude = 20 + r() * 60;
    const clean = Array.from({ length: 200 }, (_, i) =>
      vec(i * 2, amplitude * Math.sin(i / 25 + phase)),
    );
    return { clean, raw: clean.map((p) => vec(p.x + (r() - 0.5) * noise, p.y + (r() - 0.5) * noise)) };
  };

  test.each(seeds)('stays near the stroke with few anchors (seed %i)', (seed) => {
    const { raw, clean } = stroke(seed, 1);
    const path = fitPath(raw, 2)!;
    const line = flattenSubPath(path, 0.05);
    for (const p of clean) expect(distanceToPolyline(p, line)).toBeLessThan(3);
    expect(path.anchors.length).toBeLessThan(20);
  });

  test('keeps sharp corners', () => {
    const leg = Array.from({ length: 50 }, (_, i) => i * 2);
    const points = [...leg.map((x) => vec(x, 0)), ...leg.map((y) => vec(100, y))];
    expect(findCorners(points, 8)).toHaveLength(1);
    const path = fitPath(points, 1)!;
    expect(path.anchors).toHaveLength(3);
    expect(path.anchors[1].smooth).toBe(false);
    expect(dist(path.anchors[1].p, vec(100, 0))).toBeLessThan(2.1);
  });

  test('ignores degenerate strokes', () => {
    expect(fitPath([], 1)).toBeNull();
    expect(fitPath([vec(1, 1), vec(1, 1)], 1)).toBeNull();
  });

  test('a brush stroke at constant pressure has the area of a capsule', () => {
    const samples = Array.from({ length: 101 }, (_, i) => ({ p: vec(i * 2, 0), pressure: 1 }));
    const outline = brushOutline(samples, 20, 0.5)!;
    expect(outline.closed).toBe(true);
    expect(Math.abs(area([outline]))).toBeCloseTo(200 * 20 + Math.PI * 100, -2);
  });
});
