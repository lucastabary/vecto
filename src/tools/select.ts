import {
  type Doc,
  type Shape,
  addShapes,
  cloneShapes,
  editableShapes,
  pickShape,
  shapeTouchesBox,
  shapesBounds,
  transformShape,
  updateShapes,
} from '../core/document';
import {
  type Box,
  type Matrix,
  type Vec,
  add,
  boxCenter,
  boxContains,
  boxOf,
  constrainAngle,
  dist,
  rotation,
  scaling,
  sub,
  translation,
  vec,
} from '../core/geom';
import { NO_SNAP, type Snap, type SnapTargets, snapBox } from '../core/snap';
import type { Editor } from '../editor';
import {
  type Grip,
  drawBox,
  drawGuides,
  drawLabel,
  formatSize,
  gripPoint,
  rotationHandle,
  visibleGrips,
} from '../render/overlay';
import { SNAP_DISTANCE, type Tool, type ToolEvent, isDrag, reach, snapped } from './tool';

/** What the current gesture works on, captured when it starts. */
interface Base {
  readonly doc: Doc;
  readonly ids: ReadonlySet<string>;
  readonly box: Box;
  readonly targets: SnapTargets;
}

type Mode =
  | { kind: 'idle' }
  | { kind: 'press'; from: Vec; clearOnTap: boolean }
  | { kind: 'move'; from: Vec; base: Base }
  | { kind: 'scale'; from: Vec; base: Base; grip: Grip }
  | { kind: 'rotate'; from: Vec; base: Base }
  | { kind: 'marquee'; from: Vec; to: Vec; initial: ReadonlySet<string> };

export class SelectTool implements Tool {
  private mode: Mode = { kind: 'idle' };
  private snap: Snap = NO_SNAP;
  private label = '';

  constructor(private readonly editor: Editor) {}

  down(e: ToolEvent): void {
    const { editor } = this;
    const box = editor.selectionBounds;
    if (box) {
      const at = editor.toScreen(e.p);
      const radius = e.touch ? 22 : 11;
      if (dist(rotationHandle(editor, box), at) <= radius) {
        this.mode = { kind: 'rotate', from: e.p, base: this.base(box) };
        return;
      }
      const grip = visibleGrips(editor, box).find(
        (g) => dist(editor.toScreen(gripPoint(box, g)), at) <= radius,
      );
      if (grip) {
        this.mode = { kind: 'scale', from: e.p, base: this.base(box), grip };
        return;
      }
    }

    const hit = pickShape(editor.doc, e.p, reach(editor, e.touch));
    if (hit && e.shift) {
      const ids = new Set(editor.selection);
      const group = editableShapes(editor.doc).filter((s) => s === hit || (hit.group && s.group === hit.group));
      const remove = ids.has(hit.id);
      for (const s of group) remove ? ids.delete(s.id) : ids.add(s.id);
      editor.select(ids);
      this.mode = { kind: 'idle' };
    } else if (hit) {
      if (!editor.selection.has(hit.id)) editor.select([hit.id]);
      this.mode = { kind: 'press', from: e.p, clearOnTap: false };
    } else if (box && !e.shift && boxContains(box, e.p)) {
      // Unfilled shapes would be hard to grab by their outline alone.
      this.mode = { kind: 'press', from: e.p, clearOnTap: true };
    } else {
      if (!e.shift) editor.select([]);
      this.mode = { kind: 'marquee', from: e.p, to: e.p, initial: editor.selection };
    }
  }

  move(e: ToolEvent): void {
    const { editor } = this;
    if (this.mode.kind === 'press' && isDrag(editor, this.mode.from, e)) {
      if (e.alt) this.duplicate();
      const box = editor.selectionBounds;
      if (box) this.mode = { kind: 'move', from: this.mode.from, base: this.base(box) };
    }
    const { mode } = this;
    switch (mode.kind) {
      case 'move':
        return this.transform(mode.base, this.moveMatrix(mode.from, mode.base, e));
      case 'scale':
        return this.transform(mode.base, this.scaleMatrix(mode.from, mode.base, mode.grip, e));
      case 'rotate':
        return this.transform(mode.base, this.rotateMatrix(mode.from, mode.base, e));
      case 'marquee': {
        this.mode = { ...mode, to: e.p };
        const area = boxOf([mode.from, e.p])!;
        const touched = editableShapes(editor.doc).filter((s) => shapeTouchesBox(s, area));
        editor.select([...mode.initial, ...touched.map((s) => s.id)]);
      }
    }
  }

  up(): void {
    if (this.mode.kind === 'press' && this.mode.clearOnTap) this.editor.select([]);
    if (this.editor.previewing) this.editor.commit();
    this.reset();
  }

