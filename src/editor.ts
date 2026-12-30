import {
  type Arrange,
  type BooleanOp,
  type Doc,
  type Layer,
  type Reference,
  type Shape,
  type Style,
  DEFAULT_STYLE,
  addShapes,
  allShapes,
  arrange,
  cloneShapes,
  editableShapes,
  expandGroups,
  findShape,
  newId,
  newLayer,
  outlineOf,
  selectedShapes,
  shapeBounds,
  shapesBounds,
  transformShape,
  updateLayer,
  updateShapes,
  withPaths,
} from './core/document';
import { type Box, type Matrix, type Vec, scaling, translation, vec } from './core/geom';
import type { Join } from './core/offset';
import { type Gradient, type Paint, fitGradient, isGradient, solidOf } from './core/paint';
import { type SubPath, insertAnchor, removeAnchors, toCorner, toSmooth } from './core/path';
import { type SnapTargets, collectTargets } from './core/snap';
import type { Text } from './core/text';

export type ToolName =
  | 'select'
  | 'node'
  | 'pen'
  | 'pencil'
  | 'brush'
  | 'rect'
  | 'ellipse'
  | 'text'
  | 'eraser'
  | 'knife'
  | 'gradient'
  | 'eyedropper'
  | 'reference';

export type PaintTarget = 'fill' | 'stroke';

/** Identifies an anchor: shape id, subpath index, anchor index. */
export type NodeKey = `${string}/${number}/${number}`;
export const nodeKey = (shape: string, sub: number, index: number): NodeKey => `${shape}/${sub}/${index}`;
export const parseNode = (key: NodeKey): { shape: string; sub: number; index: number } => {
  const [shape, sub, index] = key.split('/');
  return { shape, sub: Number(sub), index: Number(index) };
};

export type Align = 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom';

export interface View {
  readonly zoom: number;
  /** Screen position, in CSS pixels, of the document origin. */
  readonly offset: Vec;
}

export interface Settings {
  readonly snapObjects: boolean;
  readonly grid: boolean;
  readonly gridStep: number;
  /** Fingers pan instead of drawing. Turned on by the first contact of a pen. */
  readonly fingerPans: boolean;
  /** Diameter of the eraser, in document units. */
  readonly eraserSize: number;
  /** What the palette and the eyedropper change. */
  readonly paintTarget: PaintTarget;
}

export const DEFAULT_PALETTE: readonly string[] = [
  '#1b1d22', '#ffffff', '#8a8f98', '#d6336c', '#e4572e', '#f2b84b',
  '#5a9e6f', '#2f6f73', '#1f6feb', '#6f4bd8', '#f6d9a8', '#8c5a3c',
];

const HISTORY_LIMIT = 300;
const MIN_ZOOM = 0.05;
const MAX_ZOOM = 64;

/** Several shapes made of parts of one. The first one keeps its id. */
const splitShape = (s: Shape, parts: readonly (readonly SubPath[])[]): Shape[] =>
  parts.map((p, i) => ({ ...withPaths(s, p), id: i === 0 ? s.id : newId() }));

/**
 * Application state plus every operation the UI and the tools can perform.
 *
 * Document edits come in two flavours: `commit` records an undo step, while
 * `preview` shows a transient state during a gesture. The first preview keeps
 * the document it started from, so a whole drag ends up as one undo step and
 * can be cancelled at any time.
 */
export class Editor {
  doc: Doc;
  tool: ToolName = 'select';
  selection: ReadonlySet<string> = new Set();
  nodes: ReadonlySet<NodeKey> = new Set();
  activeLayer: string;
  /** Style given to new shapes. */
  style: Style = DEFAULT_STYLE;
  view: View = { zoom: 1, offset: vec(0, 0) };
  viewport = { width: 0, height: 0 };
  settings: Settings = { snapObjects: true, grid: false, gridStep: 16, fingerPans: false, eraserSize: 24, paintTarget: 'fill' };
  /** On-screen modifier buttons, combined with the keyboard ones. */
  modifiers = { shift: false, alt: false };

