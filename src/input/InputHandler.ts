import type { GameAction } from '../types';
import { LONG_PRESS_MS, PAN_THRESHOLD_PX, CELL_SIZE, TAP_MIN_CELL_PX } from '../constants';
import type { Camera } from '../render/Camera';

interface PointerSnapshot {
  id: number;
  x: number;
  y: number;
  startX: number;
  startY: number;
  startTime: number;
  moved: boolean;
  pointerType: string;
}

/** Live press state for rendering feedback (highlight + long-press ring). */
export interface PressState {
  active: boolean;
  x: number; // screen px
  y: number;
  /** 0..1 progress toward long-press, 0 when not applicable */
  longPressProgress: number;
}

type GestureType = 'idle' | 'tap' | 'longpress' | 'pan' | 'pinch';

export class InputHandler {
  private readonly canvas: HTMLCanvasElement;
  private readonly camera: Camera;
  private readonly onAction: (action: GameAction) => void;

  private pointers = new Map<number, PointerSnapshot>();
  private gesture: GestureType = 'idle';
  private longPressTimer: ReturnType<typeof setTimeout> | null = null;
  private lastPinchDist = 0;
  private lastPinchMidX = 0;
  private lastPinchMidY = 0;

  // Pan velocity samples (screen px, timestamp ms)
  private panSamples: { x: number; y: number; t: number }[] = [];

  readonly press: PressState = { active: false, x: 0, y: 0, longPressProgress: 0 };

  /**
   * True when cells are too small on screen to tap reliably (zoomed out
   * surveying). Cell actions are disabled; pan and pinch zoom still work.
   */
  get cellActionsLocked(): boolean {
    return CELL_SIZE * this.camera.zoom < TAP_MIN_CELL_PX;
  }
  private pressStartTime = 0;

  private readonly bound = {
    pointerDown:   this.onPointerDown.bind(this),
    pointerMove:   this.onPointerMove.bind(this),
    pointerUp:     this.onPointerUp.bind(this),
    pointerCancel: this.onPointerCancel.bind(this),
    wheel:         this.onWheel.bind(this),
    contextMenu:   (e: Event) => e.preventDefault(),
    selectStart:   (e: Event) => e.preventDefault(),
    touchStart:    (e: Event) => e.preventDefault(),
    // Kill every native gesture the browser would otherwise claim:
    // pinch page-zoom (Safari gesture* events), double-tap zoom,
    // scroll / pull-to-refresh / rubber-banding via touchmove.
    touchMove:     (e: Event) => e.preventDefault(),
    gesture:       (e: Event) => e.preventDefault(),
    dblClick:      (e: Event) => e.preventDefault(),
  };

  constructor(canvas: HTMLCanvasElement, camera: Camera, onAction: (a: GameAction) => void) {
    this.canvas = canvas;
    this.camera = camera;
    this.onAction = onAction;
  }

  attach(): void {
    const el = this.canvas;
    el.addEventListener('pointerdown',   this.bound.pointerDown);
    el.addEventListener('pointermove',   this.bound.pointerMove);
    el.addEventListener('pointerup',     this.bound.pointerUp);
    el.addEventListener('pointercancel', this.bound.pointerCancel);
    el.addEventListener('wheel',         this.bound.wheel, { passive: false });
    el.addEventListener('contextmenu',   this.bound.contextMenu);
    el.addEventListener('touchstart',    this.bound.touchStart, { passive: false });
    el.addEventListener('touchmove',     this.bound.touchMove, { passive: false });
    el.addEventListener('dblclick',      this.bound.dblClick);
    document.addEventListener('selectstart', this.bound.selectStart);
    document.addEventListener('contextmenu', this.bound.contextMenu);
    document.addEventListener('touchmove',   this.bound.touchMove, { passive: false });
    // Safari-only pinch page-zoom events (not in TS DOM lib everywhere).
    document.addEventListener('gesturestart',  this.bound.gesture, { passive: false });
    document.addEventListener('gesturechange', this.bound.gesture, { passive: false });
    document.addEventListener('gestureend',    this.bound.gesture, { passive: false });
  }

