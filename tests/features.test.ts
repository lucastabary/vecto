import { readFileSync } from 'node:fs';
import { parse } from 'opentype.js';
import { beforeEach, describe, expect, test } from 'vitest';
import {
  type Shape,
  DEFAULT_STYLE,
  addShapes,
  allShapes,
  hitShape,
  newDoc,
  newShape,
  shapeBounds,
  transformShape,
} from '../src/core/document';
import { apply, compose, rotation, scaling, translation, vec } from '../src/core/geom';
import { type Gradient, fitGradient, gradientMatrix, isGradient, sampleStops } from '../src/core/paint';
import { type SubPath, corner, ellipsePath, pathBounds, rectPath } from '../src/core/path';
import { toPdf } from '../src/core/pdf';
import { toSvg } from '../src/core/svg';
import { type Text, layoutText } from '../src/core/text';
import { Editor, nodeKey } from '../src/editor';
import { deserialize, serialize } from '../src/files';
import { area } from './helpers';

const FILLED = { ...DEFAULT_STYLE, fill: '#ff0000', stroke: null };
const box = (x: number, y: number, w: number, h: number) => ({ minX: x, minY: y, maxX: x + w, maxY: y + h });
const rect = (x: number, y: number, w: number, h: number): Shape => newShape([rectPath(box(x, y, w, h))], FILLED);
const line = (...points: [number, number][]): SubPath => ({
  closed: false,
  anchors: points.map(([x, y]) => corner(vec(x, y))),
});

const file = readFileSync('src/fonts/inter-400.ttf');
const font = parse(file.buffer.slice(file.byteOffset, file.byteOffset + file.length) as ArrayBuffer);
const text = (patch: Partial<Text> = {}): Text => ({
  content: 'Été',
  font: 'inter-400',
  size: 100,
  align: 'left',
  lineHeight: 1.2,
  spacing: 0,
  matrix: translation(vec(0, 0)),
  ...patch,
});
const textShape = (t: Text): Shape => ({ ...newShape(layoutText(font, t), FILLED), text: t });

let editor: Editor;
let a: Shape;
let b: Shape;
const shapes = () => allShapes(editor.doc);

beforeEach(() => {
  editor = new Editor(newDoc());
  a = rect(0, 0, 100, 100);
  b = rect(200, 0, 100, 100);
  editor.commit(addShapes(editor.doc, editor.activeLayer, [a, b]));
});

describe('gradients', () => {
  test('are fitted to each shape and follow its transforms', () => {
    editor.select([a.id, b.id]);
    editor.setGradientKind('linear');
    const [ga, gb] = shapes().map((s) => s.style.fill as Gradient);
    expect(ga).toMatchObject({ from: vec(0, 50), to: vec(100, 50) });
    expect(gb).toMatchObject({ from: vec(200, 50), to: vec(300, 50) });
    expect(ga.stops[0].color).toBe('#ff0000');

    const m = compose(rotation(1, vec(3, 4)), scaling(2, 0.5, vec(0, 0)));
    const moved = transformShape(shapes()[0], m).style.fill as Gradient;
    // The frame moves with the shape: a unit point keeps landing on the same place of it.
    const p = vec(0.3, 0.8);
    const expected = apply(m, apply(gradientMatrix(ga), p));
    const actual = apply(gradientMatrix(moved), p);
    expect(actual.x).toBeCloseTo(expected.x);
    expect(actual.y).toBeCloseTo(expected.y);
  });

  test('new shapes get their own copy, and undo is one step per change', () => {
    editor.setGradientKind('radial');
    const shape = newShape([rectPath(box(10, 10, 20, 40))], editor.style);
    expect(shape.style.fill).toMatchObject({ from: vec(20, 30), to: vec(30, 30), side: vec(20, 50) });
    editor.select([a.id]);
    editor.setGradientKind('linear');
    editor.undo();
    expect(shapes()[0].style.fill).toBe('#ff0000');
  });

  test('sampling interpolates colour and opacity', () => {
    const stops = [
      { offset: 0, color: '#000000', opacity: 1 },
      { offset: 1, color: '#ffffff', opacity: 0 },
    ];
    expect(sampleStops(stops, 0.5)).toEqual({ offset: 0.5, color: '#808080', opacity: 0.5 });
  });

  test('flat shapes still get a usable frame', () => {
    const g = fitGradient({ kind: 'linear', stops: [], from: vec(0, 0), to: vec(0, 0), side: vec(0, 0) }, box(5, 5, 0, 10));
    expect(g.to.x).toBeGreaterThan(g.from.x);
  });
});