  notice: { readonly text: string } | null = null;
  /** Text being typed. */
  editingText: string | null = null;
  lastText: Text | null = null;
  /** Reads the canvas; provided by the renderer once it exists. */
  colorAt: (screen: Vec) => string | null = () => null;
  /** Tool to go back to after a one-shot tool such as the eyedropper. */
  private previousTool: ToolName = 'select';

  private past: Doc[] = [];
  private future: Doc[] = [];
  private baseline: Doc | null = null;
  private clipboard: readonly Shape[] = [];
  private listeners = new Set<() => void>();

  constructor(doc: Doc) {
    this.doc = doc;
    this.activeLayer = doc.layers[doc.layers.length - 1].id;
  }

  subscribe(f: () => void): () => void {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  }

  changed(): void {
    for (const f of this.listeners) f();
  }

  // --- History ---------------------------------------------------------------

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  /** True while a gesture shows a document that is not recorded yet. */
  get previewing(): boolean {
    return this.baseline !== null;
  }

  preview(doc: Doc): void {
    this.baseline ??= this.doc;
    this.doc = doc;
    this.changed();
  }

  commit(doc: Doc = this.doc): void {
    const before = this.baseline ?? this.doc;
    this.baseline = null;
    if (doc !== before) {
      this.past.push(before);
      if (this.past.length > HISTORY_LIMIT) this.past.shift();
      this.future = [];
    }
    this.setDoc(doc);
  }

  cancelPreview(): void {
    if (!this.baseline) return;
    const doc = this.baseline;
    this.baseline = null;
    this.setDoc(doc);
  }

  /** Replace the document without an undo step, to clean up after a tool. */
  amend(doc: Doc): void {
    this.setDoc(doc);
  }

  undo(): void {
    this.cancelPreview();
    const doc = this.past.pop();
    if (!doc) return;
    this.future.push(this.doc);
    this.setDoc(doc);
  }

  redo(): void {
    this.cancelPreview();
    const doc = this.future.pop();
    if (!doc) return;
    this.past.push(this.doc);
    this.setDoc(doc);
  }

  load(doc: Doc): void {
    this.past = [];
    this.future = [];
    this.baseline = null;
    this.selection = new Set();
    this.nodes = new Set();
    this.activeLayer = doc.layers[doc.layers.length - 1].id;
    this.setDoc(doc);
    this.zoomToFit();
  }

  /** Install a document and drop references to things it no longer contains. */
  private setDoc(doc: Doc): void {
    this.doc = doc;
    const shapes = new Map(allShapes(doc).map((s) => [s.id, s]));
    if ([...this.selection].some((id) => !shapes.has(id))) {
      this.selection = new Set([...this.selection].filter((id) => shapes.has(id)));
    }
    const nodeExists = (key: NodeKey) => {
      const { shape, sub, index } = parseNode(key);
      return shapes.get(shape)?.subpaths[sub]?.anchors[index] !== undefined;
    };
    if ([...this.nodes].some((k) => !nodeExists(k))) {
      this.nodes = new Set([...this.nodes].filter(nodeExists));
    }
    if (this.editingText && !shapes.has(this.editingText)) this.editingText = null;
    if (!doc.layers.some((l) => l.id === this.activeLayer)) {
      this.activeLayer = doc.layers[doc.layers.length - 1].id;
    }
    this.changed();
  }

  // --- View ------------------------------------------------------------------

  toDoc(p: Vec): Vec {
    const { zoom, offset } = this.view;
    return vec((p.x - offset.x) / zoom, (p.y - offset.y) / zoom);
  }

  toScreen(p: Vec): Vec {
    const { zoom, offset } = this.view;
    return vec(p.x * zoom + offset.x, p.y * zoom + offset.y);
  }

