import { type Chunk, CellState, ChunkStatus } from '../types';
import {
  CHUNK_SIZE, CELL_SIZE, CHUNK_PX,
  SEALED_OVERLAY_COLOR, SEALED_BORDER_COLOR, CHUNK_BORDER_COLOR,
} from '../constants';

/**
 * Hand-authored pixel-art tiles.
 *
 * Instead of the old generated sprite sheet, tiles are 16x16 pixel maps
 * defined in code below, drawn once into an atlas canvas at 4x cell
 * resolution and blitted per cell with nearest-neighbour scaling.
 * Classic Windows Minesweeper look: beveled hidden tiles, flat revealed
 * tiles, standard number colors.
 */

const TILE = 160; // atlas tile px (= CELL_SIZE * 4)
const COLS = 8;

// Atlas layout, row 0
const T = {
  HIDDEN: 0,
  REVEALED: 1,
  FLAG: 2,
  MINE: 3,
  EXPLODED: 4,
  WRONG: 5,
  QUESTION: 6,
  PRESSED: 7,
  // numbers 1-8 in row 1: index = COLS + (n - 1)
} as const;

const NUMBER_COLORS = [
  '', '#0000ff', '#007b00', '#ff0000', '#00007b',
  '#7b0000', '#007b7b', '#000000', '#7b7b7b', // classic palette
];

// ── Hand-authored pixel art ─────────────────────────────────────────────────
// Tiles are 16x16 pixel maps defined in code, drawn scaled with nearest
// neighbour. '.' is transparent (glyph overlays).

const PALETTE: Record<string, string> = {
  W: '#ffffff', L: '#dfdfdf', F: '#c0c0c0', B: '#bdbdbd',
  S: '#808080', D: '#404040', K: '#141414', R: '#e02020',
};

const HIDDEN_MAP = [
  'WWWWWWWWWWWWWWWW',
  'WLLLLLLLLLLLLLSD',
  'WLFFFFFFFFFFFFSD',
  'WLFFFFFFFFFFFFSD',
  'WLFFFFFFFFFFFFSD',
  'WLFFFFFFFFFFFFSD',
  'WLFFFFFFFFFFFFSD',
  'WLFFFFFFFFFFFFSD',
  'WLFFFFFFFFFFFFSD',
  'WLFFFFFFFFFFFFSD',
  'WLFFFFFFFFFFFFSD',
  'WLFFFFFFFFFFFFSD',
  'WLFFFFFFFFFFFFSD',
  'WLFFFFFFFFFFFFSD',
  'WSSSSSSSSSSSSSSD',
  'DDDDDDDDDDDDDDDD',
];

const REVEALED_MAP = [
  'SSSSSSSSSSSSSSSS',
  'SBBBBBBBBBBBBBBS',
  'SBBBBBBBBBBBBBBS',
  'SBBBBBBBBBBBBBBS',
  'SBBBBBBBBBBBBBBS',
  'SBBBBBBBBBBBBBBS',
  'SBBBBBBBBBBBBBBS',
  'SBBBBBBBBBBBBBBS',
  'SBBBBBBBBBBBBBBS',
  'SBBBBBBBBBBBBBBS',
  'SBBBBBBBBBBBBBBS',
  'SBBBBBBBBBBBBBBS',
  'SBBBBBBBBBBBBBBS',
  'SBBBBBBBBBBBBBBS',
  'SBBBBBBBBBBBBBBS',
  'SSSSSSSSSSSSSSSS',
];

const EXPLODED_MAP = REVEALED_MAP.map((row) =>
  row.replaceAll('S', 'D').replaceAll('B', 'R'),
);

const FLAG_GLYPH = [
  '................',
  '.......KK.......',
  '.......KKRRR....',
  '.......KKRRRRR..',
  '.......KKRRRRRRR',
  '.......KKRRRRR..',
  '.......KKRRR....',
  '.......KK.......',
  '.......KK.......',
  '.......KK.......',
  '.......KK.......',
  '.......KK.......',
  '.....KKKKKK.....',
  '....KKKKKKKK....',
  '................',
  '................',
];

