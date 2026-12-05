// Every gag the ETA bar's sprite can do, and the drawing of the bar itself.
import type { Costume } from './sprites'
import { spritePixels } from './sprites'
import type { Pusher } from './pusher-kit'
import { SCALE, SHOVE, SIZE, at, spriteFn } from './pusher-kit'
import { PULL_GAGS } from './pushers-pull'
import { PUSH_GAGS } from './pushers-push'
import { RIDE_GAGS } from './pushers-ride'
import { SILLY_GAGS } from './pushers-silly'
import { GOLD_DIG_GAGS } from './pushers-gold-dig'
import { GOLD_RUSH_GAGS } from './pushers-gold-rush'
import { GOLD_CAMP_GAGS } from './pushers-gold-camp'
import { BARROW_GAGS } from './pushers-barrow'
import { SILLY2_GAGS } from './pushers-silly2'

export const PUSHERS: Pusher[] = [
  ...PULL_GAGS, ...PUSH_GAGS, ...RIDE_GAGS, ...SILLY_GAGS,
  ...GOLD_DIG_GAGS, ...GOLD_RUSH_GAGS, ...GOLD_CAMP_GAGS, ...BARROW_GAGS, ...SILLY2_GAGS,
]

/** How often the gag changes. */
export const ROTATE_MS = 30_000

/** The gag on now: the clock picks it, so a redraw within the half minute keeps it. */
export function pusherAt(now: number, seed: number): Pusher {
  const list = PUSHERS.length > 0 ? PUSHERS : [SHOVE]
  return list[(Math.floor(now / ROTATE_MS) + seed) % list.length]!
}

export const WALKER_H = 56

/**
 * The overall bar on a graphic surface: a rounded track, the done part filled, and the
 * sprite at the leading edge doing the current gag. Done, he stands at the end and smiles.
 */
export function walkerSvg(width: number, fraction: number, isDone: boolean, fill: string, costume: Costume | null, now: number, seed: number, pusher?: Pusher): string {
  const h = WALKER_H
  const trackH = 6
  const trackY = h - 12
  const x0 = 8
  const x1 = width - 44
  const f = Math.max(0, Math.min(1, fraction))
  const x = x0 + f * (x1 - x0)
  const ctx = { x, x0, x1, trackY, trackH, width, height: h, fill, ink: '#1a1a1a', seed, sprite: spriteFn(0, costume) }
  const track =
    `<rect x="${x0}" y="${trackY}" width="${x1 - x0}" height="${trackH}" rx="3" fill="#88888844"/>` +
    `<rect x="${x0}" y="${trackY}" width="${Math.max(trackH, Math.round(x - x0))}" height="${trackH}" rx="3" fill="${fill}"/>`
  const actor = isDone
    ? at(x1 - SIZE / 2, trackY - SIZE, spritePixels(0, 'done', costume), SCALE)
    : (pusher ?? pusherAt(now, seed)).draw(ctx)
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${h}" width="${width}" height="${h}" shape-rendering="crispEdges">` +
    track +
    actor +
    '</svg>'
  )
}
