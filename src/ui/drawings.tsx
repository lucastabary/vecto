import { useEffect, useRef, useState } from 'preact/hooks';
import { type Doc, addShapes, newDoc } from '../core/document';
import { toSvg } from '../core/svg';
import type { Editor } from '../editor';
import { exportBackup, openBackup } from '../files';
import { type StoredDoc, deleteDoc, listDocs, saveDoc } from '../storage';
import { IconButton, TextButton } from './controls';

const PRESETS: [string, number, number][] = [
  ['iPad', 1024, 768],
  ['Square', 1000, 1000],
  ['A4 portrait', 794, 1123],
  ['Icon', 64, 64],
];

function Thumbnail({ doc }: { doc: Doc }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    // An <img> keeps the SVG isolated from the page.
    const next = URL.createObjectURL(new Blob([toSvg(doc)], { type: 'image/svg+xml' }));
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [doc]);
  return <img src={url} alt="" draggable={false} />;
}

/** New drawing with the size and content of an SVG file. */
async function openSvg(text: string, fileName: string): Promise<Doc> {
  const { importSvg } = await import('../svg-import');
  const { width, height, shapes } = importSvg(text);
  const doc = newDoc(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)));
  return { ...addShapes(doc, doc.layers[0].id, shapes), name: fileName.replace(/\.svg$/i, '') };
}

/** Dialog that lists the stored drawings, creates new ones and opens files. */
export function Drawings({ editor, onClose }: { editor: Editor; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [docs, setDocs] = useState<StoredDoc[]>([]);

  const refresh = () => listDocs().then(setDocs);
  useEffect(() => {
    dialog.current!.showModal();
    // Store the current drawing first, so that the list is up to date.
    void saveDoc(editor.doc).then(refresh);
  }, []);

  const open = async (doc: Doc) => {
    editor.load(doc);
    await saveDoc(doc);
    onClose();
  };

  const importFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      await open(/\.svg$/i.test(file.name) ? await openSvg(text, file.name) : await openBackup(text));
    } catch (error) {
      onClose();
      editor.notify((error as Error).message);
    }
  };

  const remove = async (d: StoredDoc) => {
    if (!confirm(`Delete "${d.doc.name}"? This cannot be undone.`)) return;
    await deleteDoc(d.id);
    await refresh();
  };

  return (
    <dialog ref={dialog} class="drawings" aria-label="Drawings" onClose={onClose}>
      <header>
        <h1>Drawings</h1>
        <IconButton icon="close" label="Close" onClick={() => dialog.current!.close()} />
      </header>
      <div class="buttons text">
        {PRESETS.map(([name, w, h]) => (
          <TextButton key={name} onClick={() => void open(newDoc(w, h))}>
            New {name} ({w} × {h})
          </TextButton>
        ))}
        <TextButton onClick={() => picker.current!.click()}>Open a file</TextButton>
        <TextButton onClick={() => void exportBackup(editor.doc)}>Back up this drawing</TextButton>
      </div>
      <input
        ref={picker}
        type="file"
        accept=".json,.svg,application/json,image/svg+xml"
        hidden
        onChange={(e) => void importFile(e.currentTarget.files?.[0])}
      />
      <ul class="gallery">
        {docs.map((d) => (
          <li key={d.id} class={d.id === editor.doc.id ? 'active' : ''}>
            <button type="button" class="card" onClick={() => void open(d.doc)}>
              <Thumbnail doc={d.doc} />
              <strong>{d.doc.name}</strong>
              <time>{new Date(d.updated).toLocaleString()}</time>
            </button>
            <IconButton
              icon="trash"
              label={`Delete ${d.doc.name}`}
              disabled={d.id === editor.doc.id}
              onClick={() => void remove(d)}
            />
          </li>
        ))}
      </ul>
    </dialog>
  );
}
