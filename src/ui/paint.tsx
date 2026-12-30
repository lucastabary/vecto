import { useState } from 'preact/hooks';
import { type Gradient, type Stop, isGradient, sampleStops, solidOf } from '../core/paint';
import { DEFAULT_PALETTE, type Editor, type PaintTarget } from '../editor';
import { IconButton, NumberField, TextButton } from './controls';

const FALLBACK: Record<PaintTarget, string> = { fill: '#f2b84b', stroke: '#1b1d22' };

/** Native colour picker. `input` fires while choosing, `change` when it closes: one undo step. */
function ColorInput(props: { editor: Editor; label: string; value: string | null; onPick: (color: string) => void }) {
  const { editor } = props;
  return (
    <input
      type="color"
      aria-label={props.label}
      class={props.value ? '' : 'none'}
      value={props.value ?? '#ffffff'}
      onInput={(e) => props.onPick(e.currentTarget.value)}
      onChange={() => editor.previewing && !editor.editingText && editor.commit()}
    />
  );
}

type Kind = 'none' | 'solid' | Gradient['kind'];

function Kinds(props: { label: string; kinds: readonly Kind[]; value: Kind; onSelect: (kind: Kind) => void }) {
  return (
    <div class="choice" role="group" aria-label={props.label}>
      {props.kinds.map((k) => (
        <button type="button" key={k} aria-pressed={props.value === k} onClick={() => props.onSelect(k)}>
          {k}
        </button>
      ))}
    </div>
  );
}

function Stops({ editor, gradient }: { editor: Editor; gradient: Gradient }) {
  const { stops } = gradient;
  const change = (i: number, patch: Partial<Stop>, live = false) =>
    editor.updateGradient((g) => {
      const next = g.stops.map((s, j) => (j === i ? { ...s, ...patch } : s));
      return { ...g, stops: next.sort((a, b) => a.offset - b.offset) };
    }, live);
  const add = () => {
    // In the middle of the widest gap.
    const gaps = stops.slice(1).map((s, i) => s.offset - stops[i].offset);
    const i = gaps.indexOf(Math.max(...gaps));
    const stop = sampleStops(stops, (stops[i].offset + stops[i + 1].offset) / 2);
    editor.updateGradient((g) => ({ ...g, stops: g.stops.toSpliced(i + 1, 0, stop) }));
  };
  const reverse = () =>
    editor.updateGradient((g) => ({
      ...g,
      stops: g.stops.map((s) => ({ ...s, offset: 1 - s.offset })).reverse(),
    }));
  return (
    <div class="stops">
      {stops.map((s, i) => (
        <div class="stop" key={i}>
          <ColorInput
            editor={editor}
            label={`Colour of stop ${i + 1}`}
            value={s.color}
            onPick={(color) => change(i, { color }, true)}
          />
          <NumberField
            label={`Position of stop ${i + 1} in percent`}
            tag="At"
            min={0}
            max={100}
            value={s.offset * 100}
            onCommit={(v) => change(i, { offset: v / 100 })}
          />
          <NumberField
            label={`Opacity of stop ${i + 1} in percent`}
            tag="Op."
            min={0}
            max={100}
            value={s.opacity * 100}
            onCommit={(v) => change(i, { opacity: v / 100 })}
          />
          <IconButton
            icon="trash"
            label={`Remove stop ${i + 1}`}
            disabled={stops.length < 3}
            onClick={() => editor.updateGradient((g) => ({ ...g, stops: g.stops.toSpliced(i, 1) }))}
          />
        </div>
      ))}
      <div class="buttons text">
        <TextButton onClick={add}>Add stop</TextButton>
        <TextButton onClick={reverse}>Reverse</TextButton>
        <TextButton onClick={() => editor.setTool('gradient')}>Place</TextButton>
      </div>
    </div>
  );
}

