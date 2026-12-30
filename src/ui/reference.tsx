import type { Editor } from '../editor';
import { importImage } from '../images';
import { FileButton, NumberField, TextButton } from './controls';

/** Things brought in from other files: a picture to trace, or SVG artwork. */
export function Import({ editor }: { editor: Editor }) {
  const { doc } = editor;
  const { reference } = doc;

  const attempt = async (action: () => Promise<void>) => {
    try {
      await action();
    } catch (error) {
      editor.notify((error as Error).message);
    }
  };

  const setPicture = (file: File) =>
    attempt(async () => {
      const { id, width, height } = await importImage(file);
      const k = Math.min(doc.width / width, doc.height / height);
      const [x, y] = [(doc.width - width * k) / 2, (doc.height - height * k) / 2];
      editor.setReference({
        image: id,
        box: { minX: x, minY: y, maxX: x + width * k, maxY: y + height * k },
        opacity: 0.5,
        visible: true,
        front: false,
      });
    });

  const insertSvg = (file: File) =>
    attempt(async () => {
      const { importSvg } = await import('../svg-import');
      const { shapes, skipped } = importSvg(await file.text());
      if (shapes.length === 0) throw new Error('There is nothing to import in this SVG');
      editor.insert(shapes);
      if (skipped > 0) editor.notify(`${skipped} texts or pictures could not be imported`);
    });

  return (
    <section>
      <h2>Import</h2>
      <div class="buttons text">
        <FileButton accept=".svg,image/svg+xml" onFile={(f) => void insertSvg(f)}>
          Insert SVG
        </FileButton>
        <FileButton accept="image/*" onFile={(f) => void setPicture(f)}>
          {reference ? 'Replace image to trace' : 'Image to trace'}
        </FileButton>
      </div>
      {reference && (
        <>
          <div class="fields">
            <NumberField
              label="Image opacity in percent"
              tag="Opac."
              min={5}
              max={100}
              value={reference.opacity * 100}
              onCommit={(v) => editor.updateReference({ opacity: v / 100 })}
            />
          </div>
          <div class="buttons text">
            <TextButton onClick={() => editor.updateReference({ visible: !reference.visible })}>
              {reference.visible ? 'Hide' : 'Show'}
            </TextButton>
            <TextButton onClick={() => editor.updateReference({ front: !reference.front })}>
              {reference.front ? 'Put below' : 'Put above'}
            </TextButton>
            <TextButton onClick={() => editor.setTool('reference')}>Move</TextButton>
            <TextButton onClick={() => editor.setReference(undefined)}>Remove</TextButton>
          </div>
        </>
      )}
    </section>
  );
}
