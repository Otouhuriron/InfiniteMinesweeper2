/**
 * mulberry32 — fast, high-quality 32-bit PRNG.
 * Period: ~2^32. Sufficient for 64-cell chunks.
 */
export class RNG {
  private state: number;

  constructor(seed: number) {
    this.state = (seed >>> 0) || 0xdeadbeef;
  }

  /** Returns a float in [0, 1) */
  next(): number {
    let z = (this.state += 0x6d2b79f5) >>> 0;
    z = Math.imul(z ^ (z >>> 15), z | 1);
    z ^= z + Math.imul(z ^ (z >>> 7), z | 61);
    return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
  }

  /** Returns an integer in [0, max) */
  nextInt(max: number): number {
    return Math.floor(this.next() * max);
  }
}

/**
 * Derive a per-chunk seed from the global seed and chunk coordinates.
 * Uses cascaded Knuth multiplicative hashing to avoid correlation between
 * adjacent chunks.
 */
export function deriveChunkSeed(globalSeed: number, cx: number, cy: number): number {
  const ux = (cx + 0x80000000) >>> 0;
  const uy = (cy + 0x80000000) >>> 0;
  let h = globalSeed >>> 0;
  h = Math.imul(h ^ ux, 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ uy, 0x517cc1b7) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x45d9f3b) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}
