// Glass is never uniformly clean. Microscopic grime and old water residue make
// some regions easier to wet than others, so runners wander, stall on dry
// patches and, once a path is wet, later drops race down the same channel.
// This module models both: a static wettability field and a decaying memory of
// where water has recently flowed.

const CELL_SIZE = 18;
const MAX_CELLS = 24_000;
const WET_HALF_LIFE_SECONDS = 26;

function fract(value: number) {
  return value - Math.floor(value);
}

function hash2(x: number, y: number, seed: number) {
  return fract(Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453);
}

function smooth(t: number) {
  return t * t * (3 - 2 * t);
}

function valueNoise(x: number, y: number, seed: number) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = smooth(x - ix);
  const fy = smooth(y - iy);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

/**
 * Static surface wettability in [0, 1]. Higher means water slides more easily.
 * Two octaves give broad streaky lanes plus fine defects; the x frequency is
 * higher than y so the lanes run mostly vertically like real weathered glass.
 */
export function surfaceWettability(x: number, y: number) {
  const broad = valueNoise(x / 46, y / 150, 3.1);
  const fine = valueNoise(x / 11, y / 17, 9.7);
  return broad * 0.72 + fine * 0.28;
}

export class WetPathMemory {
  private columns = 0;
  private rows = 0;
  private cells = new Float32Array(0);

  resize(width: number, height: number) {
    const columns = Math.max(1, Math.ceil(width / CELL_SIZE));
    const rows = Math.max(1, Math.ceil(height / CELL_SIZE));
    if (columns === this.columns && rows === this.rows) {
      return;
    }
    if (columns * rows > MAX_CELLS) {
      this.columns = 0;
      this.rows = 0;
      this.cells = new Float32Array(0);
      return;
    }
    this.columns = columns;
    this.rows = rows;
    this.cells = new Float32Array(columns * rows);
  }

  decay(dt: number) {
    if (this.cells.length === 0 || dt <= 0) {
      return;
    }
    const factor = Math.pow(0.5, dt / WET_HALF_LIFE_SECONDS);
    for (let index = 0; index < this.cells.length; index += 1) {
      this.cells[index] *= factor;
    }
  }

  private index(x: number, y: number) {
    const column = Math.floor(x / CELL_SIZE);
    const row = Math.floor(y / CELL_SIZE);
    if (column < 0 || row < 0 || column >= this.columns || row >= this.rows) {
      return -1;
    }
    return row * this.columns + column;
  }

  /** Recent water in [0, 1] at a point. */
  sample(x: number, y: number) {
    const index = this.index(x, y);
    return index < 0 ? 0 : this.cells[index];
  }

  deposit(x: number, y: number, amount: number) {
    const index = this.index(x, y);
    if (index >= 0) {
      this.cells[index] = Math.min(1, this.cells[index] + amount);
    }
  }

  reset() {
    this.cells.fill(0);
  }
}

const memories = new WeakMap<object, WetPathMemory>();

export function getWetPathMemory(owner: object) {
  let memory = memories.get(owner);
  if (!memory) {
    memory = new WetPathMemory();
    memories.set(owner, memory);
  }
  return memory;
}

/** Combined ease of travel in [0, 1]: static wettability boosted by recent flow. */
export function pathEase(memory: WetPathMemory, x: number, y: number) {
  return Math.min(1, surfaceWettability(x, y) * 0.62 + memory.sample(x, y) * 0.75);
}
