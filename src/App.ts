import { type GameState, type GameAction, ChunkStatus } from './types';
import { BTN_ZONE_MIN, BTN_ZONE_MAX, CELL_SIZE, TAP_MIN_CELL_PX } from './constants';
import { ChunkManager } from './core/ChunkManager';
import { ChunkGenerator } from './core/ChunkGenerator';
import { Camera } from './render/Camera';
import { Renderer } from './render/Renderer';
import { InputHandler } from './input/InputHandler';
import { Persistence } from './storage/Persistence';

export class App {
  private readonly state: GameState;
  private readonly manager: ChunkManager;
  private readonly camera: Camera;
  private readonly renderer: Renderer;
  private readonly input: InputHandler;
  private readonly persistence: Persistence;

  constructor(canvas: HTMLCanvasElement) {
    this.state = {
      seed: Math.floor(Math.random() * 0x7fffffff),
      chunks: new Map(),
      cameraX: 0,
      cameraY: 0,
      zoom: 1,
      totalFlagged: 0,
      totalCleared: 0,
      clearPoints: 0,
    };

    this.camera = new Camera();
    this.manager = new ChunkManager(this.state);
    this.renderer = new Renderer(canvas, this.camera);
    this.persistence = new Persistence();

    this.input = new InputHandler(canvas, this.camera, (action) => {
      this.handleAction(action);
    });
    this.renderer.input = this.input;
    this.renderer.onCameraMoved = () => {
      this.state.cameraX = this.camera.x;
      this.state.cameraY = this.camera.y;
      this.state.zoom = this.camera.zoom;
      this.persistence.saveMeta(this.state);
      const c = this.renderer.getCanvas();
      this.preloadRange(
        ...this.rangeArgs(this.camera.getVisibleChunkRange(c.clientWidth, c.clientHeight, 1)),
      );
    };

    this.manager.onSave((key, chunk) => {
      this.persistence.saveChunk(key, chunk);
    });
  }

  async start(): Promise<void> {
    this.renderer.resize();
    window.addEventListener('resize', () => this.renderer.resize());
    window.visualViewport?.addEventListener('resize', () => this.renderer.resize());

    await this.persistence.open().catch(() => { /* no-op: play without save */ });
    await this.loadSavedState();
    this.persistence.saveMeta(this.state); // always persist seed on startup

    this.input.attach();
    this.renderer.start(this.state, this.manager);

    // Pre-load the area around the start position
    const canvas = this.renderer.getCanvas();
    const range = this.camera.getVisibleChunkRange(canvas.clientWidth, canvas.clientHeight, 2);
    this.preloadRange(range.minCx, range.maxCx, range.minCy, range.maxCy);
  }

  stop(): void {
    this.renderer.stop();
    this.input.detach();
  }

  // ── Action dispatch ───────────────────────────────────────────────────────

  private handleAction(action: GameAction): void {
    const canvas = this.renderer.getCanvas();
    const W = canvas.clientWidth;
    const H = canvas.clientHeight;

    // Second line of defence: no cell actions while zoomed out surveying.
    if ((action.type === 'reveal' || action.type === 'flag') &&
        CELL_SIZE * this.camera.zoom < TAP_MIN_CELL_PX) return;

    switch (action.type) {
      case 'reveal': {
        // Check if this tap targets the release button on a sealed chunk
        const loc = this.manager.worldToLocal(action.wx, action.wy);
        const tappedChunk = this.manager.peek(loc.cx, loc.cy);
        if (
          tappedChunk?.status === ChunkStatus.Sealed &&
          loc.lx >= BTN_ZONE_MIN && loc.lx <= BTN_ZONE_MAX &&
          loc.ly >= BTN_ZONE_MIN && loc.ly <= BTN_ZONE_MAX
        ) {
          this.manager.releaseChunkWithPoints(loc.cx, loc.cy);
          this.persistence.saveMeta(this.state);
        } else {
          this.manager.revealCell(action.wx, action.wy);
          this.persistence.saveMeta(this.state);
        }
        break;
      }

      case 'flag':
        this.manager.flagCell(action.wx, action.wy);
        this.persistence.saveMeta(this.state);
        break;

      case 'pan':
        this.camera.pan(action.dx, action.dy);
        this.state.cameraX = this.camera.x;
        this.state.cameraY = this.camera.y;
        this.persistence.saveMeta(this.state);
        // Eagerly load newly visible chunks
        this.preloadRange(
          ...this.rangeArgs(this.camera.getVisibleChunkRange(W, H, 1)),
        );
        break;

      case 'zoom':
        this.camera.applyZoom(action.factor, action.originX, action.originY, W, H);
        this.state.zoom = this.camera.zoom;
        this.persistence.saveMeta(this.state);
        break;
    }
  }

  private rangeArgs(r: ReturnType<Camera['getVisibleChunkRange']>): [number, number, number, number] {
    return [r.minCx, r.maxCx, r.minCy, r.maxCy];
  }

  // ── Persistence ───────────────────────────────────────────────────────────

  private async loadSavedState(): Promise<void> {
    const meta = await this.persistence.loadMeta().catch(() => null);
    if (meta) {
      this.state.seed    = meta.seed;
      this.state.cameraX = meta.cameraX;
      this.state.cameraY = meta.cameraY;
      this.state.zoom    = meta.zoom;
      this.state.clearPoints = meta.clearPoints ?? 0;
      this.manager.reinitGenerator();
      this.camera.setState(meta.cameraX, meta.cameraY, meta.zoom);
    }

    const storedChunks = await this.persistence.loadAllChunks().catch(() => []);
    const gen = new ChunkGenerator(this.state.seed);

    for (const stored of storedChunks) {
      const fresh = gen.generateChunk(stored.cx, stored.cy);
      this.persistence.restoreChunk(fresh, stored);

      for (const cell of fresh.cells) {
        if (cell.state === 2 /* Flagged */) this.state.totalFlagged++;
      }
      if (fresh.status === ChunkStatus.Cleared) this.state.totalCleared++;

      this.state.chunks.set(`${stored.cx},${stored.cy}`, fresh);
    }

    // Recompute adjacency for all revealed cells so numbers render correctly
    this.manager.recomputeAdjacencyForLoaded();
  }

  // ── Preload ───────────────────────────────────────────────────────────────

  private preloadRange(minCx: number, maxCx: number, minCy: number, maxCy: number): void {
    for (let cy = minCy; cy <= maxCy; cy++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        this.manager.getOrCreate(cx, cy);
      }
    }
  }
}
