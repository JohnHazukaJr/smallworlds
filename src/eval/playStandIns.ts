/**
 * Pictures drawn in code, for checking Play without paying for any: a harbour street by day and
 * by night, a railing in front of it, and people on a see-through background, whole or from the
 * waist up and looking at us. The look test and
 * the smoke test both use them. They only have to be the right shape, not pretty.
 */
import type { Feet } from '../play/cutout';

const W = 2100;
const H = 900;

function board(width: number, height: number): { canvas: HTMLCanvasElement; g: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d');
  if (!g) throw new Error('no canvas');
  return { canvas, g };
}

/** The same numbers every time, so screenshots can be compared. */
function dice(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

export function standInPlace(night: boolean): string {
  const { canvas, g } = board(W, H);
  const horizon = H * 0.42;
  const from = H * 0.64;
  const roll = dice(7);
  const sky = g.createLinearGradient(0, 0, 0, horizon * 1.3);
  sky.addColorStop(0, night ? '#0a1020' : '#8fa6b8');
  sky.addColorStop(1, night ? '#1a2233' : '#d5dbdc');
  g.fillStyle = sky;
  g.fillRect(0, 0, W, H);
  let x = -20;
  while (x < W) {
    const w = 170 + roll() * 170;
    const top = H * (0.06 + roll() * 0.16);
    const tone = 95 + roll() * 70;
    const k = night ? 0.24 : 1;
    g.fillStyle = `rgb(${tone * k * 1.05}, ${tone * k * 0.97}, ${tone * k * (night ? 1.2 : 0.88)})`;
    g.fillRect(x, top, w - 6, from - top);
    for (let row = 0; row < 4; row++) {
      for (let col = 0; col < 3; col++) {
        const wx = x + 22 + col * ((w - 40) / 3);
        const wy = top + 34 + row * 92;
        if (wy > from - 90) continue;
        const lit = night && roll() > 0.45;
        g.fillStyle = lit ? '#ffc870' : night ? '#10151f' : '#56646e';
        g.fillRect(wx, wy, (w - 40) / 5, 54);
      }
    }
    x += w;
  }
  const ground = g.createLinearGradient(0, from, 0, H);
  ground.addColorStop(0, night ? '#1d2028' : '#8d8a83');
  ground.addColorStop(1, night ? '#15171d' : '#a5a199');
  g.fillStyle = ground;
  g.fillRect(0, from, W, H - from);
  g.strokeStyle = night ? 'rgba(0,0,0,.4)' : 'rgba(60,55,50,.28)';
  g.lineWidth = 2;
  for (let i = -40; i <= 40; i++) {
    g.beginPath();
    g.moveTo(W / 2 + i * 62 * ((from - horizon) / (H - horizon)), from);
    g.lineTo(W / 2 + i * 62 * 1.6, H);
    g.stroke();
  }
  for (let i = 1; i < 14; i++) {
    const y = horizon + (H - horizon) / (1 + (13 - i) * 0.115);
    if (y < from) continue;
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(W, y);
    g.stroke();
  }
  for (const lamp of [W * 0.27, W * 0.72]) {
    g.fillStyle = night ? '#0c0e13' : '#3a3d42';
    g.fillRect(lamp - 5, H * 0.24, 10, from - H * 0.24 + 6);
    g.beginPath();
    g.arc(lamp, H * 0.23, 17, 0, Math.PI * 2);
    g.fillStyle = night ? '#fff0c4' : '#c9ccc9';
    g.fill();
    if (!night) continue;
    const glow = g.createRadialGradient(lamp, H * 0.24, 8, lamp, H * 0.42, 330);
    glow.addColorStop(0, 'rgba(255,196,110,.85)');
    glow.addColorStop(0.35, 'rgba(255,170,80,.28)');
    glow.addColorStop(1, 'rgba(255,160,70,0)');
    g.fillStyle = glow;
    g.fillRect(lamp - 340, 0, 680, H);
  }
  return canvas.toDataURL('image/jpeg', 0.92);
}

/** A railing across the bottom corners. */
export function standInFront(): string {
  const { canvas, g } = board(1680, 720);
  g.strokeStyle = '#2d3136';
  g.lineCap = 'round';
  for (const [from, to] of [[-20, 380], [1330, 1700]]) {
    g.lineWidth = 16;
    g.beginPath();
    g.moveTo(from, 560);
    g.lineTo(to, 560);
    g.stroke();
    g.lineWidth = 9;
    for (let x = from; x <= to; x += 58) {
      g.beginPath();
      g.moveTo(x, 560);
      g.lineTo(x, 740);
      g.stroke();
    }
  }
  return canvas.toDataURL('image/webp', 0.9);
}

export interface StandInLook {
  coat: string;
  legs: string;
  hair: string;
  skin: string;
}

/** One person, 420 by 1000, feet at the bottom. `stride` swings the arms and legs, seen from the side. */
function person(g: CanvasRenderingContext2D, look: StandInLook, stride: number | null) {
  const limb = (x1: number, y1: number, x2: number, y2: number, width: number, colour: string) => {
    g.strokeStyle = colour;
    g.lineWidth = width;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(x1, y1);
    g.lineTo(x2, y2);
    g.stroke();
  };
  const swing = stride === null ? 0 : Math.sin(stride) * 92;
  const apart = stride === null ? 46 : 0;
  limb(210 - apart * 0.6, 540, 210 - apart - swing, 930, 74, look.legs);
  limb(210 + apart * 0.6, 540, 210 + apart + swing, 930, 74, look.legs);
  g.fillStyle = '#1c1a19';
  for (const at of [210 - apart - swing, 210 + apart + swing]) {
    g.beginPath();
    g.ellipse(at + (stride === null ? (at > 210 ? 12 : -12) : 18), 975, 56, 24, 0, 0, Math.PI * 2);
    g.fill();
  }
  g.fillStyle = look.coat;
  g.beginPath();
  g.moveTo(130, 220);
  g.quadraticCurveTo(210, 180, 290, 220);
  g.lineTo(312, 650);
  g.quadraticCurveTo(210, 690, 108, 650);
  g.closePath();
  g.fill();
  limb(138, 250, stride === null ? 96 : 138 + swing * 0.8, 560, 52, look.coat);
  limb(282, 250, stride === null ? 324 : 282 - swing * 0.8, 560, 52, look.coat);
  g.fillStyle = look.skin;
  g.beginPath();
  g.arc(stride === null ? 92 : 138 + swing * 0.85, 592, 24, 0, Math.PI * 2);
  g.arc(stride === null ? 328 : 282 - swing * 0.85, 592, 24, 0, Math.PI * 2);
  g.fill();
  g.fillRect(186, 140, 48, 70);
  g.beginPath();
  g.ellipse(212, 96, 50, 64, 0, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = look.hair;
  g.beginPath();
  g.ellipse(204, 70, 58, 58, 0, Math.PI * 0.86, Math.PI * 2.05);
  g.fill();
}

/** Trimmed to the person, as a finished picture is. */
export function standInPerson(look: StandInLook): { url: string; feet: Feet } {
  const { canvas, g } = board(420, 1000);
  person(g, look, null);
  return { url: canvas.toDataURL('image/webp', 0.92), feet: { x: 0.5, w: 0.52, soles: [{ x: 0.36, w: 0.24, up: 0 }, { x: 0.64, w: 0.24, up: 0 }] } };
}

/** The same person from the waist up, with eyes that look at us unless they are shut, and a mouth that can open. */
function upClose(look: StandInLook, open = 0, shut = false): HTMLCanvasElement {
  const scale = 2.4;
  const { canvas, g } = board(280 * scale, 492 * scale);
  g.setTransform(scale, 0, 0, scale, -70 * scale, -10 * scale);
  person(g, look, null);
  for (const x of shut ? [] : [192, 230]) {
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.ellipse(x, 96, 12, 8, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#2b2320';
    g.beginPath();
    g.arc(x, 96, 5.5, 0, Math.PI * 2);
    g.fill();
  }
  g.fillStyle = '#9c5a4c';
  g.fillRect(196, 134 - open * 2, 30, 5 + open * 14);
  if (open > 0.1) {
    g.fillStyle = '#ffffff';
    g.fillRect(199, 136, 24, open * 11);
  }
  return canvas;
}

export const standInFace = (look: StandInLook): string => upClose(look).toDataURL('image/webp', 0.92);

/** A clip of that picture in front of green, as JPEG frames: talking with a mouth that opens and shuts, or listening with a long blink. */
export function standInFaceFrames(look: StandInLook, talks: boolean, count = 24): string[] {
  const { canvas, g } = board(480, 640);
  const { laid } = STAND_IN_FACE;
  return Array.from({ length: count }, (_, i) => {
    const at = i / count;
    g.fillStyle = '#00b140';
    g.fillRect(0, 0, 480, 640);
    g.drawImage(upClose(look, talks ? Math.abs(Math.sin(at * Math.PI * 4)) : 0, !talks && at > 0.4 && at < 0.7), laid.x * 480, laid.y * 640, laid.w * 480, laid.h * 640);
    return canvas.toDataURL('image/jpeg', 0.95);
  });
}

/** What is read off such a clip. */
export const STAND_IN_FACE = {
  backing: [0, 0.694, 0.251] as const,
  laid: { x: -0.05, y: 0.09, w: 1.1, h: (1.1 * 480 * 492) / 280 / 640 }
};

/**
 * One full stride of walking on the spot in front of green, as JPEG frames. The scripts turn
 * them into a clip (scripts/standInClip.mjs): headless Chromium can't record a canvas.
 */
export function standInWalkFrames(look: StandInLook, count = 24): string[] {
  const { canvas, g } = board(480, 640);
  return Array.from({ length: count }, (_, i) => {
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = '#00b140';
    g.fillRect(0, 0, 480, 640);
    g.setTransform(0.56, 0, 0, 0.56, 122, 40);
    person(g, look, (i / count) * Math.PI * 2);
    return canvas.toDataURL('image/jpeg', 0.95);
  });
}

/** Someone who stands there in front of green, as JPEG frames. For half of the clip they hold up something white. */
export function standInIdleFrames(look: StandInLook, count = 24): string[] {
  const { canvas, g } = board(480, 640);
  return Array.from({ length: count }, (_, i) => {
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = '#00b140';
    g.fillRect(0, 0, 480, 640);
    g.setTransform(0.56, 0, 0, 0.56, 122, 40);
    person(g, look, null);
    if (i >= count / 2) {
      g.fillStyle = '#ffffff';
      g.fillRect(150, 300, 120, 160);
    }
    return canvas.toDataURL('image/jpeg', 0.95);
  });
}

/** Where the standing picture lies in those frames. */
export const STAND_IN_IDLE = {
  backing: [0, 0.694, 0.251] as const,
  laid: { x: 122 / 480, y: 40 / 640, w: (0.56 * 420) / 480, h: (0.56 * 1000) / 640 }
};

/** Where the person is in those frames. */
export const STAND_IN_WALK = {
  backing: [0, 0.694, 0.251] as const,
  body: { x: 0.5, top: 0.073, bottom: 0.937 }
};
