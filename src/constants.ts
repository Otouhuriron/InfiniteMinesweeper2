// ── Grid ─────────────────────────────────────────────────────────────────────

export const CHUNK_SIZE   = 8;
export const MINE_COUNT   = 10;   // Math.round(64 * 0.15)
export const CELL_SIZE    = 40;   // world pixels per cell at zoom=1
export const CHUNK_PX     = CHUNK_SIZE * CELL_SIZE;  // 320

// ── Zoom ─────────────────────────────────────────────────────────────────────

export const MIN_ZOOM     = 0.08; // far enough out to survey cleared territory
export const MAX_ZOOM     = 4.0;
export const ZOOM_STEP    = 1.1;

// ── Input ─────────────────────────────────────────────────────────────────────

export const LONG_PRESS_MS        = 500;
/**
 * Below this on-screen cell size (CSS px), tap/long-press cell actions are
 * disabled: cells are too small to hit reliably, so the view is for
 * surveying (pan/zoom only). 16px = zoom 0.4 at CELL_SIZE 40.
 */
export const TAP_MIN_CELL_PX      = 16;
export const PAN_THRESHOLD_PX     = 8;

// ── Memory limits ─────────────────────────────────────────────────────────────

export const MAX_CHUNKS_IN_MEMORY = 400;
export const MAX_BFS_CELLS        = 2000;

// ── Rendering ─────────────────────────────────────────────────────────────────

export const SEALED_OVERLAY_COLOR  = 'rgba(80, 80, 90, 0.55)';
export const SEALED_BORDER_COLOR   = 'rgba(220, 60, 60, 0.85)';
export const CLEARED_BORDER_COLOR  = 'rgba(60, 200, 80, 0.5)';
export const CHUNK_BORDER_COLOR    = 'rgba(60, 60, 60, 0.85)';
export const BACKGROUND_COLOR      = '#808080';

// ── Point release ─────────────────────────────────────────────────────────────

/** Points required to force-release a sealed chunk */
export const RELEASE_COST = 5;
/**
 * Button zone within a chunk: center 4×4 cells (lx/ly in [BTN_MIN, BTN_MAX]).
 * Tapping a sealed chunk inside this zone triggers the point-based release.
 */
export const BTN_ZONE_MIN = 2;
export const BTN_ZONE_MAX = 5;

// ── Storage ───────────────────────────────────────────────────────────────────

export const DB_NAME    = 'infinite-minesweeper';
export const DB_VERSION = 1;
export const STORE_META   = 'meta';
export const STORE_CHUNKS = 'chunks';
export const SAVE_DEBOUNCE_MS = 1000;