export function PaintControls({ editor }: { editor: Editor }) {
  const { fill, stroke } = editor.currentStyle;
  const fillKind: Kind = isGradient(fill) ? fill.kind : fill ? 'solid' : 'none';
  const solid = (target: PaintTarget) => solidOf(editor.currentStyle[target]) ?? FALLBACK[target];
  const selectFill = (kind: Kind) => {
    if (kind === 'none') editor.setPaint('fill', null);
    else if (kind === 'solid') editor.setPaint('fill', solid('fill'));
    else editor.setGradientKind(kind);
  };
  return (
    <>
      <div class="paint">
        <span>Fill</span>
        {!isGradient(fill) && (
          <ColorInput editor={editor} label="Fill colour" value={fill} onPick={(c) => editor.setPaint('fill', c, true)} />
        )}
      </div>
      <Kinds label="Fill kind" kinds={['none', 'solid', 'linear', 'radial']} value={fillKind} onSelect={selectFill} />
      {isGradient(fill) && <Stops editor={editor} gradient={fill} />}
      <div class="paint">
        <span>Stroke</span>
        <ColorInput
          editor={editor}
          label="Stroke colour"
          value={stroke}
          onPick={(c) => editor.setPaint('stroke', c, true)}
        />
        <TextButton onClick={() => editor.setPaint('stroke', stroke ? null : solid('stroke'))}>
          {stroke ? 'Remove' : 'Add'}
        </TextButton>
      </div>
    </>
  );
}

const PRESETS: Record<string, readonly string[]> = {
  Vecto: DEFAULT_PALETTE,
  Pastel: ['#fbf3ea', '#f7cad0', '#f9dcc4', '#fcf6bd', '#d0f4de', '#a9def9', '#cdb4db', '#8d99ae'],
  Earth: ['#283618', '#606c38', '#a3a86b', '#fefae0', '#dda15e', '#bc6c25', '#7f4f24', '#432818'],
  Ink: ['#0b0c10', '#1f2833', '#45535e', '#8796a1', '#c5cdd3', '#f4f6f7', '#c1121f', '#003049'],
};

export function Palette({ editor }: { editor: Editor }) {
  const [removing, setRemoving] = useState(false);
  const { palette, settings } = editor;
  const current = solidOf(editor.currentStyle[settings.paintTarget]);
  const pick = (color: string, i: number) => {
    if (removing) editor.setPalette(palette.toSpliced(i, 1));
    else editor.setPaint(settings.paintTarget, color);
  };
  return (
    <section>
      <h2>Palette</h2>
      <div class="choice" role="group" aria-label="Palette applies to">
        <span>Apply to</span>
        {(['fill', 'stroke'] as const).map((t) => (
          <button
            type="button"
            key={t}
            aria-pressed={settings.paintTarget === t}
            onClick={() => editor.updateSettings({ paintTarget: t })}
          >
            {t}
          </button>
        ))}
      </div>
      <div class={removing ? 'swatches removing' : 'swatches'}>
        {palette.map((c, i) => (
          <button
            type="button"
            key={`${c}-${i}`}
            style={{ background: c }}
            aria-label={`${removing ? 'Remove' : 'Use'} ${c}`}
            aria-pressed={!removing && c === current}
            onClick={() => pick(c, i)}
          />
        ))}
      </div>
      <div class="buttons text">
        <TextButton
          disabled={!current || palette.includes(current)}
          onClick={() => editor.setPalette([...palette, current!])}
        >
          Add current
        </TextButton>
        <TextButton onClick={() => setRemoving(!removing)}>{removing ? 'Done' : 'Remove…'}</TextButton>
        <select
          aria-label="Load a palette"
          value=""
          onChange={(e) => {
            const preset = PRESETS[e.currentTarget.value];
            e.currentTarget.value = '';
            if (preset) editor.setPalette(preset);
          }}
        >
          <option value="">Load…</option>
          {Object.keys(PRESETS).map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </div>
    </section>
  );
}
