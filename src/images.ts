import { newId } from './core/document';
import { loadImage, saveImage } from './storage';

/** Larger photos would only cost memory: an iPad screen is under 3000 pixels wide. */
const MAX_SIDE = 2400;

const ready = new Map<string, ImageBitmap | null>();

/** The decoded image, or null while it loads; `onReady` is then called once. */
export function getImage(id: string, onReady: () => void): ImageBitmap | null {
  const image = ready.get(id);
  if (image !== undefined) return image;
  ready.set(id, null);
  void loadImage(id)
    .then((blob) => blob && createImageBitmap(blob))
    .then((bitmap) => {
      if (!bitmap) return;
      ready.set(id, bitmap);
      onReady();
    })
    .catch(() => {});
  return null;
}

/** Store a picture, scaled down when it is very large. */
export async function importImage(blob: Blob): Promise<{ id: string; width: number; height: number }> {
  let source: ImageBitmap;
  try {
    source = await createImageBitmap(blob);
  } catch {
    throw new Error('This image cannot be read');
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(source.width, source.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(source.width * scale);
  canvas.height = Math.round(source.height * scale);
  canvas.getContext('2d')!.drawImage(source, 0, 0, canvas.width, canvas.height);
  source.close();
  const type = blob.type === 'image/png' ? 'image/png' : 'image/jpeg';
  const encoded = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.9));
  if (!encoded) throw new Error('This image cannot be read');
  const id = newId();
  await saveImage(id, encoded);
  return { id, width: canvas.width, height: canvas.height };
}
