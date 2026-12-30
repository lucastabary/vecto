import { type Doc, newId } from './core/document';
import { toSvg } from './core/svg';

const FORMAT = 'vecto';
const VERSION = 1;

export const serialize = (doc: Doc): string => JSON.stringify({ format: FORMAT, version: VERSION, doc });

const isVec = (v: any): boolean => Number.isFinite(v?.x) && Number.isFinite(v?.y);
const isColor = (v: unknown): boolean => v === null || (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v));

const isShape = (s: any): boolean =>
  typeof s?.id === 'string' &&
  (s.fillRule === 'nonzero' || s.fillRule === 'evenodd') &&
  isColor(s.style?.fill) &&
  isColor(s.style?.stroke) &&
  Number.isFinite(s.style?.strokeWidth) &&
  Number.isFinite(s.style?.opacity) &&
  Array.isArray(s.subpaths) &&
  s.subpaths.every(
    (p: any) =>
      Array.isArray(p?.anchors) &&
      p.anchors.every((a: any) => isVec(a?.p) && (!a.in || isVec(a.in)) && (!a.out || isVec(a.out))),
  );

/** Read a .vecto file. The drawing gets a new id, so it never overwrites a stored one. */
export function deserialize(text: string): Doc {
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('This is not a Vecto file');
  }
  if (data?.format !== FORMAT) throw new Error('This is not a Vecto file');
  if (data.version !== VERSION) throw new Error('This file was made by a newer version of Vecto');
  const doc = data.doc;
  const valid =
    typeof doc?.name === 'string' &&
    doc.width > 0 &&
    doc.height > 0 &&
    Array.isArray(doc.layers) &&
    doc.layers.length > 0 &&
    doc.layers.every(
      (l: any) => typeof l?.id === 'string' && Array.isArray(l.shapes) && l.shapes.every(isShape),
    );
  if (!valid) throw new Error('This file is damaged');
  return { ...doc, id: newId() };
}

/**
 * Hand a file to the user: the share sheet on iPad (where "Save to Files" is),
 * a plain download elsewhere.
 */
async function deliver(name: string, type: string, content: string): Promise<void> {
  const file = new File([content], name, { type });
  const touch = navigator.maxTouchPoints > 1;
  if (touch && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (error) {
      if ((error as DOMException).name === 'AbortError') return; // dismissed by the user
    }
  }
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const fileName = (doc: Doc): string => doc.name.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'Untitled';

export const exportSvg = (doc: Doc): Promise<void> =>
  deliver(`${fileName(doc)}.svg`, 'image/svg+xml', toSvg(doc));

/** Shared as JSON: the share sheet refuses file types it does not know. */
export const exportBackup = (doc: Doc): Promise<void> =>
  deliver(`${fileName(doc)}.vecto.json`, 'application/json', serialize(doc));
