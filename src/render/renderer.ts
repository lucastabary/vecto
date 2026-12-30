import { type Doc, type Reference, type Shape, outlineOf, shapeBounds } from '../core/document';
import { type Box, type Vec, boxesOverlap, determinant, inflate } from '../core/geom';
import { type Gradient, cssColor, gradientMatrix, isGradient, toHex } from '../core/paint';
import { toPathData } from '../core/path';
import type { Editor, Settings, View } from '../editor';
import { getImage } from '../images';
import type { Toolbox } from '../tools/toolbox';
import { ACCENT, drawBounds } from './overlay';

/** Shapes are immutable, so identity is a valid cache key and old entries are collected. */
const pathCache = new WeakMap<Shape['subpaths'], Path2D>();

export function shapePath(s: Shape): Path2D {
  let path = pathCache.get(s.subpaths);
  if (!path) {
    path = new Path2D(toPathData(outlineOf(s)));
    pathCache.set(s.subpaths, path);
  }
  return path;
}

/**
 * Two stacked canvases: the scene (artwork), repainted only when the document
 * or the view changes, and the overlay (selection, handles, guides), cheap
 * enough to repaint at every pointer move.
 */
export class Renderer {
  private frame = 0;
  private painted: { doc: Doc; view: View; settings: Settings; size: string } | null = null;
  private readonly sceneCtx: CanvasRenderingContext2D;
  private readonly overlayCtx: CanvasRenderingContext2D;
  private probe: CanvasRenderingContext2D | null = null;

  constructor(
    private readonly editor: Editor,
    private readonly toolbox: Toolbox,
    private readonly scene: HTMLCanvasElement,
    private readonly overlay: HTMLCanvasElement,
  ) {
    this.sceneCtx = scene.getContext('2d')!;
    this.overlayCtx = overlay.getContext('2d')!;
  }

  /** Coalesce any number of requests into one repaint per display frame. */
  request = (): void => {
    this.frame ||= requestAnimationFrame(() => {
      this.frame = 0;
      this.paint();
    });
  };

  stop(): void {
    cancelAnimationFrame(this.frame);
  }

  /** Repaint the scene even though the document is the same. */
  private readonly refresh = (): void => {
    this.painted = null;
    this.request();
  };

  /** Colour of the artwork at a screen position, or null outside of it. */
  colorAt(p: Vec): string | null {
    const ratio = window.devicePixelRatio || 1;
    // Reading from a copy keeps the scene on the GPU.
    this.probe ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    this.probe.canvas.width = this.probe.canvas.height = 1;
    this.probe.drawImage(this.scene, Math.round(p.x * ratio), Math.round(p.y * ratio), 1, 1, 0, 0, 1, 1);
    const [r, g, b, a] = this.probe.getImageData(0, 0, 1, 1).data;
    return a === 0 ? null : toHex([r, g, b]);
  }

  private paint(): void {
    const { width, height } = this.editor.viewport;
    if (width === 0 || height === 0) return;
    const ratio = window.devicePixelRatio || 1;
    const size = `${width}x${height}@${ratio}`;
    const { doc, view, settings } = this.editor;
    const last = this.painted;
    if (last?.size !== size) {
      for (const canvas of [this.scene, this.overlay]) {
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
      }
    }
    if (
      !last ||
      last.size !== size ||
      last.doc !== doc ||
      last.view !== view ||
      last.settings !== settings
    ) {
      this.paintScene(ratio);
      this.painted = { doc, view, settings, size };
    }
    this.paintOverlay(ratio);
  }

  private paintScene(ratio: number): void {
    const ctx = this.sceneCtx;
    const { doc, view, viewport, settings } = this.editor;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    const k = view.zoom * ratio;
    ctx.setTransform(k, 0, 0, k, view.offset.x * ratio, view.offset.y * ratio);

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, doc.width, doc.height);
    const { reference } = doc;
    if (reference && !reference.front) this.paintReference(ctx, reference);
    if (settings.grid) this.paintGrid(ctx);

