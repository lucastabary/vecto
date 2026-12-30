import { type Vec, dist, lerp, vec } from '../core/geom';
import type { Editor } from '../editor';
import type { Tool, ToolEvent } from './tool';
import type { Toolbox } from './toolbox';

const TAP_MS = 300;
const TAP_SLOP = 12;

/**
 * Routes pointer events to tools and to navigation.
 *
 * - Pen and mouse always drive the current tool.
 * - Two fingers pan and zoom; tapping with two or three fingers undoes or redoes.
 * - One finger drives the tool until a pen is seen, then it pans instead. While
 *   the pen is down touches are ignored, which takes care of palm rejection.
 */
export class Input {
  /** Pointer currently driving the tool, and the tool that received its `down`. */
  private driver: { id: number; tool: Tool } | null = null;
  private panning: { id: number; at: Vec } | null = null;
  private readonly touches = new Map<number, Vec>();
  /** Multi-finger tap candidate, tracked from the first finger down to the last one up. */
  private tap: { start: number; count: number; valid: boolean; origins: Map<number, Vec> } | null = null;
  /** Held to pan with a mouse. */
  private space = false;
  private readonly abort = new AbortController();

  constructor(
    private readonly editor: Editor,
    private readonly toolbox: Toolbox,
    private readonly surface: HTMLElement,
  ) {
    const options = { signal: this.abort.signal };
    surface.addEventListener('pointerdown', this.onDown, options);
    surface.addEventListener('pointermove', this.onMove, options);
    surface.addEventListener('pointerup', this.onUp, options);
    surface.addEventListener('pointercancel', this.onCancel, options);
    surface.addEventListener('pointerleave', () => this.toolbox.current.hover?.(null), options);
    surface.addEventListener('contextmenu', (e) => e.preventDefault(), options);
    const active = { ...options, passive: false };
    surface.addEventListener('wheel', this.onWheel, active);
    // On iPadOS this is what keeps Scribble and text selection from delaying pen strokes.
    surface.addEventListener('touchstart', (e) => e.preventDefault(), active);
    surface.addEventListener('touchmove', (e) => e.preventDefault(), active);
    window.addEventListener('keydown', this.onKey, options);
    window.addEventListener('keyup', this.onKey, options);
    window.addEventListener('blur', () => (this.space = false), options);
  }

  dispose(): void {
    this.abort.abort();
  }

  private position(e: PointerEvent | WheelEvent): Vec {
    const r = this.surface.getBoundingClientRect();
    return vec(e.clientX - r.left, e.clientY - r.top);
  }

  private toolEvent(e: PointerEvent): ToolEvent {
    const { modifiers } = this.editor;
    return {
      p: this.editor.toDoc(this.position(e)),
      // Fingers and buttons report a constant or null pressure.
      pressure: e.pointerType === 'pen' ? e.pressure : 0.5,
      shift: e.shiftKey || modifiers.shift,
      alt: e.altKey || modifiers.alt,
      touch: e.pointerType === 'touch',
      time: e.timeStamp,
    };
  }

  private drive(e: PointerEvent): void {
    // Touching the canvas ends the text being typed, and does nothing else.
    if (this.editor.editingText) return this.editor.finishText();
    const tool = this.toolbox.current;
    this.driver = { id: e.pointerId, tool };
    tool.down(this.toolEvent(e));
  }

  private stopDriving(): void {
    this.driver?.tool.cancel();
    this.driver = null;
  }

  private onDown = (e: PointerEvent): void => {
    // Leave text fields, so that they commit and keyboard shortcuts work again.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    try {
      this.surface.setPointerCapture(e.pointerId);
    } catch {
      // The pointer may already be gone; events still reach the surface.
    }

    if (e.pointerType === 'touch') return this.touchDown(e);

