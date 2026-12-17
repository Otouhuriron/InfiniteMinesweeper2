import { type GameState, ChunkStatus } from '../types';
import { CHUNK_PX, CELL_SIZE, BACKGROUND_COLOR, RELEASE_COST, BTN_ZONE_MIN, BTN_ZONE_MAX, TAP_MIN_CELL_PX } from '../constants';
import { Camera } from './Camera';
import { ChunkRenderer } from './ChunkRenderer';
import type { ChunkManager } from '../core/ChunkManager';
import type { InputHandler } from '../input/InputHandler';

interface ConfettiParticle {
  x: number; y: number; vx: number; vy: number;
  rot: number; vr: number; w: number; h: number;
  color: string; life: number; ttl: number;
}

export class Renderer {
  private readonly camera: Camera;
  private readonly chunkRenderer: ChunkRenderer;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private animFrameId = 0;
  private lastFrameTime = 0;

  /** Set by App so press feedback can be drawn. */
  input: InputHandler | null = null;
  private confetti: ConfettiParticle[] = [];

  private readonly hudFlags: HTMLElement;
  private readonly hudZoom: HTMLElement;
  private readonly hudChunks: HTMLElement;

  constructor(canvas: HTMLCanvasElement, camera: Camera) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.camera = camera;
    this.chunkRenderer = new ChunkRenderer();

