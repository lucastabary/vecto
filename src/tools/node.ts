import { type Doc, type Shape, editableShapes, pickShape, updateShapes } from '../core/document';
import { type Vec, add, boxContains, boxOf, constrainAngle, dist, sub } from '../core/geom';
import {
  type Anchor,
  insertAnchor,
  mapAnchor,
  moveHandle,
  nearestOnPath,
  replaceAnchor,
  toCorner,
  toSmooth,
} from '../core/path';
import { NO_SNAP, type Snap, type SnapTargets } from '../core/snap';
import { type Editor, type NodeKey, nodeKey, parseNode } from '../editor';
import { drawBox, drawGuides, drawKnob, drawLine } from '../render/overlay';
import { type Tool, type ToolEvent, isDrag, reach, snapped } from './tool';

type Side = 'in' | 'out';

type Mode =
  | { kind: 'idle' }
  | { kind: 'press'; from: Vec; key: NodeKey }
  | { kind: 'nodes'; from: Vec; origin: Vec; doc: Doc; targets: SnapTargets }
  | { kind: 'handle'; key: NodeKey; side: Side; doc: Doc }
  | { kind: 'marquee'; from: Vec; to: Vec; initial: ReadonlySet<NodeKey> };

const DOUBLE_TAP_MS = 350;

/** Direct editing of anchors and handles on the selected shapes. */
export class NodeTool implements Tool {
  private mode: Mode = { kind: 'idle' };
  private snap: Snap = NO_SNAP;
  private lastTap: { p: Vec; time: number } | null = null;

  constructor(private readonly editor: Editor) {}

  down(e: ToolEvent): void {
    const { editor } = this;
    const doubleTap =
      this.lastTap !== null &&
      e.time - this.lastTap.time < DOUBLE_TAP_MS &&
      dist(this.lastTap.p, e.p) <= reach(editor, true);
    this.lastTap = doubleTap ? null : { p: e.p, time: e.time };

    const handle = this.hitHandle(e);
    if (handle) {
      this.mode = { kind: 'handle', ...handle, doc: editor.doc };
      return;
    }

    const key = this.hitAnchor(e);
    if (key) {
      if (doubleTap) {
        editor.selectNodes([key]);
        this.toggleSmooth(key);
        return;
      }
      if (e.shift) {
        const nodes = new Set(editor.nodes);
        if (!nodes.delete(key)) nodes.add(key);
        editor.selectNodes(nodes);
      } else if (!editor.nodes.has(key)) {
        editor.selectNodes([key]);
      }
      if (editor.nodes.has(key)) this.mode = { kind: 'press', from: e.p, key };
      return;
    }

    if (doubleTap && this.insertAt(e)) return;

    const hit = pickShape(editor.doc, e.p, reach(editor, e.touch));
    if (hit && !editor.selection.has(hit.id)) {
      editor.select(e.shift ? [...editor.selection, hit.id] : [hit.id]);
      return;
    }
    if (!e.shift) editor.selectNodes([]);
    this.mode = { kind: 'marquee', from: e.p, to: e.p, initial: editor.nodes };
  }

  move(e: ToolEvent): void {
    const { editor } = this;
    if (this.mode.kind === 'press' && isDrag(editor, this.mode.from, e)) {
      this.lastTap = null;
      this.mode = {
        kind: 'nodes',
        from: this.mode.from,
        origin: this.anchor(this.mode.key).p,
        doc: editor.doc,
        targets: editor.snapTargets(new Set([...editor.nodes].map((k) => parseNode(k).shape))),
      };
    }
    const { mode } = this;
    if (mode.kind === 'nodes') {
      let to = add(mode.origin, sub(e.p, mode.from));
      if (e.shift) {
        to = constrainAngle(mode.origin, to);
        this.snap = NO_SNAP;
      } else {
        ({ p: to, snap: this.snap } = snapped(editor, to, mode.targets));
      }
      const d = sub(to, mode.origin);
      editor.preview(this.mapNodes(mode.doc, (a) => mapAnchor(a, (p) => add(p, d))));
    } else if (mode.kind === 'handle') {
      const { shape, sub: i, index } = parseNode(mode.key);
      editor.preview(
        updateShapes(mode.doc, new Set([shape]), (s) => {
          const a = s.subpaths[i].anchors[index];
          const to = e.shift ? constrainAngle(a.p, e.p) : e.p;
          return withAnchor(s, i, index, moveHandle(a, mode.side, to, e.alt));
        }),
      );
    } else if (mode.kind === 'marquee') {
      this.mode = { ...mode, to: e.p };
      const area = boxOf([mode.from, e.p])!;
      const inside = this.anchors()
        .filter(({ a }) => boxContains(area, a.p))
        .map(({ key }) => key);
      editor.selectNodes([...mode.initial, ...inside]);
    }
  }