describe('text', () => {
  test('is laid out from the baseline, with accents and line breaks', () => {
    const one = pathBounds(layoutText(font, text()))!;
    expect(one.minY).toBeLessThan(-70);
    expect(one.maxY).toBeCloseTo(0, -1);
    const two = pathBounds(layoutText(font, text({ content: 'Été\n\nÉté' })))!;
    expect(two.maxY - one.maxY).toBeCloseTo(240);
  });

  test('alignment is relative to the origin', () => {
    const width = font.getAdvanceWidth('Été', 100);
    const left = pathBounds(layoutText(font, text()))!;
    const right = pathBounds(layoutText(font, text({ align: 'right' })))!;
    const center = pathBounds(layoutText(font, text({ align: 'center' })))!;
    expect(left.minX - right.minX).toBeCloseTo(width);
    expect(left.minX - center.minX).toBeCloseTo(width / 2);
  });

  test('editing after a transform keeps the transform', () => {
    const m = compose(translation(vec(50, 60)), rotation(0.5, vec(0, 0)));
    const moved = transformShape(textShape(text()), m);
    const again = layoutText(font, moved.text!).map((s) => s.anchors.map((x) => apply(moved.text!.matrix, x.p)));
    expect(again[0][3].x).toBeCloseTo(moved.subpaths[0].anchors[3].p.x);
    expect(again[0][3].y).toBeCloseTo(moved.subpaths[0].anchors[3].p.y);
  });

  test('gaps between letters belong to the text', () => {
    const s = textShape(text({ content: 'l l' }));
    const { minX, maxX } = shapeBounds(s)!;
    expect(hitShape(s, vec((minX + maxX) / 2, -30), 0)).toBe(true);
  });

  test('converts to one shape per letter, holes included', async () => {
    const s = textShape(text({ content: 'Boa' }));
    editor.commit(addShapes(editor.doc, editor.activeLayer, [s]));
    editor.select([s.id]);
    await editor.convertToCurves();
    expect(editor.selected.map((x) => x.subpaths.length)).toEqual([3, 2, 2]);
    expect(new Set(editor.selected.map((x) => x.group)).size).toBe(1);
    expect(editor.selected.every((x) => !x.text)).toBe(true);
  });

  test('an empty text leaves no trace, and emptying one deletes it', () => {
    const s = { ...newShape([], FILLED), text: text({ content: '' }) };
    const before = editor.doc;
    editor.preview(addShapes(editor.doc, editor.activeLayer, [s]));
    editor.editText(s.id);
    editor.finishText();
    expect(editor.doc).toBe(before);

    const full = textShape(text());
    editor.commit(addShapes(editor.doc, editor.activeLayer, [full]));
    editor.editText(full.id);
    editor.previewText(full.id, text({ content: '' }), []);
    editor.finishText();
    expect(shapes()).toHaveLength(2);
    editor.undo();
    expect(shapes()[2].text!.content).toBe('Été');
  });
});

describe('cutting tools', () => {
  test('the eraser touches everything, or only the selection', async () => {
    const across = line([-50, 50], [350, 50]);
    await editor.erase(across);
    expect(shapes()).toHaveLength(4);
    editor.undo();
    editor.select([a.id]);
    await editor.erase(across);
    expect(shapes()).toHaveLength(3);
    expect(editor.selection.size).toBe(2);
    expect(shapes()[2]).toBe(b);
  });

  test('erasing a whole shape removes it, missing everything changes nothing', async () => {
    editor.updateSettings({ eraserSize: 300 });
    await editor.erase(line([50, 50]));
    expect(shapes()).toEqual([b]);
    const before = editor.doc;
    await editor.erase(line([5000, 5000]));
    expect(editor.doc).toBe(before);
  });

  test('the knife gives two shapes in one undo step', async () => {
    editor.select([a.id]);
    await editor.slice(vec(50, -10), vec(50, 110));
    expect(shapes()).toHaveLength(3);
    editor.undo();
    expect(shapes()).toHaveLength(2);
  });
});