    this.hudFlags  = document.getElementById('hud-flags')!;
    this.hudZoom   = document.getElementById('hud-zoom')!;
    this.hudChunks = document.getElementById('hud-chunks')!;
  }

  getCanvas(): HTMLCanvasElement {
    return this.canvas;
  }

  start(state: GameState, manager: ChunkManager): void {
    this.lastFrameTime = performance.now();
    const loop = (now: number) => {
      const dt = (now - this.lastFrameTime) / 1000;
      this.lastFrameTime = now;
      this.updateConfetti(Math.min(dt, 1 / 20));
      this.input?.tickPress(now);
      this.render(state, manager);
      this.animFrameId = requestAnimationFrame(loop);
    };
    this.animFrameId = requestAnimationFrame(loop);
  }

  stop(): void {
    cancelAnimationFrame(this.animFrameId);
  }

  // ── Main render pass ──────────────────────────────────────────────────────

  private render(state: GameState, manager: ChunkManager): void {
    const { canvas, ctx, camera } = this;
    const W = canvas.width / devicePixelRatio;
    const H = canvas.height / devicePixelRatio;

    ctx.save();
    ctx.scale(devicePixelRatio, devicePixelRatio);
    ctx.imageSmoothingEnabled = false; // keep pixel art crisp

    ctx.fillStyle = BACKGROUND_COLOR;
    ctx.fillRect(0, 0, W, H);

    camera.applyTransform(ctx, W, H);

    const range = camera.getVisibleChunkRange(W, H, 1);

    for (let cy = range.minCy; cy <= range.maxCy; cy++) {
      for (let cx = range.minCx; cx <= range.maxCx; cx++) {
        const chunk = manager.peek(cx, cy);
        const pos = camera.chunkWorldPos(cx, cy);

        if (!chunk) {
          ctx.fillStyle = '#a8a8a8';
          ctx.fillRect(pos.x, pos.y, CHUNK_PX, CHUNK_PX);
          continue;
        }

        this.chunkRenderer.drawChunk(ctx, chunk, pos.x, pos.y, camera.zoom);

        // Sealed overlay (progress + release button) only while cells are
        // tappable; zoomed out it would be unreadable clutter.
        if (chunk.status === ChunkStatus.Sealed && CELL_SIZE * camera.zoom >= TAP_MIN_CELL_PX) {
          this.drawSealedOverlay(ctx, cx, cy, manager, pos.x, pos.y, state.clearPoints);
        }
      }
    }

    this.drawConfetti(ctx);

    ctx.restore();

    this.drawPressFeedback(W, H);

    this.hudFlags.textContent  = `🚩 ${state.totalFlagged}`;
    this.hudZoom.textContent   = `×${camera.zoom.toFixed(2)}` +
      (CELL_SIZE * camera.zoom < TAP_MIN_CELL_PX ? ' 俯瞰' : '');
    this.hudChunks.textContent = `⭐ ${state.clearPoints}pt`;
  }

  /** Paper burst over a freshly cleared chunk. World coordinates. */
  burstConfetti(cx: number, cy: number): void {
    const colors = ['#e02020', '#ffd23e', '#3e9bff', '#37c978', '#ff8ac2', '#ffffff'];
    const ox = cx * CHUNK_PX;
    const oy = cy * CHUNK_PX;
    for (let i = 0; i < 90; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 60 + Math.random() * 260;
      this.confetti.push({
        x: ox + CHUNK_PX / 2 + (Math.random() - 0.5) * CHUNK_PX * 0.7,
        y: oy + CHUNK_PX / 2 + (Math.random() - 0.5) * CHUNK_PX * 0.7,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 220,
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 14,
        w: 5 + Math.random() * 5,
        h: 3 + Math.random() * 4,
        color: colors[i % colors.length],
        life: 0,
        ttl: 0.7 + Math.random() * 0.45,
      });
    }
  }

  private updateConfetti(dt: number): void {
    if (this.confetti.length === 0) return;
    for (const p of this.confetti) {
      p.life += dt;
      p.vy += 620 * dt; // gravity, world px/s^2
      p.vx *= Math.exp(-1.6 * dt);
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
    }
    this.confetti = this.confetti.filter((p) => p.life < p.ttl);
  }

  private drawConfetti(ctx: CanvasRenderingContext2D): void {
    for (const p of this.confetti) {
      const fade = 1 - Math.max(0, p.life / p.ttl - 0.6) / 0.4;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.globalAlpha = Math.max(0, fade);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    }
  }

  /** Cell highlight under the finger + long-press progress ring. */
  private drawPressFeedback(W: number, H: number): void {
    const press = this.input?.press;
    if (!press?.active) return;
    const { ctx, camera } = this;

    const cell = camera.screenToCell(press.x, press.y, W, H);
    const topLeft = camera.worldToScreen(cell.wx * CELL_SIZE, cell.wy * CELL_SIZE, W, H);
    const size = CELL_SIZE * camera.zoom;

    ctx.save();
    ctx.scale(devicePixelRatio, devicePixelRatio);

    if (this.input?.cellActionsLocked) {
      // Surveying: show that cell taps are off (ring with a slash),
      // instead of highlighting a cell that won't respond.
      const r = 16;
      ctx.beginPath();
      ctx.arc(press.x, press.y, r, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,255,255,0.75)';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(press.x - r * 0.7, press.y + r * 0.7);
      ctx.lineTo(press.x + r * 0.7, press.y - r * 0.7);
      ctx.stroke();
      ctx.restore();
      return;
    }

    // Highlight the pressed cell.
    ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.fillRect(topLeft.sx, topLeft.sy, size, size);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.lineWidth = 2;
    ctx.strokeRect(topLeft.sx + 1, topLeft.sy + 1, size - 2, size - 2);

    // Long-press progress ring around the touch point.
    if (press.longPressProgress > 0) {
      const r = Math.max(18, size * 0.55);
      ctx.beginPath();
      ctx.arc(press.x, press.y, r, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.25)';
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(press.x, press.y, r, -Math.PI / 2, -Math.PI / 2 + press.longPressProgress * Math.PI * 2);
      ctx.strokeStyle = 'rgba(224, 32, 32, 0.9)';
      ctx.stroke();
    }

    ctx.restore();
  }

  private drawSealedOverlay(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    manager: ChunkManager,
    worldX: number,
    worldY: number,
    clearPoints: number,
  ): void {
    ctx.save();

    const cx2 = worldX + CHUNK_PX / 2;

    const cleared = manager.clearedNeighbourCount(cx, cy);
    const progressText = `${cleared}/4`;
    const progressFontSize = Math.max(10, CHUNK_PX * 0.15);
    ctx.font = `bold ${progressFontSize}px system-ui`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.lineWidth = progressFontSize * 0.12;
    const progressY = worldY + CHUNK_PX * 0.28;
    ctx.strokeText(progressText, cx2, progressY);
    ctx.fillText(progressText, cx2, progressY);

    const canAfford = clearPoints >= RELEASE_COST;

    const btnLeft   = worldX + BTN_ZONE_MIN * CELL_SIZE;
    const btnTop    = worldY + (BTN_ZONE_MIN + 0.5) * CELL_SIZE;
    const btnWidth  = (BTN_ZONE_MAX - BTN_ZONE_MIN + 1) * CELL_SIZE;
    const btnHeight = CELL_SIZE * 1.5;
    const btnRadius = btnHeight * 0.3;

    ctx.fillStyle = canAfford ? 'rgba(30, 160, 70, 0.92)' : 'rgba(100, 100, 100, 0.75)';
    ctx.beginPath();
    ctx.roundRect(btnLeft, btnTop, btnWidth, btnHeight, btnRadius);
    ctx.fill();

    ctx.strokeStyle = canAfford ? 'rgba(80, 220, 120, 0.9)' : 'rgba(160, 160, 160, 0.6)';
    ctx.lineWidth = 2;
    ctx.stroke();

    const btnFontSize = Math.max(8, CHUNK_PX * 0.1);
    ctx.font = `bold ${btnFontSize}px system-ui`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = canAfford ? '#fff' : 'rgba(200,200,200,0.8)';
    ctx.shadowColor = 'rgba(0,0,0,0.5)';
    ctx.shadowBlur = 3;
    ctx.fillText(`解放 ${RELEASE_COST}pt`, cx2, btnTop + btnHeight / 2);
    ctx.shadowBlur = 0;

    ctx.restore();
  }

  // ── Resize ────────────────────────────────────────────────────────────────

  resize(): void {
    const vv = window.visualViewport;
    const w = vv ? vv.width : window.innerWidth;
    const h = vv ? vv.height : window.innerHeight;
    this.canvas.width  = Math.round(w * devicePixelRatio);
    this.canvas.height = Math.round(h * devicePixelRatio);
    this.canvas.style.width  = w + 'px';
    this.canvas.style.height = h + 'px';
  }
}
