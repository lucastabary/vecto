import { useEffect, useRef, useState } from 'preact/hooks';
import type { Editor } from '../editor';
import { exportPdf, exportPng, exportSvg, pngScale } from '../files';
import { IconButton, TextButton } from './controls';

const SCALES = [1, 2, 4, 8];

export function ExportDialog({ editor, onClose }: { editor: Editor; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [scale, setScale] = useState(2);
  const [transparent, setTransparent] = useState(false);
  const { doc } = editor;
  useEffect(() => dialog.current!.showModal(), []);

  const run = (action: () => Promise<void>) => () => {
    action().then(
      () => dialog.current?.close(),
      (error: Error) => {
        dialog.current?.close();
        editor.notify(error.message);
      },
    );
  };
  const k = pngScale(doc, scale);

  return (
    <dialog ref={dialog} class="export" aria-label="Export" onClose={onClose}>
      <header>
        <h1>Export</h1>
        <IconButton icon="close" label="Close" onClick={() => dialog.current!.close()} />
      </header>
      <div class="export-row">
        <div>
          <strong>SVG</strong>
          <p>Editable vectors, for the web and other drawing apps.</p>
        </div>
        <TextButton primary onClick={run(() => exportSvg(doc))}>
          Export SVG
        </TextButton>
      </div>
      <div class="export-row">
        <div>
          <strong>PDF</strong>
          <p>Vectors, for printing and LaTeX.</p>
        </div>
        <TextButton primary onClick={run(() => exportPdf(doc))}>
          Export PDF
        </TextButton>
      </div>
      <div class="export-row">
        <div>
          <strong>PNG</strong>
          <p>
            {Math.floor(doc.width * k)} × {Math.floor(doc.height * k)} pixels
            {k < scale && ', the largest size iPad allows'}
          </p>
          <div class="choice" role="group" aria-label="PNG scale">
            {SCALES.map((s) => (
              <button type="button" key={s} aria-pressed={s === scale} onClick={() => setScale(s)}>
                {s}×
              </button>
            ))}
            <button type="button" aria-pressed={transparent} onClick={() => setTransparent(!transparent)}>
              Transparent
            </button>
          </div>
        </div>
        <TextButton primary onClick={run(() => exportPng(doc, scale, transparent ? null : '#ffffff'))}>
          Export PNG
        </TextButton>
      </div>
    </dialog>
  );
}
