import { useEffect, useRef } from 'preact/hooks';
import { type Shape, findShape } from '../core/document';
import { type Text, layoutText } from '../core/text';
import { transformPath } from '../core/path';
import type { Editor } from '../editor';
import { fontList, importFont, loadFont } from '../fonts';
import { FileButton, NumberField, TextButton } from './controls';

/**
 * Apply a change to a text. Its outlines need the font, which may still be
 * loading: calls are queued by the font promise, so they stay in order.
 */
export async function changeText(editor: Editor, id: string, patch: Partial<Text>, live: boolean): Promise<void> {
  const font = patch.font ?? findShape(editor.doc, id)?.text?.font;
  if (!font) return;
  try {
    const loaded = await loadFont(font);
    const text = findShape(editor.doc, id)?.text;
    if (!text) return;
    const next = { ...text, ...patch };
    editor.previewText(id, next, transformPath(layoutText(loaded, next), next.matrix));
    // The editor may have been closed while the font was loading.
    if (!live || editor.editingText !== id) editor.commit();
  } catch (error) {
    editor.notify((error as Error).message);
  }
}

const ALIGNMENTS: Text['align'][] = ['left', 'center', 'right'];

/** Typography of a text, in the side panel and in the text editor. */
export function TextControls({ editor, shape, live }: { editor: Editor; shape: Shape; live: boolean }) {
  const text = shape.text!;
  const change = (patch: Partial<Text>) => void changeText(editor, shape.id, patch, live);
  const fonts = fontList();
  return (
    <>
      <select aria-label="Font" value={text.font} onChange={(e) => change({ font: e.currentTarget.value })}>
        {!fonts.some((f) => f.id === text.font) && <option value={text.font}>Missing font</option>}
        {fonts.map((f) => (
          <option key={f.id} value={f.id}>
            {f.name}
          </option>
        ))}
      </select>
      <NumberField label="Text size" tag="Size" min={1} max={2000} value={text.size} onCommit={(size) => change({ size })} />
      <NumberField
        label="Line height"
        tag="Line"
        min={0.5}
        max={5}
        value={text.lineHeight}
        onCommit={(lineHeight) => change({ lineHeight })}
      />
      <NumberField
        label="Letter spacing in percent"
        tag="Space"
        min={-50}
        max={500}
        value={text.spacing * 100}
        onCommit={(v) => change({ spacing: v / 100 })}
      />
      <div class="choice" role="group" aria-label="Alignment">
        {ALIGNMENTS.map((align) => (
          <button type="button" key={align} aria-pressed={text.align === align} onClick={() => change({ align })}>
            {align}
          </button>
        ))}
      </div>
    </>
  );
}

export function TextSection({ editor, shape }: { editor: Editor; shape: Shape }) {
  const install = async (file: File) => {
    try {
      await changeText(editor, shape.id, { font: await importFont(file) }, false);
    } catch (error) {
      editor.notify((error as Error).message);
    }
  };
  return (
    <section>
      <h2>Text</h2>
      <div class="fields text-fields">
        <TextControls editor={editor} shape={shape} live={false} />
      </div>
      <div class="buttons text">
        <TextButton onClick={() => editor.editText(shape.id)}>Edit text</TextButton>
        <FileButton accept=".ttf,.otf,.woff" onFile={(f) => void install(f)}>
          Add a font
        </FileButton>
      </div>
    </section>
  );
}

/** Bar shown while typing. It sits at the top, where the on-screen keyboard cannot cover it. */
export function TextEditor({ editor, id }: { editor: Editor; id: string }) {
  const field = useRef<HTMLTextAreaElement>(null);
  const shape = findShape(editor.doc, id);
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  if (!shape?.text) return null;

  const onInput = (content: string) => {
    // Keep what was typed at once, so that a re-render cannot undo it while the font loads.
    editor.previewText(id, { ...shape.text!, content }, shape.subpaths);
    void changeText(editor, id, { content }, true);
  };
  return (
    <div class="text-editor">
      <textarea
        ref={field}
        aria-label="Text content"
        placeholder="Type here"
        rows={Math.min(4, shape.text.content.split('\n').length)}
        value={shape.text.content}
        onInput={(e) => onInput(e.currentTarget.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') editor.finishText();
        }}
      />
      <div class="text-editor-row">
        <TextControls editor={editor} shape={shape} live />
        <TextButton primary onClick={() => editor.finishText()}>
          Done
        </TextButton>
      </div>
    </div>
  );
}
