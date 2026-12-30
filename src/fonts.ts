import type { Font } from './core/text';
import { newId } from './core/document';
import { type StoredFont, listFonts, saveFont } from './storage';

/** Bundled open fonts (SIL Open Font License, see `fonts/`), Latin subset. */
const BUNDLED: { id: string; name: string }[] = [
  { id: 'inter-400', name: 'Inter' },
  { id: 'inter-700', name: 'Inter Bold' },
  { id: 'source-serif-4-400', name: 'Source Serif' },
  { id: 'source-serif-4-700', name: 'Source Serif Bold' },
  { id: 'jetbrains-mono-400', name: 'JetBrains Mono' },
  { id: 'bebas-neue-400', name: 'Bebas Neue' },
  { id: 'caveat-400', name: 'Caveat' },
  { id: 'caveat-700', name: 'Caveat Bold' },
];
export const DEFAULT_FONT = 'inter-400';

const urls = import.meta.glob<string>('./fonts/*.ttf', { query: '?url', import: 'default', eager: true });

let custom: StoredFont[] = [];
const loaded = new Map<string, Promise<Font>>();

export const fontList = (): { id: string; name: string }[] => [
  ...BUNDLED,
  ...custom.map(({ id, name }) => ({ id, name })),
];

/** Read the imported fonts. Without storage, only the bundled ones are available. */
export async function initFonts(): Promise<void> {
  custom = await listFonts().catch(() => []);
}

/** Fonts are only needed to edit a text, so the parser and the files load on demand. */
export function loadFont(id: string): Promise<Font> {
  let font = loaded.get(id);
  if (!font) {
    font = (async () => {
      const { parse } = await import('opentype.js');
      const stored = custom.find((f) => f.id === id);
      if (stored) return parse(stored.data);
      const url = urls[`./fonts/${id}.ttf`];
      if (!url) throw new Error('This font is not installed on this device');
      return parse(await (await fetch(url)).arrayBuffer());
    })();
    loaded.set(id, font);
    font.catch(() => loaded.delete(id));
  }
  return font;
}

/** Install a .ttf or .otf file and return its id. */
export async function importFont(file: File): Promise<string> {
  const data = await file.arrayBuffer();
  const { parse } = await import('opentype.js');
  let name: string;
  try {
    const font = parse(data);
    name = font.getEnglishName('fullName') ?? file.name.replace(/\.\w+$/, '');
  } catch {
    throw new Error('Only .ttf, .otf and .woff fonts can be read');
  }
  const font = { id: newId(), name, data };
  await saveFont(font);
  custom = [...custom, font];
  return font.id;
}
