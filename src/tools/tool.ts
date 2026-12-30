import { type Vec, add, dist } from '../core/geom';
import { type Snap, type SnapTargets, snapPoint } from '../core/snap';
import type { Editor } from '../editor';

export interface ToolEvent {
  /** Position in document coordinates. */
  readonly p: Vec;
  readonly pressure: number;
  /** Constrain, or add to the selection. */
  readonly shift: boolean;
  /** From the centre, duplicate, or break a smooth node. */
  readonly alt: boolean;
  readonly touch: boolean;
  readonly time: number;
}

/**
 * A tool handles one gesture at a time: down, any number of moves, then up or
 * cancel. During the gesture it may only `preview` the document, so that cancel
 * (a second finger landing to pinch, for instance) leaves no trace.
 */
export interface Tool {
  /** Receive every coalesced pointer sample instead of one per frame. */
  readonly continuous?: boolean;
  down(e: ToolEvent): void;
  move(e: ToolEvent): void;
  up(e: ToolEvent): void;
  cancel(): void;
  /** Pointer moving above the surface; null when it leaves. */
  hover?(e: ToolEvent | null): void;
  /** End a multi-gesture operation, such as an open pen path. */
  finish?(): void;
  /** True while there is something to finish. */
  readonly busy?: boolean;
  overlay?(ctx: CanvasRenderingContext2D): void;
}

/** Hit radius in document units. Fingers need larger targets than a pen or a mouse. */
export const reach = (editor: Editor, touch: boolean): number => (touch ? 20 : 9) / editor.view.zoom;

export const isNear = (editor: Editor, a: Vec, b: Vec, touch: boolean): boolean =>
  dist(a, b) <= reach(editor, touch);

/** A press only becomes a drag past this distance, so taps stay taps. */
export const isDrag = (editor: Editor, from: Vec, e: ToolEvent): boolean =>
  dist(from, e.p) * editor.view.zoom > (e.touch ? 8 : 3);

export const SNAP_DISTANCE = 7;

export function snapped(editor: Editor, p: Vec, targets: SnapTargets): { p: Vec; snap: Snap } {
  const snap = snapPoint(p, targets, SNAP_DISTANCE / editor.view.zoom);
  return { p: add(p, snap.delta), snap };
}