  detach(): void {
    const el = this.canvas;
    el.removeEventListener('pointerdown',   this.bound.pointerDown);
    el.removeEventListener('pointermove',   this.bound.pointerMove);
    el.removeEventListener('pointerup',     this.bound.pointerUp);
    el.removeEventListener('pointercancel', this.bound.pointerCancel);
    el.removeEventListener('wheel',         this.bound.wheel);
    el.removeEventListener('contextmenu',   this.bound.contextMenu);
    el.removeEventListener('touchstart',    this.bound.touchStart);
    el.removeEventListener('touchmove',     this.bound.touchMove);
    el.removeEventListener('dblclick',      this.bound.dblClick);
    document.removeEventListener('selectstart', this.bound.selectStart);
    document.removeEventListener('contextmenu', this.bound.contextMenu);
    document.removeEventListener('touchmove',   this.bound.touchMove);
    document.removeEventListener('gesturestart',  this.bound.gesture);
    document.removeEventListener('gesturechange', this.bound.gesture);
    document.removeEventListener('gestureend',    this.bound.gesture);
  }

  /** Called by the renderer each frame to update long-press progress. */
  tickPress(now: number): void {
    if (!this.press.active) return;
    if (this.gesture === 'tap' && !this.cellActionsLocked) {
      this.press.longPressProgress = Math.min(1, (now - this.pressStartTime) / LONG_PRESS_MS);
    } else {
      this.press.longPressProgress = 0;
    }
  }

  // ── Pointer down ─────────────────────────────────────────────────────────

  private onPointerDown(e: PointerEvent): void {
    e.preventDefault();
    try { this.canvas.setPointerCapture(e.pointerId); } catch { /* synthetic events */ }
    this.camera.stopInertia();

    const snap: PointerSnapshot = {
      id: e.pointerId,
      x: e.clientX, y: e.clientY,
      startX: e.clientX, startY: e.clientY,
      startTime: performance.now(),
      moved: false,
      pointerType: e.pointerType,
    };
    this.pointers.set(e.pointerId, snap);

    if (this.pointers.size === 1) {
      this.gesture = 'tap';
      this.panSamples = [{ x: e.clientX, y: e.clientY, t: snap.startTime }];
      this.press.active = true;
      this.press.x = e.clientX;
      this.press.y = e.clientY;
      this.press.longPressProgress = 0;
      this.pressStartTime = snap.startTime;
      this.longPressTimer = this.cellActionsLocked ? null : setTimeout(() => {
        if (!snap.moved && this.pointers.size === 1 && !this.cellActionsLocked) {
          this.gesture = 'longpress';
          navigator.vibrate?.(50);
          const cell = this.camera.screenToCell(snap.startX, snap.startY, this.cssW(), this.cssH());
          this.onAction({ type: 'flag', wx: cell.wx, wy: cell.wy });
        }
      }, LONG_PRESS_MS);
    } else if (this.pointers.size === 2) {
      this.cancelLongPress();
      this.press.active = false;
      this.gesture = 'pinch';
      const [a, b] = [...this.pointers.values()];
      this.lastPinchDist = this.dist(a, b);
      this.lastPinchMidX = (a.x + b.x) / 2;
      this.lastPinchMidY = (a.y + b.y) / 2;
    }
  }

  // ── Pointer move ─────────────────────────────────────────────────────────

  private onPointerMove(e: PointerEvent): void {
    e.preventDefault();
    const snap = this.pointers.get(e.pointerId);
    if (!snap) return;

    const prevX = snap.x;
    const prevY = snap.y;
    snap.x = e.clientX;
    snap.y = e.clientY;

    const totalDist = Math.hypot(snap.x - snap.startX, snap.y - snap.startY);
    if (totalDist > PAN_THRESHOLD_PX) {
      snap.moved = true;
      this.cancelLongPress();
      this.press.longPressProgress = 0;
    }

    if (this.pointers.size === 1) {
      if (snap.moved && this.gesture !== 'longpress') {
        this.gesture = 'pan';
        const dx = snap.x - prevX;
        const dy = snap.y - prevY;
        this.onAction({ type: 'pan', dx, dy });
        const now = performance.now();
        this.panSamples.push({ x: snap.x, y: snap.y, t: now });
        // Keep only the last 120ms for velocity estimation.
        while (this.panSamples.length > 2 && now - this.panSamples[0].t > 120) {
          this.panSamples.shift();
        }
      }
    } else if (this.pointers.size === 2) {
      this.gesture = 'pinch';
      const [a, b] = [...this.pointers.values()];
      const newDist = this.dist(a, b);
      const newMidX = (a.x + b.x) / 2;
      const newMidY = (a.y + b.y) / 2;

      if (this.lastPinchDist > 0) {
        const factor = newDist / this.lastPinchDist;
        this.onAction({ type: 'zoom', factor, originX: newMidX, originY: newMidY });
      }

      const midDx = newMidX - this.lastPinchMidX;
      const midDy = newMidY - this.lastPinchMidY;
      if (Math.abs(midDx) > 0.5 || Math.abs(midDy) > 0.5) {
        this.onAction({ type: 'pan', dx: midDx, dy: midDy });
      }

      this.lastPinchDist = newDist;
      this.lastPinchMidX = newMidX;
      this.lastPinchMidY = newMidY;
    }
  }