test('corner radius applies to the selection or to the selected nodes', () => {
  editor.select([a.id]);
  editor.setCornerRadius(20);
  expect(editor.cornerRadius).toBe(20);
  expect(shapeBounds(shapes()[0])).toEqual(box(0, 0, 100, 100));
  editor.setCornerRadius(0);
  editor.setTool('node');
  editor.selectNodes([nodeKey(a.id, 0, 1)]);
  editor.setCornerRadius(10);
  expect(shapes()[0].subpaths[0].anchors.map((x) => x.radius)).toEqual([undefined, 10, undefined, undefined]);
});

test('an offset copy goes below when it grows, above when it shrinks', async () => {
  editor.select([a.id]);
  await editor.offsetSelection(10, 'miter');
  expect(shapes()[1].id).toBe(a.id);
  expect(Math.abs(area(shapes()[0].subpaths))).toBeCloseTo(14400);
  editor.undo();
  editor.select([a.id]);
  await editor.offsetSelection(-10, 'miter');
  expect(shapes()[0].id).toBe(a.id);
  expect(Math.abs(area(shapes()[1].subpaths))).toBeCloseTo(6400);
});

describe('files', () => {
  const rich = () => {
    editor.select([a.id]);
    editor.setGradientKind('radial');
    editor.updateGradient((g) => ({ ...g, stops: g.stops.map((s, i) => ({ ...s, opacity: 1 - i })) }));
    editor.setCornerRadius(12);
    editor.commit(addShapes(editor.doc, editor.activeLayer, [textShape(text())]));
    editor.setPalette(['#123456']);
    return editor.doc;
  };

  test('new features survive a backup', () => {
    const doc = rich();
    const { doc: copy } = deserialize(serialize(doc));
    expect({ ...copy, id: doc.id }).toEqual(JSON.parse(JSON.stringify(doc)));
  });

  test('drawings from the first version still open', () => {
    const old = JSON.stringify({ format: 'vecto', version: 1, doc: { ...newDoc(), layers: editor.doc.layers } });
    const { doc } = deserialize(old);
    const reopened = new Editor(doc);
    reopened.select([a.id]);
    reopened.setGradientKind('linear');
    expect(isGradient(allShapes(reopened.doc)[0].style.fill)).toBe(true);
    expect(reopened.palette.length).toBeGreaterThan(0);
  });

  test('SVG export writes gradients and rounded outlines', () => {
    const svg = toSvg(rich());
    expect(svg).toContain('<radialGradient id="gradient-1"');
    expect(svg).toContain('fill="url(#gradient-1)"');
    expect(svg).toContain('stop-opacity="0"');
    expect(svg).toContain('aria-label="Été"');
  });

  test('PDF export has a valid cross-reference table and stream lengths', () => {
    const doc = { ...rich(), name: 'Forêt' };
    const pdf = toPdf(addShapes(doc, doc.layers[0].id, [newShape([ellipsePath(box(0, 0, 50, 50))], { ...FILLED, stroke: '#0000ff', opacity: 0.5 })]));
    expect(/^[\x00-\x7f]*$/.test(pdf)).toBe(true);
    const start = Number(/startxref\n(\d+)/.exec(pdf)![1]);
    expect(pdf.slice(start, start + 4)).toBe('xref');
    const offsets = [...pdf.slice(start).matchAll(/^(\d{10}) 00000 n/gm)].map((m) => Number(m[1]));
    offsets.forEach((o, i) => expect(pdf.slice(o, o + 12)).toContain(`${i + 1} 0 obj`));
    for (const m of pdf.matchAll(/\/Length (\d+) >>\nstream\n/g)) {
      const end = m.index + m[0].length + Number(m[1]);
      expect(pdf.slice(end, end + 10)).toBe('\nendstream');
    }
    expect(pdf).not.toContain('PARENT');
    expect(pdf).toContain('/SMask');
  });
});
