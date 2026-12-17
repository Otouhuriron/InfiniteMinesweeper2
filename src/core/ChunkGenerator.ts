import { type Chunk, CellState, ChunkStatus } from '../types';
import { CHUNK_SIZE, MINE_COUNT } from '../constants';
import { RNG, deriveChunkSeed } from './RNG';

export class ChunkGenerator {
  constructor(private readonly globalSeed: number) {}

  /** Deterministically generate a fresh chunk at (cx, cy). */
  generateChunk(cx: number, cy: number): Chunk {
    const seed = deriveChunkSeed(this.globalSeed, cx, cy);
    const rng = new RNG(seed);
    const total = CHUNK_SIZE * CHUNK_SIZE;

    // Fisher-Yates partial shuffle to select MINE_COUNT positions
    const indices = Array.from({ length: total }, (_, i) => i);
    for (let i = 0; i < MINE_COUNT; i++) {
      const j = i + rng.nextInt(total - i);
      [indices[i], indices[j]] = [indices[j], indices[i]];
    }
    const mineSet = new Set(indices.slice(0, MINE_COUNT));

    const cells = Array.from({ length: total }, (_, i) => ({
      isMine: mineSet.has(i),
      adjacency: -1,
      state: CellState.Hidden,
    }));

    return {
      cx,
      cy,
      cells,
      status: ChunkStatus.Fresh,
      firstClickDone: false,
      dirty: true,
    };
  }

  /**
   * Ensure the cell at (lx, ly) is not a mine.
   * If it is, swap it with a randomly-chosen non-mine cell.
   * Call this BEFORE computing any adjacency in this chunk.
   */
  ensureSafeFirstClick(chunk: Chunk, lx: number, ly: number): void {
    const idx = ly * CHUNK_SIZE + lx;
    if (!chunk.cells[idx].isMine) return;

    const seed = deriveChunkSeed(this.globalSeed, chunk.cx, chunk.cy) ^ 0xfeedface;
    const rng = new RNG(seed);
    const total = CHUNK_SIZE * CHUNK_SIZE;

    // Find all non-mine cells
    const safe: number[] = [];
    for (let i = 0; i < total; i++) {
      if (!chunk.cells[i].isMine) safe.push(i);
    }
    if (safe.length === 0) return; // shouldn't happen at 15% density

    const swapTarget = safe[rng.nextInt(safe.length)];
    chunk.cells[idx].isMine = false;
    chunk.cells[swapTarget].isMine = true;

    // Invalidate adjacency for both cells and their neighbours
    const toInvalidate = new Set<number>();
    for (const pos of [idx, swapTarget]) {
      const px = pos % CHUNK_SIZE;
      const py = Math.floor(pos / CHUNK_SIZE);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = px + dx, ny = py + dy;
          if (nx >= 0 && nx < CHUNK_SIZE && ny >= 0 && ny < CHUNK_SIZE) {
            toInvalidate.add(ny * CHUNK_SIZE + nx);
          }
        }
      }
    }
    for (const i of toInvalidate) {
      chunk.cells[i].adjacency = -1;
    }
    chunk.dirty = true;
  }
}
