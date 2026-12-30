import { useEffect, useReducer, useRef, useState } from 'preact/hooks';
import type { Editor } from '../editor';
import { Renderer } from '../render/renderer';
import { Input } from '../tools/input';
import type { Toolbox } from '../tools/toolbox';
import { IconButton, NumberField, TextButton } from './controls';
import { Drawings } from './drawings';
import { ExportDialog } from './export';
import { Inspector } from './inspector';
import { Layers } from './layers';
import { TOOLS, bindShortcuts } from './shortcuts';
import { TextEditor } from './text';

/** Re-render when the editor changes, at most once per display frame. */
function useEditorUpdates(editor: Editor): void {
  const [, update] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    let frame = 0;
    const unsubscribe = editor.subscribe(() => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        update(undefined as never);
      });
    });
    return () => {
      unsubscribe();
      cancelAnimationFrame(frame);
    };
  }, [editor]);
}

/** The drawing surface. Preact only mounts it: painting is the renderer's job. */
function Surface({ editor, toolbox }: { editor: Editor; toolbox: Toolbox }) {
  const container = useRef<HTMLDivElement>(null);
  const scene = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const element = container.current!;
    const renderer = new Renderer(editor, toolbox, scene.current!, overlay.current!);
    const input = new Input(editor, toolbox, element);
    editor.colorAt = (p) => renderer.colorAt(p);
    const unsubscribe = editor.subscribe(renderer.request);
    const unbind = bindShortcuts(editor, toolbox);
    const observer = new ResizeObserver(() => {
      const first = editor.viewport.width === 0;
      editor.viewport = { width: element.clientWidth, height: element.clientHeight };
      if (first) editor.zoomToFit();
      else editor.changed();
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      unbind();
      unsubscribe();
      input.dispose();
      renderer.stop();
    };
  }, [editor, toolbox]);

  return (
    <div ref={container} class={`surface tool-${editor.tool}`}>
      <canvas ref={scene} />
      <canvas ref={overlay} />
    </div>
  );
}

/** Hold-to-use modifier, for the free hand while the other one draws. */
function Modifier(props: { editor: Editor; name: 'shift' | 'alt'; label: string }) {
  const { editor, name } = props;
  const set = (on: boolean) => () => editor.setModifier(name, on);
  return (
    <button
      type="button"
      class="modifier"
      aria-pressed={editor.modifiers[name]}
      onPointerDown={set(true)}
      onPointerUp={set(false)}
      onPointerCancel={set(false)}
      onPointerLeave={set(false)}
      onContextMenu={(e) => e.preventDefault()}
    >
      {props.label}
    </button>
  );
}

const SHIFT_HINT = { select: 'Add / lock', node: 'Add / 45°', pen: '45°', rect: 'Square', ellipse: 'Circle', knife: '45°', gradient: '45°' };
const ALT_HINT = {
  select: 'Copy / centre',
  node: 'Break handle',
  pen: 'Break handle',
  rect: 'From centre',
  ellipse: 'From centre',
  eyedropper: 'Whole style',
};

function ContextBar({ editor, toolbox }: { editor: Editor; toolbox: Toolbox }) {
  const { tool, nodes, selection } = editor;
  if (toolbox.current.busy) {
    return (
      <div class="context-bar">
        <TextButton primary onClick={() => toolbox.current.finish!()}>
          Finish path
        </TextButton>
      </div>
    );
  }
  if (tool === 'node' && nodes.size > 0) {
    return (
      <div class="context-bar">
        <TextButton onClick={() => editor.setNodesSmooth(true)}>Smooth</TextButton>
        <TextButton onClick={() => editor.setNodesSmooth(false)}>Corner</TextButton>
        <TextButton disabled={nodes.size < 2} onClick={() => editor.subdivide()}>
          Add between
        </TextButton>
        <TextButton onClick={() => editor.toggleClosed()}>Open / close</TextButton>
        <TextButton onClick={() => editor.deleteNodes()}>Delete</TextButton>
      </div>
    );
  }
  if (tool === 'eraser') {
    return (
      <div class="context-bar">
        <NumberField
          label="Eraser size"
          tag="Size"
          min={0.5}
          max={1000}
          value={editor.settings.eraserSize}
          onCommit={(eraserSize) => editor.updateSettings({ eraserSize })}
        />
      </div>
    );
  }
  if (tool === 'reference') {
    return (
      <div class="context-bar">
        <TextButton primary onClick={() => editor.setTool('select')}>
          Done moving the image
        </TextButton>
      </div>
    );
  }
  if (tool === 'select' && selection.size > 0) {
    const text = selection.size === 1 && editor.selected[0]?.text ? editor.selected[0] : null;
    return (
      <div class="context-bar">
        {text ? (
          <TextButton onClick={() => editor.editText(text.id)}>Edit text</TextButton>
        ) : (
          <TextButton onClick={() => editor.setTool('node')}>Edit nodes</TextButton>
        )}
        <TextButton onClick={() => editor.duplicate()}>Duplicate</TextButton>
        <TextButton onClick={() => editor.deleteSelection()}>Delete</TextButton>
      </div>
    );
  }
  return null;
}

