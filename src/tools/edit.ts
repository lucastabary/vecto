import { addShapes, newShape, pickShape } from '../core/document';
import { type Box, type Vec, add, boxContains, constrainAngle, dist, sub, translation } from '../core/geom';
import { type Gradient, isGradient, squareSide } from '../core/paint';
import type { Text } from '../core/text';
import type { Editor } from '../editor';
import { DEFAULT_FONT } from '../fonts';
import { type Grip, drawBox, drawKnob, drawLine, gripPoint } from '../render/overlay';
import { type Tool, type ToolEvent, isDrag, isNear, reach } from './tool';

/** Straight cut across shapes. */
export class KnifeTool implements Tool {
  private from: Vec | null = null;
  private to: Vec | null = null;

  constructor(private readonly editor: Editor) {}

  down(e: ToolEvent): void {
    this.from = e.p;
  }

  move(e: ToolEvent): void {
    if (!this.from) return;
    this.to = e.shift ? constrainAngle(this.from, e.p) : e.p;
    this.editor.changed();
  }

  up(e: ToolEvent): void {
    const { from, to } = this;
    this.cancel();
    if (from && to && isDrag(this.editor, from, e)) void this.editor.slice(from, to);
  }

  cancel(): void {
    this.from = this.to = null;
    this.editor.changed();
  }

  overlay(ctx: CanvasRenderingContext2D): void {
    if (this.from && this.to) {
      drawLine(ctx, this.editor.toScreen(this.from), this.editor.toScreen(this.to), '#e5397f');
    }
  }
}

type Handle = 'from' | 'to' | 'side';

/** Place the gradient of the selected shape: drag a new axis, or one of its handles. */
export class GradientTool implements Tool {
  private drag: { from: Vec; handle: Handle | null } | null = null;

  constructor(private readonly editor: Editor) {}

  /** Gradient shown on the canvas: the one of the topmost selected shape. */
  private get gradient(): Gradient | null {
    const fill = this.editor.selected.at(-1)?.style.fill;
    return isGradient(fill) ? fill : null;
  }

  down(e: ToolEvent): void {
    const { editor, gradient } = this;
    const handle = gradient
      ? (['side', 'to', 'from'] as const).find(
          (h) => (h !== 'side' || gradient.kind === 'radial') && isNear(editor, gradient[h], e.p, e.touch),
        )
      : undefined;
    if (!handle) {
      const hit = pickShape(editor.doc, e.p, reach(editor, e.touch));
      if (hit && !editor.selection.has(hit.id)) editor.select([hit.id]);
      if (editor.selection.size === 0) return;
    }
    this.drag = { from: e.p, handle: handle ?? null };
  }

  move(e: ToolEvent): void {
    const { editor, drag } = this;
    if (!drag || (!editor.previewing && !isDrag(editor, drag.from, e))) return;
    if (!this.gradient) editor.setGradientKind('linear', true);
    const { handle } = drag;
    editor.updateGradient((g) => {
      if (handle === 'side') return { ...g, side: e.p };
      const from = handle === 'from' ? e.p : handle === 'to' ? g.from : drag.from;
      let to = handle === 'from' ? g.to : e.p;
      if (e.shift && handle !== 'from') to = constrainAngle(from, to);
      return { ...g, from, to, side: squareSide(from, to) };
    }, true);
  }

  up(): void {
    if (this.editor.previewing) this.editor.commit();
    this.drag = null;
  }

  cancel(): void {
    this.drag = null;
    this.editor.cancelPreview();
  }

  overlay(ctx: CanvasRenderingContext2D): void {
    const { editor, gradient } = this;
    if (!gradient) return;
    const [from, to, side] = [gradient.from, gradient.to, gradient.side].map((p) => editor.toScreen(p));
    drawLine(ctx, from, to);
    if (gradient.kind === 'radial') {
      drawLine(ctx, from, side);
      drawKnob(ctx, side, 'circle', 5);
    }
    drawKnob(ctx, from, 'square', 5.5);
    drawKnob(ctx, to, 'circle', 6.5);
  }
}

/** Tap to start a text, or on an existing one to edit it. */
export class TextTool implements Tool {
  constructor(private readonly editor: Editor) {}

  down(): void {}
  move(): void {}

  up(e: ToolEvent): void {
    const { editor } = this;
    const hit = pickShape(editor.doc, e.p, reach(editor, e.touch));
    if (hit?.text) {
      editor.select([hit.id]);
      editor.editText(hit.id);
      return;
    }
    const layer = editor.requireDrawingLayer();
    if (!layer) return;
    const text: Text = {
      content: '',
      font: DEFAULT_FONT,
      size: 48,
      align: 'left',
      lineHeight: 1.2,
      spacing: 0,
      matrix: translation(e.p),
      ...this.last,
    };
    const { style } = editor;
    const fill = style.fill ?? style.stroke ?? '#1b1d22';
    const shape = { ...newShape([], { ...style, fill, stroke: null }), text };
    // Stays a preview until the editor closes: an empty text leaves no trace.
    editor.preview(addShapes(editor.doc, layer.id, [shape]));
    editor.select([shape.id]);
    editor.editText(shape.id);
  }

