import type { RainStreak, Rect, WeatherSettings } from './types';

export interface RainGustState {
  cooldown: number;
  strength: number;
  direction: number;
}

const rainSprites = new Map<string, HTMLCanvasElement>();

function getRainSprite(color: string) {
  const cached = rainSprites.get(color);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = 8;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const gradient = ctx.createLinearGradient(0, 0, 0, 128);
  gradient.addColorStop(0, 'transparent');
  gradient.addColorStop(0.22, color);
  gradient.addColorStop(0.72, color);
  gradient.addColorStop(1, 'transparent');
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.moveTo(3.7, 0);
  ctx.bezierCurveTo(3.2, 44, 0.8, 94, 4, 128);
  ctx.bezierCurveTo(7.2, 94, 4.8, 44, 4.3, 0);
  ctx.fill();
  // The five built-in palettes fit; bound the cache for future custom colors.
  if (rainSprites.size >= 8) rainSprites.delete(rainSprites.keys().next().value!);
  rainSprites.set(color, canvas);
  return canvas;
}

function chooseLayer(): RainStreak['layer'] {
  const roll = Math.random();
  if (roll < 0.48) {
    return 'far';
  }
  if (roll < 0.9) {
    return 'mid';
  }
  return 'near';
}

function makeStreak(width: number, height: number): RainStreak {
  const layer = chooseLayer();
  const layerScale = layer === 'far' ? 0.58 : layer === 'near' ? 1.55 : 1;

  return {
    layer,
    x: Math.random() * width,
    y: Math.random() * height,
    length: (9 + Math.random() * 28) * layerScale,
    speed: (340 + Math.random() * 560) * layerScale,
    opacity: (0.08 + Math.random() * 0.32) * (layer === 'far' ? 0.55 : layer === 'near' ? 1.15 : 1),
    drift: -40 + Math.random() * 80,
    thickness: (0.42 + Math.random() * 0.95) * (layer === 'near' ? 1.25 : layer === 'far' ? 0.7 : 1),
    broken: Math.random() > (layer === 'far' ? 0.88 : 0.72),
    seed: Math.random() * Math.PI * 2,
  };
}

export function updateRainGust(state: RainGustState, dt: number, settings: WeatherSettings) {
  if (settings.reducedMotion || settings.mode === 'greyglass' || settings.mode === 'winterglass') {
    state.cooldown = 5;
    state.strength = 0;
    return;
  }

  state.cooldown -= dt;
  state.strength = Math.max(0, state.strength - dt * (settings.mode === 'storm-lock-in' ? 0.9 : 1.35));

  if (state.cooldown <= 0) {
    const stormBoost = settings.mode === 'storm-lock-in' ? 1.6 : settings.mode === 'night-drive' ? 1.2 : 0.75;
    state.strength = (0.18 + Math.random() * 0.28) * stormBoost;
    state.direction = (Math.random() > 0.5 ? 1 : -1) * (0.35 + Math.random() * 0.65);
    state.cooldown = settings.mode === 'storm-lock-in' ? 3.5 + Math.random() * 5 : 7 + Math.random() * 11;
  }
}

export function syncRainStreaks(streaks: RainStreak[], width: number, height: number, settings: WeatherSettings) {
  const densityBoost = settings.mode === 'storm-lock-in' ? 1.18 : settings.mode === 'winterglass' ? 0.22 : settings.mode === 'greyglass' ? 0.78 : 1;
  const powerScale = settings.renderBudget === 'conservative' ? 0.12 : settings.lowPowerMode ? 0.3 : 0.72;
  const target = settings.rainEnabled ? Math.floor((width * height * settings.rainIntensity * densityBoost * powerScale) / 1450) : 0;
  const cappedTarget = Math.min(target, settings.reducedMotion ? 72 : settings.renderBudget === 'conservative' ? 88 : settings.lowPowerMode ? 190 : 620);

  while (streaks.length < cappedTarget) {
    streaks.push(makeStreak(width, height));
  }
  if (streaks.length > cappedTarget) {
    streaks.length = cappedTarget;
  }
}

