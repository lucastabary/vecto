import type { Doc, Shape } from './document';
import { toPathData } from './path';

const escape = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function shapeToSvg(s: Shape): string {
  const { fill, stroke, strokeWidth, opacity, cap, join } = s.style;
  const attributes: Record<string, string | number> = { d: toPathData(s.subpaths), fill: fill ?? 'none' };
  if (fill && s.fillRule === 'evenodd') attributes['fill-rule'] = 'evenodd';
  if (stroke) {
    attributes.stroke = stroke;
    attributes['stroke-width'] = strokeWidth;
    if (cap !== 'butt') attributes['stroke-linecap'] = cap;
    if (join === 'miter') attributes['stroke-miterlimit'] = 10; // canvas default; SVG's is 4
    else attributes['stroke-linejoin'] = join;
  }
  if (opacity < 1) attributes.opacity = opacity;
  const text = Object.entries(attributes).map(([k, v]) => `${k}="${escape(String(v))}"`);
  return `<path ${text.join(' ')}/>`;
}

/** Standalone SVG file. Hidden layers are left out. */
export function toSvg(doc: Doc): string {
  const layers = doc.layers
    .filter((l) => l.visible && l.shapes.length > 0)
    .map((l) => {
      const shapes = l.shapes.map((s) => `    ${shapeToSvg(s)}`).join('\n');
      return `  <g data-name="${escape(l.name)}">\n${shapes}\n  </g>`;
    });
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${doc.width}" height="${doc.height}" viewBox="0 0 ${doc.width} ${doc.height}">`,
    `  <title>${escape(doc.name)}</title>`,
    ...layers,
    '</svg>',
    '',
  ].join('\n');
}
