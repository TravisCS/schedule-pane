// The kit for the ETA bar's gags: the sprite keeps the overall bar moving, a different
// way every half minute (pulling it on a rope, shoving a boulder, pedalling, ...).
// A gag is a pure function from where the bar's leading edge is to SVG drawn around it.
import type { Costume, Expression } from './sprites'
import { INK, facePixels, spritePixels } from './sprites'

/** Everything a gag needs to draw itself. Coordinates are SVG px; y grows downward. */
export type PusherCtx = {
  /** The fill's leading edge: the point the sprite pushes or pulls. */
  x: number
  /** Where the track starts and ends; there are 8px of room left of x0 and 44px right of x1. */
  x0: number
  x1: number
  /** Top of the track (6px tall), and its height. */
  trackY: number
  trackH: number
  /** The whole drawing, 0..width by 0..height. */
  width: number
  height: number
  /** The fill's colour. */
  fill: string
  /** Ink for outlines and faces. */
  ink: string
  /** A stable number per schedule, for picking variations (never Math.random). */
  seed: number
  /** The sprite's 16x16 pixel rects at the origin (top-left), costume included, with the face given. */
  sprite: (face?: Expression) => string
}

/** One gag. `caption` finishes the sentence "He's …" under the bar. */
export type Pusher = { name: string; caption: string; draw: (c: PusherCtx) => string }

/** The sprite is drawn this many times its 16px size. */
export const SCALE = 1.5
/** Its drawn size in px. */
export const SIZE = 16 * SCALE

export const px = (x: number, y: number, w: number, h: number, fill: string) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`

/** An animateTransform that loops forever and adds to the element's transform. `begin` must not be negative. */
export const spin = (attrs: string, dur: number, begin = 0) =>
  `<animateTransform attributeName="transform" ${attrs} dur="${dur}s" begin="${begin}s" repeatCount="indefinite" additive="sum"/>`

/** An attribute animation that loops forever. */
export const loop = (attr: string, values: string, dur: number, begin = 0, extra = '') =>
  `<animate attributeName="${attr}" values="${values}" dur="${dur}s" begin="${begin}s" repeatCount="indefinite"${extra ? ' ' + extra : ''}/>`

/** Places drawn content with its top-left at (x, y), scaled. */
export const at = (x: number, y: number, inner: string, scale = 1) =>
  `<g transform="translate(${round(x)} ${round(y)})${scale === 1 ? '' : ` scale(${scale})`}">${inner}</g>`

/** The sprite standing with its feet on the track, its left edge at x; `inner` animations go inside its group. */
export const standing = (c: PusherCtx, x: number, face: Expression = 'neutral', motion = '') =>
  at(x, c.trackY - SIZE, `<g>${motion}${c.sprite(face)}</g>`, SCALE)

export const round = (n: number) => Math.round(n * 10) / 10

/** Builds the sprite function for a context. */
export function spriteFn(color: number, costume: Costume | null): (face?: Expression) => string {
  const ink = costume?.face ?? INK
  return face => spritePixels(color, 'running', costume, face ? facePixels(face, ink) : undefined)
}

/**
 * The sample gag, and the fallback: he leans into the bar's end and shoves, legs
 * pumping, a puff of dust kicking up behind him.
 */
export const SHOVE: Pusher = {
  name: 'shove',
  caption: 'shoving it along',
  draw: c => {
    const sx = Math.max(0, c.x - SIZE + 4)
    const lean = spin('type="rotate" values="12 12 24;18 12 24;12 12 24"', 0.5)
    const step = spin('type="translate" values="0 0;-1 0;0 0;1 0;0 0"', 0.5)
    const dust =
      `<g opacity="0">${loop('opacity', '0;0.8;0', 0.5)}` +
      `<circle cx="${round(sx)}" cy="${c.trackY - 2}" r="2" fill="#b8a07a">${loop('r', '1;3;1', 0.5)}${loop('cx', `${sx};${sx - 6};${sx}`, 0.5)}</circle></g>`
    return dust + standing(c, sx, 'scowl', lean + step)
  },
}