export function drawRain(
  ctx: CanvasRenderingContext2D,
  streaks: RainStreak[],
  width: number,
  height: number,
  dt: number,
  settings: WeatherSettings,
  rainColor: string,
  clearMask: Rect | null,
  gust: RainGustState,
  onImpact?: (x: number, y: number) => void,
) {
  if (!settings.rainEnabled || streaks.length === 0) {
    return;
  }

  const gustAngle = gust.strength * gust.direction * 22;
  const angleDegrees = Math.max(-78, Math.min(78, settings.windAngle + gustAngle));
  const angle = (angleDegrees * Math.PI) / 180;
  const windX = Math.sin(angle) * (settings.mode === 'storm-lock-in' ? 420 : settings.mode === 'winterglass' ? 120 : 320) * (1 + gust.strength);
  const cheapStrokes = settings.renderBudget === 'conservative' || settings.lowPowerMode;

  ctx.save();
  ctx.lineCap = 'round';
  const sprite = !cheapStrokes ? getRainSprite(rainColor) : null;

  for (const streak of streaks) {
    const layerSpeed = streak.layer === 'far' ? 0.62 : streak.layer === 'near' ? 1.2 : 1;
    const speed = streak.speed * layerSpeed * settings.animationSpeed * (settings.reducedMotion ? 0.35 : 1) * (1 + gust.strength * 0.45);
    streak.y += speed * dt;
    streak.x += (windX * layerSpeed + streak.drift) * dt * settings.animationSpeed;

    if (streak.y - streak.length > height || streak.x < -100 || streak.x > width + 100) {
      if (streak.y - streak.length > height && streak.layer !== 'far' && streak.x >= 0 && streak.x <= width) {
        onImpact?.(streak.x, height - 12);
      }
      streak.x = Math.random() * width;
      streak.y = -Math.random() * height * 0.25;
    }

    const modeLength = settings.mode === 'night-drive' ? 1.38 : settings.mode === 'storm-lock-in' ? 1.24 : settings.mode === 'winterglass' ? 0.54 : settings.mode === 'greyglass' ? 0.82 : 1;
    const length = streak.length * modeLength * (1 + gust.strength * 0.24);
    const sidewaysBoost = settings.mode === 'night-drive' ? 1.18 : settings.mode === 'storm-lock-in' ? 1.1 : settings.mode === 'winterglass' ? 0.72 : 1;
    const directionX = Math.sin(angle) * sidewaysBoost;
    const directionY = Math.max(0.18, Math.cos(angle));
    const directionLength = Math.hypot(directionX, directionY);
    const unitX = directionX / directionLength;
    const unitY = directionY / directionLength;
    const endX = streak.x + unitX * length;
    const endY = streak.y + unitY * length;
    if (clearMask && streak.x > clearMask.x && streak.x < clearMask.x + clearMask.width && streak.y > clearMask.y && streak.y < clearMask.y + clearMask.height) {
      continue;
    }

    const depthAlpha = streak.layer === 'far' ? 0.58 : streak.layer === 'near' ? 1.22 : 0.92;
    const depthWidth = streak.layer === 'far' ? 0.68 : streak.layer === 'near' ? 1.18 : 0.92;
    const panePriority = settings.dropletsEnabled ? (settings.mode === 'storm-lock-in' ? 0.48 : 0.32) : 1;
    const alpha =
      streak.opacity *
      settings.rainIntensity *
      (settings.mode === 'winterglass' ? 0.34 : settings.mode === 'greyglass' ? 0.62 : 1) *
      depthAlpha *
      panePriority;
    ctx.globalAlpha = cheapStrokes ? alpha * 0.68 : alpha;
    const thickness = Math.max(0.38, streak.thickness * depthWidth * (0.55 + settings.rainIntensity * 0.55));
    if (sprite) {
      ctx.save();
      ctx.translate(streak.x, streak.y);
      ctx.transform(unitY, -unitX, unitX, unitY, 0, 0);
      if (streak.broken && streak.layer !== 'far') {
        const start = 0.42 + Math.sin(streak.seed) * 0.12;
        const end = Math.min(0.82, start + 0.16);
        ctx.drawImage(sprite, 0, 0, 8, 128 * start, -thickness / 2, 0, thickness, length * start);
        ctx.drawImage(sprite, 0, 128 * end, 8, 128 * (1 - end), -thickness / 2, length * end, thickness, length * (1 - end));
      } else {
        ctx.drawImage(sprite, -thickness / 2, 0, thickness, length);
      }
      ctx.restore();
    } else {
      ctx.strokeStyle = rainColor;
      ctx.lineWidth = thickness;
      ctx.beginPath();
      ctx.moveTo(streak.x, streak.y);
      if (streak.broken && streak.layer !== 'far') {
        const start = 0.42 + Math.sin(streak.seed) * 0.12;
        const end = Math.min(0.82, start + 0.16);
        ctx.lineTo(streak.x + unitX * length * start, streak.y + unitY * length * start);
        ctx.moveTo(streak.x + unitX * length * end, streak.y + unitY * length * end);
      }
      ctx.lineTo(endX, endY);
      ctx.stroke();
    }

    // Seen through a wet window, falling rain is outside and out of focus, so
    // the crisp specular core is reserved for scenes without a wet pane.
    const outsideThePane = settings.dropletsEnabled && settings.mode !== 'storm-lock-in';
    if (streak.layer === 'near' && !settings.lowPowerMode && !outsideThePane && alpha > 0.1) {
      ctx.globalAlpha = alpha * 0.26;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)';
      ctx.lineWidth = Math.max(0.45, streak.thickness * 0.36);
      ctx.beginPath();
      ctx.moveTo(streak.x + unitX * length * 0.18, streak.y + unitY * length * 0.18);
      ctx.lineTo(streak.x + unitX * length * 0.48, streak.y + unitY * length * 0.48);
      ctx.stroke();
    }
  }

  ctx.restore();
}
