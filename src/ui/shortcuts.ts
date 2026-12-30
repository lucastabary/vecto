import { vec } from '../core/geom';
import type { Editor, ToolName } from '../editor';
import type { Toolbox } from '../tools/toolbox';

export const TOOLS: { name: Exclude<ToolName, 'reference'>; label: string; key: string }[] = [
  { name: 'select', label: 'Select', key: 'v' },
  { name: 'node', label: 'Edit nodes', key: 'a' },
  { name: 'pen', label: 'Pen', key: 'p' },
  { name: 'pencil', label: 'Pencil', key: 'n' },
  { name: 'brush', label: 'Brush', key: 'b' },
  { name: 'rect', label: 'Rectangle', key: 'm' },
  { name: 'ellipse', label: 'Ellipse', key: 'l' },
  { name: 'text', label: 'Text', key: 't' },
  { name: 'eraser', label: 'Eraser', key: 'e' },
  { name: 'knife', label: 'Knife', key: 'k' },
  { name: 'gradient', label: 'Gradient', key: 'g' },
  { name: 'eyedropper', label: 'Eyedropper', key: 'i' },
];

/** Keyboard shortcuts, for an iPad keyboard or a computer. Returns a cleanup function. */
export function bindShortcuts(editor: Editor, toolbox: Toolbox): () => void {
  const onKey = (e: KeyboardEvent) => {
    if ((e.target as Element).matches?.('input, textarea, select') || document.querySelector('dialog[open]')) return;
    const action = e.metaKey || e.ctrlKey ? commandFor(e, editor) : keyFor(e, editor, toolbox);
    if (!action) return;
    e.preventDefault();
    action();
  };
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}

function commandFor(e: KeyboardEvent, editor: Editor): (() => void) | null {
  switch (e.key.toLowerCase()) {
    case 'z':
      return () => (e.shiftKey ? editor.redo() : editor.undo());
    case 'y':
      return () => editor.redo();
    case 'a':
      return () => editor.selectAll();
    case 'c':
      return () => editor.copy();
    case 'x':
      return () => {
        editor.copy();
        editor.deleteSelection();
      };
    case 'v':
      return () => editor.paste();
    case 'd':
      return () => editor.duplicate();
    case 'g':
      return () => (e.shiftKey ? editor.ungroup() : editor.group());
    case '0':
      return () => editor.zoomToFit();
    case '=':
    case '+':
      return () => editor.zoomBy(1.25);
    case '-':
      return () => editor.zoomBy(0.8);
    case ']':
      return () => editor.arrange(e.shiftKey ? 'front' : 'forward');
    case '[':
      return () => editor.arrange(e.shiftKey ? 'back' : 'backward');
    default:
      return null;
  }
}

function keyFor(e: KeyboardEvent, editor: Editor, toolbox: Toolbox): (() => void) | null {
  const step = e.shiftKey ? 10 : 1;
  switch (e.key) {
    case 'Backspace':
    case 'Delete':
      return () => editor.deleteSelection();
    case 'Escape':
      return () => {
        const { current } = toolbox;
        if (editor.previewing) current.cancel();
        else if (current.busy) current.finish!();
        else if (editor.nodes.size > 0) editor.selectNodes([]);
        else editor.select([]);
      };
    case 'Enter':
      // Keep the native behaviour of a focused button.
      return toolbox.current.busy ? () => toolbox.current.finish!() : null;
    case 'ArrowLeft':
      return () => editor.nudge(vec(-step, 0));
    case 'ArrowRight':
      return () => editor.nudge(vec(step, 0));
    case 'ArrowUp':
      return () => editor.nudge(vec(0, -step));
    case 'ArrowDown':
      return () => editor.nudge(vec(0, step));
    default: {
      const tool = TOOLS.find((t) => t.key === e.key.toLowerCase());
      return tool ? () => editor.setTool(tool.name) : null;
    }
  }
}