  /** Set the zoom so that the document point `anchor` lands on the screen point `at`. */
  setView(zoom: number, anchor: Vec, at: Vec): void {
    const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
    this.view = { zoom: z, offset: vec(at.x - anchor.x * z, at.y - anchor.y * z) };
    this.changed();
  }

  zoomBy(factor: number, at = vec(this.viewport.width / 2, this.viewport.height / 2)): void {
    this.setView(this.view.zoom * factor, this.toDoc(at), at);
  }

  panBy(d: Vec): void {
    const { zoom, offset } = this.view;
    this.view = { zoom, offset: vec(offset.x + d.x, offset.y + d.y) };
    this.changed();
  }

  zoomToFit(): void {
    const { width, height } = this.viewport;
    if (width === 0 || height === 0) return;
    const margin = 32;
    const zoom = Math.min(
      (width - 2 * margin) / this.doc.width,
      (height - 2 * margin) / this.doc.height,
    );
    this.setView(zoom, vec(this.doc.width / 2, this.doc.height / 2), vec(width / 2, height / 2));
  }

  // --- Selection and tools ---------------------------------------------------

  setTool(tool: ToolName): void {
    if (this.editingText) this.finishText();
    if (tool !== this.tool) this.previousTool = this.tool;
    this.tool = tool;
    if (tool !== 'node') this.nodes = new Set();
    this.changed();
  }

  backToPreviousTool(): void {
    this.setTool(this.previousTool);
  }

  select(ids: Iterable<string>): void {
    this.selection = expandGroups(this.doc, new Set(ids));
    this.nodes = new Set([...this.nodes].filter((k) => this.selection.has(parseNode(k).shape)));
    this.changed();
  }

  selectNodes(nodes: Iterable<NodeKey>): void {
    this.nodes = new Set(nodes);
    this.changed();
  }

  selectAll(): void {
    if (this.tool === 'node' && this.selection.size > 0) {
      this.selectNodes(
        this.selected.filter((s) => !s.text).flatMap((s) =>
          s.subpaths.flatMap((sp, i) => sp.anchors.map((_, j) => nodeKey(s.id, i, j))),
        ),
      );
    } else {
      this.select(editableShapes(this.doc).map((s) => s.id));
    }
  }

  get selected(): Shape[] {
    return selectedShapes(this.doc, this.selection);
  }

  updateSettings(patch: Partial<Settings>): void {
    this.settings = { ...this.settings, ...patch };
    this.changed();
  }

  setModifier(name: 'shift' | 'alt', on: boolean): void {
    this.modifiers = { ...this.modifiers, [name]: on };
    this.changed();
  }

  snapTargets(exclude: ReadonlySet<string> = new Set()): SnapTargets {
    const { snapObjects, grid, gridStep } = this.settings;
    return collectTargets(this.doc, exclude, { objects: snapObjects, grid: grid ? gridStep : 0 });
  }

  /** Show a short message to the user. */
  notify(text: string): void {
    this.notice = { text };
    this.changed();
  }

  /** Layer that receives new shapes, or null when it is hidden or locked. */
  get drawingLayer(): Layer | null {
    const layer = this.doc.layers.find((l) => l.id === this.activeLayer);
    return layer && layer.visible && !layer.locked ? layer : null;
  }

  /** Same as `drawingLayer`, but tells the user why nothing gets drawn. */
  requireDrawingLayer(): Layer | null {
    const layer = this.drawingLayer;
    if (!layer) this.notify('The active layer is hidden or locked');
    return layer;
  }

  // --- Operations on shapes --------------------------------------------------

  private editSelection(f: (s: Shape) => Shape | null): void {
    if (this.selection.size > 0) this.commit(updateShapes(this.doc, this.selection, f));
  }

  /** Restyle the selection, and use the same style for the next shapes. */
  setStyle(patch: Partial<Style>, live = false): void {
    this.style = { ...this.style, ...patch };
    if (this.selection.size === 0) return this.changed();
    const doc = updateShapes(this.doc, this.selection, (s) => ({ ...s, style: { ...s.style, ...patch } }));
    if (live) this.preview(doc);
    else this.commit(doc);
  }