function Notice({ editor }: { editor: Editor }) {
  const { notice } = editor;
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => {
      editor.notice = null;
      editor.changed();
    }, 3500);
    return () => clearTimeout(timer);
  }, [notice]);
  return (
    <div class="notice" role="status">
      {notice && <span>{notice.text}</span>}
    </div>
  );
}

export function App({ editor, toolbox }: { editor: Editor; toolbox: Toolbox }) {
  useEditorUpdates(editor);
  const [panel, setPanel] = useState(() => window.innerWidth >= 900);
  const [drawings, setDrawings] = useState(false);
  const [exporting, setExporting] = useState(false);
  const { settings, tool } = editor;
  const shiftHint = SHIFT_HINT[tool as keyof typeof SHIFT_HINT];
  const altHint = ALT_HINT[tool as keyof typeof ALT_HINT];

  return (
    <div class={panel ? 'app with-panel' : 'app'}>
      <header class="top-bar">
        <IconButton icon="files" label="Drawings" onClick={() => setDrawings(true)} />
        <span class="title">{editor.doc.name}</span>
        <IconButton icon="undo" label="Undo" disabled={!editor.canUndo} onClick={() => editor.undo()} />
        <IconButton icon="redo" label="Redo" disabled={!editor.canRedo} onClick={() => editor.redo()} />
        <span class="spacer" />
        <IconButton
          icon="magnet"
          label="Snap to objects"
          active={settings.snapObjects}
          onClick={() => editor.updateSettings({ snapObjects: !settings.snapObjects })}
        />
        <IconButton
          icon="grid"
          label="Grid"
          active={settings.grid}
          onClick={() => editor.updateSettings({ grid: !settings.grid })}
        />
        <IconButton
          icon="finger"
          label="Draw with fingers"
          active={!settings.fingerPans}
          onClick={() => editor.updateSettings({ fingerPans: !settings.fingerPans })}
        />
        <button
          type="button"
          class="zoom"
          aria-label={`Fit in window, zoom is ${Math.round(editor.view.zoom * 100)}%`}
          title="Fit in window"
          onClick={() => editor.zoomToFit()}
        >
          {Math.round(editor.view.zoom * 100)}%
        </button>
        <IconButton icon="share" label="Export" onClick={() => setExporting(true)} />
        <IconButton icon="panel" label="Side panel" active={panel} onClick={() => setPanel(!panel)} />
      </header>

      <nav class="tools" aria-label="Tools">
        {TOOLS.map((t) => (
          <IconButton
            key={t.name}
            icon={t.name}
            label={`${t.label} (${t.key.toUpperCase()})`}
            active={tool === t.name}
            onClick={() => editor.setTool(t.name)}
          />
        ))}
      </nav>

      <main>
        <Surface editor={editor} toolbox={toolbox} />
        <div class="modifiers">
          {altHint && <Modifier editor={editor} name="alt" label={altHint} />}
          {shiftHint && <Modifier editor={editor} name="shift" label={shiftHint} />}
        </div>
        {editor.editingText ? (
          <TextEditor key={editor.editingText} editor={editor} id={editor.editingText} />
        ) : (
          <ContextBar editor={editor} toolbox={toolbox} />
        )}
        <Notice editor={editor} />
      </main>

      {panel && (
        <aside class="panel">
          <Inspector editor={editor} />
          <Layers editor={editor} />
        </aside>
      )}

      {exporting && <ExportDialog editor={editor} onClose={() => setExporting(false)} />}
      {drawings && <Drawings editor={editor} onClose={() => setDrawings(false)} />}
    </div>
  );
}
