import { type Box, type Matrix, type Vec, apply, boxCenter, vec } from './geom';

export interface Stop {
  /** Position along the gradient, from 0 to 1. */
  readonly offset: number;
  readonly color: string;
  readonly opacity: number;
}

/**
 * Gradient placed in document coordinates by three points. They define an affine
 * frame: `from` is the origin, `to` the end of the first axis, `side` the end of
 * the second one. A linear gradient runs along the first axis, a radial one fills
 * the unit circle. Moving the three points is thus enough to follow any affine
 * transform of the shape, skews included.
 */
export interface Gradient {
  readonly kind: 'linear' | 'radial';
  /** Sorted by offset, at least two. */
  readonly stops: readonly Stop[];
  readonly from: Vec;
  readonly to: Vec;
  readonly side: Vec;
}

/** Solid colour (#rrggbb) or gradient. */
export type Paint = string | Gradient;

export const isGradient = (p: Paint | null | undefined): p is Gradient => typeof p === 'object' && p !== null;

/** Map from the unit frame of the gradient to the document. */
export const gradientMatrix = ({ from, to, side }: Gradient): Matrix => ({
  a: to.x - from.x,
  b: to.y - from.y,
  c: side.x - from.x,
  d: side.y - from.y,
  e: from.x,
  f: from.y,
});

export const transformGradient = (g: Gradient, m: Matrix): Gradient => ({
  ...g,
  from: apply(m, g.from),
  to: apply(m, g.to),
  side: apply(m, g.side),
});

/** Second axis perpendicular to the first one, with the same length. */
export const squareSide = (from: Vec, to: Vec): Vec => vec(from.x - (to.y - from.y), from.y + (to.x - from.x));

/** Default placement: left to right for linear, from the centre to the edges for radial. */
export function fitGradient(g: Gradient, b: Box): Gradient {
  const c = boxCenter(b);
  // A flat shape still needs a frame that can be inverted.
  const w = Math.max(b.maxX - b.minX, 1e-3);
  const h = Math.max(b.maxY - b.minY, 1e-3);
  return g.kind === 'linear'
    ? { ...g, from: vec(c.x - w / 2, c.y), to: vec(c.x + w / 2, c.y), side: vec(c.x - w / 2, c.y + w) }
    : { ...g, from: c, to: vec(c.x + w / 2, c.y), side: vec(c.x, c.y + h / 2) };
}

/** Representative colour, for tools that can only use a solid one. */
export const solidOf = (p: Paint | null): string | null => (isGradient(p) ? p.stops[0].color : p);

const channels = (hex: string): number[] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

export const toHex = (rgb: readonly number[]): string =>
  `#${rgb.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`;

export const toRgb = (hex: string): number[] => channels(hex).map((v) => v / 255);

export const cssColor = (hex: string, opacity: number): string =>
  opacity >= 1 ? hex : `rgba(${channels(hex).join(', ')}, ${opacity})`;

/** Colour of the gradient at an offset, used when adding a stop. */
export function sampleStops(stops: readonly Stop[], offset: number): Stop {
  const after = stops.findIndex((s) => s.offset >= offset);
  if (after === 0) return { ...stops[0], offset };
  if (after === -1) return { ...stops[stops.length - 1], offset };
  const [a, b] = [stops[after - 1], stops[after]];
  const t = (offset - a.offset) / (b.offset - a.offset || 1);
  const [ca, cb] = [channels(a.color), channels(b.color)];
  return {
    offset,
    color: toHex(ca.map((v, i) => v + (cb[i] - v) * t)),
    opacity: a.opacity + (b.opacity - a.opacity) * t,
  };
}
