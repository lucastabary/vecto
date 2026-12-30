import { addShapes, newShape } from '../core/document';
import { type Sample, brushOutline, fitPath } from '../core/fit';
import { type Box, type Vec, boxOf, vec } from '../core/geom';
import { solidOf } from '../core/paint';
import { type SubPath, corner, ellipsePath, rectPath } from '../core/path';
import { NO_SNAP, type Snap, type SnapTargets } from '../core/snap';
import type { Editor } from '../editor';
import { drawGuides, drawLabel, formatSize, gripPoint } from '../render/overlay';
import { type Tool, type ToolEvent, isDrag, snapped } from './tool';

/** Rectangle and ellipse: drag a box. Shift keeps it square, alt draws from the centre. */
export class BoxTool implements Tool {
  private from: Vec | null = null;
  private box: Box | null = null;
  private targets: SnapTargets = { xs: [], ys: [], grid: 0 };
  private snap: Snap = NO_SNAP;
  private id = '';

  constructor(
    private readonly editor: Editor,
    private readonly build: (b: Box) => SubPath,
  ) {}

  static rect = (editor: Editor) => new BoxTool(editor, rectPath);
  static ellipse = (editor: Editor) => new BoxTool(editor, ellipsePath);

  down(e: ToolEvent): void {
    if (!this.editor.requireDrawingLayer()) return;
    this.targets = this.editor.snapTargets();
    this.from = snapped(this.editor, e.p, this.targets).p;
    this.id = newShape([], this.editor.style).id;
    this.editor.select([]);
  }

  move(e: ToolEvent): void {
    const { editor, from } = this;
    const layer = editor.drawingLayer;
    if (!from || !layer || (!this.box && !isDrag(editor, from, e))) return;
    let to: Vec;
    ({ p: to, snap: this.snap } = snapped(editor, e.p, this.targets));
    if (e.shift) {
      const side = Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y));
      to = vec(from.x + side * (Math.sign(to.x - from.x) || 1), from.y + side * (Math.sign(to.y - from.y) || 1));
      this.snap = NO_SNAP;
    }
    const opposite = e.alt ? vec(2 * from.x - to.x, 2 * from.y - to.y) : from;
    this.box = boxOf([opposite, to])!;
    const shape = { ...newShape([this.build(this.box)], editor.style), id: this.id };
    // Start again from the original document: the previous frame's shape is replaced.
    editor.cancelPreview();
    editor.preview(addShapes(editor.doc, layer.id, [shape]));
  }

  up(): void {
    const { editor, box } = this;
    if (box && box.maxX > box.minX && box.maxY > box.minY) {
      editor.commit();
      editor.select([this.id]);
    } else {
      editor.cancelPreview();
    }
    this.reset();
  }

  cancel(): void {
    this.editor.cancelPreview();
    this.reset();
  }

  overlay(ctx: CanvasRenderingContext2D): void {
    drawGuides(ctx, this.editor, this.snap);
    if (this.box) drawLabel(ctx, this.editor, gripPoint(this.box, { x: 0, y: 1 }), formatSize(this.box));
  }

  private reset(): void {
    this.from = null;
    this.box = null;
    this.snap = NO_SNAP;
    this.editor.changed();
  }
}

/**
 * Freehand drawing. The raw stroke is shown on the overlay while drawing, which
 * avoids repainting the artwork, and turned into Bézier curves on release.
 * The pencil gives an open path; the brush a filled outline that follows pressure.
 */
export class FreehandTool implements Tool {
  readonly continuous = true;
  private samples: Sample[] = [];

  constructor(
    private readonly editor: Editor,
    private readonly brush: boolean,
  ) {}

  /** The brush paints with the stroke colour, or the fill when there is no stroke. */
  private get ink(): string {
    const { stroke, fill } = this.editor.style;
    return stroke ?? solidOf(fill) ?? '#1b1d22';
  }

