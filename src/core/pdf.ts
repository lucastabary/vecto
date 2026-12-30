import { type Doc, type Shape, outlineOf, shapeBounds } from './document';
import { inflate } from './geom';
import { type Gradient, gradientMatrix, isGradient, toRgb } from './paint';
import { type SubPath, segmentCount } from './path';

/*
 * Minimal vector PDF writer. It covers just what the document model needs: paths,
 * solid colours, axial and radial shadings, and transparency.
 */

const num = (n: number): string => String(Math.round(n * 1e4) / 1e4 || 0);
const nums = (...values: number[]): string => values.map(num).join(' ');

function pathOperators(subpaths: readonly SubPath[]): string {
  const out: string[] = [];
  for (const s of subpaths) {
    if (s.anchors.length === 0) continue;
    out.push(`${nums(s.anchors[0].p.x, s.anchors[0].p.y)} m`);
    for (let i = 0; i < segmentCount(s); i++) {
      const a = s.anchors[i];
      const b = s.anchors[(i + 1) % s.anchors.length];
      const c1 = a.out ?? a.p;
      const c2 = b.in ?? b.p;
      out.push(a.out || b.in ? `${nums(c1.x, c1.y, c2.x, c2.y, b.p.x, b.p.y)} c` : `${nums(b.p.x, b.p.y)} l`);
    }
    if (s.closed) out.push('h');
  }
  return out.join('\n');
}

class Writer {
  private readonly objects: string[] = [];

  add(body: string): string {
    this.objects.push(body);
    return `${this.objects.length} 0 R`;
  }

  replace(ref: string, from: string, to: string): void {
    const i = parseInt(ref, 10) - 1;
    this.objects[i] = this.objects[i].replace(from, to);
  }

  stream(dictionary: string, content: string): string {
    return this.add(`<< ${dictionary} /Length ${content.length} >>\nstream\n${content}\nendstream`);
  }

  finish(root: string, info: string): string {
    let out = '%PDF-1.4\n';
    const offsets = this.objects.map((body, i) => {
      const offset = out.length;
      out += `${i + 1} 0 obj\n${body}\nendobj\n`;
      return offset;
    });
    const table = offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
    const size = this.objects.length + 1;
    return `${out}xref\n0 ${size}\n0000000000 65535 f \n${table}trailer\n<< /Size ${size} /Root ${root} /Info ${info} >>\nstartxref\n${out.length}\n%%EOF\n`;
  }
}

/** Resources shared by the page and by the groups drawn on it. */
class Resources {
  private readonly states = new Map<string, string>();
  private readonly shadings: string[] = [];
  private readonly groups: string[] = [];

  constructor(private readonly pdf: Writer) {}

  state(body: string): string {
    if (!this.states.has(body)) this.states.set(body, this.pdf.add(`<< /Type /ExtGState ${body} >>`));
    return `/G${[...this.states.keys()].indexOf(body)} gs`;
  }

  shading(ref: string): string {
    this.shadings.push(ref);
    return `/S${this.shadings.length - 1} sh`;
  }

  group(ref: string): string {
    this.groups.push(ref);
    return `/X${this.groups.length - 1} Do`;
  }

  toString(): string {
    const list = (prefix: string, refs: string[]) => refs.map((r, i) => `/${prefix}${i} ${r}`).join(' ');
    return `<< /ExtGState << ${list('G', [...this.states.values()])} >> /Shading << ${list('S', this.shadings)} >> /XObject << ${list('X', this.groups)} >> >>`;
  }
}

/** Shading in the unit frame of the gradient, for colours or for the opacity mask. */
function shading(pdf: Writer, g: Gradient, space: 'DeviceRGB' | 'DeviceGray'): string {
  const value = (s: Gradient['stops'][number]) => (space === 'DeviceRGB' ? nums(...toRgb(s.color)) : num(s.opacity));
  // The function must cover [0, 1] with strictly increasing bounds.
  const stops = [{ ...g.stops[0], offset: 0 }, ...g.stops, { ...g.stops[g.stops.length - 1], offset: 1 }];
  const pieces: { end: number; body: string }[] = [];
  let at = 0;
  for (let i = 1; i < stops.length; i++) {
    const end = i === stops.length - 1 ? 1 : Math.max(stops[i].offset, at);
    if (end - at < 1e-4) continue;
    pieces.push({
      end,
      body: `<< /FunctionType 2 /Domain [0 1] /C0 [${value(stops[i - 1])}] /C1 [${value(stops[i])}] /N 1 >>`,
    });
    at = end;
  }
  const bounds = pieces.slice(0, -1).map((p) => num(p.end)).join(' ');
  const f = `<< /FunctionType 3 /Domain [0 1] /Functions [${pieces.map((p) => p.body).join(' ')}] /Bounds [${bounds}] /Encode [${pieces.map(() => '0 1').join(' ')}] >>`;
  const [type, coords] = g.kind === 'linear' ? [2, '0 0 1 0'] : [3, '0 0 0 0 0 1'];
  return pdf.add(`<< /ShadingType ${type} /ColorSpace /${space} /Coords [${coords}] /Function ${f} /Extend [true true] >>`);
}

