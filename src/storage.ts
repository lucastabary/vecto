import type { Doc } from './core/document';
import type { Settings } from './editor';

/*
 * Everything lives in IndexedDB, one record each. Images and fonts are stored
 * apart from the drawings, which are rewritten at every autosave.
 */
export interface StoredDoc {
  readonly id: string;
  readonly updated: number;
  readonly doc: Doc;
}

export interface StoredFont {
  readonly id: string;
  readonly name: string;
  readonly data: ArrayBuffer;
}

interface StoredImage {
  readonly id: string;
  readonly blob: Blob;
}

interface Stores {
  docs: StoredDoc;
  fonts: StoredFont;
  images: StoredImage;
}

const LAST_OPEN = 'vecto:last';
const SETTINGS = 'vecto:settings';

let connection: Promise<IDBDatabase> | null = null;

/** Called when another window with an older version of the app holds the database. */
let blocked = (): void => {};
export const onBlocked = (f: () => void): void => {
  blocked = f;
};

const result = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

function open(): Promise<IDBDatabase> {
  connection ??= (async () => {
    const request = indexedDB.open('vecto', 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const name of ['docs', 'fonts', 'images']) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' });
      }
    };
    // The request stays pending, and succeeds once the other window is closed.
    request.onblocked = () => blocked();
    const db = await result(request);
    // Let a newer version of the app, open elsewhere, upgrade the database.
    db.onversionchange = () => {
      db.close();
      connection = null;
    };
    return db;
  })();
  return connection;
}

const store = async (name: keyof Stores, mode: IDBTransactionMode): Promise<IDBObjectStore> =>
  (await open()).transaction(name, mode).objectStore(name);

const put = async <K extends keyof Stores>(name: K, record: Stores[K]): Promise<void> => {
  await result((await store(name, 'readwrite')).put(record));
};

const all = async <K extends keyof Stores>(name: K): Promise<Stores[K][]> =>
  result((await store(name, 'readonly')).getAll());

const remove = async (name: keyof Stores, id: string): Promise<void> => {
  await result((await store(name, 'readwrite')).delete(id));
};

export async function saveDoc(doc: Doc): Promise<void> {
  await put('docs', { id: doc.id, updated: Date.now(), doc });
  localStorage.setItem(LAST_OPEN, doc.id);
}

export const listDocs = async (): Promise<StoredDoc[]> =>
  (await all('docs')).sort((a, b) => b.updated - a.updated);

export const deleteDoc = (id: string): Promise<void> => remove('docs', id);

/** The drawing opened last, else the most recent one. */
export async function lastDoc(): Promise<Doc | null> {
  const docs = await listDocs();
  const id = localStorage.getItem(LAST_OPEN);
  return (docs.find((d) => d.id === id) ?? docs[0])?.doc ?? null;
}

export const saveFont = (font: StoredFont): Promise<void> => put('fonts', font);
export const listFonts = (): Promise<StoredFont[]> => all('fonts');

export const saveImage = (id: string, blob: Blob): Promise<void> => put('images', { id, blob });

export async function loadImage(id: string): Promise<Blob | null> {
  const record: StoredImage | undefined = await result((await store('images', 'readonly')).get(id));
  return record?.blob ?? null;
}

/** Delete images that no drawing uses any more. Only safe at startup, before there is an undo history. */
export async function collectImages(): Promise<void> {
  const used = new Set((await all('docs')).map((d) => d.doc.reference?.image));
  const ids = await result((await store('images', 'readonly')).getAllKeys());
  for (const id of ids as string[]) if (!used.has(id)) await remove('images', id);
}

export const saveSettings = (settings: Settings): void =>
  localStorage.setItem(SETTINGS, JSON.stringify(settings));

export function loadSettings(): Partial<Settings> {
  try {
    return JSON.parse(localStorage.getItem(SETTINGS) ?? '{}');
  } catch {
    return {};
  }
}

/** Ask the browser not to evict our data when it runs short of space. */
export const requestPersistence = (): void => {
  void navigator.storage?.persist?.();
};