  // ── Pointer up ───────────────────────────────────────────────────────────

  private onPointerUp(e: PointerEvent): void {
    e.preventDefault();
    const snap = this.pointers.get(e.pointerId);
    if (!snap) return;

    this.pointers.delete(e.pointerId);

    if (this.pointers.size === 0) {
      const elapsed = performance.now() - snap.startTime;
      this.press.active = false;
      this.press.longPressProgress = 0;

      if (e.button === 2) {
        // Right-click flag (mouse), immediate. Ignored when zoomed out
        // past the point where cells can be aimed at.
        if (!this.cellActionsLocked) {
          const cell = this.camera.screenToCell(snap.startX, snap.startY, this.cssW(), this.cssH());
          this.onAction({ type: 'flag', wx: cell.wx, wy: cell.wy });
        }
      } else if (this.gesture === 'pan') {
        // Flick: hand velocity to the camera for inertial glide.
        const v = this.panVelocity();
        this.camera.fling(v.x, v.y);
      } else if (!snap.moved && elapsed < LONG_PRESS_MS && this.gesture === 'tap') {
        this.handleTap(snap);
      }

      this.cancelLongPress();
      this.gesture = 'idle';
    } else if (this.pointers.size === 1) {
      // Reduced from pinch to single pointer — reset for possible pan.
      const [remaining] = [...this.pointers.values()];
      remaining.startX = remaining.x;
      remaining.startY = remaining.y;
      remaining.moved = true; // don't treat the lift-off as a tap
      this.gesture = 'pan';
      this.panSamples = [{ x: remaining.x, y: remaining.y, t: performance.now() }];
    }
  }

  private onPointerCancel(e: PointerEvent): void {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size === 0) {
      this.cancelLongPress();
      this.press.active = false;
      this.gesture = 'idle';
    }
  }

  /** Tap: reveal (or chord) immediately, no double-tap wait. */
  private handleTap(snap: PointerSnapshot): void {
    if (this.cellActionsLocked) return;
    const cell = this.camera.screenToCell(snap.startX, snap.startY, this.cssW(), this.cssH());
    this.onAction({ type: 'reveal', wx: cell.wx, wy: cell.wy });
  }

  private panVelocity(): { x: number; y: number } {
    const samples = this.panSamples;
    if (samples.length < 2) return { x: 0, y: 0 };
    const first = samples[0];
    const last = samples[samples.length - 1];
    const dt = (last.t - first.t) / 1000;
    if (dt <= 0.01) return { x: 0, y: 0 };
    // If the finger paused before lifting, don't fling.
    if (performance.now() - last.t > 80) return { x: 0, y: 0 };
    return {
      x: (last.x - first.x) / dt,
      y: (last.y - first.y) / dt,
    };
  }

  // ── Wheel ─────────────────────────────────────────────────────────────────

  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    // Proportional to delta so trackpads feel continuous; mouse notches
    // land around the old 1.1x step.
    const delta = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
    const factor = Math.exp(-delta * 0.0016);
    this.onAction({ type: 'zoom', factor, originX: e.clientX, originY: e.clientY });
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  private cancelLongPress(): void {
    if (this.longPressTimer !== null) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
  }

  private dist(a: PointerSnapshot, b: PointerSnapshot): number {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  private cssW(): number { return this.canvas.clientWidth; }
  private cssH(): number { return this.canvas.clientHeight; }
}