function gradientFill(pdf: Writer, resources: Resources, g: Gradient, clip: string): string {
  const m = gradientMatrix(g);
  const lines = ['q', clip, `${nums(m.a, m.b, m.c, m.d, m.e, m.f)} cm`];
  if (g.stops.some((s) => s.opacity < 1)) {
    const mask = new Resources(pdf);
    const paint = mask.shading(shading(pdf, g, 'DeviceGray'));
    const form = pdf.stream(
      `/Type /XObject /Subtype /Form /BBox [-1000 -1000 1000 1000] /Group << /S /Transparency /CS /DeviceGray >> /Resources ${mask}`,
      paint,
    );
    lines.push(resources.state(`/SMask << /S /Luminosity /G ${form} >>`));
  }
  lines.push(resources.shading(shading(pdf, g, 'DeviceRGB')), 'Q');
  return lines.join('\n');
}

function shapeOperators(pdf: Writer, resources: Resources, s: Shape): string {
  const { fill, stroke, strokeWidth, cap, join, opacity } = s.style;
  const path = pathOperators(outlineOf(s));
  const star = s.fillRule === 'evenodd' ? '*' : '';
  const strokes = stroke !== null && strokeWidth > 0;
  if (!path || (!fill && !strokes)) return '';

  const draw = (target: Resources): string => {
    const lines: string[] = [];
    if (isGradient(fill)) lines.push(gradientFill(pdf, target, fill, `${path}\nW${star} n`));
    else if (fill) lines.push(`${nums(...toRgb(fill))} rg`, path, `f${star}`);
    if (strokes) {
      lines.push(
        `${nums(...toRgb(stroke))} RG ${num(strokeWidth)} w`,
        `${['butt', 'round', 'square'].indexOf(cap)} J ${['miter', 'round', 'bevel'].indexOf(join)} j 10 M`,
        path,
        'S',
      );
    }
    return lines.join('\n');
  };

  if (opacity >= 1) return `q\n${draw(resources)}\nQ`;
  const alpha = resources.state(`/ca ${num(opacity)} /CA ${num(opacity)}`);
  if (!fill || !strokes) return `q\n${alpha}\n${draw(resources)}\nQ`;
  // Fill and stroke fade together, so they are flattened into a group first.
  const inner = new Resources(pdf);
  const content = draw(inner);
  const b = inflate(shapeBounds(s)!, strokeWidth * 5 + 1);
  const form = pdf.stream(
    `/Type /XObject /Subtype /Form /BBox [${nums(b.minX, b.minY, b.maxX, b.maxY)}] /Group << /S /Transparency >> /Resources ${inner}`,
    content,
  );
  return `q\n${alpha}\n${resources.group(form)}\nQ`;
}

const hexText = (s: string): string =>
  `<FEFF${Array.from({ length: s.length }, (_, i) => s.charCodeAt(i).toString(16).padStart(4, '0')).join('')}>`;

/** One page the size of the artboard. Every character is ASCII, so string offsets are byte offsets. */
export function toPdf(doc: Doc): string {
  const pdf = new Writer();
  const resources = new Resources(pdf);
  const scale = 0.75; // CSS pixels to points
  const [w, h] = [doc.width * scale, doc.height * scale];
  const shapes = doc.layers.filter((l) => l.visible).flatMap((l) => l.shapes);
  const content = [
    `${nums(scale, 0, 0, -scale, 0, h)} cm`,
    ...shapes.map((s) => shapeOperators(pdf, resources, s)).filter(Boolean),
  ].join('\n');
  const contents = pdf.stream('', content);
  // The page and its parent refer to each other: reserve the parent's number.
  const page = pdf.add(
    `<< /Type /Page /Parent PARENT /MediaBox [0 0 ${nums(w, h)}] /Group << /S /Transparency /CS /DeviceRGB >> /Contents ${contents} /Resources ${resources} >>`,
  );
  const pages = pdf.add(`<< /Type /Pages /Kids [${page}] /Count 1 >>`);
  pdf.replace(page, 'PARENT', pages);
  const root = pdf.add(`<< /Type /Catalog /Pages ${pages} >>`);
  const info = pdf.add(`<< /Title ${hexText(doc.name)} /Producer (Vecto) >>`);
  return pdf.finish(root, info);
}
