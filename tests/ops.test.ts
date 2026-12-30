import { describe, expect, test } from 'vitest';
import { roundCorners } from '../src/core/corners';
import { type Shape, DEFAULT_STYLE, newShape } from '../src/core/document';
import { fitPath } from '../src/core/fit';
import { type Box, type Vec, dist, vec } from '../src/core/geom';
import { combine, erase, eraserAlong, offsetPath, parsePathData, pieces, slice } from '../src/core/ops';
import {
  type SubPath,
  containsPoint,
  corner,
  ellipsePath,
  flattenSubPath,
  nearestOnPath,
  pathBounds,
  rectPath,
  reversePath,
} from '../src/core/path';
import { area, distanceToPolyline, rng } from './helpers';

const FILLED = { ...DEFAULT_STYLE, fill: '#ff0000', stroke: null };
const LINE = { ...DEFAULT_STYLE, fill: null, stroke: '#000000' };
const box = (x: number, y: number, w: number, h: number): Box => ({
  minX: x,
  minY: y,
  maxX: x + w,
  maxY: y + h,
});
const total = (parts: readonly SubPath[]) => Math.abs(area(parts));
const seeds = Array.from({ length: 12 }, (_, i) => i + 1);

/** Closed blob with smooth, sharp, convex and concave parts. */
function blob(seed: number): SubPath {
  const r = rng(seed);
  const n = 5 + Math.floor(r() * 5);
  const point = (i: number, k: number) => {
    const angle = (2 * Math.PI * i) / n;
    return vec(200 + k * Math.cos(angle), 200 + k * Math.sin(angle));
  };
  const curved = r() > 0.4;
  return {
    closed: true,
    anchors: Array.from({ length: n }, (_, i) => {
      const k = 50 + r() * 90;
      const p = point(i, k);
      if (!curved || r() > 0.6) return corner(p);
      const angle = (2 * Math.PI * i) / n;
      const t = vec(-Math.sin(angle) * 30 * r(), Math.cos(angle) * 30 * r());
      return { p, in: vec(p.x - t.x, p.y - t.y), out: vec(p.x + t.x, p.y + t.y), smooth: true };
    }),
  };
}

/** Distance to a path, computed on fine polylines that are built only once. */
function distanceTo(paths: readonly SubPath[]): (p: Vec) => number {
  const lines = paths.map((s) => flattenSubPath(s, 0.02));
  return (p) => Math.min(...lines.map((l) => distanceToPolyline(p, l)));
}

/** Nonzero point-in-path test on polylines that are built only once. */
function insideOf(paths: readonly SubPath[]): (p: Vec) => boolean {
  const flat = paths.map((s) => ({ closed: true, anchors: flattenSubPath(s, 0.02).map(corner) }));
  return (p) => containsPoint(flat, p, 'nonzero');
}

/** Share of random points on the wrong side, ignoring those within `margin` of the limit. */
function disagreement(
  result: readonly SubPath[],
  expected: (p: Vec) => number,
  bounds: Box,
  seed: number,
  margin: number,
): number {
  const r = rng(seed + 999);
  const inside = insideOf(result);
  let wrong = 0;
  let counted = 0;
  for (let i = 0; i < 1500; i++) {
    const p = vec(bounds.minX + r() * (bounds.maxX - bounds.minX), bounds.minY + r() * (bounds.maxY - bounds.minY));
    const e = expected(p);
    if (Math.abs(e) < margin) continue;
    counted++;
    if (inside(p) !== e > 0) wrong++;
  }
  return wrong / counted;
}

