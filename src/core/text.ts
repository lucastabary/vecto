import { type Matrix, type Vec, vec } from './geom';
import type { Anchor, SubPath } from './path';

/**
 * Recipe of a text shape. The shape also stores the resulting outlines, so that
 * drawing, combining and exporting text never require the font: it is only
 * loaded to edit the text.
 */
export interface Text {
  readonly content: string;
  /** Font id, see `fonts.ts`. */
  readonly font: string;
  readonly size: number;
  readonly align: 'left' | 'center' | 'right';
  /** Baseline distance, relative to the size. */
  readonly lineHeight: number;
  /** Extra space between letters, relative to the size. */
  readonly spacing: number;
  /** From text coordinates (first baseline starting at the origin) to the document. */
  readonly matrix: Matrix;
}

/** The part of an opentype.js font used here. */
export interface Font {
  getPath(text: string, x: number, y: number, size: number, options?: object): { commands: Command[] };
  getAdvanceWidth(text: string, size: number, options?: object): number;
}

export type Command =
  | { type: 'M'; x: number; y: number }
  | { type: 'L'; x: number; y: number }
  | { type: 'Q'; x1: number; y1: number; x: number; y: number }
  | { type: 'C'; x1: number; y1: number; x2: number; y2: number; x: number; y: number }
  | { type: 'Z' };

const same = (a: Vec, b: Vec): boolean => Math.hypot(a.x - b.x, a.y - b.y) < 1e-6;

export function commandsToPath(commands: readonly Command[]): SubPath[] {
  const out: SubPath[] = [];
  let anchors: Anchor[] = [];
  const flush = () => {
    const last = anchors.at(-1);
    // Fonts often come back to the start before closing.
    if (last && anchors.length > 1 && same(last.p, anchors[0].p)) {
      anchors.pop();
      anchors[0] = { ...anchors[0], in: last.in };
    }
    if (anchors.length > 1) out.push({ anchors, closed: true });
    anchors = [];
  };
  const curve = (a: Vec, b: Vec, p: Vec) => {
    const last = anchors.length - 1;
    anchors[last] = { ...anchors[last], out: a };
    anchors.push({ p, in: b, out: null, smooth: false });
  };
  for (const c of commands) {
    if (c.type === 'Z') {
      flush();
      continue;
    }
    const p = vec(c.x, c.y);
    if (c.type === 'M') {
      flush();
      anchors.push({ p, in: null, out: null, smooth: false });
    } else if (c.type === 'L') {
      if (!same(anchors[anchors.length - 1].p, p)) anchors.push({ p, in: null, out: null, smooth: false });
    } else if (c.type === 'C') {
      curve(vec(c.x1, c.y1), vec(c.x2, c.y2), p);
    } else {
      // Degree elevation: a quadratic is exactly a cubic.
      const { p: a } = anchors[anchors.length - 1];
      const toward = (q: Vec) => vec(q.x + (2 / 3) * (c.x1 - q.x), q.y + (2 / 3) * (c.y1 - q.y));
      curve(toward(a), toward(p), p);
    }
  }
  flush();
  return out;
}

/** Outlines in text coordinates; the caller applies `text.matrix`. */
export function layoutText(font: Font, text: Text): SubPath[] {
  const { size, align, lineHeight, spacing } = text;
  const options = { kerning: true, letterSpacing: spacing };
  return text.content.split('\n').flatMap((line, i) => {
    if (line.trim() === '') return [];
    const width = font.getAdvanceWidth(line, size, options) - spacing * size;
    const x = align === 'left' ? 0 : align === 'center' ? -width / 2 : -width;
    return commandsToPath(font.getPath(line, x, i * lineHeight * size, size, options).commands);
  });
}
