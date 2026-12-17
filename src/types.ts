// ── Cell ─────────────────────────────────────────────────────────────────────

export enum CellState {
  Hidden   = 0,
  Revealed = 1,
  Flagged  = 2,
  Exploded = 3,
}

export interface Cell {
  isMine: boolean;
  /** -1 = not yet computed, 0-8 = number of adjacent mines */
  adjacency: number;
  state: CellState;
}

// ── Chunk ─────────────────────────────────────────────────────────────────────

export enum ChunkStatus {
  Fresh   = 0,  // never touched
  Active  = 1,  // player has interacted
  Sealed  = 2,  // mine was clicked; needs 4 orthogonal neighbours Cleared to release
  Cleared = 3,  // all non-mine cells revealed OR all mines flagged
}

export interface Chunk {
  cx: number;
  cy: number;
  /** Row-major flat array, length = CHUNK_SIZE * CHUNK_SIZE */
  cells: Cell[];
  status: ChunkStatus;
  /** True after the first reveal action in this chunk */
  firstClickDone: boolean;
  /** True when cells changed and OffscreenCanvas must be redrawn */
  dirty: boolean;
}

// ── Game State ────────────────────────────────────────────────────────────────

export interface GameState {
  seed: number;
  chunks: Map<string, Chunk>;
  cameraX: number;
  cameraY: number;
  zoom: number;
  totalFlagged: number;
  totalCleared: number;
  /** Spendable points earned by clearing chunks (1 point per cleared chunk) */
  clearPoints: number;
}

// ── Actions ───────────────────────────────────────────────────────────────────

export type GameAction =
  | { type: 'reveal'; wx: number; wy: number }
  | { type: 'flag';   wx: number; wy: number }
  | { type: 'pan';    dx: number; dy: number }
  | { type: 'zoom';   factor: number; originX: number; originY: number };

// ── World/Screen coords ───────────────────────────────────────────────────────

export interface ChunkRange {
  minCx: number;
  maxCx: number;
  minCy: number;
  maxCy: number;
}