  /** Set a solid colour or no paint at all. */
  setPaint(target: PaintTarget, color: string | null, live = false): void {
    this.setStyle({ [target]: color }, live);
  }

  /** Switch the fill to a gradient, fitted to each shape, starting from its current colours. */
  setGradientKind(kind: Gradient['kind'], live = false): void {
    const convert = (fill: Paint | null): Gradient => {
      const color = solidOf(fill) ?? this.palette[0];
      return isGradient(fill)
        ? { ...fill, kind }
        : {
            kind,
            stops: [
              { offset: 0, color, opacity: 1 },
              { offset: 1, color: '#ffffff', opacity: 1 },
            ],
            from: vec(0, 0),
            to: vec(1, 0),
            side: vec(0, 1),
          };
    };
    this.style = { ...this.style, fill: convert(this.currentStyle.fill) };
    if (this.selection.size === 0) return this.changed();
    const doc = updateShapes(this.doc, this.selection, (s) => {
      const box = shapeBounds(s);
      const g = convert(s.style.fill);
      return { ...s, style: { ...s.style, fill: box ? fitGradient(g, box) : g } };
    });
    if (live) this.preview(doc);
    else this.commit(doc);
  }

  /** Change the gradients of the selection, or the one waiting for the next shape. */
  updateGradient(f: (g: Gradient) => Gradient, live = false): void {
    const apply = (fill: Paint | null) => (isGradient(fill) ? f(fill) : fill);
    this.style = { ...this.style, fill: apply(this.currentStyle.fill) };
    if (this.selection.size === 0) return this.changed();
    const doc = updateShapes(this.doc, this.selection, (s) => ({
      ...s,
      style: { ...s.style, fill: apply(s.style.fill) },
    }));
    if (live) this.preview(doc);
    else this.commit(doc);
  }

  /** Style shown in the inspector: the selection's topmost shape, else the default. */
  get currentStyle(): Style {
    return this.selected.at(-1)?.style ?? this.style;
  }

  /** Round the selected nodes or, outside the node tool, every corner of the selection. */
  setCornerRadius(radius: number): void {
    const nodes = this.tool === 'node' && this.nodes.size > 0 ? this.nodes : null;
    this.editSelection((s) => {
      if (s.text) return s;
      const subpaths = s.subpaths.map((sp, i) => ({
        ...sp,
        anchors: sp.anchors.map((a, j) =>
          a.smooth || (nodes && !nodes.has(nodeKey(s.id, i, j))) ? a : { ...a, radius: radius || undefined },
        ),
      }));
      return { ...s, subpaths };
    });
  }

  /** Radius shown in the inspector, or null when there is no corner to round. */
  get cornerRadius(): number | null {
    const nodes = this.tool === 'node' && this.nodes.size > 0 ? this.nodes : null;
    let found: number | null = null;
    for (const s of this.selected) {
      if (s.text) continue;
      s.subpaths.forEach((sp, i) =>
        sp.anchors.forEach((a, j) => {
          if (!a.smooth && (!nodes || nodes.has(nodeKey(s.id, i, j)))) found ??= a.radius ?? 0;
        }),
      );
    }
    return found;
  }

  deleteSelection(): void {
    if (this.tool === 'node' && this.nodes.size > 0) this.deleteNodes();
    else this.editSelection(() => null);
  }

  transformSelection(m: Matrix): void {
    this.editSelection((s) => transformShape(s, m));
  }

  nudge(d: Vec): void {
    this.transformSelection(translation(d));
  }

