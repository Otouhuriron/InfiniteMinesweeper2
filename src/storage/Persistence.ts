import { type Chunk, type GameState, CellState, ChunkStatus } from '../types';
import {
  DB_NAME, DB_VERSION, STORE_META, STORE_CHUNKS,
  SAVE_DEBOUNCE_MS,
} from '../constants';

// ── Serialization ─────────────────────────────────────────────────────────────

/** Pack 64 cell states into 16 bytes (2 bits per cell) */
function packCells(cells: Chunk['cells']): Uint8Array {
  const out = new Uint8Array(Math.ceil(cells.length / 4));
  for (let i = 0; i < cells.length; i++) {
    const byteIdx = Math.floor(i / 4);
    const bitOffset = (i % 4) * 2;
    out[byteIdx] |= (cells[i].state & 0b11) << bitOffset;
  }
  return out;
}

/** Unpack 16 bytes back to cell states; mines are unknown (re-derived from seed) */
function unpackCells(packed: Uint8Array, totalCells: number): CellState[] {
  const out: CellState[] = new Array(totalCells);
  for (let i = 0; i < totalCells; i++) {
    const byteIdx = Math.floor(i / 4);
    const bitOffset = (i % 4) * 2;
    out[i] = (packed[byteIdx] >> bitOffset) & 0b11;
  }
  return out;
}

interface StoredChunk {
  key: string;
  cx: number;
  cy: number;
  status: ChunkStatus;
  firstClickDone: boolean;
  cells: Uint8Array;  // packed 2-bit states
}

interface StoredMeta {
  seed: number;
  cameraX: number;
  cameraY: number;
  zoom: number;
  clearPoints?: number;
}

// ── Database ──────────────────────────────────────────────────────────────────

export class Persistence {
  private db: IDBDatabase | null = null;
  private debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();

  async open(): Promise<void> {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META);
        }
        if (!db.objectStoreNames.contains(STORE_CHUNKS)) {
          db.createObjectStore(STORE_CHUNKS, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => { this.db = req.result; resolve(); };
      req.onerror   = () => reject(req.error);
    });
  }

  // ── Load ────────────────────────────────────────────────────────────────

  async loadMeta(): Promise<StoredMeta | null> {
    if (!this.db) return null;
    return this.get<StoredMeta>(STORE_META, 'meta');
  }

  async loadAllChunks(): Promise<StoredChunk[]> {
    if (!this.db) return [];
    return new Promise((resolve, reject) => {
      const tx = this.db!.transaction(STORE_CHUNKS, 'readonly');
      const req = tx.objectStore(STORE_CHUNKS).getAll();
      req.onsuccess = () => resolve(req.result as StoredChunk[]);
      req.onerror   = () => reject(req.error);
    });
  }

  // ── Save (debounced) ─────────────────────────────────────────────────────

  saveMeta(state: GameState): void {
    const existing = this.debounceTimers.get('__meta__');
    if (existing) clearTimeout(existing);
    this.debounceTimers.set('__meta__', setTimeout(() => {
      this.debounceTimers.delete('__meta__');
      this.putMeta({ seed: state.seed, cameraX: state.cameraX, cameraY: state.cameraY, zoom: state.zoom, clearPoints: state.clearPoints });
    }, SAVE_DEBOUNCE_MS));
  }

  saveChunk(key: string, chunk: Chunk): void {
    const existing = this.debounceTimers.get(key);
    if (existing) clearTimeout(existing);
    this.debounceTimers.set(key, setTimeout(() => {
      this.debounceTimers.delete(key);
      this.putChunk(key, chunk);
    }, SAVE_DEBOUNCE_MS));
  }

  // ── Internal put ─────────────────────────────────────────────────────────

  private async putMeta(meta: StoredMeta): Promise<void> {
    if (!this.db) return;
    const tx = this.db.transaction(STORE_META, 'readwrite');
    tx.objectStore(STORE_META).put(meta, 'meta');
  }

  private async putChunk(key: string, chunk: Chunk): Promise<void> {
    if (!this.db) return;
    const stored: StoredChunk = {
      key,
      cx: chunk.cx,
      cy: chunk.cy,
      status: chunk.status,
      firstClickDone: chunk.firstClickDone,
      cells: packCells(chunk.cells),
    };
    const tx = this.db.transaction(STORE_CHUNKS, 'readwrite');
    tx.objectStore(STORE_CHUNKS).put(stored);
  }

  // ── Restore ───────────────────────────────────────────────────────────────

  /**
   * Re-inflate stored chunk data by merging cell states back onto
   * the freshly-generated chunk (which has correct mine placement from seed).
   */
  restoreChunk(freshChunk: Chunk, stored: StoredChunk): void {
    const states = unpackCells(stored.cells, freshChunk.cells.length);
    for (let i = 0; i < freshChunk.cells.length; i++) {
      freshChunk.cells[i].state = states[i];
      // Reset adjacency so it's recomputed lazily
      freshChunk.cells[i].adjacency = -1;
    }
    freshChunk.status = stored.status;
    freshChunk.firstClickDone = stored.firstClickDone;
    freshChunk.dirty = true;
  }

  // ── Helper ───────────────────────────────────────────────────────────────

  private get<T>(storeName: string, key: IDBValidKey): Promise<T | null> {
    return new Promise((resolve, reject) => {
      const tx = this.db!.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror   = () => reject(req.error);
    });
  }
}
