import { type Doc, editableShapes, shapeBounds } from './document';
import { type Box, type Vec, vec } from './geom';

/** Coordinates worth aligning to, collected once when a drag starts. */
export interface SnapTargets {
  readonly xs: readonly number[];
  readonly ys: readonly number[];
  /** Grid step, or 0 without a grid. */
  readonly grid: number;
}

export interface Snap {
  /** Correction to add to the moving point or box. */
  readonly delta: Vec;
  /** Vertical and horizontal guides to display. */
  readonly guides: { readonly x: number | null; readonly y: number | null };
}

export const NO_SNAP: Snap = { delta: vec(0, 0), guides: { x: null, y: null } };

export function collectTargets(
  doc: Doc,
  exclude: ReadonlySet<string>,
  options: { objects: boolean; grid: number },
): SnapTargets {
  const xs: number[] = [];
  const ys: number[] = [];
  if (options.objects) {
    xs.push(0, doc.width / 2, doc.width);
    ys.push(0, doc.height / 2, doc.height);
    for (const s of editableShapes(doc)) {
      if (exclude.has(s.id)) continue;
      const b = shapeBounds(s);
      if (b) {
        xs.push(b.minX, (b.minX + b.maxX) / 2, b.maxX);
        ys.push(b.minY, (b.minY + b.maxY) / 2, b.maxY);
      }
      for (const { anchors } of s.subpaths) {
        for (const { p } of anchors) {
          xs.push(p.x);
          ys.push(p.y);
        }
      }
    }
  }
  return { xs, ys, grid: options.grid };
}

/** Best correction on one axis. Objects win over the grid, which is always nearby. */
function snapAxis(values: number[], targets: readonly number[], grid: number, tolerance: number) {
  let delta = 0;
  let guide: number | null = null;
  let best = tolerance;
  for (const v of values) {
    for (const t of targets) {
      const d = Math.abs(t - v);
      if (d < best) {
        best = d;
        delta = t - v;
        guide = t;
      }
    }
  }
  if (guide === null && grid > 0) {
    for (const v of values) {
      const d = Math.round(v / grid) * grid - v;
      if (Math.abs(d) < best) {
        best = Math.abs(d);
        delta = d;
      }
    }
  }
  return { delta, guide };
}

function snapValues(xs: number[], ys: number[], targets: SnapTargets, tolerance: number): Snap {
  const x = snapAxis(xs, targets.xs, targets.grid, tolerance);
  const y = snapAxis(ys, targets.ys, targets.grid, tolerance);
  return { delta: vec(x.delta, y.delta), guides: { x: x.guide, y: y.guide } };
}

export const snapPoint = (p: Vec, targets: SnapTargets, tolerance: number): Snap =>
  snapValues([p.x], [p.y], targets, tolerance);

export const snapBox = (b: Box, targets: SnapTargets, tolerance: number): Snap =>
  snapValues(
    [b.minX, (b.minX + b.maxX) / 2, b.maxX],
    [b.minY, (b.minY + b.maxY) / 2, b.maxY],
    targets,
    tolerance,
  );
