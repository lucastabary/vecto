import { render } from 'preact';
import { newDoc } from './core/document';
import { Editor } from './editor';
import { lastDoc, loadSettings, requestPersistence, saveDoc, saveSettings } from './storage';
import './style.css';
import { Toolbox } from './tools/toolbox';
import { App } from './ui/app';

const AUTOSAVE_MS = 600;

/** Save shortly after each change, and at once when the app goes to the background. */
function autosave(editor: Editor): void {
  let saved = editor.doc;
  let timer = 0;
  const save = () => {
    clearTimeout(timer);
    timer = 0;
    if (editor.doc === saved || editor.previewing) return;
    const doc = editor.doc;
    saveDoc(doc).then(
      () => (saved = doc),
      () => editor.notify('The drawing could not be saved'),
    );
  };
  editor.subscribe(() => {
    if (editor.doc === saved) return;
    clearTimeout(timer);
    timer = window.setTimeout(save, AUTOSAVE_MS);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') save();
  });
}

async function start(): Promise<void> {
  // Without storage (private browsing, for instance) the app still works.
  const stored = await lastDoc().catch(() => null);
  const editor = new Editor(stored ?? newDoc());
  const toolbox = new Toolbox(editor);
  autosave(editor);

  editor.updateSettings(loadSettings());
  let { settings } = editor;
  editor.subscribe(() => {
    if (editor.settings !== settings) saveSettings((settings = editor.settings));
  });

  requestPersistence();
  render(<App editor={editor} toolbox={toolbox} />, document.getElementById('app')!);
}

void start();

// Safari ignores user-scalable=no; without this a pinch on the UI zooms the page.
document.addEventListener('gesturestart', (e) => e.preventDefault());

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('./sw.js');
}