  cancel(): void {
    this.editor.cancelPreview();
    this.reset();
  }

  overlay(ctx: CanvasRenderingContext2D): void {
    const { editor, mode } = this;
    if (mode.kind === 'marquee') drawBox(ctx, editor, boxOf([mode.from, mode.to])!, true);
    drawGuides(ctx, editor, this.snap);
    const box = editor.selectionBounds;
    if (this.label && box) drawLabel(ctx, editor, gripPoint(box, { x: 0, y: 1 }), this.label);
  }

  private reset(): void {
    this.mode = { kind: 'idle' };
    this.snap = NO_SNAP;
    this.label = '';
    this.editor.changed();
  }

  private base(box: Box): Base {
    const { doc, selection } = this.editor;
    return { doc, box, ids: selection, targets: this.editor.snapTargets(selection) };
  }

  /** Leave the originals in place and carry copies instead. */
  private duplicate(): void {
    const { editor } = this;
    const copies: Shape[] = [];
    let doc = editor.doc;
    for (const layer of doc.layers) {
      const added = cloneShapes(layer.shapes.filter((s) => editor.selection.has(s.id)));
      if (added.length > 0) doc = addShapes(doc, layer.id, added);
      copies.push(...added);
    }
    editor.preview(doc);
    editor.select(copies.map((s) => s.id));
  }

  private transform(base: Base, m: Matrix): void {
    this.editor.preview(updateShapes(base.doc, base.ids, (s) => transformShape(s, m)));
    if (this.mode.kind === 'scale') this.label = formatSize(shapesBounds(this.editor.selected)!);
  }

  private moveMatrix(from: Vec, base: Base, e: ToolEvent): Matrix {
    const to = e.shift ? constrainAngle(from, e.p, Math.PI / 2) : e.p;
    const d = sub(to, from);
    const moved: Box = {
      minX: base.box.minX + d.x,
      minY: base.box.minY + d.y,
      maxX: base.box.maxX + d.x,
      maxY: base.box.maxY + d.y,
    };
    this.snap = snapBox(moved, base.targets, SNAP_DISTANCE / this.editor.view.zoom);
    if (e.shift) {
      // Snapping must not push the selection off the constrained axis.
      const alongX = Math.abs(d.x) >= Math.abs(d.y);
      this.snap = {
        delta: alongX ? vec(this.snap.delta.x, 0) : vec(0, this.snap.delta.y),
        guides: {
          x: alongX ? this.snap.guides.x : null,
          y: alongX ? null : this.snap.guides.y,
        },
      };
    }
    return translation(add(d, this.snap.delta));
  }

  private scaleMatrix(from: Vec, base: Base, grip: Grip, e: ToolEvent): Matrix {
    const start = gripPoint(base.box, grip);
    const target = snapped(this.editor, add(start, sub(e.p, from)), base.targets);
    // An edge grip only moves along one axis, so only show that guide.
    this.snap = {
      ...target.snap,
      guides: {
        x: grip.x === 0 ? null : target.snap.guides.x,
        y: grip.y === 0 ? null : target.snap.guides.y,
      },
    };
    const origin = e.alt
      ? boxCenter(base.box)
      : gripPoint(base.box, { x: -grip.x, y: -grip.y } as Grip);
    const ratio = (to: number, at: number, o: number) => {
      if (at === o) return 1;
      const s = (to - o) / (at - o);
      return Math.abs(s) < 1e-3 ? 1e-3 : s; // never collapse to a line
    };
    let sx = grip.x === 0 ? 1 : ratio(target.p.x, start.x, origin.x);
    let sy = grip.y === 0 ? 1 : ratio(target.p.y, start.y, origin.y);
    if (e.shift) {
      const s = grip.x === 0 ? sy : grip.y === 0 ? sx : Math.abs(sx) > Math.abs(sy) ? sx : sy;
      const size = Math.abs(s);
      sx = grip.x === 0 ? size : size * Math.sign(sx);
      sy = grip.y === 0 ? size : size * Math.sign(sy);
    }
    return scaling(sx, sy, origin);
  }

  private rotateMatrix(from: Vec, base: Base, e: ToolEvent): Matrix {
    const center = boxCenter(base.box);
    const angleTo = (p: Vec) => Math.atan2(p.y - center.y, p.x - center.x);
    let angle = angleTo(e.p) - angleTo(from);
    const step = Math.PI / 12;
    if (e.shift) angle = Math.round(angle / step) * step;
    const degrees = (((angle * 180) / Math.PI + 540) % 360) - 180;
    this.label = `${Math.round(degrees * 10) / 10}°`;
    return rotation(angle, center);
  }
}
