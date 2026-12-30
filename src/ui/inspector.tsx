import { useState } from 'preact/hooks';
import type { Arrange, BooleanOp, Style } from '../core/document';
import type { Align, Editor } from '../editor';
import { IconButton, NumberField, TextButton, TextField } from './controls';
import type { IconName } from './icons';
import { Palette, PaintControls } from './paint';
import { Import } from './reference';
import { TextSection } from './text';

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

/** Distance kept between uses: offsets often come in series. */
function Offset({ editor }: { editor: Editor }) {
  const [distance, setDistance] = useState(10);
  const join = editor.currentStyle.join === 'round' ? 'round' : 'miter';
  return (
    <div class="offset">
      <NumberField
        label="Offset distance, negative to shrink"
        tag="Offset"
        min={-5000}
        max={5000}
        value={distance}
        onCommit={setDistance}
      />
      <TextButton disabled={distance === 0} onClick={() => void editor.offsetSelection(distance, join)}>
        Add offset path
      </TextButton>
    </div>
  );
}

export function Inspector({ editor }: { editor: Editor }) {
  const { doc } = editor;
  const style = editor.currentStyle;
  const box = editor.selectionBounds;
  const count = editor.selection.size;
  const selected = editor.selected;
  const radius = editor.cornerRadius;
  const text = count === 1 && selected[0]?.text ? selected[0] : null;
  const curves = selected.some((s) => s.text) || (radius ?? 0) > 0;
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
            {radius !== null && (
              <NumberField
                label="Corner radius"
                tag="Radius"
                min={0}
                max={10000}
                value={radius}
                onCommit={(r) => editor.setCornerRadius(r)}
              />
            )}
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

      {!box && <Import editor={editor} />}

      {text && <TextSection editor={editor} shape={text} />}

      <section>
        <h2>Style</h2>
        <PaintControls editor={editor} />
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

      <Palette editor={editor} />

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
            <TextButton disabled={!curves} onClick={() => void editor.convertToCurves()}>
              Convert to curves
            </TextButton>
          </div>
          <Offset editor={editor} />
        </section>
      )}

      {(count > 1 || selected.some((s) => s.subpaths.length > 1 && !s.text)) && (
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
              disabled={!selected.some((s) => s.subpaths.length > 1 && !s.text)}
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
