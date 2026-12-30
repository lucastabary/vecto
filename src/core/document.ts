import { flatten } from './bezier';
import { roundCorners } from './corners';
import { type Box, type Matrix, type Vec, boxContains, boxesOverlap, compose, inflate, unionBox } from './geom';
import { type Paint, fitGradient, isGradient, transformGradient } from './paint';
import {
  type FillRule,
  type SubPath,
  containsPoint,
  nearestOnPath,
  pathBounds,
  segments,
  transformPath,
} from './path';
import type { Text } from './text';

/*
 * The document is an immutable tree. Edits return a new root that shares every
 * untouched node, so undo is a stack of references and the renderer can cache
 * per shape by identity.
 */

export interface Style {
  readonly fill: Paint | null;
  readonly stroke: string | null;
  readonly strokeWidth: number;
  readonly opacity: number;
  readonly cap: 'butt' | 'round' | 'square';
  readonly join: 'miter' | 'round' | 'bevel';
}

export interface Shape {
  readonly id: string;
  /** Shapes that share a group id are selected and moved together. */
  readonly group: string | null;
  readonly subpaths: readonly SubPath[];
  readonly fillRule: FillRule;
  readonly style: Style;
  /** Present while a text is still editable as text; `subpaths` holds its outlines. */
  readonly text?: Text;
}

export type BooleanOp = 'unite' | 'subtract' | 'intersect' | 'exclude';

/** Picture to trace. It helps to draw but is not part of the artwork, so it is never exported. */
export interface Reference {
  /** Image id, see `images.ts`. */
  readonly image: string;
  readonly box: Box;
  readonly opacity: number;
  readonly visible: boolean;
  /** Above the artwork instead of below. */
  readonly front: boolean;
}

export interface Layer {
  readonly id: string;
  readonly name: string;
  readonly visible: boolean;
  readonly locked: boolean;
  /** Bottom to top. */
  readonly shapes: readonly Shape[];
}

export interface Doc {
  readonly id: string;
  readonly name: string;
  readonly width: number;
  readonly height: number;
  /** Bottom to top. */
  readonly layers: readonly Layer[];
  readonly reference?: Reference;
  readonly palette?: readonly string[];
}

export const newId = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
};

export const DEFAULT_STYLE: Style = {
  fill: null,
  stroke: '#1b1d22',
  strokeWidth: 2,
  opacity: 1,
  cap: 'round',
  join: 'round',
};

export const newLayer = (name: string): Layer => ({
  id: newId(),
  name,
  visible: true,
  locked: false,
  shapes: [],
});

export const newDoc = (width = 1024, height = 768): Doc => ({
  id: newId(),
  name: 'Untitled',
  width,
  height,
  layers: [newLayer('Layer 1')],
});

/** A gradient taken from the current style is fitted to the new shape. */
export const newShape = (subpaths: readonly SubPath[], style: Style): Shape => ({
  id: newId(),
  group: null,
  subpaths,
  fillRule: 'nonzero',
  style: refitStyle(style, subpaths),
});

export function refitStyle(style: Style, subpaths: readonly SubPath[]): Style {
  const box = isGradient(style.fill) ? pathBounds(subpaths) : null;
  return box && isGradient(style.fill) ? { ...style, fill: fitGradient(style.fill, box) } : style;
}

/** Outline as drawn, with its rounded corners. */
export const outlineOf = (s: Shape): readonly SubPath[] => roundCorners(s.subpaths);

/** Change the geometry of a shape. A text whose outlines are edited becomes a plain path. */
export const withPaths = ({ text: _, ...s }: Shape, subpaths: readonly SubPath[]): Shape => ({ ...s, subpaths });

export const transformShape = (s: Shape, m: Matrix): Shape => ({
  ...s,
  subpaths: transformPath(s.subpaths, m),
  style: isGradient(s.style.fill) ? { ...s.style, fill: transformGradient(s.style.fill, m) } : s.style,
  ...(s.text && { text: { ...s.text, matrix: compose(m, s.text.matrix) } }),
});

/** Copies with fresh ids. Copies of a group form a new group. */
export function cloneShapes(shapes: readonly Shape[]): Shape[] {
  const groups = new Map<string, string>();
  return shapes.map((s) => {
    if (s.group && !groups.has(s.group)) groups.set(s.group, newId());
    return { ...s, id: newId(), group: s.group && groups.get(s.group)! };
  });
}

export const allShapes = (doc: Doc): Shape[] => doc.layers.flatMap((l) => l.shapes);

export const editableShapes = (doc: Doc): Shape[] =>
  doc.layers.filter((l) => l.visible && !l.locked).flatMap((l) => l.shapes);

export const selectedShapes = (doc: Doc, ids: ReadonlySet<string>): Shape[] =>
  ids.size === 0 ? [] : allShapes(doc).filter((s) => ids.has(s.id));

export function findShape(doc: Doc, id: string | null): Shape | undefined {
  if (id === null) return undefined;
  for (const l of doc.layers) for (const s of l.shapes) if (s.id === id) return s;
  return undefined;
}

