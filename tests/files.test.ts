import { expect, test } from 'vitest';
import { DEFAULT_STYLE, addShapes, newDoc, newShape } from '../src/core/document';
import { ellipsePath } from '../src/core/path';
import { deserialize, serialize } from '../src/files';

const empty = newDoc();
const shape = newShape([ellipsePath({ minX: 0, minY: 0, maxX: 10, maxY: 10 })], DEFAULT_STYLE);
const doc = addShapes(empty, empty.layers[0].id, [shape]);

test('a backup restores the same drawing under a new id', () => {
  const { doc: copy } = deserialize(serialize(doc));
  expect(copy.id).not.toBe(doc.id);
  expect({ ...copy, id: doc.id }).toEqual(doc);
});

test('foreign, newer and damaged files are refused', () => {
  expect(() => deserialize('hello')).toThrow('not a Vecto file');
  expect(() => deserialize('{"format":"other"}')).toThrow('not a Vecto file');
  expect(() => deserialize('{"format":"vecto","version":99}')).toThrow('newer version');
  const damaged = serialize(doc).replace('"x":5', '"x":"5"');
  expect(() => deserialize(damaged)).toThrow('damaged');
});
