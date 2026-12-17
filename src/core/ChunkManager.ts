import { type Chunk, type Cell, type GameState, CellState, ChunkStatus } from '../types';
import { CHUNK_SIZE, MAX_CHUNKS_IN_MEMORY, MAX_BFS_CELLS, RELEASE_COST } from '../constants';
import { ChunkGenerator } from './ChunkGenerator';

type SaveCallback = (key: string, chunk: Chunk) => void;
type ClearedCallback = (cx: number, cy: number) => void;

export class ChunkManager {
  private generator: ChunkGenerator;
  private readonly chunks: Map<string, Chunk>;
  /** LRU order: front = most recently used */
  private readonly lruOrder: string[] = [];
  private saveCallback: SaveCallback | null = null;
  private clearedCallback: ClearedCallback | null = null;

  constructor(private readonly state: GameState) {
    this.generator = new ChunkGenerator(state.seed);
    this.chunks = state.chunks;
  }

  onSave(cb: SaveCallback): void {
    this.saveCallback = cb;
  }

  /** Fired once, at the moment a chunk transitions to Cleared. */
  onChunkCleared(cb: ClearedCallback): void {
    this.clearedCallback = cb;
  }

  /** Re-create the generator after the seed is loaded from save data. */
  reinitGenerator(): void {
    this.generator = new ChunkGenerator(this.state.seed);
  }

  // ── Chunk access ──────────────────────────────────────────────────────────

  chunkKey(cx: number, cy: number): string {
    return `${cx},${cy}`;
  }

  getOrCreate(cx: number, cy: number): Chunk {
    const key = this.chunkKey(cx, cy);
    let chunk = this.chunks.get(key);
    if (!chunk) {
      chunk = this.generator.generateChunk(cx, cy);
      this.chunks.set(key, chunk);
      this.evictIfNeeded();
    }
    this.touchLRU(key);
    return chunk;
  }

  peek(cx: number, cy: number): Chunk | null {
    return this.chunks.get(this.chunkKey(cx, cy)) ?? null;
  }

  private touchLRU(key: string): void {
    const idx = this.lruOrder.indexOf(key);
    if (idx !== -1) this.lruOrder.splice(idx, 1);
    this.lruOrder.unshift(key);
  }

  private evictIfNeeded(): void {
    while (this.chunks.size > MAX_CHUNKS_IN_MEMORY) {
      // Only evict untouched chunks: they regenerate deterministically
      // from the seed. Evicting a played chunk would lose its revealed/
      // flagged state in-session (getOrCreate regenerates it fresh, and a
      // later save would overwrite the stored state). Played chunks are
      // all loaded at startup anyway, so keeping them costs nothing new.
      let evicted = false;
      for (let i = this.lruOrder.length - 1; i >= 0; i--) {
        const key = this.lruOrder[i];
        const chunk = this.chunks.get(key);
        if (chunk && chunk.status === ChunkStatus.Fresh && !chunk.firstClickDone) {
          this.lruOrder.splice(i, 1);
          this.chunks.delete(key);
          evicted = true;
          break;
        }
      }
      if (!evicted) return; // everything in memory has been played; keep it
    }
  }

  // ── World coordinate utilities ────────────────────────────────────────────