  up(e: ToolEvent): void {
    const { editor, mode } = this;
    if (editor.previewing) editor.commit();
    // A tap on empty space, away from the selected shapes, deselects them.
    const tapped = mode.kind === 'marquee' && !isDrag(editor, mode.from, e);
    if (tapped && !e.shift && !pickShape(editor.doc, e.p, reach(editor, e.touch))) editor.select([]);
    this.reset();
  }

  cancel(): void {
    this.lastTap = null;
    this.editor.cancelPreview();
    this.reset();
  }

  overlay(ctx: CanvasRenderingContext2D): void {
    const { editor, mode } = this;
    if (mode.kind === 'marquee') drawBox(ctx, editor, boxOf([mode.from, mode.to])!, true);
    drawGuides(ctx, editor, this.snap);
    const anchors = this.anchors();
    for (const { key, a } of anchors) {
      if (!editor.nodes.has(key)) continue;
      for (const h of [a.in, a.out]) {
        if (!h) continue;
        drawLine(ctx, editor.toScreen(a.p), editor.toScreen(h));
        drawKnob(ctx, editor.toScreen(h), 'circle', 4.5);
      }
    }
    for (const { key, a } of anchors) {
      drawKnob(ctx, editor.toScreen(a.p), a.smooth ? 'circle' : 'square', 4.5, editor.nodes.has(key));
    }
  }

  private reset(): void {
    this.mode = { kind: 'idle' };
    this.snap = NO_SNAP;
    this.editor.changed();
  }

  private editable(): Shape[] {
    return editableShapes(this.editor.doc).filter((s) => this.editor.selection.has(s.id) && !s.text);
  }

  private anchors(): { key: NodeKey; a: Anchor }[] {
    return this.editable().flatMap((s) =>
      s.subpaths.flatMap((sp, i) => sp.anchors.map((a, j) => ({ key: nodeKey(s.id, i, j), a }))),
    );
  }

  private anchor(key: NodeKey): Anchor {
    return this.anchors().find((x) => x.key === key)!.a;
  }

  private hitAnchor(e: ToolEvent): NodeKey | null {
    return closest(
      e.p,
      reach(this.editor, e.touch),
      this.anchors().map(({ key, a }) => ({ value: key, p: a.p })),
    );
  }

  private hitHandle(e: ToolEvent): { key: NodeKey; side: Side } | null {
    const { nodes } = this.editor;
    return closest(
      e.p,
      reach(this.editor, e.touch),
      this.anchors()
        .filter(({ key }) => nodes.has(key))
        .flatMap(({ key, a }) =>
          (['in', 'out'] as const).flatMap((side) => {
            const p = a[side];
            return p ? [{ value: { key, side }, p }] : [];
          }),
        ),
    );
  }

  private mapNodes(doc: Doc, f: (a: Anchor) => Anchor): Doc {
    const { nodes } = this.editor;
    const ids = new Set([...nodes].map((k) => parseNode(k).shape));
    return updateShapes(doc, ids, (s) => ({
      ...s,
      subpaths: s.subpaths.map((sp, i) => ({
        ...sp,
        anchors: sp.anchors.map((a, j) => (nodes.has(nodeKey(s.id, i, j)) ? f(a) : a)),
      })),
    }));
  }

  private toggleSmooth(key: NodeKey): void {
    const { shape, sub: i, index } = parseNode(key);
    const a = this.anchor(key);
    const change = a.in || a.out ? toCorner : toSmooth;
    this.editor.commit(
      updateShapes(this.editor.doc, new Set([shape]), (s) => ({
        ...s,
        subpaths: s.subpaths.with(i, change(s.subpaths[i], index)),
      })),
    );
  }

  /** Add an anchor where a selected outline was double-tapped. */
  private insertAt(e: ToolEvent): boolean {
    for (const s of this.editable().reverse()) {
      const hit = nearestOnPath(s.subpaths, e.p);
      if (!hit || hit.distance > reach(this.editor, e.touch)) continue;
      const next = insertAnchor(s.subpaths[hit.sub], hit.segment, hit.t);
      this.editor.commit(
        updateShapes(this.editor.doc, new Set([s.id]), (x) => ({
          ...x,
          subpaths: x.subpaths.with(hit.sub, next),
        })),
      );
      this.editor.selectNodes([nodeKey(s.id, hit.sub, hit.segment + 1)]);
      return true;
    }
    return false;
  }
}

const withAnchor = (s: Shape, sub: number, index: number, a: Anchor): Shape => ({
  ...s,
  subpaths: s.subpaths.with(sub, replaceAnchor(s.subpaths[sub], index, a)),
});

function closest<T>(p: Vec, radius: number, candidates: { value: T; p: Vec }[]): T | null {
  let best: T | null = null;
  let bestDistance = radius;
  for (const c of candidates) {
    const d = dist(c.p, p);
    if (d <= bestDistance) {
      bestDistance = d;
      best = c.value;
    }
  }
  return best;
}