describe('offset', () => {
  const signed = (s: Shape) => {
    const [distance, inside] = [distanceTo(s.subpaths), insideOf(s.subpaths)];
    return (p: Vec) => distance(p) * (inside(p) ? 1 : -1);
  };

  for (const d of [4, 25, -4, -20]) {
    test.each(seeds)(`by ${d} matches the distance to the outline (seed %i)`, (seed) => {
      const shape = newShape([blob(seed)], FILLED);
      const result = offsetPath(shape, d, 'round');
      const depth = signed(shape);
      expect(disagreement(result, (p) => depth(p) + d, box(20, 20, 360, 360), seed, 0.15)).toBe(0);
    });
  }

  test('shapes with holes grow outwards and into the hole', () => {
    const ring = newShape([rectPath(box(100, 100, 200, 200)), reversePath(ellipsePath(box(150, 150, 100, 100)))], FILLED);
    const grown = offsetPath(ring, 10, 'miter');
    expect(total(grown)).toBeCloseTo(220 ** 2 - Math.PI * 40 ** 2, -1);
    const shrunk = offsetPath(ring, -10, 'miter');
    expect(total(shrunk)).toBeCloseTo(180 ** 2 - Math.PI * 60 ** 2, -1);
  });

  test('miter joins keep rectangles rectangular', () => {
    const result = offsetPath(newShape([rectPath(box(0, 0, 100, 50))], FILLED), 10, 'miter');
    expect(result).toHaveLength(1);
    expect(result[0].anchors).toHaveLength(4);
    expect(pathBounds(result)).toEqual(box(-10, -10, 120, 70));
  });

  test('a shape disappears when shrunk too much', () => {
    expect(total(offsetPath(newShape([rectPath(box(0, 0, 30, 30))], FILLED), -20, 'round'))).toBe(0);
  });

  test.each(seeds)('open lines become a band (seed %i)', (seed) => {
    const line = { ...blob(seed), closed: false };
    const result = offsetPath(newShape([line], LINE), 12, 'round');
    const distance = distanceTo([line]);
    expect(disagreement(result, (p) => 12 - distance(p), box(20, 20, 360, 360), seed, 0.15)).toBe(0);
  });
});

describe('eraser', () => {
  const scribble = (seed: number): Vec[] => {
    const r = rng(seed);
    const [a, b, c] = [1 + r() * 3, 1 + r() * 3, r() * 6];
    return Array.from({ length: 150 }, (_, i) =>
      vec(200 + 90 * Math.sin((a * i) / 20 + c), 200 + 90 * Math.sin((b * i) / 20)),
    );
  };

  test.each(seeds)('a scribble removes exactly what it covers (seed %i)', (seed) => {
    const path = fitPath(scribble(seed), 1)!;
    const shape = newShape([rectPath(box(100, 100, 200, 200))], FILLED);
    const left = erase(shape, eraserAlong(path, 9))!.flat();
    const distance = distanceTo([path]);
    const expected = (p: Vec) => {
      const inside = Math.min(p.x - 100, 300 - p.x, p.y - 100, 300 - p.y);
      return Math.min(inside, distance(p) - 9);
    };
    expect(disagreement(left, expected, box(90, 90, 220, 220), seed, 0.15)).toBe(0);
  });

  test('cuts a bar into two shapes', () => {
    const bar = newShape([rectPath(box(0, 0, 100, 10))], FILLED);
    const parts = erase(bar, eraserAlong({ anchors: [corner(vec(50, -20)), corner(vec(50, 30))], closed: false }, 5))!;
    expect(parts).toHaveLength(2);
    expect(total(parts.flat())).toBeCloseTo(900, 3);
  });

  test('interrupts lines without closing them', () => {
    const line = newShape([{ anchors: [corner(vec(0, 0)), corner(vec(100, 0))], closed: false }], LINE);
    const dot = eraserAlong({ anchors: [corner(vec(50, 0))], closed: false }, 5);
    const parts = erase(line, dot)!;
    expect(parts.map((p) => p[0].closed)).toEqual([false, false]);
    expect(parts.map((p) => p[0].anchors.map((a) => Math.round(a.p.x))).flat().sort((a, b) => a - b)).toEqual([0, 45, 55, 100]);
  });

  test('opens a closed outline and leaves the rest alone', () => {
    const circle = newShape([ellipsePath(box(0, 0, 100, 100))], LINE);
    const dot = eraserAlong({ anchors: [corner(vec(100, 50))], closed: false }, 5);
    const parts = erase(circle, dot)!;
    expect(parts.flat().every((s) => !s.closed)).toBe(true);
    const length = (s: SubPath) => {
      const pts = flattenSubPath(s, 0.01);
      return pts.slice(1).reduce((sum, p, i) => sum + dist(p, pts[i]), 0);
    };
    expect(parts.flat().reduce((sum, s) => sum + length(s), 0)).toBeCloseTo(100 * Math.PI - 10, 0);
    expect(erase(circle, eraserAlong({ anchors: [corner(vec(50, 50))], closed: false }, 5))).toBeNull();
    expect(erase(circle, eraserAlong({ anchors: [corner(vec(500, 50))], closed: false }, 5))).toBeNull();
  });
});

