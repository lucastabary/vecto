import paper from 'paper/dist/paper-core';
import type { Shape } from './document';
import type { Anchor, SubPath } from './path';

/*
 * Boolean operations are delegated to Paper.js: robust curve-curve intersection
 * and winding resolution are a project of their own. This module is the only one
 * that knows about Paper, and it is loaded on demand.
 */

export type BooleanOp = 'unite' | 'subtract' | 'intersect' | 'exclude';

const scope = new paper.PaperScope();
scope.setup(new scope.Size(1, 1));

function toPaper(shape: Shape): paper.CompoundPath {
  const children = shape.subpaths
    .filter((s) => s.anchors.length > 1)
    .map(
      (s) =>
        new scope.Path({
          insert: false,
          closed: true, // a boolean works on areas, so open paths are closed first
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
  return new scope.CompoundPath({ insert: false, children, fillRule: shape.fillRule });
}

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
  const [first, ...others] = shapes.map(toPaper);
  const result = others.reduce<paper.PathItem>((acc, item) => acc[op](item, { insert: false }), first);
  return fromPaper(result);
}