  /** Move or resize the selection to exact bounds. */
  setBounds(patch: Partial<{ x: number; y: number; width: number; height: number }>): void {
    const b = shapesBounds(this.selected);
    if (!b) return;
    const width = b.maxX - b.minX;
    const height = b.maxY - b.minY;
    const sx = patch.width !== undefined && width > 0 ? patch.width / width : 1;
    const sy = patch.height !== undefined && height > 0 ? patch.height / height : 1;
    const d = vec((patch.x ?? b.minX) - b.minX, (patch.y ?? b.minY) - b.minY);
    const origin = vec(b.minX, b.minY);
    this.editSelection((s) => transformShape(transformShape(s, scaling(sx, sy, origin)), translation(d)));
  }

  arrange(how: Arrange): void {
    if (this.selection.size > 0) this.commit(arrange(this.doc, this.selection, how));
  }

  /** Units that align and distribute move as a whole: single shapes or groups. */
  private units(): { ids: Set<string>; box: Box }[] {
    const units = new Map<string, Shape[]>();
    for (const s of this.selected) {
      const key = s.group ?? s.id;
      units.set(key, [...(units.get(key) ?? []), s]);
    }
    return [...units.values()].flatMap((shapes) => {
      const box = shapesBounds(shapes);
      return box ? [{ ids: new Set(shapes.map((s) => s.id)), box }] : [];
    });
  }

  private moveUnits(moves: { ids: Set<string>; by: Vec }[]): void {
    this.commit(
      moves.reduce(
        (doc, { ids, by }) => updateShapes(doc, ids, (s) => transformShape(s, translation(by))),
        this.doc,
      ),
    );
  }

  /** Align to the selection's bounds, or to the artboard when a single unit is selected. */
  align(how: Align): void {
    const units = this.units();
    if (units.length === 0) return;
    const ref: Box =
      units.length > 1
        ? shapesBounds(this.selected)!
        : { minX: 0, minY: 0, maxX: this.doc.width, maxY: this.doc.height };
    const offset = (b: Box): Vec => {
      switch (how) {
        case 'left':
          return vec(ref.minX - b.minX, 0);
        case 'right':
          return vec(ref.maxX - b.maxX, 0);
        case 'centerX':
          return vec((ref.minX + ref.maxX - b.minX - b.maxX) / 2, 0);
        case 'top':
          return vec(0, ref.minY - b.minY);
        case 'bottom':
          return vec(0, ref.maxY - b.maxY);
        case 'centerY':
          return vec(0, (ref.minY + ref.maxY - b.minY - b.maxY) / 2);
      }
    };
    this.moveUnits(units.map(({ ids, box }) => ({ ids, by: offset(box) })));
  }

  /** Equalise the gaps between units, leaving the two outer ones in place. */
  distribute(axis: 'x' | 'y'): void {
    const [lo, hi] = axis === 'x' ? (['minX', 'maxX'] as const) : (['minY', 'maxY'] as const);
    const units = this.units().sort((a, b) => a.box[lo] + a.box[hi] - b.box[lo] - b.box[hi]);
    if (units.length < 3) return;
    const start = units[0].box[lo];
    const end = units[units.length - 1].box[hi];
    const filled = units.reduce((sum, u) => sum + u.box[hi] - u.box[lo], 0);
    const gap = (end - start - filled) / (units.length - 1);
    let cursor = start;
    this.moveUnits(
      units.map(({ ids, box }) => {
        const d = cursor - box[lo];
        cursor += box[hi] - box[lo] + gap;
        return { ids, by: axis === 'x' ? vec(d, 0) : vec(0, d) };
      }),
    );
  }

  group(): void {
    const id = newId();
    if (this.selection.size > 1) this.editSelection((s) => ({ ...s, group: id }));
  }

  ungroup(): void {
    this.editSelection((s) => ({ ...s, group: null }));
  }

  private insertCopies(shapes: readonly Shape[], offset: Vec): void {
    const layer = this.drawingLayer;
    if (!layer || shapes.length === 0) return;
    const copies = cloneShapes(shapes).map((s) => transformShape(s, translation(offset)));
    this.commit(addShapes(this.doc, layer.id, copies));
    this.select(copies.map((s) => s.id));
  }

