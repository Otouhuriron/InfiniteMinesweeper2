import { type ChunkRange } from '../types';
import { CHUNK_SIZE, CELL_SIZE, CHUNK_PX, MIN_ZOOM, MAX_ZOOM } from '../constants';

/**
 * Camera with direct 1:1 input response: no zoom smoothing, no pan
 * inertia. The board follows the fingers exactly and stops when they
 * stop. Zoom is anchored at the gesture point so the world point under
 * the fingers stays put.
 */
export class Camera {
  /** World-space coordinate at canvas center */
  x = 0;
  y = 0;
  zoom = 1;



  /** Jump straight to a state (used when loading a save). */
  setState(x: number, y: number, zoom: number): void {
    this.x = x;
    this.y = y;
    this.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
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

  /** Direct pan while dragging: 1:1 with the finger. */
  pan(dx: number, dy: number): void {
    this.x -= dx / this.zoom;
    this.y -= dy / this.zoom;
  }

  /**
   * Zoom by `factor` immediately, anchored at a screen point so the
   * world point under the fingers does not move.
   */
  applyZoom(factor: number, originX: number, originY: number, canvasW: number, canvasH: number): void {
    const before = this.screenToWorld(originX, originY, canvasW, canvasH);
    this.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, this.zoom * factor));
    const after = this.screenToWorld(originX, originY, canvasW, canvasH);
    this.x += before.wx - after.wx;
    this.y += before.wy - after.wy;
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
