import type { ComponentChildren } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { Icon, type IconName } from './icons';

export function IconButton(props: {
  icon: IconName;
  label: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      class="icon-button"
      aria-label={props.label}
      title={props.label}
      aria-pressed={props.active}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      <Icon name={props.icon} />
    </button>
  );
}

export const TextButton = (props: {
  onClick: () => void;
  children: ComponentChildren;
  disabled?: boolean;
  primary?: boolean;
}) => (
  <button
    type="button"
    class={props.primary ? 'text-button primary' : 'text-button'}
    disabled={props.disabled}
    onClick={props.onClick}
  >
    {props.children}
  </button>
);

/** Button that opens the file picker. */
export function FileButton(props: { accept: string; onFile: (file: File) => void; children: ComponentChildren }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <TextButton onClick={() => input.current!.click()}>{props.children}</TextButton>
      <input
        ref={input}
        type="file"
        accept={props.accept}
        hidden
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = ''; // so that the same file can be chosen again
          if (file) props.onFile(file);
        }}
      />
    </>
  );
}

/** Text field that only reports its value once editing is over. Escape restores it. */
function useDraft(value: string, commit: (text: string) => void) {
  // A draft only holds for the value it was started from: it is dropped when that one changes.
  const [state, setState] = useState<{ from: string; text: string } | null>(null);
  const draft = state?.from === value ? state.text : null;
  const setDraft = (text: string | null) => setState(text === null ? null : { from: value, text });
  return {
    value: draft ?? value,
    onInput: (e: { currentTarget: HTMLInputElement }) => setDraft(e.currentTarget.value),
    onBlur: () => {
      if (draft !== null && draft !== value) commit(draft);
      setDraft(null);
    },
    onKeyDown: (e: KeyboardEvent & { currentTarget: HTMLInputElement }) => {
      if (e.key === 'Escape') setDraft(null);
      if (e.key === 'Enter') e.currentTarget.blur();
      e.stopPropagation();
    },
  };
}

export function TextField(props: { label: string; value: string; onCommit: (v: string) => void; class?: string }) {
  const field = useDraft(props.value, (text) => text.trim() && props.onCommit(text.trim()));
  return <input type="text" class={props.class} aria-label={props.label} {...field} />;
}

export function NumberField(props: {
  label: string;
  /** Short visible label. */
  tag: string;
  value: number;
  min?: number;
  max?: number;
  disabled?: boolean;
  onCommit: (v: number) => void;
}) {
  const { min = -Infinity, max = Infinity } = props;
  const field = useDraft(String(Math.round(props.value * 100) / 100), (text) => {
    const n = Number(text.replace(',', '.'));
    if (text.trim() !== '' && Number.isFinite(n)) props.onCommit(Math.min(max, Math.max(min, n)));
  });
  return (
    <label class="number">
      <span>{props.tag}</span>
      <input type="text" inputMode="decimal" aria-label={props.label} disabled={props.disabled} {...field} />
    </label>
  );
}