  duplicate(): void {
    this.insertCopies(this.selected, vec(16, 16));
  }

  copy(): void {
    if (this.selection.size > 0) this.clipboard = this.selected;
  }

  paste(): void {
    this.insertCopies(this.clipboard, vec(16, 16));
  }

  /** Replace the selected shapes with their combination, styled like the bottom one. */
  async combine(op: BooleanOp): Promise<void> {
    const doc = this.doc;
    const shapes = this.selected;
    if (shapes.length < 2) return;
    const { combine } = await import('./core/ops');
    if (this.doc !== doc) return; // edited while the module was loading
    const subpaths = combine(shapes, op);
    const [bottom] = shapes;
    const ids = new Set(shapes.map((s) => s.id));
    this.commit(
      updateShapes(doc, ids, (s) =>
        s.id === bottom.id && subpaths.length > 0 ? { ...withPaths(s, subpaths), fillRule: 'nonzero' } : null,
      ),
    );
  }

  /** Merge into one compound path without computing intersections, or split it back. */
  makeCompound(): void {
    const shapes = this.selected;
    if (shapes.length < 2) return;
    const [bottom] = shapes;
    this.editSelection((s) =>
      s.id === bottom.id
        ? { ...withPaths(s, shapes.flatMap((x) => x.subpaths)), fillRule: 'evenodd' }
        : null,
    );
  }

  releaseCompound(): void {
    const parts = new Map(
      this.selected
        .filter((s) => s.subpaths.length > 1 && !s.text)
        .map((s) => [s.id, splitShape(s, s.subpaths.map((sp) => [sp]))]),
    );
    this.replaceShapes(parts);
  }

  /** Put other shapes in the place of some, keeping the selection on what remains of it. */
  replaceShapes(parts: ReadonlyMap<string, readonly Shape[]>): void {
    if (parts.size === 0) return;
    const selection = [...this.selection].flatMap((id) => parts.get(id)?.map((s) => s.id) ?? [id]);
    this.commit({
      ...this.doc,
      layers: this.doc.layers.map((l) => ({
        ...l,
        shapes: l.shapes.flatMap((s) => parts.get(s.id) ?? [s]),
      })),
    });
    this.select(selection);
  }

  /**
   * Turn texts and rounded corners into plain nodes. A text gives one shape per
   * letter, holes included, in a group.
   */
  async convertToCurves(): Promise<void> {
    const { pieces } = await import('./core/ops');
    const parts = new Map<string, Shape[]>();
    for (const s of this.selected) {
      if (s.text) {
        const letters = splitShape(s, pieces(s.subpaths));
        const group = s.group ?? newId();
        parts.set(s.id, letters.map((l) => ({ ...l, group: letters.length > 1 ? group : s.group })));
      } else if (outlineOf(s) !== s.subpaths) {
        parts.set(s.id, [withPaths(s, outlineOf(s))]);
      }
    }
    this.replaceShapes(parts);
  }

  /** Add a grown (or shrunk) copy of each selected shape, below (or above) it. */
  async offsetSelection(distance: number, join: Join): Promise<void> {
    if (distance === 0 || this.selection.size === 0) return;
    const { offsetPath } = await import('./core/ops');
    const added: string[] = [];
    const parts = new Map<string, Shape[]>();
    for (const s of this.selected) {
      const subpaths = offsetPath(s, distance, join);
      if (subpaths.length === 0) continue;
      const band = !s.style.fill && s.subpaths.every((sp) => !sp.closed);
      const copy: Shape = {
        ...withPaths(s, subpaths),
        id: newId(),
        fillRule: 'nonzero',
        style: band ? { ...s.style, fill: s.style.stroke, stroke: null } : s.style,
      };
      added.push(copy.id);
      parts.set(s.id, distance > 0 ? [copy, s] : [s, copy]);
    }
    if (parts.size === 0) return this.notify('The shape is too small for this offset');
    this.replaceShapes(parts);
    this.select(added);
  }