    const topLeft = this.editor.toDoc({ x: 0, y: 0 });
    const bottomRight = this.editor.toDoc({ x: viewport.width, y: viewport.height });
    const visible: Box = {
      minX: topLeft.x,
      minY: topLeft.y,
      maxX: bottomRight.x,
      maxY: bottomRight.y,
    };
    for (const layer of doc.layers) {
      if (!layer.visible) continue;
      for (const s of layer.shapes) {
        const b = shapeBounds(s);
        // Miter joins may reach 10 half-widths away from the outline.
        if (b && boxesOverlap(inflate(b, s.style.strokeWidth * 5), visible)) paintShape(ctx, s, ratio);
      }
    }
    if (reference?.front) this.paintReference(ctx, reference);
  }

  private paintReference(ctx: CanvasRenderingContext2D, r: Reference): void {
    const image = r.visible ? getImage(r.image, this.refresh) : null;
    if (!image) return;
    ctx.globalAlpha = r.opacity;
    ctx.drawImage(image, r.box.minX, r.box.minY, r.box.maxX - r.box.minX, r.box.maxY - r.box.minY);
    ctx.globalAlpha = 1;
  }

  private paintGrid(ctx: CanvasRenderingContext2D): void {
    const { doc, view, settings } = this.editor;
    // Skip lines when they would be too dense to read.
    let step = settings.gridStep;
    while (step * view.zoom < 8) step *= 2;
    ctx.beginPath();
    for (let x = step; x < doc.width; x += step) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, doc.height);
    }
    for (let y = step; y < doc.height; y += step) {
      ctx.moveTo(0, y);
      ctx.lineTo(doc.width, y);
    }
    ctx.strokeStyle = 'rgba(60, 90, 140, 0.16)';
    ctx.lineWidth = 1 / view.zoom;
    ctx.stroke();
  }

  private paintOverlay(ratio: number): void {
    const ctx = this.overlayCtx;
    const { editor, toolbox } = this;
    const { zoom, offset } = editor.view;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);

    ctx.setTransform(zoom * ratio, 0, 0, zoom * ratio, offset.x * ratio, offset.y * ratio);
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 1.25 / zoom;
    for (const s of editor.selected) ctx.stroke(shapePath(s));

    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    if (editor.tool === 'select' && editor.selectionBounds) drawBounds(ctx, editor, editor.selectionBounds);
    toolbox.current.overlay?.(ctx);
  }
}

/** Offscreen surface used to composite translucent shapes. */
let buffer: CanvasRenderingContext2D | null = null;

export function paintShape(ctx: CanvasRenderingContext2D, s: Shape, ratio: number): void {
  const { fill, stroke, opacity } = s.style;
  if (opacity >= 1 || !fill || !stroke) {
    ctx.globalAlpha = opacity;
    paintOpaque(ctx, s);
    ctx.globalAlpha = 1;
    return;
  }
  // Opacity applies to fill and stroke together, as in SVG: drawing them one
  // after the other with globalAlpha would show the fill through the stroke.
  const { width, height } = ctx.canvas;
  buffer ??= document.createElement('canvas').getContext('2d')!;
  if (buffer.canvas.width !== width || buffer.canvas.height !== height) {
    buffer.canvas.width = width;
    buffer.canvas.height = height;
  }
  const m = ctx.getTransform();
  const b = inflate(shapeBounds(s)!, s.style.strokeWidth * 5 + ratio);
  const x = Math.max(0, Math.floor(b.minX * m.a + m.e));
  const y = Math.max(0, Math.floor(b.minY * m.d + m.f));
  const w = Math.min(width, Math.ceil(b.maxX * m.a + m.e)) - x;
  const h = Math.min(height, Math.ceil(b.maxY * m.d + m.f)) - y;
  if (w <= 0 || h <= 0) return;
  buffer.setTransform(1, 0, 0, 1, 0, 0);
  buffer.clearRect(x, y, w, h);
  buffer.setTransform(m);
  paintOpaque(buffer, s);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = opacity;
  ctx.drawImage(buffer.canvas, x, y, w, h, x, y, w, h);
  ctx.restore();
}

/** Path of a shape in the unit frame of its gradient. */
const framedCache = new WeakMap<Shape, Path2D>();

/** Paint in the frame of the gradient, which gives skewed and elliptic gradients for free. */
function fillGradient(ctx: CanvasRenderingContext2D, s: Shape, g: Gradient): void {
  const m = gradientMatrix(g);
  if (Math.abs(determinant(m)) < 1e-9) {
    const last = g.stops[g.stops.length - 1];
    ctx.fillStyle = cssColor(last.color, last.opacity);
    ctx.fill(shapePath(s), s.fillRule);
    return;
  }
  const frame = new DOMMatrix([m.a, m.b, m.c, m.d, m.e, m.f]);
  let path = framedCache.get(s);
  if (!path) {
    path = new Path2D();
    path.addPath(shapePath(s), frame.inverse());
    framedCache.set(s, path);
  }
  const paint =
    g.kind === 'linear' ? ctx.createLinearGradient(0, 0, 1, 0) : ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  for (const { offset, color, opacity } of g.stops) paint.addColorStop(offset, cssColor(color, opacity));
  ctx.save();
  ctx.transform(m.a, m.b, m.c, m.d, m.e, m.f);
  ctx.fillStyle = paint;
  ctx.fill(path, s.fillRule);
  ctx.restore();
}

function paintOpaque(ctx: CanvasRenderingContext2D, s: Shape): void {
  const { fill, stroke, strokeWidth, cap, join } = s.style;
  const path = shapePath(s);
  if (isGradient(fill)) {
    fillGradient(ctx, s, fill);
  } else if (fill) {
    ctx.fillStyle = fill;
    ctx.fill(path, s.fillRule);
  }
  if (stroke && strokeWidth > 0) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = strokeWidth;
    ctx.lineCap = cap;
    ctx.lineJoin = join;
    ctx.stroke(path);
  }
}