  worldToLocal(wx: number, wy: number): { cx: number; cy: number; lx: number; ly: number } {
    const cx = Math.floor(wx / CHUNK_SIZE);
    const cy = Math.floor(wy / CHUNK_SIZE);
    const lx = ((wx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    const ly = ((wy % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    return { cx, cy, lx, ly };
  }

  cellAt(wx: number, wy: number): Cell | null {
    const { cx, cy, lx, ly } = this.worldToLocal(wx, wy);
    const chunk = this.peek(cx, cy);
    if (!chunk) return null;
    return chunk.cells[ly * CHUNK_SIZE + lx];
  }

  // ── Adjacency ─────────────────────────────────────────────────────────────

  computeAdjacency(wx: number, wy: number): number {
    let count = 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const { cx, cy, lx, ly } = this.worldToLocal(wx + dx, wy + dy);
        const chunk = this.getOrCreate(cx, cy);
        if (chunk.cells[ly * CHUNK_SIZE + lx].isMine) count++;
      }
    }
    return count;
  }

  // ── Reveal ────────────────────────────────────────────────────────────────

  revealCell(wx: number, wy: number): void {
    const { cx, cy, lx, ly } = this.worldToLocal(wx, wy);
    const chunk = this.getOrCreate(cx, cy);

    // Sealed chunks: only allow flagging, not revealing.
    // Cleared chunks are done: mines are auto-flagged, nothing to step on.
    if (chunk.status === ChunkStatus.Sealed) return;
    if (chunk.status === ChunkStatus.Cleared) return;

    const cell = chunk.cells[ly * CHUNK_SIZE + lx];
    if (cell.state === CellState.Flagged) return;
    if (cell.state === CellState.Revealed) {
      // Tapping a number chords: if surrounding flags match the number,
      // reveal the remaining hidden neighbours.
      this.chordCell(wx, wy);
      return;
    }

    // First-click safety
    if (!chunk.firstClickDone) {
      this.generator.ensureSafeFirstClick(chunk, lx, ly);
      chunk.firstClickDone = true;
      chunk.status = ChunkStatus.Active;
    } else if (chunk.status === ChunkStatus.Fresh) {
      chunk.status = ChunkStatus.Active;
    }

    if (cell.isMine) {
      cell.state = CellState.Exploded;
      chunk.dirty = true;
      this.sealChunk(cx, cy);
      this.scheduleSave(this.chunkKey(cx, cy), chunk);
      return;
    }

    // BFS flood-fill
    const touchedChunkKeys = this.cascade(wx, wy);

    // Check cleared for all touched chunks
    for (const key of touchedChunkKeys) {
      const [tcx, tcy] = key.split(',').map(Number) as [number, number];
      if (this.checkCleared(tcx, tcy)) {
        this.tryReleaseNeighbours(tcx, tcy);
      }
    }

    // Schedule saves
    for (const key of touchedChunkKeys) {
      const c = this.chunks.get(key);
      if (c) this.scheduleSave(key, c);
    }
  }

  // ── Chord ────────────────────────────────────────────────────────────────

  /**
   * Chord on a revealed number cell: when the number of flagged neighbours
   * equals the cell's adjacency, reveal every hidden unflagged neighbour.
   * Wrong flags mean a mine gets revealed, as in classic Minesweeper.
   */
  chordCell(wx: number, wy: number): void {
    const { cx, cy, lx, ly } = this.worldToLocal(wx, wy);
    const chunk = this.peek(cx, cy);
    if (!chunk || chunk.status === ChunkStatus.Sealed || chunk.status === ChunkStatus.Cleared) return;
    const cell = chunk.cells[ly * CHUNK_SIZE + lx];
    if (cell.state !== CellState.Revealed || cell.adjacency <= 0) return;

    let flags = 0;
    const targets: [number, number][] = [];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        // Neighbours may live in a chunk that was never saved/loaded
        // (untouched chunk across the border after reopening the game).
        // peek() would silently skip those targets, so create it.
        const { cx: ncx, cy: ncy, lx: nlx, ly: nly } = this.worldToLocal(wx + dx, wy + dy);
        const n = this.getOrCreate(ncx, ncy).cells[nly * CHUNK_SIZE + nlx];
        if (n.state === CellState.Flagged) flags++;
        else if (n.state === CellState.Hidden) targets.push([wx + dx, wy + dy]);
      }
    }
    if (flags !== cell.adjacency || targets.length === 0) return;

    for (const [tx, ty] of targets) {
      // The player is committing to the current mine layout based on the
      // number, so first-click safety must not relocate a mine in a fresh
      // chunk across the border (that would forgive a wrong flag and
      // invalidate numbers already shown).
      const { cx: tcx, cy: tcy } = this.worldToLocal(tx, ty);
      this.getOrCreate(tcx, tcy).firstClickDone = true;
      this.revealCell(tx, ty);
    }
  }

  // ── Flag ─────────────────────────────────────────────────────────────────

  flagCell(wx: number, wy: number): void {
    const { cx, cy, lx, ly } = this.worldToLocal(wx, wy);
    const chunk = this.getOrCreate(cx, cy);
    // Auto-flags on a cleared chunk are final; don't let them be removed.
    if (chunk.status === ChunkStatus.Cleared) return;
    const cell = chunk.cells[ly * CHUNK_SIZE + lx];

    if (cell.state === CellState.Exploded) return;
    if (cell.state === CellState.Revealed) {
      this.chordCell(wx, wy);
      return;
    }

    if (cell.state === CellState.Flagged) {
      cell.state = CellState.Hidden;
      this.state.totalFlagged--;
    } else {
      cell.state = CellState.Flagged;
      this.state.totalFlagged++;
    }
    chunk.dirty = true;
    // A flag is a claim about the layout; lock it so first-click safety
    // cannot later move a mine onto or off the flagged cell.
    chunk.firstClickDone = true;
    if (chunk.status === ChunkStatus.Fresh) chunk.status = ChunkStatus.Active;

    if (this.checkCleared(cx, cy)) {
      this.tryReleaseNeighbours(cx, cy);
    }
    this.scheduleSave(this.chunkKey(cx, cy), chunk);
  }

