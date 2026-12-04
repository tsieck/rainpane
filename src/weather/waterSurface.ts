import type { Droplet } from './types';
import { getDropletLifeAlpha } from './droplets';

// Each instance is a smooth kernel splatted into a shared water field. Where
// kernels overlap their fields add, so neighbouring drops fuse with a liquid
// neck instead of overlapping as separate stickers (metaball behaviour).
export const WATER_INSTANCE_FLOATS = 8;
// The kernel reaches beyond the drop's own radius so nearby drops can bridge.
export const WATER_KERNEL_EXTENT = 1.4;
// Field value at exactly one radius from a lone drop's centre: the waterline.
export const WATER_FIELD_THRESHOLD = Math.pow(1 - 1 / (WATER_KERNEL_EXTENT * WATER_KERNEL_EXTENT), 3);
export const MIN_WATER_SURFACE_RADIUS = 1.2;

export interface WaterInstanceOptions {
  modeAlpha?: number;
  opacityAt?: (x: number, y: number) => number;
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

/** Drops large enough to be drawn as water surface rather than micro sprites. */
export function isWaterSurfaceDroplet(droplet: Pick<Droplet, 'kind' | 'radiusX' | 'radiusY'>) {
  return droplet.kind !== 'micro' &&
    droplet.radiusX > MIN_WATER_SURFACE_RADIUS &&
    droplet.radiusY > MIN_WATER_SURFACE_RADIUS;
}

function writeInstance(
  out: Float32Array,
  index: number,
  x: number,
  y: number,
  radiusX: number,
  radiusY: number,
  angle: number,
  alpha: number,
  height: number,
  variant: number,
) {
  const offset = index * WATER_INSTANCE_FLOATS;
  out[offset] = x;
  out[offset + 1] = y;
  out[offset + 2] = radiusX;
  out[offset + 3] = radiusY;
  out[offset + 4] = angle;
  out[offset + 5] = alpha;
  out[offset + 6] = height;
  out[offset + 7] = variant;
}

/**
 * Packs droplet geometry for the water-surface renderer. Running drops get a
 * short chain of shrinking kernels behind them which the field fuses into a
 * tapered neck, so heads and wakes read as one body of water.
 */
export function buildWaterInstances(
  droplets: readonly Droplet[],
  options: WaterInstanceOptions = {},
  reuse?: Float32Array,
) {
  const modeAlpha = options.modeAlpha ?? 1;
  let count = 0;
  for (const droplet of droplets) {
    if (isWaterSurfaceDroplet(droplet)) {
      count += droplet.state === 'running' ? 3 : 1;
    }
  }

  const needed = count * WATER_INSTANCE_FLOATS;
  const out = reuse && reuse.length >= needed ? reuse : new Float32Array(Math.max(needed, 64 * WATER_INSTANCE_FLOATS));
  let index = 0;
  for (const droplet of droplets) {
    if (!isWaterSurfaceDroplet(droplet)) {
      continue;
    }
    const focusAlpha = options.opacityAt ? clamp(options.opacityAt(droplet.x, droplet.y), 0, 1) : 1;
    const alpha = clamp(droplet.opacity * getDropletLifeAlpha(droplet) * modeAlpha * focusAlpha, 0, 1);
    const pulse = 1 + droplet.mergePulse * 0.09;
    const radiusX = droplet.radiusX * pulse;
    const radiusY = droplet.radiusY * pulse;
    const radius = Math.sqrt(radiusX * radiusY);
    const variant = (droplet.seed / (Math.PI * 2)) % 1;
    const running = droplet.state === 'running';
    const tilt = running ? clamp(Math.atan2(droplet.velocityX, Math.max(1, droplet.velocityY)), -0.24, 0.24) : 0;
    writeInstance(out, index++, droplet.x, droplet.y, radiusX, radiusY, -tilt, alpha, radius * 0.62, variant);

    if (running) {
      const speed = Math.hypot(droplet.velocityX, droplet.velocityY);
      const stretch = clamp((speed - 4) / 60, 0, 1) * (droplet.hold > 0 ? 0.35 : 1);
      const directionX = speed > 1e-3 ? droplet.velocityX / speed : 0;
      const directionY = speed > 1e-3 ? droplet.velocityY / speed : 1;
      for (let link = 1; link <= 2; link += 1) {
        const distance = radiusY * (0.75 + link * 0.6) * (0.55 + stretch * 0.45);
        const scale = link === 1 ? 0.6 : 0.4;
        writeInstance(
          out,
          index++,
          droplet.x - directionX * distance,
          droplet.y - directionY * distance,
          radiusX * scale,
          radiusY * scale * (1 + stretch * 0.5),
          -tilt,
          alpha * (link === 1 ? 0.9 : 0.75) * (0.4 + stretch * 0.6),
          radius * 0.62 * scale,
          variant,
        );
      }
    }
  }

  return { data: out, count: index };
}