    if (e.pointerType === 'pen') {
      if (!this.editor.settings.fingerPans) this.editor.updateSettings({ fingerPans: true });
      // The palm often lands first: the pen takes over from whatever it started.
      if (this.driver) this.stopDriving();
      this.touches.clear();
      this.tap = null;
    }
    if (this.driver) return;
    if (e.button === 1 || this.space) this.panning = { id: e.pointerId, at: this.position(e) };
    else if (e.button === 0) this.drive(e);
  };

  private touchDown(e: PointerEvent): void {
    if (this.driver && !this.touches.has(this.driver.id)) return; // the pen is drawing
    const at = this.position(e);
    this.touches.set(e.pointerId, at);
    this.tap ??= { start: e.timeStamp, count: 0, valid: true, origins: new Map() };
    this.tap.count = Math.max(this.tap.count, this.touches.size);
    this.tap.origins.set(e.pointerId, at);

    if (this.touches.size === 1 && !this.editor.settings.fingerPans) this.drive(e);
    else if (this.driver) this.stopDriving(); // a second finger turns the gesture into navigation
  }

  private onMove = (e: PointerEvent): void => {
    if (this.driver?.id === e.pointerId) {
      const { tool } = this.driver;
      this.trackTap(e);
      if (this.touches.has(e.pointerId)) this.touches.set(e.pointerId, this.position(e));
      const samples = tool.continuous ? (e.getCoalescedEvents?.() ?? []) : [];
      for (const s of samples.length > 0 ? samples : [e]) tool.move(this.toolEvent(s));
    } else if (this.panning?.id === e.pointerId) {
      const at = this.position(e);
      this.editor.panBy(vec(at.x - this.panning.at.x, at.y - this.panning.at.y));
      this.panning.at = at;
    } else if (this.touches.has(e.pointerId)) {
      this.trackTap(e);
      this.navigate(e);
    } else if (e.pointerType !== 'touch' && !this.driver) {
      this.toolbox.current.hover?.(this.toolEvent(e));
    }
  };

  /** Apply the pan and zoom that keep the content under the first two fingers. */
  private navigate(e: PointerEvent): void {
    const before = [...this.touches.values()].slice(0, 2);
    this.touches.set(e.pointerId, this.position(e));
    const after = [...this.touches.values()].slice(0, 2);
    // Small movements within a potential tap would make the canvas jitter.
    if (this.tap?.valid && this.tap.count > 1 && e.timeStamp - this.tap.start < TAP_MS) return;
    if (after.length === 1) {
      this.editor.panBy(vec(after[0].x - before[0].x, after[0].y - before[0].y));
    } else if (after.length === 2) {
      const spread = dist(before[0], before[1]);
      const factor = spread > 0 ? dist(after[0], after[1]) / spread : 1;
      const anchor = this.editor.toDoc(lerp(before[0], before[1], 0.5));
      this.editor.setView(this.editor.view.zoom * factor, anchor, lerp(after[0], after[1], 0.5));
    }
  }

  private trackTap(e: PointerEvent): void {
    const origin = this.tap?.origins.get(e.pointerId);
    if (origin && dist(origin, this.position(e)) > TAP_SLOP) this.tap!.valid = false;
  }

  private onUp = (e: PointerEvent): void => {
    if (this.driver?.id === e.pointerId) {
      const { tool } = this.driver;
      this.driver = null;
      tool.up(this.toolEvent(e));
    }
    if (this.panning?.id === e.pointerId) this.panning = null;
    if (!this.touches.delete(e.pointerId) || this.touches.size > 0) return;
    const { tap } = this;
    this.tap = null;
    if (tap?.valid && e.timeStamp - tap.start < TAP_MS) {
      if (tap.count === 2) this.editor.undo();
      else if (tap.count === 3) this.editor.redo();
    }
  };

  private onCancel = (e: PointerEvent): void => {
    if (this.driver?.id === e.pointerId) this.stopDriving();
    if (this.panning?.id === e.pointerId) this.panning = null;
    this.touches.delete(e.pointerId);
    this.tap = null;
  };

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    // Trackpad pinches arrive as wheel events with ctrlKey set.
    if (e.ctrlKey || e.metaKey) this.editor.zoomBy(Math.exp(-e.deltaY * 0.01), this.position(e));
    else this.editor.panBy(vec(-e.deltaX, -e.deltaY));
  };

  private onKey = (e: KeyboardEvent): void => {
    // Space must keep typing in fields and pressing the focused button.
    const busy = (e.target as Element).matches?.('input, textarea, select, button');
    if (e.code === 'Space' && !busy) {
      this.space = e.type === 'keydown';
      e.preventDefault();
    }
  };
}