const MINE_GLYPH = [
  '................',
  '.......KK.......',
  '..K....KK....K..',
  '...K.KKKKKK.K...',
  '....KKKKKKKK....',
  '...KKWWKKKKKK...',
  '...KKWKKKKKKK...',
  '.KKKKKKKKKKKKKK.',
  '.KKKKKKKKKKKKKK.',
  '...KKKKKKKKKK...',
  '...KKKKKKKKKK...',
  '....KKKKKKKK....',
  '...K.KKKKKK.K...',
  '..K....KK....K..',
  '.......KK.......',
  '................',
];

const QUESTION_GLYPH = [
  '................',
  '................',
  '.....KKKKK......',
  '....KK...KK.....',
  '...KK.....KK....',
  '..........KK....',
  '.........KK.....',
  '........KK......',
  '.......KK.......',
  '.......KK.......',
  '................',
  '.......KK.......',
  '.......KK.......',
  '................',
  '................',
  '................',
];

const WRONG_X_GLYPH = [
  'RR............RR',
  '.RR..........RR.',
  '..RR........RR..',
  '...RR......RR...',
  '....RR....RR....',
  '.....RR..RR.....',
  '......RRRR......',
  '.......RR.......',
  '.......RR.......',
  '......RRRR......',
  '.....RR..RR.....',
  '....RR....RR....',
  '...RR......RR...',
  '..RR........RR..',
  '.RR..........RR.',
  'RR............RR',
];

function drawMap(
  ctx: CanvasRenderingContext2D,
  map: string[],
  x: number,
  y: number,
  px: number,
  glyphColor?: string,
): void {
  for (let row = 0; row < map.length; row++) {
    const line = map[row];
    for (let col = 0; col < line.length; col++) {
      const ch = line[col];
      if (ch === '.') continue;
      ctx.fillStyle = ch === '#' ? (glyphColor ?? '#000') : (PALETTE[ch] ?? '#f0f');
      ctx.fillRect(x + col * px, y + row * px, px, px);
    }
  }
}

