import paper from 'paper/dist/paper-core';
import type { BooleanOp, Shape } from './document';
import { roundCorners } from './corners';
import { type Vec, boxOf, dist, inflate, vec } from './geom';
import { type Join, discContour, outsetContour, strokeContour } from './offset';
import { type Anchor, type SubPath, containsPoint, pathBounds, rectPath, reversePath, segments } from './path';

/*
 * Operations that need curve intersections. They are delegated to Paper.js:
 * robust intersection and winding resolution are a project of their own. This
 * module is the only one that knows about Paper, and it is loaded on demand.
 *
 * All functions take the outline as drawn, rounded corners included, and return
 * plain paths.
 */

const scope = new paper.PaperScope();
scope.setup(new scope.Size(1, 1));

const NO_INSERT = { insert: false };

function toPaper(subpaths: readonly SubPath[], rule: Shape['fillRule'], close: boolean): paper.CompoundPath {
  const children = subpaths
    .filter((s) => s.anchors.length > 1)
    .map(
      (s) =>
        new scope.Path({
          insert: false,
          closed: close || s.closed,
          segments: s.anchors.map(
            (a) =>
              new scope.Segment(
                new scope.Point(a.p.x, a.p.y),
                a.in ? new scope.Point(a.in.x - a.p.x, a.in.y - a.p.y) : undefined,
                a.out ? new scope.Point(a.out.x - a.p.x, a.out.y - a.p.y) : undefined,
              ),
          ),
        }),
    );
  return new scope.CompoundPath({ insert: false, children, fillRule: rule });
}

/** The area covered by a shape. Open paths are closed, as they are when filled. */
const areaOf = (s: Shape): paper.CompoundPath => toPaper(roundCorners(s.subpaths), s.fillRule, true);

function fromPaper(item: paper.PathItem): SubPath[] {
  const paths = item instanceof scope.CompoundPath ? (item.children as paper.Path[]) : [item as paper.Path];
  return paths
    .filter((p) => p.segments.length > 1)
    .map((p) => ({
      closed: p.closed,
      anchors: p.segments.map((s): Anchor => {
        const { point, handleIn, handleOut } = s;
        return {
          p: { x: point.x, y: point.y },
          in: handleIn.isZero() ? null : { x: point.x + handleIn.x, y: point.y + handleIn.y },
          out: handleOut.isZero() ? null : { x: point.x + handleOut.x, y: point.y + handleOut.y },
          smooth: s.isSmooth(),
        };
      }),
    }));
}

/** Combine shapes given bottom to top. `subtract` cuts all the others out of the bottom one. */
export function combine(shapes: readonly Shape[], op: BooleanOp): SubPath[] {
  const [first, ...others] = shapes.map(areaOf);
  const result = others.reduce<paper.PathItem>((acc, item) => acc[op](item, NO_INSERT), first);
  return fromPaper(result);
}

/** Resolve self-crossings with the nonzero rule. */
const resolve = (subpaths: readonly SubPath[]): paper.PathItem =>
  toPaper(subpaths, 'nonzero', true).unite(undefined as never, NO_INSERT);

/** Area as clean contours: no crossings, outer ones clockwise and holes the other way. */
function orient(item: paper.PathItem): SubPath[] {
  const clean = item.unite(undefined as never, NO_INSERT) as paper.PathItem & {
    reorient(nonZero: boolean, clockwise: boolean): paper.PathItem;
  };
  return fromPaper(clean.reorient(false, true));
}

/** Grow (or shrink, with a negative distance) an area. Open lines become a band around them. */
export function offsetPath(shape: Shape, distance: number, join: Join): SubPath[] {
  const d = Math.abs(distance);
  const outline = roundCorners(shape.subpaths);
  if (outline.every((s) => !s.closed) && !shape.style.fill) {
    return fromPaper(resolve(outline.flatMap((s) => strokeContour(s, d) ?? [])));
  }
  const area = orient(areaOf(shape));
  if (area.length === 0) return [];
  if (distance >= 0) return fromPaper(resolve(area.flatMap((s) => outsetContour(s, d, join) ?? [])));

  // Shrinking an area is growing what surrounds it, within a frame.
  const bounds = pathBounds(area)!;
  const holes = area.map(reversePath).flatMap((s) => outsetContour(s, d, join) ?? []);
  const grown = resolve([rectPath(inflate(bounds, d + 10)), ...holes]);
  const frame = toPaper([rectPath(inflate(bounds, 5))], 'nonzero', true);
  return fromPaper(frame.subtract(grown, NO_INSERT));
}

