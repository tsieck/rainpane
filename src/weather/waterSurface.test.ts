import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../state/settingsStore';
import { createDroplet } from './droplets';
import { shouldUseWaterSurface } from './RainCanvas';
import type { Droplet } from './types';
import {
  WATER_FIELD_THRESHOLD,
  WATER_INSTANCE_FLOATS,
  WATER_KERNEL_EXTENT,
  buildWaterInstances,
  isWaterSurfaceDroplet,
} from './waterSurface';

function drop(kind: Droplet['kind'], overrides: Partial<Droplet> = {}): Droplet {
  let state = 7;
  const rng = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
  const droplet = createDroplet(800, 600, null, { ...DEFAULT_SETTINGS, reducedMotion: false }, rng, kind)!;
  return Object.assign(droplet, { age: 10, lifetime: 60, ...overrides });
}

describe('water surface geometry', () => {
  it('puts the waterline of a lone drop at its radius', () => {
    const k = Math.pow(1 - 1 / (WATER_KERNEL_EXTENT * WATER_KERNEL_EXTENT), 3);
    expect(WATER_FIELD_THRESHOLD).toBeCloseTo(k, 10);
    expect(WATER_FIELD_THRESHOLD).toBeGreaterThan(0);
    expect(WATER_FIELD_THRESHOLD).toBeLessThan(1);
  });

  it('leaves micro beads to the Canvas pass', () => {
    expect(isWaterSurfaceDroplet(drop('micro'))).toBe(false);
    expect(isWaterSurfaceDroplet(drop('pane'))).toBe(true);
    const { count } = buildWaterInstances([drop('micro'), drop('micro')]);
    expect(count).toBe(0);
  });

  it('gives a running drop a tapered neck behind its head', () => {
    const runner = drop('pane', { state: 'running', x: 300, y: 300, velocityX: 0, velocityY: 120, hold: 0 });
    const { data, count } = buildWaterInstances([runner]);
    expect(count).toBe(3);
    const head = data.subarray(0, WATER_INSTANCE_FLOATS);
    for (let link = 1; link < 3; link += 1) {
      const neck = data.subarray(link * WATER_INSTANCE_FLOATS, (link + 1) * WATER_INSTANCE_FLOATS);
      expect(neck[1]).toBeLessThan(head[1]);
      expect(neck[2]).toBeLessThan(head[2]);
      expect(neck[6]).toBeLessThan(head[6]);
    }
  });

  it('fades evaporating drops and honours the focus transition', () => {
    const fresh = drop('bead', { age: 10, lifetime: 60 });
    const fading = drop('bead', { age: 59.5, lifetime: 60 });
    const fresh1 = buildWaterInstances([fresh]).data[5];
    const fading1 = buildWaterInstances([fading]).data[5];
    expect(fading1).toBeLessThan(fresh1 * 0.5);
    const hidden = buildWaterInstances([fresh], { opacityAt: () => 0 }).data[5];
    expect(hidden).toBe(0);
  });

  it('reuses a large enough buffer', () => {
    const buffer = new Float32Array(256 * WATER_INSTANCE_FLOATS);
    expect(buildWaterInstances([drop('pane')], {}, buffer).data).toBe(buffer);
  });

  it('yields to the native Metal heads and to disabled droplets', () => {
    expect(shouldUseWaterSurface(DEFAULT_SETTINGS, false)).toBe(true);
    expect(shouldUseWaterSurface(DEFAULT_SETTINGS, true)).toBe(false);
    expect(shouldUseWaterSurface({ ...DEFAULT_SETTINGS, dropletsEnabled: false }, false)).toBe(false);
  });
});
