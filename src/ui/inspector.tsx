import type { BooleanOp } from '../core/boolean';
import type { Arrange, Style } from '../core/document';
import type { Align, Editor } from '../editor';
import { IconButton, NumberField, TextButton, TextField } from './controls';
import type { IconName } from './icons';

const ALIGN: [Align, string][] = [
  ['left', 'Align left'],
  ['centerX', 'Align centres horizontally'],
  ['right', 'Align right'],
  ['top', 'Align top'],
  ['centerY', 'Align centres vertically'],
  ['bottom', 'Align bottom'],
];

const BOOLEAN: [BooleanOp, string][] = [
  ['unite', 'Unite'],
  ['subtract', 'Subtract from the bottom shape'],
  ['intersect', 'Intersect'],
  ['exclude', 'Exclude the overlap'],
];

const ARRANGE: [Arrange, string][] = [
  ['front', 'To front'],
  ['forward', 'Forward'],
  ['backward', 'Backward'],
  ['back', 'To back'],
];

function PaintField(props: { editor: Editor; label: string; property: 'fill' | 'stroke'; fallback: string }) {
  const { editor, label, property } = props;
  const color = editor.currentStyle[property];
  return (
    <div class="paint">
      <span>{label}</span>
      <input
        type="color"
        aria-label={`${label} colour`}
        class={color ? '' : 'none'}
        value={color ?? props.fallback}
        // `input` fires while choosing, `change` when the picker closes: one undo step.
        onInput={(e) => editor.setStyle({ [property]: e.currentTarget.value }, true)}
        onChange={() => editor.previewing && editor.commit()}
      />
      <TextButton onClick={() => editor.setStyle({ [property]: color ? null : props.fallback })}>
        {color ? 'Remove' : 'Add'}
      </TextButton>
    </div>
  );
}

function Choice<K extends 'cap' | 'join'>(props: {
  editor: Editor;
  label: string;
  property: K;
  options: readonly Style[K][];
}) {
  const { editor, property } = props;
  return (
    <div class="choice" role="group" aria-label={props.label}>
      <span>{props.label}</span>
      {props.options.map((o) => (
        <button
          type="button"
          key={o}
          aria-pressed={editor.currentStyle[property] === o}
          onClick={() => editor.setStyle({ [property]: o })}
        >
          {o}
        </button>
      ))}
    </div>
  );
}

export function Inspector({ editor }: { editor: Editor }) {
  const { doc } = editor;
  const style = editor.currentStyle;
  const box = editor.selectionBounds;
  const count = editor.selection.size;
  const selected = editor.selected;
  return (
    <>
      {box ? (
        <section>
          <h2>{count === 1 ? 'Shape' : `${count} shapes`}</h2>
          <div class="fields">
            <NumberField label="X position" tag="X" value={box.minX} onCommit={(x) => editor.setBounds({ x })} />
            <NumberField label="Y position" tag="Y" value={box.minY} onCommit={(y) => editor.setBounds({ y })} />
            <NumberField
              label="Width"
              tag="W"
              min={0.01}
              value={box.maxX - box.minX}
              disabled={box.maxX === box.minX}
              onCommit={(width) => editor.setBounds({ width })}
            />
            <NumberField
              label="Height"
              tag="H"
              min={0.01}
              value={box.maxY - box.minY}
              disabled={box.maxY === box.minY}
              onCommit={(height) => editor.setBounds({ height })}
            />
          </div>
          <div class="buttons">
            {ALIGN.map(([how, label]) => (
              <IconButton key={how} icon={how as IconName} label={label} onClick={() => editor.align(how)} />
            ))}
            <IconButton
              icon="distributeX"
              label="Distribute horizontally"
              disabled={count < 3}
              onClick={() => editor.distribute('x')}
            />
            <IconButton
              icon="distributeY"
              label="Distribute vertically"
              disabled={count < 3}
              onClick={() => editor.distribute('y')}
            />
          </div>
        </section>
      ) : (
        <section>
          <h2>Artboard</h2>
          <TextField label="Drawing name" value={doc.name} onCommit={(name) => editor.setArtboard({ name })} />
          <div class="fields">
            <NumberField
              label="Artboard width"
              tag="W"
              min={1}
              max={20000}
              value={doc.width}
              onCommit={(width) => editor.setArtboard({ width })}
            />
            <NumberField
              label="Artboard height"
              tag="H"
              min={1}
              max={20000}
              value={doc.height}
              onCommit={(height) => editor.setArtboard({ height })}
            />
            <NumberField
              label="Grid step"
              tag="Grid"
              min={1}
              max={1000}
              value={editor.settings.gridStep}
              onCommit={(gridStep) => editor.updateSettings({ gridStep })}
            />
          </div>
        </section>
      )}

      <section>
        <h2>Style</h2>
        <PaintField editor={editor} label="Fill" property="fill" fallback="#f2b84b" />
        <PaintField editor={editor} label="Stroke" property="stroke" fallback="#1b1d22" />
        <div class="fields">
          <NumberField
            label="Stroke width"
            tag="Width"
            min={0.1}
            max={500}
            value={style.strokeWidth}
            onCommit={(strokeWidth) => editor.setStyle({ strokeWidth })}
          />
          <NumberField
            label="Opacity in percent"
            tag="Opac."
            min={0}
            max={100}
            value={style.opacity * 100}
            onCommit={(v) => editor.setStyle({ opacity: v / 100 })}
          />
        </div>
        <Choice editor={editor} label="Cap" property="cap" options={['butt', 'round', 'square']} />
        <Choice editor={editor} label="Join" property="join" options={['miter', 'round', 'bevel']} />
      </section>

      {count > 0 && (
        <section>
          <h2>Arrange</h2>
          <div class="buttons text">
            {ARRANGE.map(([how, label]) => (
              <TextButton key={how} onClick={() => editor.arrange(how)}>
                {label}
              </TextButton>
            ))}
            <TextButton disabled={count < 2} onClick={() => editor.group()}>
              Group
            </TextButton>
            <TextButton disabled={!selected.some((s) => s.group)} onClick={() => editor.ungroup()}>
              Ungroup
            </TextButton>
          </div>
        </section>
      )}

      {(count > 1 || selected.some((s) => s.subpaths.length > 1)) && (
        <section>
          <h2>Combine</h2>
          <div class="buttons">
            {BOOLEAN.map(([op, label]) => (
              <IconButton
                key={op}
                icon={op}
                label={label}
                disabled={count < 2}
                onClick={() => void editor.combine(op)}
              />
            ))}
          </div>
          <div class="buttons text">
            <TextButton disabled={count < 2} onClick={() => editor.makeCompound()}>
              Make compound
            </TextButton>
            <TextButton
              disabled={!selected.some((s) => s.subpaths.length > 1)}
              onClick={() => editor.releaseCompound()}
            >
              Release
            </TextButton>
          </div>
        </section>
      )}
    </>
  );
}