describe('knife', () => {
  test('cuts an area in two and keeps holes', () => {
    const ring = newShape([rectPath(box(0, 0, 100, 100)), reversePath(ellipsePath(box(10, 10, 20, 20)))], FILLED);
    const parts = slice(ring, vec(50, -10), vec(50, 110))!;
    expect(parts.map((p) => p.length).sort()).toEqual([1, 2]);
    expect(total(parts.flat())).toBeCloseTo(10000 - Math.PI * 100, 0);
    expect(slice(ring, vec(200, 0), vec(200, 100))).toBeNull();
  });

  test('cuts a line where it is crossed', () => {
    const line = newShape([{ anchors: [corner(vec(0, 0)), corner(vec(100, 0))], closed: false }], LINE);
    expect(slice(line, vec(30, -10), vec(30, 10))!.map((p) => p[0].anchors.map((a) => a.p.x))).toHaveLength(2);
    expect(slice(line, vec(30, 5), vec(30, 10))).toBeNull();
  });
});

describe('rounded corners', () => {
  const rounded = (r: number): SubPath => {
    const s = rectPath(box(0, 0, 100, 50));
    return { ...s, anchors: s.anchors.map((a) => ({ ...a, radius: r })) };
  };

  test('have the exact area, and stop at half the shorter side', () => {
    expect(total(roundCorners([rounded(10)]))).toBeCloseTo(5000 - (4 - Math.PI) * 100, 0);
    expect(total(roundCorners([rounded(500)]))).toBeCloseTo(5000 - (4 - Math.PI) * 625, 0);
    expect(pathBounds(roundCorners([rounded(10)]))).toEqual(box(0, 0, 100, 50));
  });

  test('are used by boolean operations', () => {
    const shape = newShape([rounded(10)], FILLED);
    const far = newShape([rectPath(box(500, 0, 10, 10))], FILLED);
    expect(total(combine([shape, far], 'unite'))).toBeCloseTo(5100 - (4 - Math.PI) * 100, 0);
  });

  test('stay close to curved sides', () => {
    const drop: SubPath = {
      closed: true,
      anchors: [
        { ...corner(vec(0, 0)), in: vec(-40, 40), out: vec(40, 40), radius: 8 },
        { p: vec(0, 100), in: vec(50, 100), out: vec(-50, 100), smooth: true },
      ],
    };
    const [out] = roundCorners([drop]);
    expect(out.anchors).toHaveLength(3);
    for (const a of out.anchors) expect(nearestOnPath([drop], a.p)!.distance).toBeLessThan(0.05);
  });

  test('leave plain paths untouched', () => {
    const paths = [rectPath(box(0, 0, 10, 10))];
    expect(roundCorners(paths)).toBe(paths);
  });
});

test('pieces keep each hole with its own contour', () => {
  const a = rectPath(box(0, 0, 100, 100));
  const holeA = reversePath(rectPath(box(10, 10, 20, 20)));
  const island = rectPath(box(15, 15, 5, 5));
  const b = rectPath(box(200, 0, 50, 50));
  expect(pieces([holeA, a, b, island]).map((p) => p.length).sort()).toEqual([1, 1, 2]);
});

test('path data with arcs and relative commands', () => {
  const [disc] = parsePathData('M10 0a10 10 0 1 1 -20 0 10 10 0 1 1 20 0z');
  expect(total([disc])).toBeCloseTo(Math.PI * 100, 0);
});