  // ── BFS cascade ──────────────────────────────────────────────────────────

  private cascade(startWx: number, startWy: number): Set<string> {
    const queue: [number, number][] = [[startWx, startWy]];
    const visited = new Set<string>();
    const touchedChunks = new Set<string>();
    let cellCount = 0;

    while (queue.length > 0 && cellCount < MAX_BFS_CELLS) {
      const [wx, wy] = queue.shift()!;
      const cellKey = `${wx},${wy}`;
      if (visited.has(cellKey)) continue;
      visited.add(cellKey);

      const { cx, cy, lx, ly } = this.worldToLocal(wx, wy);
      const chunk = this.getOrCreate(cx, cy);

      // Don't cascade into sealed chunks
      if (chunk.status === ChunkStatus.Sealed) continue;

      const cell = chunk.cells[ly * CHUNK_SIZE + lx];
      if (cell.state === CellState.Revealed || cell.state === CellState.Flagged) continue;
      if (cell.isMine) continue;

      cell.state = CellState.Revealed;
      chunk.dirty = true;
      // Revealing (including cascade across a border) commits to this
      // chunk's mine layout; first-click safety must not move mines later.
      chunk.firstClickDone = true;
      cellCount++;

      const chunkKey = this.chunkKey(cx, cy);
      touchedChunks.add(chunkKey);
      if (chunk.status === ChunkStatus.Fresh) chunk.status = ChunkStatus.Active;

      // Compute adjacency lazily
      if (cell.adjacency === -1) {
        cell.adjacency = this.computeAdjacency(wx, wy);
      }

      // Expand if zero-adjacency
      if (cell.adjacency === 0) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            queue.push([wx + dx, wy + dy]);
          }
        }
      }
    }

    return touchedChunks;
  }

  // ── Seal / Clear / Release ────────────────────────────────────────────────

  private sealChunk(cx: number, cy: number): void {
    const chunk = this.getOrCreate(cx, cy);
    chunk.status = ChunkStatus.Sealed;
    chunk.dirty = true;
    this.scheduleSave(this.chunkKey(cx, cy), chunk);
  }

  checkCleared(cx: number, cy: number): boolean {
    const chunk = this.peek(cx, cy);
    if (!chunk) return false;
    if (chunk.status === ChunkStatus.Cleared) {
      // Saves from before auto-flagging may have unflagged mines here.
      this.autoFlagMines(chunk);
      return true;
    }
    if (chunk.status === ChunkStatus.Fresh) return false;

    const cells = chunk.cells;
    const total = cells.length;

    // Condition A: all non-mine cells revealed
    let conditionA = true;
    for (let i = 0; i < total; i++) {
      if (!cells[i].isMine && cells[i].state !== CellState.Revealed) {
        conditionA = false;
        break;
      }
    }

    // Condition B: all mines flagged (and no over-flagging)
    let conditionB = true;
    let flaggedMines = 0;
    let flaggedNonMines = 0;
    for (let i = 0; i < total; i++) {
      if (cells[i].isMine && cells[i].state === CellState.Flagged) flaggedMines++;
      if (!cells[i].isMine && cells[i].state === CellState.Flagged) flaggedNonMines++;
    }
    if (flaggedMines < this.countMines(chunk) || flaggedNonMines > 0) conditionB = false;

    if (conditionA || conditionB) {
      chunk.status = ChunkStatus.Cleared;
      this.autoFlagMines(chunk);
      chunk.dirty = true;
      this.state.totalCleared++;
      this.state.clearPoints++;
      this.scheduleSave(this.chunkKey(cx, cy), chunk);
      this.clearedCallback?.(cx, cy);
      return true;
    }
    return false;
  }

  /**
   * Plant a flag on every mine in a cleared chunk, so the mines are
   * visible and can no longer be stepped on. Players who never flag
   * clear by revealing all safe cells; this marks the rest for them.
   * Returns how many flags were newly planted.
   */
  private autoFlagMines(chunk: Chunk): number {
    let planted = 0;
    for (const cell of chunk.cells) {
      if (cell.isMine && cell.state === CellState.Hidden) {
        cell.state = CellState.Flagged;
        planted++;
      }
    }
    if (planted > 0) {
      this.state.totalFlagged += planted;
      chunk.dirty = true;
    }
    return planted;
  }

  private countMines(chunk: Chunk): number {
    return chunk.cells.filter(c => c.isMine).length;
  }

  private tryReleaseNeighbours(cx: number, cy: number): void {
    const orthogonal = [
      [cx, cy - 1], [cx, cy + 1], [cx - 1, cy], [cx + 1, cy],
    ] as const;

    for (const [nx, ny] of orthogonal) {
      const neighbour = this.peek(nx, ny);
      if (!neighbour || neighbour.status !== ChunkStatus.Sealed) continue;

      if (this.allOrthogonalCleared(nx, ny)) {
        neighbour.status = ChunkStatus.Active;
        neighbour.dirty = true;
        this.scheduleSave(this.chunkKey(nx, ny), neighbour);
      }
    }
  }

  allOrthogonalCleared(cx: number, cy: number): boolean {
    const dirs = [[0, -1], [0, 1], [-1, 0], [1, 0]] as const;
    for (const [dx, dy] of dirs) {
      const nc = this.peek(cx + dx, cy + dy);
      if (!nc || nc.status !== ChunkStatus.Cleared) return false;
    }
    return true;
  }

  /** Count how many of the 4 orthogonal neighbours are Cleared */
  clearedNeighbourCount(cx: number, cy: number): number {
    const dirs = [[0, -1], [0, 1], [-1, 0], [1, 0]] as const;
    let count = 0;
    for (const [dx, dy] of dirs) {
      const nc = this.peek(cx + dx, cy + dy);
      if (nc && nc.status === ChunkStatus.Cleared) count++;
    }
    return count;
  }

  // ── Point-based release ───────────────────────────────────────────────────

  /**
   * Spend RELEASE_COST points to force-release a sealed chunk.
   * Returns true if successful, false if chunk is not sealed or not enough points.
   */
  releaseChunkWithPoints(cx: number, cy: number): boolean {
    const chunk = this.peek(cx, cy);
    if (!chunk || chunk.status !== ChunkStatus.Sealed) return false;
    if (this.state.clearPoints < RELEASE_COST) return false;

    this.state.clearPoints -= RELEASE_COST;
    chunk.status = ChunkStatus.Active;
    chunk.dirty = true;
    this.scheduleSave(this.chunkKey(cx, cy), chunk);
    return true;
  }

  // ── Post-load adjacency fix ───────────────────────────────────────────────

  /**
   * After loading saved chunks, revealed cells have adjacency=-1 because
   * only CellState is persisted. Call this once after all chunks are loaded
   * to recompute adjacency for every revealed cell so numbers appear correctly.
   */
  recomputeAdjacencyForLoaded(): void {
    for (const chunk of this.chunks.values()) {
      // Backfill auto-flags on chunks cleared in older saves, and persist
      // them (same save format; flagged is just a cell state).
      if (chunk.status === ChunkStatus.Cleared && this.autoFlagMines(chunk) > 0) {
        this.scheduleSave(this.chunkKey(chunk.cx, chunk.cy), chunk);
      }
      for (let ly = 0; ly < CHUNK_SIZE; ly++) {
        for (let lx = 0; lx < CHUNK_SIZE; lx++) {
          const cell = chunk.cells[ly * CHUNK_SIZE + lx];
          if (cell.state === CellState.Revealed && cell.adjacency === -1) {
            const wx = chunk.cx * CHUNK_SIZE + lx;
            const wy = chunk.cy * CHUNK_SIZE + ly;
            cell.adjacency = this.computeAdjacency(wx, wy);
          }
        }
      }
      // Already dirty from restoreChunk, but ensure renderer re-draws
      chunk.dirty = true;
    }
  }

  // ── Save scheduling ───────────────────────────────────────────────────────

  private pendingSaves = new Map<string, ReturnType<typeof setTimeout>>();

  private scheduleSave(key: string, chunk: Chunk): void {
    if (!this.saveCallback) return;
    const existing = this.pendingSaves.get(key);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      this.pendingSaves.delete(key);
      this.saveCallback?.(key, chunk);
    }, 0); // immediate async — debounce is handled at persistence layer
    this.pendingSaves.set(key, timer);
  }
}