  /** Erase along a path: only in the selection when there is one, else everywhere. */
  async erase(path: SubPath): Promise<void> {
    const { erase, eraserAlong } = await import('./core/ops');
    const eraser = eraserAlong(path, this.settings.eraserSize / 2);
    const targets = editableShapes(this.doc).filter((s) => this.selection.size === 0 || this.selection.has(s.id));
    const parts = new Map<string, Shape[]>();
    for (const s of targets) {
      const left = erase(s, eraser);
      if (left) parts.set(s.id, splitShape(s, left));
    }
    this.replaceShapes(parts);
  }

  /** Cut along a segment: only the selection when there is one, else everything it crosses. */
  async slice(a: Vec, b: Vec): Promise<void> {
    const { slice } = await import('./core/ops');
    const targets = editableShapes(this.doc).filter((s) => this.selection.size === 0 || this.selection.has(s.id));
    const parts = new Map<string, Shape[]>();
    for (const s of targets) {
      const cut = slice(s, a, b);
      if (cut) parts.set(s.id, splitShape(s, cut));
    }
    if (parts.size === 0) return this.notify('The cut must go across a shape');
    this.replaceShapes(parts);
  }

  /** Add shapes from another file as one group. */
  insert(shapes: readonly Shape[]): void {
    const layer = this.requireDrawingLayer();
    if (!layer || shapes.length === 0) return;
    const group = shapes.length > 1 ? newId() : null;
    const added = shapes.map((s) => ({ ...s, group }));
    this.commit(addShapes(this.doc, layer.id, added));
    this.setTool('select');
    this.select(added.map((s) => s.id));
  }

  editText(id: string): void {
    this.editingText = id;
    this.changed();
  }

  /** Show a new version of a text while it is being typed or restyled. */
  previewText(id: string, text: Text, subpaths: readonly SubPath[]): void {
    this.lastText = text;
    this.preview(updateShapes(this.doc, new Set([id]), (s) => ({ ...s, text, subpaths })));
  }

  /** Record the text being edited as one undo step, or drop it when it is empty. */
  finishText(): void {
    const id = this.editingText;
    this.editingText = null;
    const shape = findShape(this.doc, id);
    if (shape?.text && shape.text.content.trim() === '') {
      this.cancelPreview();
      // Emptying a text that existed before deletes it.
      if (findShape(this.doc, id)) this.commit(updateShapes(this.doc, new Set([shape.id]), () => null));
      else this.changed();
    } else if (this.previewing) {
      this.commit();
    } else {
      this.changed();
    }
  }

  // --- Operations on nodes ---------------------------------------------------

  /** Selected anchor indices, by shape id then subpath index. */
  private nodesBySubPath(): Map<string, Map<number, Set<number>>> {
    const out = new Map<string, Map<number, Set<number>>>();
    for (const key of this.nodes) {
      const { shape, sub, index } = parseNode(key);
      if (!out.has(shape)) out.set(shape, new Map());
      const subs = out.get(shape)!;
      if (!subs.has(sub)) subs.set(sub, new Set());
      subs.get(sub)!.add(index);
    }
    return out;
  }

  private editNodes(f: (s: SubPath, indices: Set<number>) => SubPath | null): void {
    const nodes = this.nodesBySubPath();
    if (nodes.size === 0) return;
    this.commit(
      updateShapes(this.doc, new Set(nodes.keys()), (s) => {
        const subpaths = s.subpaths.flatMap((sp, i) => {
          const indices = nodes.get(s.id)!.get(i);
          const next = indices ? f(sp, indices) : sp;
          return next ? [next] : [];
        });
        return subpaths.length > 0 ? withPaths(s, subpaths) : null;
      }),
    );
  }

  deleteNodes(): void {
    this.editNodes(removeAnchors);
    this.selectNodes([]);
  }

  setNodesSmooth(smooth: boolean): void {
    this.editNodes((s, indices) => [...indices].reduce(smooth ? toSmooth : toCorner, s));
  }

