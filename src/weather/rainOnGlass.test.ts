import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../state/settingsStore';
import {
  createDroplet,
  getDropletBudget,
  getDropletLifeAlpha,
  landRainImpacts,
  syncDroplets,
  updateDroplets,
  type RandomSource,
} from './droplets';
import type { Droplet, WeatherSettings } from './types';
import { WetPathMemory, pathEase, surfaceWettability } from './wetPaths';

function seededRandom(seed = 1): RandomSource {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

function settings(overrides: Partial<WeatherSettings> = {}): WeatherSettings {
  return { ...DEFAULT_SETTINGS, reducedMotion: false, ...overrides };
}

function runner(rng: RandomSource, weatherSettings: WeatherSettings): Droplet {
  const droplet = createDroplet(800, 2400, null, weatherSettings, rng, 'pane')!;
  Object.assign(droplet, {
    state: 'running' as const,
    x: 400,
    y: 40,
    prevX: 400,
    prevY: 40,
    hold: 0,
    age: 0,
    lifetime: 999,
    velocityY: 40,
  });
  return droplet;
}

describe('rain landing on the pane', () => {
  it('lands drops at a rate that follows rain intensity', () => {
    const light = settings({ rainIntensity: 0.1 });
    const heavy = settings({ rainIntensity: 0.9 });
    const count = (weatherSettings: WeatherSettings) => {
      const droplets: Droplet[] = [];
      const state = { carry: 0 };
      let landed = 0;
      for (let frame = 0; frame < 600; frame += 1) {
        landed += landRainImpacts(droplets, state, 1440, 900, 1 / 60, weatherSettings, null, seededRandom(frame + 1));
      }
      return landed;
    };
    expect(count(light)).toBeGreaterThan(5);
    expect(count(heavy)).toBeGreaterThan(count(light) * 3);
  });

  it('lands nothing in reduced-motion mode', () => {
    const droplets: Droplet[] = [];
    const landed = landRainImpacts(droplets, { carry: 0.99 }, 1440, 900, 1, settings({ reducedMotion: true }), null);
    expect(landed).toBe(0);
    expect(droplets).toHaveLength(0);
  });

  it('keeps the population near budget by evaporating the oldest resting drops', () => {
    const weatherSettings = settings({ rainIntensity: 0.9 });
    const rng = seededRandom(5);
    const droplets: Droplet[] = [];
    const state = { carry: 0 };
    const budget = getDropletBudget(1440, 900, weatherSettings);
    for (let frame = 0; frame < 60 * 30; frame += 1) {
      syncDroplets(droplets, 1440, 900, weatherSettings, null, rng);
      updateDroplets(droplets, 1440, 900, 1 / 60, weatherSettings, null, rng);
      landRainImpacts(droplets, state, 1440, 900, 1 / 60, weatherSettings, null, rng);
    }
    expect(droplets.length).toBeLessThanOrEqual(budget.cap);
    const visible = droplets.filter((droplet) => droplet.lifetime - droplet.age > 2.4).length;
    expect(visible).toBeLessThanOrEqual(budget.target + budget.runnerQuota);
  });

  it('fades fresh arrivals in and evaporating drops out', () => {
    expect(getDropletLifeAlpha({ age: 0, lifetime: 30 })).toBe(0);
    expect(getDropletLifeAlpha({ age: 5, lifetime: 30 })).toBe(1);
    expect(getDropletLifeAlpha({ age: 29, lifetime: 30 })).toBeLessThan(0.5);
  });
});

describe('runners on glass', () => {
  it('leaves residual beads behind and eventually stalls', () => {
    const weatherSettings = settings();
    const rng = seededRandom(11);
    const droplet = runner(rng, weatherSettings);
    droplet.mass = 60;
    const droplets = [droplet];
    for (let frame = 0; frame < 60 * 40 && droplet.state === 'running'; frame += 1) {
      updateDroplets(droplets, 800, 2400, 1 / 60, weatherSettings, null, rng);
    }
    const beads = droplets.filter((candidate) => candidate !== droplet);
    expect(beads.length).toBeGreaterThan(3);
    expect(beads.every((bead) => bead.kind === 'micro' && bead.state === 'pinned')).toBe(true);
    expect(beads.every((bead) => bead.y < droplet.y)).toBe(true);
    expect(droplet.state).toBe('pinned');
  });

  it('moves in bursts fast enough to read as running water', () => {
    const weatherSettings = settings();
    const rng = seededRandom(21);
    const droplet = runner(rng, weatherSettings);
    droplet.mass = 900;
    let peak = 0;
    for (let frame = 0; frame < 120; frame += 1) {
      updateDroplets([droplet], 800, 2400, 1 / 60, weatherSettings, null, rng);
      peak = Math.max(peak, droplet.velocityY);
    }
    expect(peak).toBeGreaterThan(110);
  });
});

describe('wet path memory', () => {
  it('makes recently wetted paths easier to travel and dries over time', () => {
    const memory = new WetPathMemory();
    memory.resize(400, 400);
    const before = pathEase(memory, 100, 100);
    for (let index = 0; index < 10; index += 1) memory.deposit(100, 100, 0.2);
    expect(pathEase(memory, 100, 100)).toBeGreaterThan(before + 0.4);
    memory.decay(120);
    expect(memory.sample(100, 100)).toBeLessThan(0.1);
  });

  it('keeps static wettability in range', () => {
    for (let index = 0; index < 200; index += 1) {
      const value = surfaceWettability(index * 37.3, index * 91.7);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
  });
});
