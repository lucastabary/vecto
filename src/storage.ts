import type { Doc } from './core/document';
import type { Settings } from './editor';

/** Drawings live in IndexedDB, one record each. */
export interface StoredDoc {
  readonly id: string;
  readonly updated: number;
  readonly doc: Doc;
}

const LAST_OPEN = 'vecto:last';
const SETTINGS = 'vecto:settings';

let connection: Promise<IDBDatabase> | null = null;

const result = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

function open(): Promise<IDBDatabase> {
  connection ??= (() => {
    const request = indexedDB.open('vecto', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('docs', { keyPath: 'id' });
    return result(request);
  })();
  return connection;
}

const store = async (mode: IDBTransactionMode): Promise<IDBObjectStore> =>
  (await open()).transaction('docs', mode).objectStore('docs');

export async function saveDoc(doc: Doc): Promise<void> {
  const record: StoredDoc = { id: doc.id, updated: Date.now(), doc };
  await result((await store('readwrite')).put(record));
  localStorage.setItem(LAST_OPEN, doc.id);
}

export async function listDocs(): Promise<StoredDoc[]> {
  const docs: StoredDoc[] = await result((await store('readonly')).getAll());
  return docs.sort((a, b) => b.updated - a.updated);
}

export async function deleteDoc(id: string): Promise<void> {
  await result((await store('readwrite')).delete(id));
}

/** The drawing opened last, else the most recent one. */
export async function lastDoc(): Promise<Doc | null> {
  const docs = await listDocs();
  const id = localStorage.getItem(LAST_OPEN);
  return (docs.find((d) => d.id === id) ?? docs[0])?.doc ?? null;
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
