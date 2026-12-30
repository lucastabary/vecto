import type { Editor } from '../editor';
import { IconButton, TextField } from './controls';

export function Layers({ editor }: { editor: Editor }) {
  const { layers } = editor.doc;
  const active = layers.findIndex((l) => l.id === editor.activeLayer);
  const layer = layers[active];
  return (
    <section>
      <h2>Layers</h2>
      <ul class="layers">
        {layers.toReversed().map((l) => (
          <li key={l.id} class={l === layer ? 'active' : ''} onPointerDown={() => editor.setActiveLayer(l.id)}>
            <IconButton
              icon={l.visible ? 'eye' : 'eyeOff'}
              label={l.visible ? `Hide ${l.name}` : `Show ${l.name}`}
              onClick={() => editor.updateLayer(l.id, { visible: !l.visible })}
            />
            <TextField
              label="Layer name"
              value={l.name}
              onCommit={(name) => editor.updateLayer(l.id, { name })}
            />
            <IconButton
              icon={l.locked ? 'lock' : 'unlock'}
              label={l.locked ? `Unlock ${l.name}` : `Lock ${l.name}`}
              onClick={() => editor.updateLayer(l.id, { locked: !l.locked })}
            />
          </li>
        ))}
      </ul>
      <div class="buttons">
        <IconButton icon="plus" label="Add a layer" onClick={() => editor.addLayer()} />
        <IconButton
          icon="up"
          label="Move the layer up"
          disabled={active === layers.length - 1}
          onClick={() => editor.moveLayer(layer.id, 1)}
        />
        <IconButton
          icon="down"
          label="Move the layer down"
          disabled={active === 0}
          onClick={() => editor.moveLayer(layer.id, -1)}
        />
        <IconButton
          icon="moveHere"
          label="Move the selection to this layer"
          disabled={editor.selection.size === 0 || !layer.visible || layer.locked}
          onClick={() => editor.moveSelectionToLayer(layer.id)}
        />
        <IconButton
          icon="trash"
          label="Delete the layer"
          disabled={layers.length < 2}
          onClick={() => editor.deleteLayer(layer.id)}
        />
      </div>
    </section>
  );
}
