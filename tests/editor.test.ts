import { beforeEach, describe, expect, test } from 'vitest';
import { combine } from '../src/core/boolean';
import {
  type Shape,
  DEFAULT_STYLE,
  addShapes,
  allShapes,
  newDoc,
  newShape,
  pickShape,
  shapeBounds,
  shapeTouchesBox,
} from '../src/core/document';
import { vec } from '../src/core/geom';
import { ellipsePath, rectPath } from '../src/core/path';
import { snapPoint } from '../src/core/snap';
import { toSvg } from '../src/core/svg';
import { Editor, nodeKey } from '../src/editor';
import { area } from './helpers';

const FILLED = { ...DEFAULT_STYLE, fill: '#ff0000', stroke: null };
const box = (x: number, y: number, w: number, h: number) => ({
  minX: x,
  minY: y,
  maxX: x + w,
  maxY: y + h,
});
const rect = (x: number, y: number, w: number, h: number): Shape =>
  newShape([rectPath(box(x, y, w, h))], FILLED);

let editor: Editor;
let a: Shape;
let b: Shape;
let c: Shape;

beforeEach(() => {
  editor = new Editor(newDoc());
  a = rect(0, 0, 100, 100);
  b = rect(50, 50, 100, 100);
  c = rect(400, 0, 20, 20);
  editor.commit(addShapes(editor.doc, editor.activeLayer, [a, b, c]));
});

const order = () => allShapes(editor.doc).map((s) => s.id);
const boundsOf = (s: Shape) => shapeBounds(allShapes(editor.doc).find((x) => x.id === s.id)!)!;

describe('boolean operations', () => {
  // Two 100x100 squares that overlap on 50x50.
  test.each([
    ['unite', 17500],
    ['subtract', 7500],
    ['intersect', 2500],
    ['exclude', 15000],
  ] as const)('%s has the expected area', (op, expected) => {
    expect(Math.abs(area(combine([a, b], op)))).toBeCloseTo(expected, 3);
  });

  test('subtracting an inner shape leaves a hole', () => {
    const disc = newShape([ellipsePath(box(25, 25, 50, 50))], FILLED);
    const result = combine([a, disc], 'subtract');
    expect(result).toHaveLength(2);
    expect(Math.abs(area(result))).toBeCloseTo(10000 - Math.PI * 625, -1);
  });

  test('the editor replaces the selection in one undo step', async () => {
    editor.select([a.id, b.id]);
    await editor.combine('unite');
    expect(order()).toEqual([a.id, c.id]);
    editor.undo();
    expect(order()).toEqual([a.id, b.id, c.id]);
  });
});

describe('history', () => {
  test('a gesture is a single undo step', () => {
    const before = editor.doc;
    for (let i = 1; i <= 5; i++) editor.preview({ ...before, name: `step ${i}` });
    editor.commit();
    expect(editor.doc.name).toBe('step 5');
    editor.undo();
    expect(editor.doc).toBe(before);
    editor.redo();
    expect(editor.doc.name).toBe('step 5');
  });

  test('cancelling a gesture restores the document', () => {
    const before = editor.doc;
    editor.preview({ ...before, name: 'x' });
    editor.cancelPreview();
    expect(editor.doc).toBe(before);
  });

  test('undo drops selected shapes that no longer exist', () => {
    editor.select([a.id]);
    editor.undo();
    expect(editor.selection.size).toBe(0);
  });

  test('untouched shapes are shared between versions', () => {
    editor.select([a.id]);
    editor.nudge(vec(1, 0));
    expect(allShapes(editor.doc)[1]).toBe(b);
  });
});

describe('selection and layout', () => {
  test('picks the topmost shape and respects layers', () => {
    expect(pickShape(editor.doc, vec(75, 75), 1)?.id).toBe(b.id);
    expect(pickShape(editor.doc, vec(300, 300), 1)).toBeUndefined();
    editor.updateLayer(editor.activeLayer, { locked: true });
    expect(pickShape(editor.doc, vec(75, 75), 1)).toBeUndefined();
  });

  test('the marquee selects what it touches', () => {
    expect(shapeTouchesBox(a, box(90, 90, 50, 50))).toBe(true);
    expect(shapeTouchesBox(a, box(40, 40, 10, 10))).toBe(true); // inside the fill
    expect(shapeTouchesBox(a, box(200, 200, 10, 10))).toBe(false);
  });

  test('groups are selected together', () => {
    editor.select([a.id, c.id]);
    editor.group();
    editor.select([a.id]);
    expect([...editor.selection].sort()).toEqual([a.id, c.id].sort());
    editor.ungroup();
    editor.select([a.id]);
    expect(editor.selection.size).toBe(1);
  });

  test('stacking order', () => {
    editor.select([a.id]);
    editor.arrange('forward');
    expect(order()).toEqual([b.id, a.id, c.id]);
    editor.arrange('front');
    expect(order()).toEqual([b.id, c.id, a.id]);
    editor.arrange('back');
    expect(order()).toEqual([a.id, b.id, c.id]);
    editor.select([a.id, b.id]);
    editor.arrange('forward');
    expect(order()).toEqual([c.id, a.id, b.id]);
  });

  test('align and distribute', () => {
    editor.select([a.id, b.id, c.id]);
    editor.align('top');
    expect(boundsOf(b).minY).toBe(0);
    editor.distribute('x');
    // Span 420, shapes 100 + 100 + 20, hence two gaps of 100.
    expect(boundsOf(b).minX).toBeCloseTo(200);
    expect(boundsOf(c).minX).toBe(400);
  });

  test('exact bounds', () => {
    editor.select([a.id]);
    editor.setBounds({ x: 10, width: 50 });
    expect(boundsOf(a)).toEqual(box(10, 0, 50, 100));
  });

  test('snapping prefers objects to the grid', () => {
    editor.updateSettings({ grid: true, gridStep: 16 });
    const s = snapPoint(vec(98.5, 302), editor.snapTargets(), 4);
    expect(s.delta.x).toBeCloseTo(1.5); // the edge of `a`, not 96
    expect(s.guides).toEqual({ x: 100, y: null });
    expect(s.delta.y).toBeCloseTo(2); // 304 = 19 * 16
  });
});

describe('nodes', () => {
  test('subdivide, then delete', () => {
    editor.select([a.id]);
    editor.setTool('node');
    editor.selectNodes([nodeKey(a.id, 0, 0), nodeKey(a.id, 0, 1)]);
    editor.subdivide();
    expect(editor.selected[0].subpaths[0].anchors).toHaveLength(5);
    expect(editor.selected[0].subpaths[0].anchors[1].p).toEqual(vec(50, 0));
    editor.selectNodes([nodeKey(a.id, 0, 1)]);
    editor.deleteSelection();
    expect(editor.selected[0].subpaths[0].anchors).toHaveLength(4);
  });

  test('deleting every node deletes the shape', () => {
    editor.select([a.id]);
    editor.setTool('node');
    editor.selectAll();
    expect(editor.nodes.size).toBe(4);
    editor.deleteSelection();
    expect(order()).toEqual([b.id, c.id]);
  });
});

test('SVG export escapes names and skips hidden layers', () => {
  editor.setArtboard({ name: '<b> & "co"' });
  const svg = toSvg(editor.doc);
  expect(svg).toContain('<title>&#60;b&#62; &#38; &#34;co&#34;</title>');
  expect(svg.match(/<path /g)).toHaveLength(3);
  editor.updateLayer(editor.activeLayer, { visible: false });
  expect(toSvg(editor.doc)).not.toContain('<path');
});
