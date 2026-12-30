import { addShapes, editableShapes, findShape, newShape, refitStyle, updateShapes } from '../core/document';
import { type Vec, constrainAngle, sub } from '../core/geom';
import { type Anchor, type SubPath, corner, moveHandle, reversePath } from '../core/path';
import { NO_SNAP, type Snap } from '../core/snap';
import type { Editor } from '../editor';
import { ACCENT, drawGuides, drawKnob, drawLine } from '../render/overlay';
import { type Tool, type ToolEvent, isDrag, isNear, snapped } from './tool';

/** Open path being extended. It always grows from its last anchor. */
interface Active {
  readonly shape: string;
  readonly sub: number;
  /** Started by this tool, as opposed to resumed: its gradient still follows its bounds. */
  readonly fresh: boolean;
}

/**
 * Bézier pen: tap for a corner, drag for a smooth anchor, tap the first anchor
 * to close, tap the last one to retract its handle. Each anchor is its own undo
 * step, and tapping the end of an existing open path resumes it.
 */
export class PenTool implements Tool {
  private active: Active | null = null;
  /** Anchor whose handles follow the current drag. */
  private drag: { index: number; from: Vec; closing: boolean } | null = null;
  private pointer: Vec | null = null;
  private snap: Snap = NO_SNAP;

  constructor(private readonly editor: Editor) {}

  get busy(): boolean {
    return this.path !== null;
  }

  down(e: ToolEvent): void {
    const { editor } = this;
    this.pointer = null;
    const path = this.path;
    if (!path) {
      if (!this.resume(e)) this.start(e);
      return;
    }

    const { anchors } = path;
    const last = anchors.length - 1;
    if (last >= 1 && isNear(editor, anchors[0].p, e.p, e.touch)) {
      this.drag = { index: 0, from: anchors[0].p, closing: true };
      this.setPath({ ...path, closed: true });
    } else if (isNear(editor, anchors[last].p, e.p, e.touch)) {
      this.setPath({ ...path, anchors: anchors.with(last, { ...anchors[last], out: null, smooth: false }) });
    } else {
      const p = this.locate(e);
      this.drag = { index: last + 1, from: p, closing: false };
      this.setPath({ ...path, anchors: [...anchors, corner(p)] });
    }
  }

  move(e: ToolEvent): void {
    const { drag, path } = this;
    if (!drag || !path || !isDrag(this.editor, drag.from, e)) return;
    this.snap = NO_SNAP;
    const a = path.anchors[drag.index];
    const to = e.shift ? constrainAngle(a.p, e.p) : e.p;
    const mirrored = sub({ x: 2 * a.p.x, y: 2 * a.p.y }, to);
    const next: Anchor = drag.closing
      ? moveHandle(a, 'in', mirrored, !a.smooth || e.alt)
      : e.alt
        ? { ...a, out: to, smooth: false }
        : { p: a.p, in: mirrored, out: to, smooth: true };
    this.setPath({ ...path, anchors: path.anchors.with(drag.index, next) });
  }

  up(): void {
    if (this.editor.previewing) this.editor.commit();
    if (this.drag?.closing) this.active = null;
    this.drag = null;
    this.snap = NO_SNAP;
    this.editor.changed();
  }

  cancel(): void {
    this.drag = null;
    this.snap = NO_SNAP;
    this.editor.cancelPreview();
  }

  hover(e: ToolEvent | null): void {
    this.pointer = e && this.locate(e);
    if (!e) this.snap = NO_SNAP;
    this.editor.changed();
  }

  finish(): void {
    const { active, path } = this;
    this.active = null;
    this.drag = null;
    this.pointer = null;
    // A single anchor draws nothing: do not leave it behind.
    if (active && path && path.anchors.length < 2) {
      this.editor.amend(
        updateShapes(this.editor.doc, new Set([active.shape]), (s) =>
          s.subpaths.length > 1 ? { ...s, subpaths: s.subpaths.toSpliced(active.sub, 1) } : null,
        ),
      );
    }
    this.editor.changed();
  }

  overlay(ctx: CanvasRenderingContext2D): void {
    const { editor, path, pointer } = this;
    drawGuides(ctx, editor, this.snap);
    if (!path) return;
    const last = path.anchors[path.anchors.length - 1];
    if (pointer && !this.drag) {
      const [a, c, p] = [last.p, last.out ?? last.p, pointer].map((q) => editor.toScreen(q));
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.bezierCurveTo(c.x, c.y, p.x, p.y, p.x, p.y);
      ctx.strokeStyle = ACCENT;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    const edited = this.drag ? path.anchors[this.drag.index] : last;
    for (const h of [edited.in, edited.out]) {
      if (!h) continue;
      drawLine(ctx, editor.toScreen(edited.p), editor.toScreen(h));
      drawKnob(ctx, editor.toScreen(h), 'circle', 4);
    }
    for (const a of path.anchors) {
      drawKnob(ctx, editor.toScreen(a.p), a.smooth ? 'circle' : 'square', 4.5, a === last);
    }
  }

  /** The active path, or null once it was closed, undone or deleted. */
  private get path(): SubPath | null {
    if (!this.active) return null;
    const path = findShape(this.editor.doc, this.active.shape)?.subpaths[this.active.sub];
    return path && !path.closed ? path : this.drag?.closing && path ? path : null;
  }

  private setPath(path: SubPath): void {
    const { shape, sub: i, fresh } = this.active!;
    this.editor.preview(
      updateShapes(this.editor.doc, new Set([shape]), (s) => {
        const subpaths = s.subpaths.with(i, path);
        return { ...s, subpaths, style: fresh ? refitStyle(s.style, subpaths) : s.style };
      }),
    );
  }

  /** Where the next anchor goes: on a 45 degree axis with shift, else snapped. */
  private locate(e: ToolEvent): Vec {
    const last = this.path?.anchors.at(-1);
    if (e.shift && last) {
      this.snap = NO_SNAP;
      return constrainAngle(last.p, e.p);
    }
    const { p, snap } = snapped(this.editor, e.p, this.editor.snapTargets());
    this.snap = snap;
    return p;
  }

  private start(e: ToolEvent): void {
    const { editor } = this;
    const layer = editor.requireDrawingLayer();
    if (!layer) return;
    const p = this.locate(e);
    const shape = newShape([{ anchors: [corner(p)], closed: false }], editor.style);
    this.active = { shape: shape.id, sub: 0, fresh: true };
    this.drag = { index: 0, from: p, closing: false };
    editor.preview(addShapes(editor.doc, layer.id, [shape]));
    editor.select([shape.id]);
  }

  private resume(e: ToolEvent): boolean {
    const { editor } = this;
    for (const s of editableShapes(editor.doc).reverse()) {
      if (s.text) continue;
      for (const [i, path] of s.subpaths.entries()) {
        if (path.closed || path.anchors.length === 0) continue;
        const atEnd = isNear(editor, path.anchors[path.anchors.length - 1].p, e.p, e.touch);
        const atStart = isNear(editor, path.anchors[0].p, e.p, e.touch);
        if (!atEnd && !atStart) continue;
        this.active = { shape: s.id, sub: i, fresh: false };
        editor.select([s.id]);
        if (!atEnd) this.setPath(reversePath(path));
        return true;
      }
    }
    return false;
  }
}
