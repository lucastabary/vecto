declare module 'opentype.js' {
  import type { Font } from './core/text';
  export function parse(buffer: ArrayBuffer): Font & { getEnglishName(name: string): string | undefined };
}
