import { type Shape, type Style, newId } from './core/document';
import { type Matrix, compose, determinant, translation, vec } from './core/geom';
import { parsePathData } from './core/ops';
import { type Gradient, type Stop, squareSide, toHex, transformGradient } from './core/paint';
import { transformPath } from './core/path';

/*
 * SVG import. The browser does the hard part: the file is attached to an isolated
 * shadow tree, which resolves style sheets, inheritance, units and transforms.
 */

export interface ImportedSvg {
  readonly width: number;
  readonly height: number;
  readonly shapes: Shape[];
  /** Number of elements that could not be converted, such as texts and pictures. */
  readonly skipped: number;
}

const GEOMETRY = 'path, rect, circle, ellipse, line, polyline, polygon';
const UNSUPPORTED = 'text, image';
/** Elements that are never drawn directly. */
const DEFINITIONS = 'defs, clipPath, mask, marker, pattern, symbol';

/** Remove whatever could run code or reach the network. */
function sanitize(root: Element): void {
  for (const e of root.querySelectorAll('script, foreignObject, animate, animateTransform, animateMotion, set, a[href^="javascript"]')) {
    e.remove();
  }
  for (const e of root.querySelectorAll('image, feImage')) {
    e.removeAttribute('href');
    e.removeAttributeNS('http://www.w3.org/1999/xlink', 'href');
  }
  for (const e of root.querySelectorAll('style')) {
    e.textContent = (e.textContent ?? '').replace(/@import[^;]*;?/gi, '').replace(/url\(\s*['"]?(?!['"]?#)[^)]*\)/gi, 'none');
  }
  for (const e of [root, ...root.querySelectorAll('*')]) {
    for (const { name, value } of [...e.attributes]) {
      if (/^on/i.test(name)) e.removeAttribute(name);
      else if (/href$/i.test(name) && !value.trim().startsWith('#')) e.removeAttribute(name);
      else if (/url\(\s*['"]?(?!#)/i.test(value)) e.removeAttribute(name);
    }
  }
}

const hrefOf = (e: Element): string | null =>
  e.getAttribute('href') ?? e.getAttributeNS('http://www.w3.org/1999/xlink', 'href');

/** Replace <use> elements by copies of what they point to. */
function expandUses(root: Element, depth = 0): void {
  if (depth > 5) return;
  const uses = [...root.querySelectorAll('use')];
  if (uses.length === 0 || uses.length > 5000) return;
  for (const use of uses) {
    const id = hrefOf(use)?.slice(1);
    const target = id ? root.querySelector(`#${CSS.escape(id)}`) : null;
    if (!target || target.contains(use)) {
      use.remove();
      continue;
    }
    const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    for (const { name, value } of [...use.attributes]) {
      if (!/^(x|y|width|height|id|href|xlink:href|transform)$/.test(name)) group.setAttribute(name, value);
    }
    const [x, y] = ['x', 'y'].map((k) => parseFloat(use.getAttribute(k) ?? '0') || 0);
    group.setAttribute('transform', `${use.getAttribute('transform') ?? ''} translate(${x} ${y})`);
    if (target.localName === 'symbol') for (const c of target.children) group.append(c.cloneNode(true));
    else group.append(target.cloneNode(true));
    for (const e of group.querySelectorAll('[id]')) e.removeAttribute('id');
    use.replaceWith(group);
  }
  expandUses(root, depth + 1);
}

const probe = (): CanvasRenderingContext2D => {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  return canvas.getContext('2d', { willReadFrequently: true })!;
};

/** Any CSS colour to #rrggbb and alpha, as the browser paints it. */
function colorReader(): (css: string) => { color: string; alpha: number } {
  const ctx = probe();
  return (css) => {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = '#000000';
    ctx.fillStyle = css;
    const alpha = Number(/^rgba\(.*,\s*([\d.]+)\)$/.exec(String(ctx.fillStyle))?.[1] ?? 1);
    if (/^#[0-9a-f]{6}$/.test(String(ctx.fillStyle))) return { color: String(ctx.fillStyle), alpha: 1 };
    if (alpha === 0) return { color: '#000000', alpha: 0 };
    const rgb = String(ctx.fillStyle).match(/[\d.]+/g)!.slice(0, 3).map(Number);
    return { color: toHex(rgb), alpha };
  };
}

function pathDataOf(e: SVGGeometryElement): string {
  const n = (k: string) =>
    ((e as unknown as Record<string, SVGAnimatedLength>)[k]?.baseVal.value ?? 0);
  switch (e.localName) {
    case 'rect': {
      const [x, y, w, h] = ['x', 'y', 'width', 'height'].map(n);
      if (w <= 0 || h <= 0) return '';
      let rx = n('rx');
      let ry = n('ry');
      if (!e.hasAttribute('rx')) rx = ry;
      if (!e.hasAttribute('ry')) ry = rx;
      rx = Math.min(rx, w / 2);
      ry = Math.min(ry, h / 2);
      if (rx <= 0 || ry <= 0) return `M${x} ${y}h${w}v${h}h${-w}z`;
      const arc = (dx: number, dy: number) => `a${rx} ${ry} 0 0 1 ${dx} ${dy}`;
      return `M${x + rx} ${y}h${w - 2 * rx}${arc(rx, ry)}v${h - 2 * ry}${arc(-rx, ry)}h${2 * rx - w}${arc(-rx, -ry)}v${2 * ry - h}${arc(rx, -ry)}z`;
    }
    case 'circle':
    case 'ellipse': {
      const rx = n(e.localName === 'circle' ? 'r' : 'rx');
      const ry = n(e.localName === 'circle' ? 'r' : 'ry');
      if (rx <= 0 || ry <= 0) return '';
      return `M${n('cx') - rx} ${n('cy')}a${rx} ${ry} 0 1 1 ${2 * rx} 0a${rx} ${ry} 0 1 1 ${-2 * rx} 0z`;
    }
    case 'line':
      return `M${n('x1')} ${n('y1')}L${n('x2')} ${n('y2')}`;
    case 'polyline':
    case 'polygon': {
      const points = e.getAttribute('points')?.match(/[-+.\d]+(?:e[-+]?\d+)?/gi) ?? [];
      return points.length < 4 ? '' : `M${points.join(' ')}${e.localName === 'polygon' ? 'z' : ''}`;
    }
    default:
      return e.getAttribute('d') ?? '';
  }
}

export function importSvg(source: string): ImportedSvg {
  const parsed = new DOMParser().parseFromString(source, 'image/svg+xml');
  const root = parsed.documentElement;
  if (root.localName !== 'svg' || parsed.querySelector('parsererror')) throw new Error('This SVG file cannot be read');
  sanitize(root);

  const host = document.createElement('div');
  // Attached and laid out, but out of sight.
  host.style.cssText = 'position:fixed;left:-99999px;top:0;opacity:0;pointer-events:none';
  document.body.append(host);
  try {
    const svg = document.importNode(root, true) as unknown as SVGSVGElement;
    host.attachShadow({ mode: 'closed' }).append(svg);
    expandUses(svg);
    return convert(svg);
  } finally {
    host.remove();
  }
}

function convert(svg: SVGSVGElement): ImportedSvg {
  // Work in user units, and apply the viewBox by hand rather than depend on layout.
  const length = (name: 'width' | 'height') => {
    const text = svg.getAttribute(name);
    return text && !text.trim().endsWith('%') ? svg[name].baseVal.value : 0;
  };
  const view = svg.getAttribute('viewBox') ? svg.viewBox.baseVal : null;
  const box = view && view.width > 0 && view.height > 0 ? { x: view.x, y: view.y, w: view.width, h: view.height } : null;
  const width = length('width') || (length('height') && box ? (length('height') * box.w) / box.h : box?.w) || 300;
  const height = length('height') || (box ? (width * box.h) / box.w : 0) || 150;
  svg.removeAttribute('viewBox');
  svg.removeAttribute('style');
  svg.setAttribute('width', String(box?.w ?? width));
  svg.setAttribute('height', String(box?.h ?? height));
  const scale = box ? Math.min(width / box.w, height / box.h) : 1;
  const place: Matrix = box
    ? { a: scale, b: 0, c: 0, d: scale, e: (width - box.w * scale) / 2 - box.x * scale, f: (height - box.h * scale) / 2 - box.y * scale }
    : translation(vec(0, 0));

  const readColor = colorReader();
  const shapes: Shape[] = [];
  let skipped = 0;

  for (const e of svg.querySelectorAll<SVGGeometryElement>(`${GEOMETRY}, ${UNSUPPORTED}`)) {
    if (e.closest(DEFINITIONS)) continue;
    const css = getComputedStyle(e);
    const ctm = e.getCTM();
    if (css.visibility !== 'visible' || !ctm || !isDisplayed(e, svg)) continue;
    if (e.matches(UNSUPPORTED)) {
      skipped++;
      continue;
    }
    const matrix = compose(place, ctm);
    const subpaths = transformPath(parsePathData(pathDataOf(e)), matrix);
    if (subpaths.length === 0) continue;

    let opacity = 1;
    for (let p: Element | null = e; p && p !== svg.parentNode; p = p.parentElement) {
      opacity *= Number(getComputedStyle(p).opacity);
    }
    const paint = (value: string): { paint: string | Gradient; alpha: number } | null => {
      if (value === 'none') return null;
      const id = /^url\(["']?#([^"')]+)["']?\)/.exec(value)?.[1];
      if (id) {
        const gradient = readGradient(svg, id, e, readColor);
        return gradient && { paint: transformGradient(gradient, matrix), alpha: 1 };
      }
      const { color, alpha } = readColor(value);
      return alpha > 0 ? { paint: color, alpha } : null;
    };
    const fill = paint(css.fill);
    const stroke = paint(css.stroke);
    const strokeWidth = parseFloat(css.strokeWidth) * Math.sqrt(Math.abs(determinant(matrix)));
    const strokes = stroke !== null && strokeWidth > 0;
    if (!fill && !strokes) continue;
    // There is one opacity per shape: use the fill's, or the stroke's when it is alone.
    opacity *= fill ? fill.alpha * Number(css.fillOpacity) : stroke!.alpha * Number(css.strokeOpacity);
    const pick = <T extends string>(value: string, allowed: readonly T[]): T =>
      allowed.includes(value as T) ? (value as T) : allowed[0];
    const style: Style = {
      fill: fill?.paint ?? null,
      stroke: strokes ? (typeof stroke.paint === 'string' ? stroke.paint : stroke.paint.stops[0].color) : null,
      strokeWidth: strokes ? strokeWidth : 1,
      opacity: Math.min(1, Math.max(0, opacity)),
      cap: pick(css.strokeLinecap, ['butt', 'round', 'square']),
      join: pick(css.strokeLinejoin, ['miter', 'round', 'bevel']),
    };
    shapes.push({
      id: newId(),
      group: null,
      subpaths,
      fillRule: css.fillRule === 'evenodd' ? 'evenodd' : 'nonzero',
      style,
    });
  }
  return { width, height, shapes, skipped };
}

function isDisplayed(e: Element, root: Element): boolean {
  for (let p: Element | null = e; p && p !== root; p = p.parentElement) {
    if (getComputedStyle(p).display === 'none') return false;
  }
  return true;
}

/** Gradient in the coordinates of the element that uses it. */
function readGradient(
  svg: SVGSVGElement,
  id: string,
  user: SVGGeometryElement,
  readColor: ReturnType<typeof colorReader>,
): Gradient | null {
  // Attributes and stops may come from a chain of other gradients.
  const chain: Element[] = [];
  let next: Element | null = svg.querySelector(`#${CSS.escape(id)}`);
  while (next && /^(linear|radial)Gradient$/.test(next.localName) && !chain.includes(next)) {
    chain.push(next);
    const href = hrefOf(next);
    next = href?.startsWith('#') ? svg.querySelector(`#${CSS.escape(href.slice(1))}`) : null;
  }
  if (chain.length === 0) return null;
  const attribute = (name: string) => chain.find((c) => c.hasAttribute(name))?.getAttribute(name) ?? null;
  const boxUnits = attribute('gradientUnits') !== 'userSpaceOnUse';
  const size = { w: Number(svg.getAttribute('width')), h: Number(svg.getAttribute('height')) };
  const read = (name: string, fallback: string, full: number) => {
    const text = attribute(name) ?? fallback;
    return text.trim().endsWith('%') ? (parseFloat(text) / 100) * (boxUnits ? 1 : full) : parseFloat(text) || 0;
  };

  const stops: Stop[] = [];
  const source = chain.find((c) => c.querySelector('stop'));
  for (const s of source?.querySelectorAll('stop') ?? []) {
    const css = getComputedStyle(s);
    const { color, alpha } = readColor(css.stopColor);
    const text = s.getAttribute('offset') ?? '0';
    const offset = text.trim().endsWith('%') ? parseFloat(text) / 100 : parseFloat(text) || 0;
    stops.push({
      color,
      opacity: alpha * Number(css.stopOpacity),
      offset: Math.min(1, Math.max(offset, stops.at(-1)?.offset ?? 0)),
    });
  }
  if (stops.length === 0) return null;
  if (stops.length === 1) stops.push({ ...stops[0], offset: 1 });

  const kind = chain[0].localName === 'linearGradient' ? 'linear' : 'radial';
  let frame: Pick<Gradient, 'from' | 'to' | 'side'>;
  if (kind === 'linear') {
    const from = vec(read('x1', '0%', size.w), read('y1', '0%', size.h));
    const to = vec(read('x2', '100%', size.w), read('y2', '0%', size.h));
    frame = { from, to, side: squareSide(from, to) };
  } else {
    const c = vec(read('cx', '50%', size.w), read('cy', '50%', size.h));
    const r = read('r', '50%', Math.hypot(size.w, size.h) / Math.SQRT2);
    frame = { from: c, to: vec(c.x + r, c.y), side: vec(c.x, c.y + r) };
  }

  let matrix: Matrix = translation(vec(0, 0));
  const own = (chain.find((c) => c.hasAttribute('gradientTransform')) as SVGGradientElement | undefined)
    ?.gradientTransform.baseVal.consolidate()?.matrix;
  if (own) matrix = own;
  if (boxUnits) {
    const b = user.getBBox();
    matrix = compose({ a: b.width, b: 0, c: 0, d: b.height, e: b.x, f: b.y }, matrix);
  }
  return transformGradient({ kind, stops, ...frame }, matrix);
}
