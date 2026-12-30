import { type Doc, allShapes, newId } from './core/document';
import { toPdf } from './core/pdf';
import { toSvg } from './core/svg';
import { importImage } from './images';
import { paintShape } from './render/renderer';
import { loadImage } from './storage';

const FORMAT = 'vecto';
/** 2 adds gradients, texts, rounded corners, palettes and reference images. */
const VERSION = 2;

export const serialize = (doc: Doc, image?: string): string =>
  JSON.stringify({ format: FORMAT, version: VERSION, doc, image });

const isNumber = Number.isFinite;
const isVec = (v: any): boolean => isNumber(v?.x) && isNumber(v?.y);
const isColor = (v: unknown): boolean => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const isBox = (b: any): boolean => [b?.minX, b?.minY, b?.maxX, b?.maxY].every(isNumber);

const isFill = (f: any): boolean =>
  f === null ||
  isColor(f) ||
  ((f?.kind === 'linear' || f?.kind === 'radial') &&
    [f.from, f.to, f.side].every(isVec) &&
    Array.isArray(f.stops) &&
    f.stops.length > 1 &&
    f.stops.every((s: any) => isNumber(s?.offset) && isColor(s.color) && isNumber(s.opacity)));

const isText = (t: any): boolean =>
  typeof t.content === 'string' &&
  typeof t.font === 'string' &&
  [t.size, t.lineHeight, t.spacing].every(isNumber) &&
  ['left', 'center', 'right'].includes(t.align) &&
  ['a', 'b', 'c', 'd', 'e', 'f'].every((k) => isNumber(t.matrix?.[k]));

const isShape = (s: any): boolean =>
  typeof s?.id === 'string' &&
  (s.fillRule === 'nonzero' || s.fillRule === 'evenodd') &&
  isFill(s.style?.fill) &&
  (s.style.stroke === null || isColor(s.style.stroke)) &&
  isNumber(s.style.strokeWidth) &&
  isNumber(s.style.opacity) &&
  (!s.text || isText(s.text)) &&
  Array.isArray(s.subpaths) &&
  s.subpaths.every(
    (p: any) =>
      Array.isArray(p?.anchors) &&
      p.anchors.every(
        (a: any) =>
          isVec(a?.p) &&
          (!a.in || isVec(a.in)) &&
          (!a.out || isVec(a.out)) &&
          (a.radius === undefined || isNumber(a.radius)),
      ),
  );

/**
 * Read a backup. The drawing gets a new id, so it never overwrites a stored one.
 * `image` is the reference picture as a data URL, still to be stored.
 */
export function deserialize(text: string): { doc: Doc; image?: string } {
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('This is not a Vecto file');
  }
  if (data?.format !== FORMAT) throw new Error('This is not a Vecto file');
  if (!(data.version <= VERSION)) throw new Error('This file was made by a newer version of Vecto');
  const doc = data.doc;
  const valid =
    typeof doc?.name === 'string' &&
    doc.width > 0 &&
    doc.height > 0 &&
    Array.isArray(doc.layers) &&
    doc.layers.length > 0 &&
    doc.layers.every(
      (l: any) => typeof l?.id === 'string' && Array.isArray(l.shapes) && l.shapes.every(isShape),
    ) &&
    (doc.palette === undefined || (Array.isArray(doc.palette) && doc.palette.every(isColor))) &&
    (doc.reference === undefined || (typeof doc.reference?.image === 'string' && isBox(doc.reference.box)));
  if (!valid) throw new Error('This file is damaged');
  const image = typeof data.image === 'string' && data.image.startsWith('data:image/') ? data.image : undefined;
  return { doc: { ...doc, id: newId() }, image };
}

export async function openBackup(text: string): Promise<Doc> {
  const { doc, image } = deserialize(text);
  if (!doc.reference) return doc;
  if (!image) return { ...doc, reference: undefined };
  const { id } = await importImage(await (await fetch(image)).blob());
  return { ...doc, reference: { ...doc.reference, image: id } };
}

/**
 * Hand a file to the user: the share sheet on iPad (where "Save to Files" is),
 * a plain download elsewhere.
 */
async function deliver(name: string, type: string, content: BlobPart): Promise<void> {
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

export const exportPdf = (doc: Doc): Promise<void> =>
  deliver(`${fileName(doc)}.pdf`, 'application/pdf', toPdf(doc));

/** Safari refuses larger canvases on iPad. */
const MAX_PIXELS = 16_777_216;

/** Largest scale, up to the requested one, that still fits in a canvas. */
export const pngScale = (doc: Doc, scale: number): number =>
  Math.min(scale, Math.sqrt(MAX_PIXELS / (doc.width * doc.height)));

export async function renderPng(doc: Doc, scale: number, background: string | null): Promise<Blob> {
  const k = pngScale(doc, scale);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(doc.width * k));
  canvas.height = Math.max(1, Math.floor(doc.height * k));
  const ctx = canvas.getContext('2d')!;
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.setTransform(k, 0, 0, k, 0, 0);
  for (const s of allShapes({ ...doc, layers: doc.layers.filter((l) => l.visible) })) paintShape(ctx, s, k);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  canvas.width = canvas.height = 0; // iPadOS frees canvas memory late otherwise
  if (!blob) throw new Error('The image is too large to export');
  return blob;
}

export const exportPng = async (doc: Doc, scale: number, background: string | null): Promise<void> =>
  deliver(`${fileName(doc)}.png`, 'image/png', await renderPng(doc, scale, background));

const toDataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/** Shared as JSON: the share sheet refuses file types it does not know. */
export async function exportBackup(doc: Doc): Promise<void> {
  const image = doc.reference ? await loadImage(doc.reference.image) : null;
  const text = serialize(doc, image ? await toDataUrl(image) : undefined);
  await deliver(`${fileName(doc)}.vecto.json`, 'application/json', text);
}