  /** Full-pressure width. A brush as thin as a normal outline would not show pressure. */
  private get width(): number {
    return this.brush ? this.editor.style.strokeWidth * 4 : this.editor.style.strokeWidth;
  }

  down(e: ToolEvent): void {
    this.samples = this.editor.requireDrawingLayer() ? [e] : [];
    this.editor.select([]);
  }

  move(e: ToolEvent): void {
    if (this.samples.length === 0) return;
    this.samples.push(e);
    this.editor.changed();
  }

  up(e: ToolEvent): void {
    const { editor, samples } = this;
    const layer = editor.drawingLayer;
    // The pen leaves the surface at zero pressure: do not thin the stroke with it.
    if (samples.length > 0) samples.push({ p: e.p, pressure: samples[samples.length - 1].pressure });
    this.samples = [];
    // Tolerance is a screen distance, so zooming in allows finer detail.
    const tolerance = 1.5 / editor.view.zoom;
    const path = this.brush
      ? brushOutline(samples, this.width, tolerance)
      : fitPath(samples.map((s) => s.p), tolerance);
    if (layer && path) {
      const style = this.brush
        ? { ...editor.style, fill: this.ink, stroke: null }
        : { ...editor.style, fill: null, stroke: this.ink };
      const shape = newShape([path], style);
      editor.commit(addShapes(editor.doc, layer.id, [shape]));
    }
    editor.changed();
  }

  cancel(): void {
    this.samples = [];
    this.editor.changed();
  }

  overlay(ctx: CanvasRenderingContext2D): void {
    const { editor, samples } = this;
    if (samples.length < 2) return;
    const { zoom } = editor.view;
    ctx.save();
    ctx.globalAlpha = this.brush ? 1 : editor.style.opacity;
    ctx.strokeStyle = this.ink;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const points = samples.map((s) => editor.toScreen(s.p));
    if (this.brush) {
      for (let i = 1; i < points.length; i++) {
        ctx.beginPath();
        ctx.moveTo(points[i - 1].x, points[i - 1].y);
        ctx.lineTo(points[i].x, points[i].y);
        ctx.lineWidth = this.width * zoom * (0.15 + 0.85 * Math.min(1, samples[i].pressure));
        ctx.stroke();
      }
    } else {
      ctx.beginPath();
      points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.lineWidth = this.width * zoom;
      ctx.stroke();
    }
    ctx.restore();
  }
}

/** Vector eraser: removes what it covers when the pen is lifted. */
export class EraserTool implements Tool {
  readonly continuous = true;
  private points: Vec[] = [];
  private pointer: Vec | null = null;

  constructor(private readonly editor: Editor) {}

  down(e: ToolEvent): void {
    this.points = [e.p];
    this.pointer = e.p;
    this.editor.changed();
  }

  move(e: ToolEvent): void {
    this.points.push(e.p);
    this.pointer = e.p;
    this.editor.changed();
  }

  up(): void {
    const { editor, points } = this;
    this.points = [];
    this.pointer = null;
    editor.changed();
    if (points.length === 0) return;
    const path = fitPath(points, 1 / editor.view.zoom) ?? { anchors: [corner(points[0])], closed: false };
    void editor.erase(path);
  }

  cancel(): void {
    this.points = [];
    this.pointer = null;
    this.editor.changed();
  }

  hover(e: ToolEvent | null): void {
    this.pointer = e?.p ?? null;
    this.editor.changed();
  }

  overlay(ctx: CanvasRenderingContext2D): void {
    const { editor, points, pointer } = this;
    const size = editor.settings.eraserSize * editor.view.zoom;
    if (points.length > 0) {
      ctx.beginPath();
      points.map((p) => editor.toScreen(p)).forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.strokeStyle = 'rgba(229, 57, 127, 0.45)';
      ctx.lineWidth = size;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
    }
    if (pointer) {
      const p = editor.toScreen(pointer);
      ctx.beginPath();
      ctx.arc(p.x, p.y, size / 2, 0, 2 * Math.PI);
      ctx.strokeStyle = '#e5397f';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }
}