  /** Add an anchor in the middle of each segment whose two ends are selected. */
  subdivide(): void {
    const added: NodeKey[] = [];
    const nodes = this.nodesBySubPath();
    this.editNodes((s, indices) => {
      const n = s.anchors.length;
      let out = s;
      // Backwards, so that insertions do not shift the segments still to process.
      for (let i = s.closed ? n - 1 : n - 2; i >= 0; i--) {
        if (indices.has(i) && indices.has((i + 1) % n)) out = insertAnchor(out, i, 0.5);
      }
      return out;
    });
    for (const [id, subs] of nodes) {
      const shape = this.selected.find((s) => s.id === id);
      for (const sub of subs.keys()) {
        shape?.subpaths[sub]?.anchors.forEach((_, i) => added.push(nodeKey(id, sub, i)));
      }
    }
    this.selectNodes(added);
  }

  /** Close or reopen the paths that own the selected nodes. */
  toggleClosed(): void {
    this.editNodes((s) => (s.anchors.length > 1 ? { ...s, closed: !s.closed } : s));
  }

  // --- Layers and artboard ---------------------------------------------------

  setActiveLayer(id: string): void {
    this.activeLayer = id;
    this.changed();
  }

  addLayer(): void {
    const layer = newLayer(`Layer ${this.doc.layers.length + 1}`);
    const i = this.doc.layers.findIndex((l) => l.id === this.activeLayer);
    this.commit({ ...this.doc, layers: this.doc.layers.toSpliced(i + 1, 0, layer) });
    this.setActiveLayer(layer.id);
  }

  deleteLayer(id: string): void {
    if (this.doc.layers.length < 2) return;
    this.commit({ ...this.doc, layers: this.doc.layers.filter((l) => l.id !== id) });
  }

  updateLayer(id: string, patch: Partial<Pick<Layer, 'name' | 'visible' | 'locked'>>): void {
    this.commit(updateLayer(this.doc, id, (l) => ({ ...l, ...patch })));
    // Hidden or locked shapes cannot stay selected.
    const editable = new Set(editableShapes(this.doc).map((s) => s.id));
    this.select([...this.selection].filter((s) => editable.has(s)));
  }

  moveLayer(id: string, by: 1 | -1): void {
    const i = this.doc.layers.findIndex((l) => l.id === id);
    const j = i + by;
    if (i < 0 || j < 0 || j >= this.doc.layers.length) return;
    const layers = [...this.doc.layers];
    [layers[i], layers[j]] = [layers[j], layers[i]];
    this.commit({ ...this.doc, layers });
  }

  moveSelectionToLayer(id: string): void {
    const moved = this.selected;
    if (moved.length === 0) return;
    this.commit(addShapes(updateShapes(this.doc, this.selection, () => null), id, moved));
    this.activeLayer = id;
    this.select(moved.map((s) => s.id));
  }

  setArtboard(patch: Partial<Pick<Doc, 'name' | 'width' | 'height'>>): void {
    this.commit({ ...this.doc, ...patch });
  }

  get palette(): readonly string[] {
    return this.doc.palette ?? DEFAULT_PALETTE;
  }

  setPalette(palette: readonly string[]): void {
    this.commit({ ...this.doc, palette });
  }

  setReference(reference: Reference | undefined): void {
    this.commit({ ...this.doc, reference });
    if (!reference && this.tool === 'reference') this.setTool('select');
  }

  updateReference(patch: Partial<Reference>, live = false): void {
    const { reference } = this.doc;
    if (!reference) return;
    const doc = { ...this.doc, reference: { ...reference, ...patch } };
    if (live) this.preview(doc);
    else this.commit(doc);
  }

  /** Bounds of the selection, or null. */
  get selectionBounds(): Box | null {
    const shapes = this.selected;
    return shapes.length === 1 ? shapeBounds(shapes[0]) : shapesBounds(shapes);
  }
}
