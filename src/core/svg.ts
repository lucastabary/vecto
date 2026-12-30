import { type Doc, type Shape, outlineOf } from './document';
import { type Gradient, gradientMatrix, isGradient } from './paint';
import { toPathData } from './path';

const escape = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

type Attributes = Record<string, string | number>;
const tag = (name: string, attributes: Attributes, end = '/>'): string =>
  `<${name}${Object.entries(attributes).map(([k, v]) => ` ${k}="${escape(String(v))}"`).join('')}${end}`;

const round = (n: number): number => Math.round(n * 1e4) / 1e4;

/** The unit frame of the gradient is placed by its transform, exactly as on canvas. */
function gradientToSvg(g: Gradient, id: string): string {
  const m = gradientMatrix(g);
  const attributes: Attributes = {
    id,
    gradientUnits: 'userSpaceOnUse',
    ...(g.kind === 'linear' ? { x1: 0, y1: 0, x2: 1, y2: 0 } : { cx: 0, cy: 0, r: 1 }),
    gradientTransform: `matrix(${[m.a, m.b, m.c, m.d, m.e, m.f].map(round).join(' ')})`,
  };
  const stops = g.stops.map((s) =>
    tag('stop', {
      offset: round(s.offset),
      'stop-color': s.color,
      ...(s.opacity < 1 && { 'stop-opacity': round(s.opacity) }),
    }),
  );
  return `${tag(`${g.kind}Gradient`, attributes, '>')}${stops.join('')}</${g.kind}Gradient>`;
}

function shapeToSvg(s: Shape, fill: string): string {
  const { stroke, strokeWidth, opacity, cap, join } = s.style;
  const attributes: Attributes = { d: toPathData(outlineOf(s)), fill };
  if (s.style.fill && s.fillRule === 'evenodd') attributes['fill-rule'] = 'evenodd';
  if (stroke) {
    attributes.stroke = stroke;
    attributes['stroke-width'] = strokeWidth;
    if (cap !== 'butt') attributes['stroke-linecap'] = cap;
    if (join === 'miter') attributes['stroke-miterlimit'] = 10; // canvas default; SVG's is 4
    else attributes['stroke-linejoin'] = join;
  }
  if (opacity < 1) attributes.opacity = opacity;
  if (s.text) attributes['aria-label'] = s.text.content;
  return tag('path', attributes);
}

/** Standalone SVG file. Hidden layers are left out, and texts are exported as outlines. */
export function toSvg(doc: Doc): string {
  const gradients: string[] = [];
  const fillOf = ({ style: { fill } }: Shape): string => {
    if (!isGradient(fill)) return fill ?? 'none';
    const id = `gradient-${gradients.length + 1}`;
    gradients.push(gradientToSvg(fill, id));
    return `url(#${id})`;
  };
  const layers = doc.layers
    .filter((l) => l.visible && l.shapes.length > 0)
    .map((l) => {
      const shapes = l.shapes.map((s) => `    ${shapeToSvg(s, fillOf(s))}`).join('\n');
      return `  <g data-name="${escape(l.name)}">\n${shapes}\n  </g>`;
    });
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${doc.width}" height="${doc.height}" viewBox="0 0 ${doc.width} ${doc.height}">`,
    `  <title>${escape(doc.name)}</title>`,
    ...(gradients.length > 0 ? [`  <defs>\n${gradients.map((g) => `    ${g}`).join('\n')}\n  </defs>`] : []),
    ...layers,
    '</svg>',
    '',
  ].join('\n');
}