function buildAtlas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = TILE * COLS;
  canvas.height = TILE * 2;
  const ctx = canvas.getContext('2d')!;
  const px = TILE / 16;
  const at = (idx: number) => ({ x: (idx % COLS) * TILE, y: Math.floor(idx / COLS) * TILE });

  let p = at(T.HIDDEN);
  drawMap(ctx, HIDDEN_MAP, p.x, p.y, px);

  p = at(T.PRESSED);
  drawMap(ctx, REVEALED_MAP, p.x, p.y, px);

  p = at(T.REVEALED);
  drawMap(ctx, REVEALED_MAP, p.x, p.y, px);

  p = at(T.FLAG);
  drawMap(ctx, HIDDEN_MAP, p.x, p.y, px);
  drawMap(ctx, FLAG_GLYPH, p.x, p.y, px);

  p = at(T.MINE);
  drawMap(ctx, REVEALED_MAP, p.x, p.y, px);
  drawMap(ctx, MINE_GLYPH, p.x, p.y, px);

  p = at(T.EXPLODED);
  drawMap(ctx, EXPLODED_MAP, p.x, p.y, px);
  drawMap(ctx, MINE_GLYPH, p.x, p.y, px);

  p = at(T.WRONG);
  drawMap(ctx, REVEALED_MAP, p.x, p.y, px);
  drawMap(ctx, MINE_GLYPH, p.x, p.y, px);
  drawMap(ctx, WRONG_X_GLYPH, p.x, p.y, px);

  p = at(T.QUESTION);
  drawMap(ctx, HIDDEN_MAP, p.x, p.y, px);
  drawMap(ctx, QUESTION_GLYPH, p.x, p.y, px);

  for (let n = 1; n <= 8; n++) {
    p = at(COLS + (n - 1));
    drawMap(ctx, REVEALED_MAP, p.x, p.y, px);
    // Classic Minesweeper numbers are smooth, heavy bold digits, not
    // pixel glyphs. Draw them with a heavy font into the hi-res atlas;
    // they are blitted with smoothing (see blit()).
    ctx.fillStyle = NUMBER_COLORS[n];
    // Classic digits fill most of the cell: glyph height ~71% of the tile.
    // Cap height is ~0.72em, so the font size approaches the tile size;
    // a same-color stroke on top of weight 900 fattens the stems further,
    // and a slight horizontal stretch matches the squat classic shapes.
    const fontPx = Math.round(TILE * 0.94);
    ctx.font = `900 ${fontPx}px "Helvetica Neue", Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    const m = ctx.measureText(String(n));
    const glyphH = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
    ctx.save();
    ctx.translate(p.x + TILE / 2, p.y + TILE / 2 + glyphH / 2 - m.actualBoundingBoxDescent);
    ctx.scale(1.08, 1);
    ctx.strokeStyle = NUMBER_COLORS[n];
    ctx.lineWidth = TILE * 0.045;
    ctx.lineJoin = 'round';
    ctx.strokeText(String(n), 0, 0);
    ctx.fillText(String(n), 0, 0);
    ctx.restore();
  }

  return canvas;
}

type RGB = [number, number, number];
const lerpRGB = (a: RGB, b: RGB, t: number): string =>
  `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(',')})`;

/** Flat cell color for far zoom, interpolated by the overview factor. */
function overviewCellColor(state: CellState, status: ChunkStatus, t: number): string {
  const cleared = status === ChunkStatus.Cleared;
  const sealed = status === ChunkStatus.Sealed;
  switch (state) {
    case CellState.Revealed:
      // Opened: bright. Green-tinted inside cleared chunks, dulled in sealed.
      return lerpRGB([189, 189, 189],
        cleared ? [198, 236, 192] : sealed ? [158, 138, 138] : [248, 240, 216], t);
    case CellState.Flagged:
      return lerpRGB([192, 192, 192], [216, 48, 38], t);
    case CellState.Exploded:
      return lerpRGB([224, 32, 32], [200, 30, 30], t);
    default: // Hidden: dark, so explored shapes stand out against it.
      return lerpRGB([192, 192, 192],
        cleared ? [120, 140, 120] : sealed ? [96, 84, 84] : [104, 104, 110], t);
  }
}

export class ChunkRenderer {
  private readonly atlas: HTMLCanvasElement;

  constructor() {
    this.atlas = buildAtlas();
  }

  /**
   * Draw a chunk at world position (worldX, worldY) in the current
   * (camera-transformed) context.
   *
   * Cleared chunks recede: desaturated overlay + faded glyphs, so the
   * active frontier stays the visual focus. Sealed chunks get the grey
   * overlay with flags redrawn on top, as before.
   */
  drawChunk(
    ctx: CanvasRenderingContext2D,
    chunk: Chunk,
    worldX: number,
    worldY: number,
    zoom: number,
  ): void {
    const cellScreen = CELL_SIZE * zoom;
    // Overview factor: sigmoid in on-screen cell size. Near 0 at playing
    // zoom, near 1 when zoomed far out surveying cleared territory.
    // Centered on the tap-lock threshold (16px), steepness 3.5px, so the
    // color separation eases in instead of switching linearly.
    const t = 1 / (1 + Math.exp((cellScreen - 16) / 3.5));
    const sealed = chunk.status === ChunkStatus.Sealed;
    const cleared = chunk.status === ChunkStatus.Cleared;

    if (cellScreen < 14) {
      // Far zoom: flat per-cell colors, opened vs unopened pulled apart
      // by the overview factor. Numbers/flags are unreadable this small;
      // what matters is the shape of explored territory.
      for (let ly = 0; ly < CHUNK_SIZE; ly++) {
        for (let lx = 0; lx < CHUNK_SIZE; lx++) {
          const cell = chunk.cells[ly * CHUNK_SIZE + lx];
          ctx.fillStyle = overviewCellColor(cell.state, chunk.status, t);
          ctx.fillRect(worldX + lx * CELL_SIZE, worldY + ly * CELL_SIZE, CELL_SIZE, CELL_SIZE);
        }
      }
    } else {
      for (let ly = 0; ly < CHUNK_SIZE; ly++) {
        for (let lx = 0; lx < CHUNK_SIZE; lx++) {
          const cell = chunk.cells[ly * CHUNK_SIZE + lx];
          const dx = worldX + lx * CELL_SIZE;
          const dy = worldY + ly * CELL_SIZE;
          this.drawCell(ctx, cell, dx, dy, sealed);
          // Ease the opened/unopened separation in as zoom drops.
          if (t > 0.02) {
            ctx.fillStyle =
              cell.state === CellState.Revealed ? `rgba(255, 246, 220, ${0.45 * t})` :
              cell.state === CellState.Flagged ? `rgba(220, 40, 30, ${0.35 * t})` :
              cell.state === CellState.Exploded ? `rgba(220, 40, 30, ${0.3 * t})` :
              `rgba(40, 40, 50, ${0.38 * t})`;
            ctx.fillRect(dx, dy, CELL_SIZE, CELL_SIZE);
          }
        }
      }

      if (sealed) {
        ctx.fillStyle = SEALED_OVERLAY_COLOR;
        ctx.fillRect(worldX, worldY, CHUNK_PX, CHUNK_PX);
        // Flags stay visible above the overlay.
        for (let ly = 0; ly < CHUNK_SIZE; ly++) {
          for (let lx = 0; lx < CHUNK_SIZE; lx++) {
            const cell = chunk.cells[ly * CHUNK_SIZE + lx];
            if (cell.state === CellState.Flagged) {
              this.blit(ctx, T.FLAG, worldX + lx * CELL_SIZE, worldY + ly * CELL_SIZE);
            }
          }
        }
      }

      if (cleared) {
        // At playing zoom cleared chunks recede (grey-green wash). Zoomed
        // out the wash fades so cleared territory reads bright instead.
        ctx.fillStyle = `rgba(112, 128, 112, ${0.38 * (1 - t) + 0.08 * t})`;
        ctx.fillRect(worldX, worldY, CHUNK_PX, CHUNK_PX);
      }
    }

    // Chunk border, kept at a minimum screen width when zoomed out.
    if (sealed) {
      ctx.strokeStyle = SEALED_BORDER_COLOR;
      ctx.lineWidth = Math.max(3, 1.6 / zoom);
    } else if (cleared) {
      ctx.strokeStyle = `rgba(46, 180, 80, ${0.5 + 0.5 * t})`;
      ctx.lineWidth = Math.max(1.5, (1 + 1.2 * t) / zoom);
    } else {
      ctx.strokeStyle = CHUNK_BORDER_COLOR;
      ctx.lineWidth = Math.max(2, 1 / zoom);
    }
    ctx.strokeRect(worldX, worldY, CHUNK_PX, CHUNK_PX);
  }

  private drawCell(
    ctx: CanvasRenderingContext2D,
    cell: { state: CellState; adjacency: number; isMine: boolean },
    dx: number,
    dy: number,
    isSealed: boolean,
  ): void {
    switch (cell.state) {
      case CellState.Hidden:
        this.blit(ctx, T.HIDDEN, dx, dy);
        break;
      case CellState.Flagged:
        // In sealed chunks flags are redrawn above the overlay.
        this.blit(ctx, isSealed ? T.HIDDEN : T.FLAG, dx, dy);
        break;
      case CellState.Revealed:
        if (cell.adjacency >= 1 && cell.adjacency <= 8) {
          this.blit(ctx, COLS + (cell.adjacency - 1), dx, dy);
        } else {
          this.blit(ctx, T.REVEALED, dx, dy);
        }
        break;
      case CellState.Exploded:
        this.blit(ctx, T.EXPLODED, dx, dy);
        break;
    }
  }

  private blit(ctx: CanvasRenderingContext2D, idx: number, dx: number, dy: number): void {
    const sx = (idx % COLS) * TILE;
    const sy = Math.floor(idx / COLS) * TILE;
    // Number tiles carry smooth font digits: downscale them with smoothing
    // or they alias into the old fake-looking staircase. Pixel-art tiles
    // stay nearest-neighbour.
    const smooth = idx >= COLS;
    if (smooth) ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.atlas, sx, sy, TILE, TILE, dx, dy, CELL_SIZE, CELL_SIZE);
    if (smooth) ctx.imageSmoothingEnabled = false;
  }
}
