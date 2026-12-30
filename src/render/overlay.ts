import { type Box, type Vec, vec } from '../core/geom';
import type { Snap } from '../core/snap';
import type { Editor } from '../editor';

/*
 * Drawing helpers for the overlay. They take document coordinates and draw in
 * screen space, so handles keep the same size at every zoom level.
 */

export const ACCENT = '#1f6feb';
const GUIDE = '#e5397f';

/** Position of a resize handle on a box: -1, 0 or 1 on each axis. */
export interface Grip {
  readonly x: -1 | 0 | 1;
  readonly y: -1 | 0 | 1;
}

export const GRIPS: readonly Grip[] = [
  { x: -1, y: -1 },
  { x: 1, y: -1 },
  { x: 1, y: 1 },
  { x: -1, y: 1 },
  { x: 0, y: -1 },
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
];

export const gripPoint = (b: Box, g: Grip): Vec =>
  vec(
    ((1 - g.x) * b.minX + (1 + g.x) * b.maxX) / 2,
    ((1 - g.y) * b.minY + (1 + g.y) * b.maxY) / 2,
  );

/** Edge grips are hidden on small selections, where they would cover the shape. */
export const visibleGrips = (editor: Editor, b: Box): Grip[] => {
  const { zoom } = editor.view;
  const wide = (b.maxX - b.minX) * zoom > 60;
  const tall = (b.maxY - b.minY) * zoom > 60;
  return GRIPS.filter((g) => (g.x !== 0 || wide) && (g.y !== 0 || tall));
};

/** Screen position of the rotation handle. */
export const rotationHandle = (editor: Editor, b: Box): Vec => {
  const top = editor.toScreen(gripPoint(b, { x: 0, y: -1 }));
  return vec(top.x, top.y - 30);
};

export function drawKnob(
  ctx: CanvasRenderingContext2D,
  at: Vec,
  shape: 'square' | 'circle',
  size: number,
  active = false,
): void {
  ctx.beginPath();
  if (shape === 'square') ctx.rect(at.x - size, at.y - size, 2 * size, 2 * size);
  else ctx.arc(at.x, at.y, size, 0, 2 * Math.PI);
  ctx.fillStyle = active ? ACCENT : '#ffffff';
  ctx.fill();
  ctx.strokeStyle = ACCENT;
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

export function drawLine(ctx: CanvasRenderingContext2D, a: Vec, b: Vec, color = ACCENT): void {
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.stroke();
}

export function drawBox(ctx: CanvasRenderingContext2D, editor: Editor, b: Box, filled = false): void {
  const p = editor.toScreen(vec(b.minX, b.minY));
  const q = editor.toScreen(vec(b.maxX, b.maxY));
  ctx.beginPath();
  ctx.rect(p.x, p.y, q.x - p.x, q.y - p.y);
  if (filled) {
    ctx.fillStyle = 'rgba(31, 111, 235, 0.1)';
    ctx.fill();
  }
  ctx.strokeStyle = ACCENT;
  ctx.lineWidth = 1;
  ctx.stroke();
}

export function drawBounds(ctx: CanvasRenderingContext2D, editor: Editor, b: Box): void {
  drawBox(ctx, editor, b);
  const handle = rotationHandle(editor, b);
  drawLine(ctx, editor.toScreen(gripPoint(b, { x: 0, y: -1 })), handle);
  drawKnob(ctx, handle, 'circle', 5.5);
  for (const g of visibleGrips(editor, b)) {
    drawKnob(ctx, editor.toScreen(gripPoint(b, g)), 'square', 4.5);
  }
}

export function drawGuides(ctx: CanvasRenderingContext2D, editor: Editor, snap: Snap): void {
  const { width, height } = editor.viewport;
  const { x, y } = snap.guides;
  if (x !== null) {
    const sx = editor.toScreen(vec(x, 0)).x;
    drawLine(ctx, vec(sx, 0), vec(sx, height), GUIDE);
  }
  if (y !== null) {
    const sy = editor.toScreen(vec(0, y)).y;
    drawLine(ctx, vec(0, sy), vec(width, sy), GUIDE);
  }
}

/** Small readout (size, angle) centred below a document point. */
export function drawLabel(ctx: CanvasRenderingContext2D, editor: Editor, below: Vec, text: string): void {
  const p = editor.toScreen(below);
  ctx.font = '500 12px system-ui, sans-serif';
  const w = ctx.measureText(text).width + 14;
  ctx.beginPath();
  ctx.roundRect(p.x - w / 2, p.y + 14, w, 22, 5);
  ctx.fillStyle = ACCENT;
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, p.x, p.y + 25.5);
}

export const formatSize = (b: Box): string => {
  const f = (n: number) => String(Math.round(n * 10) / 10);
  return `${f(b.maxX - b.minX)} × ${f(b.maxY - b.minY)}`;
};