export const updateLayer = (doc: Doc, id: string, f: (l: Layer) => Layer): Doc => ({
  ...doc,
  layers: doc.layers.map((l) => (l.id === id ? f(l) : l)),
});

/** Map the given shapes. Returning null removes a shape. */
export function updateShapes(
  doc: Doc,
  ids: ReadonlySet<string>,
  f: (s: Shape) => Shape | null,
): Doc {
  return {
    ...doc,
    layers: doc.layers.map((l) =>
      l.shapes.some((s) => ids.has(s.id))
        ? {
            ...l,
            shapes: l.shapes.flatMap((s) => {
              if (!ids.has(s.id)) return [s];
              const next = f(s);
              return next ? [next] : [];
            }),
          }
        : l,
    ),
  };
}

export const addShapes = (doc: Doc, layerId: string, shapes: readonly Shape[]): Doc =>
  updateLayer(doc, layerId, (l) => ({ ...l, shapes: [...l.shapes, ...shapes] }));

export type Arrange = 'front' | 'forward' | 'backward' | 'back';

/** Change stacking order inside each layer, keeping the relative order of the moved shapes. */
export function arrange(doc: Doc, ids: ReadonlySet<string>, how: Arrange): Doc {
  const reorder = (shapes: readonly Shape[]): Shape[] => {
    const moved = shapes.filter((s) => ids.has(s.id));
    const rest = shapes.filter((s) => !ids.has(s.id));
    if (how === 'front') return [...rest, ...moved];
    if (how === 'back') return [...moved, ...rest];
    const out = [...shapes];
    const step = how === 'forward' ? 1 : -1;
    // Start from the side we move towards, so that a block of shapes shifts as one.
    const order = how === 'forward' ? out.map((_, i) => out.length - 1 - i) : out.map((_, i) => i);
    for (const i of order) {
      const j = i + step;
      if (j < 0 || j >= out.length) continue;
      if (ids.has(out[i].id) && !ids.has(out[j].id)) [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  };
  return {
    ...doc,
    layers: doc.layers.map((l) =>
      l.shapes.some((s) => ids.has(s.id)) ? { ...l, shapes: reorder(l.shapes) } : l,
    ),
  };
}

const boundsCache = new WeakMap<Shape, Box | null>();

/** Geometric bounds: stroke width is not included. */
export function shapeBounds(s: Shape): Box | null {
  let b = boundsCache.get(s);
  if (b === undefined) {
    b = pathBounds(outlineOf(s));
    boundsCache.set(s, b);
  }
  return b;
}

export const shapesBounds = (shapes: readonly Shape[]): Box | null =>
  shapes.reduce<Box | null>((b, s) => unionBox(b, shapeBounds(s)), null);

/** Add every shape that shares a group with a selected one. */
export function expandGroups(doc: Doc, ids: ReadonlySet<string>): Set<string> {
  const shapes = editableShapes(doc);
  const groups = new Set(shapes.filter((s) => ids.has(s.id) && s.group).map((s) => s.group));
  return new Set([...ids, ...shapes.filter((s) => s.group && groups.has(s.group)).map((s) => s.id)]);
}

export function hitShape(s: Shape, p: Vec, tolerance: number): boolean {
  const b = shapeBounds(s);
  const reach = tolerance + (s.style.stroke ? s.style.strokeWidth / 2 : 0);
  if (!b || !boxContains(inflate(b, reach), p)) return false;
  if (s.text) return true; // the gaps between letters belong to the text
  if (s.style.fill && containsPoint(outlineOf(s), p, s.fillRule)) return true;
  const hit = nearestOnPath(outlineOf(s), p);
  return hit !== null && hit.distance <= reach;
}

/** Topmost editable shape under the point. */
export const pickShape = (doc: Doc, p: Vec, tolerance: number): Shape | undefined =>
  editableShapes(doc).findLast((s) => hitShape(s, p, tolerance));

/** Does the shape's outline (or its filled area) touch the box? Used by the marquee. */
export function shapeTouchesBox(s: Shape, box: Box): boolean {
  const b = shapeBounds(s);
  if (!b || !boxesOverlap(b, box)) return false;
  for (const sp of outlineOf(s)) {
    for (const c of segments(sp)) {
      let a = c[0];
      for (const p of flatten(c, 0.5)) {
        if (segmentTouchesBox(a, p, box)) return true;
        a = p;
      }
    }
  }
  return s.style.fill !== null && containsPoint(outlineOf(s), { x: box.minX, y: box.minY }, s.fillRule);
}

/** Liang-Barsky clipping test. */
function segmentTouchesBox(a: Vec, b: Vec, box: Box): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let t0 = 0;
  let t1 = 1;
  for (const [d, q] of [
    [-dx, a.x - box.minX],
    [dx, box.maxX - a.x],
    [-dy, a.y - box.minY],
    [dy, box.maxY - a.y],
  ]) {
    if (d === 0) {
      if (q < 0) return false;
    } else if (d < 0) t0 = Math.max(t0, q / d);
    else t1 = Math.min(t1, q / d);
  }
  return t0 <= t1;
}