/** Split an area into connected pieces, each one with its own holes. */
export function pieces(subpaths: readonly SubPath[]): SubPath[][] {
  const open = subpaths.filter((s) => !s.closed);
  const closed = subpaths.filter((s) => s.closed);
  const size = (s: SubPath) => Math.abs(toPaper([s], 'nonzero', true).area);
  const sizes = new Map(closed.map((s) => [s, size(s)]));
  /** Contours around `s`, the smallest first. Contours never cross, so one point is enough. */
  const around = (s: SubPath) => {
    const [a, b] = [segments(s)[0], s.anchors[0].p];
    const p = a ? vec((a[0].x + 3 * a[1].x + 3 * a[2].x + a[3].x) / 8, (a[0].y + 3 * a[1].y + 3 * a[2].y + a[3].y) / 8) : b;
    return closed
      .filter((o) => o !== s && sizes.get(o)! > sizes.get(s)! && containsPoint([o], p, 'nonzero', 0.01))
      .sort((x, y) => sizes.get(x)! - sizes.get(y)!);
  };
  const groups = new Map<SubPath, SubPath[]>();
  const holes: [SubPath, SubPath][] = [];
  for (const s of closed) {
    const outer = around(s);
    if (outer.length % 2 === 0) groups.set(s, [s]);
    else holes.push([s, outer[0]]);
  }
  for (const [hole, outer] of holes) groups.get(outer)?.push(hole);
  return [...groups.values(), ...open.map((s) => [s])];
}

/** Area removed by an eraser of the given radius that follows a path. */
export type Eraser = paper.PathItem;

export const eraserAlong = (path: SubPath, radius: number): Eraser => {
  const contour = strokeContour(path, radius);
  return resolve([contour ?? discContour(path.anchors[0].p, radius)]);
};

/** What is left of a shape, as separate pieces, or null when the eraser misses it. */
export function erase(shape: Shape, eraser: Eraser): SubPath[][] | null {
  const outline = roundCorners(shape.subpaths);
  const reach = shape.style.stroke ? shape.style.strokeWidth / 2 : 0;
  const bounds = pathBounds(outline);
  if (!bounds) return null;
  const b = inflate(bounds, reach);
  if (!eraser.bounds.intersects(new scope.Rectangle(b.minX, b.minY, b.maxX - b.minX, b.maxY - b.minY))) return null;
  if (shape.style.fill) {
    const area = areaOf(shape);
    if (Math.abs(area.intersect(eraser, NO_INSERT).bounds.area) === 0) return null;
    return pieces(fromPaper(area.subtract(eraser, NO_INSERT)));
  }
  // Without a fill there is no area to cut, only a line to interrupt.
  const lines = toPaper(outline, shape.fillRule, false);
  const inside = lines.intersect(eraser, { insert: false, trace: false } as never) as paper.PathItem;
  if (fromPaper(inside).length === 0) return null;
  return fromPaper(lines.subtract(eraser, { insert: false, trace: false } as never)).map((s) => [s]);
}

/**
 * Cut a shape with a straight line. Areas are cut all along the line, lines only
 * where the segment crosses them. Returns null when the segment misses the shape.
 */
export function slice(shape: Shape, a: Vec, b: Vec): SubPath[][] | null {
  const outline = roundCorners(shape.subpaths);
  const bounds = pathBounds(outline);
  if (!bounds || dist(a, b) === 0) return null;
  const knife = new scope.Path.Line({ from: [a.x, a.y], to: [b.x, b.y], insert: false });

  if (!shape.style.fill) {
    const lines = toPaper(outline, shape.fillRule, false);
    if (lines.getIntersections(knife).length === 0) return null;
    return fromPaper(lines.divide(knife, { insert: false, trace: false } as never)).map((s) => [s]);
  }

  const area = areaOf(shape);
  if (area.getIntersections(knife).length === 0) return null;
  // Half-plane on one side of the line, large enough to cover the shape.
  const far = boxOf([a, b, vec(bounds.minX, bounds.minY), vec(bounds.maxX, bounds.maxY)])!;
  const size = 4 * (far.maxX - far.minX + far.maxY - far.minY + 1);
  const u = vec((b.x - a.x) / dist(a, b), (b.y - a.y) / dist(a, b));
  const corner = (along: number, across: number) =>
    new scope.Point(a.x + u.x * along - u.y * across, a.y + u.y * along + u.x * across);
  const half = new scope.Path({
    insert: false,
    closed: true,
    segments: [corner(-size, 0), corner(size, 0), corner(size, size), corner(-size, size)],
  });
  const parts = [area.subtract(half, NO_INSERT), area.intersect(half, NO_INSERT)].flatMap((p) => pieces(fromPaper(p)));
  return parts.length > 1 ? parts : null;
}

/** Parse SVG path data, arcs and relative commands included. */
export const parsePathData = (d: string): SubPath[] =>
  fromPaper(new scope.CompoundPath({ insert: false, pathData: d }));