  /** Typography of the text edited last, for the next one. */
  private get last(): Partial<Text> {
    const text = this.editor.lastText;
    return text ? { font: text.font, size: text.size, lineHeight: text.lineHeight, spacing: text.spacing } : {};
  }

  cancel(): void {}
}

/** Pick a colour from the canvas, reference picture included. Alt copies the whole style of a shape. */
export class EyedropperTool implements Tool {
  private sample: { p: Vec; color: string | null } | null = null;

  constructor(private readonly editor: Editor) {}

  down(e: ToolEvent): void {
    this.move(e);
  }

  move(e: ToolEvent): void {
    this.sample = { p: e.p, color: this.editor.colorAt(this.editor.toScreen(e.p)) };
    this.editor.changed();
  }

  up(e: ToolEvent): void {
    const { editor, sample } = this;
    this.sample = null;
    if (e.alt) {
      const hit = pickShape(editor.doc, e.p, reach(editor, e.touch));
      if (hit) {
        const { fill, ...style } = hit.style;
        // A gradient keeps its place on the shape it comes from.
        editor.setStyle(isGradient(fill) ? style : { ...style, fill }, isGradient(fill));
        if (isGradient(fill)) {
          editor.setGradientKind(fill.kind, true);
          editor.updateGradient((g) => ({ ...g, stops: fill.stops }));
        }
      }
    } else if (sample?.color) {
      editor.setPaint(editor.settings.paintTarget, sample.color);
    }
    editor.backToPreviousTool();
  }

  cancel(): void {
    this.sample = null;
    this.editor.changed();
  }

  overlay(ctx: CanvasRenderingContext2D): void {
    if (!this.sample) return;
    // Above the contact point, where the hand does not hide it.
    const p = this.editor.toScreen(this.sample.p);
    ctx.beginPath();
    ctx.arc(p.x, p.y - 56, 26, 0, 2 * Math.PI);
    ctx.fillStyle = this.sample.color ?? '#2b2d31';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#1b1d22';
    ctx.stroke();
  }
}

const CORNERS: Grip[] = [
  { x: -1, y: -1 },
  { x: 1, y: -1 },
  { x: 1, y: 1 },
  { x: -1, y: 1 },
];

/** Move and resize the reference picture, keeping its proportions. */
export class ReferenceTool implements Tool {
  private drag: { from: Vec; box: Box; grip: Grip | null } | null = null;

  constructor(private readonly editor: Editor) {}

  down(e: ToolEvent): void {
    const box = this.editor.doc.reference?.box;
    if (!box) return;
    const grip = CORNERS.find((g) => isNear(this.editor, gripPoint(box, g), e.p, e.touch)) ?? null;
    if (grip || boxContains(box, e.p)) this.drag = { from: e.p, box, grip };
  }

  move(e: ToolEvent): void {
    if (!this.drag) return;
    const { from, box, grip } = this.drag;
    const d = sub(e.p, from);
    if (!grip) {
      const [a, b] = [add({ x: box.minX, y: box.minY }, d), add({ x: box.maxX, y: box.maxY }, d)];
      this.editor.updateReference({ box: { minX: a.x, minY: a.y, maxX: b.x, maxY: b.y } }, true);
      return;
    }
    const origin = gripPoint(box, { x: -grip.x, y: -grip.y } as Grip);
    const scale = Math.max(0.02, dist(origin, add(gripPoint(box, grip), d)) / dist(origin, gripPoint(box, grip)));
    const at = (x: number, y: number) => ({ x: origin.x + (x - origin.x) * scale, y: origin.y + (y - origin.y) * scale });
    const [a, b] = [at(box.minX, box.minY), at(box.maxX, box.maxY)];
    this.editor.updateReference({ box: { minX: a.x, minY: a.y, maxX: b.x, maxY: b.y } }, true);
  }

  up(): void {
    this.drag = null;
    if (this.editor.previewing) this.editor.commit();
  }

  cancel(): void {
    this.drag = null;
    this.editor.cancelPreview();
  }

  overlay(ctx: CanvasRenderingContext2D): void {
    const box = this.editor.doc.reference?.box;
    if (!box) return;
    drawBox(ctx, this.editor, box);
    for (const g of CORNERS) drawKnob(ctx, this.editor.toScreen(gripPoint(box, g)), 'square', 5.5);
  }
}
