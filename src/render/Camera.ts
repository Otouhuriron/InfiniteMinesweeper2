import { type ChunkRange } from '../types';
import { CHUNK_SIZE, CELL_SIZE, CHUNK_PX, MIN_ZOOM, MAX_ZOOM } from '../constants';

/**
 * Camera with critically-damped zoom smoothing and pan inertia.
 *
 * Zoom is smoothed in log space: the current log-zoom is pulled toward the
 * target with a critically damped spring (no overshoot, velocity carried),
 * anchored at the screen point where the gesture happened so the world
 * point under the fingers stays put.
 *
 * Pan inertia: after a flick, velocity decays exponentially
 * (v *= e^(-lambda t)) until it is negligible.
 */
export class Camera {
  /** World-space coordinate at canvas center */
  x = 0;
  y = 0;
  zoom = 1;

  // Zoom smoothing state
  private targetLogZoom = 0;
  private logZoomVel = 0;
  private anchorX = 0; // screen px
  private anchorY = 0;

  // Pan inertia state (screen px / second)
  private velX = 0;
  private velY = 0;

  /** True while the camera is still moving on its own (smoothing / inertia). */
  get isAnimating(): boolean {
    return (
      Math.abs(this.targetLogZoom - Math.log(this.zoom)) > 0.0005 ||
      Math.abs(this.logZoomVel) > 0.001 ||
      Math.hypot(this.velX, this.velY) > 8
    );
  }

  /** Jump straight to a state (used when loading a save). */
  setState(x: number, y: number, zoom: number): void {
    this.x = x;
    this.y = y;
    this.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
    this.targetLogZoom = Math.log(this.zoom);
    this.logZoomVel = 0;
    this.velX = 0;
    this.velY = 0;
  }

  // ── Coordinate transforms ─────────────────────────────────────────────────

  screenToWorld(sx: number, sy: number, canvasW: number, canvasH: number): { wx: number; wy: number } {
    const wx = (sx - canvasW / 2) / this.zoom + this.x;
    const wy = (sy - canvasH / 2) / this.zoom + this.y;
    return { wx, wy };
  }

  worldToScreen(wx: number, wy: number, canvasW: number, canvasH: number): { sx: number; sy: number } {
    const sx = (wx - this.x) * this.zoom + canvasW / 2;
    const sy = (wy - this.y) * this.zoom + canvasH / 2;
    return { sx, sy };
  }

  screenToCell(sx: number, sy: number, canvasW: number, canvasH: number): { wx: number; wy: number } {
    const { wx, wy } = this.screenToWorld(sx, sy, canvasW, canvasH);
    return {
      wx: Math.floor(wx / CELL_SIZE),
      wy: Math.floor(wy / CELL_SIZE),
    };
  }

  // ── Pan / Zoom input ──────────────────────────────────────────────────────

  /** Direct pan while dragging. Cancels inertia. */
  pan(dx: number, dy: number): void {
    this.x -= dx / this.zoom;
    this.y -= dy / this.zoom;
    this.velX = 0;
    this.velY = 0;
  }

  /** Start inertial pan with the given screen-space velocity (px/s). */
  fling(velX: number, velY: number): void {
    if (Math.hypot(velX, velY) < 60) {
      this.velX = 0;
      this.velY = 0;
      return;
    }
    const MAX_VEL = 4000;
    const speed = Math.hypot(velX, velY);
    const scale = speed > MAX_VEL ? MAX_VEL / speed : 1;
    this.velX = velX * scale;
    this.velY = velY * scale;
  }

  stopInertia(): void {
    this.velX = 0;
    this.velY = 0;
  }

  /**
   * Request a zoom change by `factor`, anchored at a screen point.
   * The actual zoom eases toward the target in update().
   */
  applyZoom(factor: number, originX: number, originY: number, _canvasW: number, _canvasH: number): void {
    const target = Math.exp(this.targetLogZoom) * factor;
    const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, target));
    this.targetLogZoom = Math.log(clamped);
    this.anchorX = originX;
    this.anchorY = originY;
  }

  // ── Per-frame update ──────────────────────────────────────────────────────

  /** Advance smoothing/inertia by dt seconds. Returns true if camera moved. */
  update(dt: number, canvasW: number, canvasH: number): boolean {
    if (dt <= 0) return false;
    dt = Math.min(dt, 1 / 20);
    let moved = false;

    // Critically damped spring on log-zoom (analytic, omega ~ 14 rad/s).
    const omega = 14;
    const cur = Math.log(this.zoom);
    const diff = cur - this.targetLogZoom;
    if (Math.abs(diff) > 0.0005 || Math.abs(this.logZoomVel) > 0.001) {
      const before = this.screenToWorld(this.anchorX, this.anchorY, canvasW, canvasH);
      const e = Math.exp(-omega * dt);
      const newDiff = e * (diff + (this.logZoomVel + omega * diff) * dt);
      this.logZoomVel = e * (this.logZoomVel - omega * (this.logZoomVel + omega * diff) * dt);
      this.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.exp(this.targetLogZoom + newDiff)));
      if (Math.abs(newDiff) <= 0.0005 && Math.abs(this.logZoomVel) <= 0.01) {
        this.zoom = Math.exp(this.targetLogZoom);
        this.logZoomVel = 0;
      }
      const after = this.screenToWorld(this.anchorX, this.anchorY, canvasW, canvasH);
      this.x += before.wx - after.wx;
      this.y += before.wy - after.wy;
      moved = true;
    }

    // Pan inertia with exponential friction.
    if (Math.hypot(this.velX, this.velY) > 8) {
      const lambda = 2.4;
      const decay = Math.exp(-lambda * dt);
      const k = (1 - decay) / lambda;
      this.x -= (this.velX * k) / this.zoom;
      this.y -= (this.velY * k) / this.zoom;
      this.velX *= decay;
      this.velY *= decay;
      if (Math.hypot(this.velX, this.velY) <= 8) {
        this.velX = 0;
        this.velY = 0;
      }
      moved = true;
    }

    return moved;
  }

  // ── Visible chunk range ───────────────────────────────────────────────────

  getVisibleChunkRange(canvasW: number, canvasH: number, buffer = 1): ChunkRange {
    const topLeft     = this.screenToWorld(0, 0, canvasW, canvasH);
    const bottomRight = this.screenToWorld(canvasW, canvasH, canvasW, canvasH);

    const minCx = Math.floor(topLeft.wx / (CHUNK_SIZE * CELL_SIZE)) - buffer;
    const maxCx = Math.ceil(bottomRight.wx / (CHUNK_SIZE * CELL_SIZE)) + buffer;
    const minCy = Math.floor(topLeft.wy / (CHUNK_SIZE * CELL_SIZE)) - buffer;
    const maxCy = Math.ceil(bottomRight.wy / (CHUNK_SIZE * CELL_SIZE)) + buffer;

    return { minCx, maxCx, minCy, maxCy };
  }

  applyTransform(ctx: CanvasRenderingContext2D, canvasW: number, canvasH: number): void {
    ctx.translate(canvasW / 2, canvasH / 2);
    ctx.scale(this.zoom, this.zoom);
    ctx.translate(-this.x, -this.y);
  }

  chunkWorldPos(cx: number, cy: number): { x: number; y: number } {
    return { x: cx * CHUNK_PX, y: cy * CHUNK_PX };
  }
}
