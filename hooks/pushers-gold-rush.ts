// The gold rush gags for the ETA bar: ten ways the sprite works the bar's leading edge like a
// claim: dowsing, staking, weighing, striking it rich, a spilling barrow, a mine cart, gold
// fever, saloon doors, a tumbleweed and a thieving raccoon.
// Props are pixel art at the sprite's own scale (one prop pixel = SCALE px), in groups whose
// origin sits on the track top. Runs of same-coloured rects are merged into paths. Near the
// start of the bar there is no room behind the edge, so each scene is drawn mirrored there.
import type { Pusher, PusherCtx } from './pusher-kit'
import { SCALE, at, px } from './pusher-kit'
import type { Expression } from './sprites'
import { INK } from './sprites'

type Row = [number, number]

const GOLD = '#f5c542'
const GOLD_HI = '#fff1b0'
const GOLD_LO = '#c8941c'
const GOLD_DK = '#8f6212'
const WOOD = '#a0693a'
const WOOD_HI = '#c18a52'
const WOOD_LO = '#7a4e27'
const DIRT = '#8a5a34'
const DIRT_HI = '#a8744a'
const DIRT_LO = '#6b4326'
const STONE = '#8d949b'
const STONE_HI = '#b6bcc2'
const STONE_LO = '#646b72'
const IRON = '#9aa4ae'
const DUST = '#c9b28a'
const RED = '#d9503f'
const DROP = '#8fd0ff'
const TWIG = '#c9a15d'
const TWIG_HI = '#e3c88a'
const GREY = '#98a3b1'
const GREY_HI = '#c8d0da'
const GREY_LO = '#59606b'
const MASK = '#2c2b36'

const k3 = (n: number) => Math.round(n * 1000) / 1000
const r1 = (n: number) => Math.round(n * 10) / 10
const pick = <T>(c: PusherCtx, list: T[]): T => list[Math.abs(Math.floor(c.seed)) % list.length] ?? list[0]!

// --- Animation: SMIL only, every loop forever and seamless, begin never negative. ----------------
// Frames are [time as a fraction of the loop, ...numbers].

type F1 = [number, number]
type F2 = [number, number, number]

const run = (dur: number) => ` dur="${dur}s" repeatCount="indefinite"`
const times = (f: number[][]) => f.map(k => Math.round(k[0]! * 100) / 100).join(';')

/** Animations for one loop length: every method returns SMIL text to place inside a group. */
function kit(dur: number) {
  const tf = (type: string, vals: string[], f: number[][]) =>
    `<animateTransform attributeName="transform" type="${type}" values="${vals.join(';')}" keyTimes="${times(f)}"${run(dur)} additive="sum"/>`
  const fade = (vals: number[], f: number[][]) =>
    `<animate attributeName="opacity" values="${vals.join(';')}" keyTimes="${times(f)}"${run(dur)}/>`
  return {
    dur,
    /** Moves through (x, y) offsets. */
    mov: (f: F2[]) => tf('translate', f.map(k => `${r1(k[1])} ${r1(k[2])}`), f),
    /** Turns through angles (degrees) about (cx, cy). */
    rot: (f: F1[], cx: number, cy: number) => tf('rotate', f.map(k => `${r1(k[1])} ${cx} ${cy}`), f),
    /** Scales through (sx, sy) about (cx, cy). */
    scl: (f: F2[], cx: number, cy: number) =>
      tf('translate', f.map(k => `${r1(cx * (1 - k[1]))} ${r1(cy * (1 - k[2]))}`), f) + tf('scale', f.map(k => `${k3(k[1])} ${k3(k[2])}`), f),
    /** Smooth opacity. */
    op: (f: F1[]) => fade(f.map(k => k[1]), f),
    /** Content shown only inside the spans (fractions of the loop). */
    show(spans: [number, number][], inner: string): string {
      const ev: F1[] = [[0, spans[0] && spans[0][0] <= 0 ? 1 : 0]]
      for (const [a, b] of spans) {
        if (a > 0) ev.push([a, 1])
        if (b < 1) ev.push([b, 0])
      }
      ev.push([1, ev[ev.length - 1]![1]])
      return `<g opacity="${ev[0]![1]}"><animate attributeName="opacity" values="${ev.map(e => e[1]).join(';')}" keyTimes="${times(ev)}" calcMode="discrete"${run(dur)}/>${inner}</g>`
    },
    /** Content riding absolute offsets (frames padded to the loop's ends). */
    ride(f: F2[], inner: string): string {
      return `<g>${this.mov([[0, f[0]![1], f[0]![2]], ...f, [1, f[f.length - 1]![1], f[f.length - 1]![2]]])}${inner}</g>`
    },
    /** A thing at (x, y) that is shown from the first to the last frame only, riding the frames' offsets meanwhile. */
    fly(x: number, y: number, f: F2[], inner: string): string {
      const first = f[0]!
      const last = f[f.length - 1]!
      const path: F2[] = [[0, first[1] + x, first[2] + y], ...f.map((k): F2 => [k[0], k[1] + x, k[2] + y]), [1, last[1] + x, last[2] + y]]
      return this.show([[first[0], last[0]]], this.mov(path) + inner)
    },
  }
}

type Kit = ReturnType<typeof kit>

/** The span fractions NOT covered by `spans`. */
function others(spans: [number, number][]): [number, number][] {
  const out: [number, number][] = []
  let at0 = 0
  for (const [a, b] of spans) {
    if (a > at0) out.push([at0, a])
    at0 = Math.max(at0, b)
  }
  if (at0 < 1) out.push([at0, 1])
  return out
}

/** A parabola from (0, 0) to (dx, dy) with the given rise, as frames between t0 and t1. */
function arc(t0: number, t1: number, dx: number, dy: number, rise: number, n = 6): F2[] {
  const out: F2[] = []
  for (let i = 0; i <= n; i++) {
    const u = i / n
    out.push([t0 + (t1 - t0) * u, dx * u, dy * u - 4 * rise * u * (1 - u)])
  }
  return out
}

// --- Pixels --------------------------------------------------------------------------------------

/** Merges each run of adjacent same-coloured rects into one path: the same pixels, a third the bytes. */
function squeeze(svg: string): string {
  return svg.replace(/(?:<rect x="[^"]*" y="[^"]*" width="[^"]*" height="[^"]*" fill="[^"]*"\/>)+/g, rects => {
    let out = ''
    let d = ''
    let fill = ''
    for (const m of rects.matchAll(/<rect x="([^"]*)" y="([^"]*)" width="([^"]*)" height="([^"]*)" fill="([^"]*)"\/>/g)) {
      if (m[5] !== fill) {
        if (d) out += `<path d="${d}" fill="${fill}"/>`
        d = ''
        fill = m[5]!
      }
      d += `M${m[1]} ${m[2]}h${m[3]}v${m[4]}h-${m[3]}z`
    }
    return out + (d ? `<path d="${d}" fill="${fill}"/>` : '')
  })
}

/** A colour moved toward white (255) or black (0) by t. */
function mix(hex: string, toward: number, t: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex)
  if (!m) return hex
  const n = parseInt(m[1]!, 16)
  const ch = (s: number) => Math.round(((n >> s) & 255) * (1 - t) + toward * t)
  return '#' + [16, 8, 0].map(s => ch(s).toString(16).padStart(2, '0')).join('')
}

/** A pixel shape outlined: rows[i] = [x0, x1] (inclusive) for row oy + i. */
function blob(rows: Row[], fill: string, edge: string, ox = 0, oy = 0): string {
  const runs = (spans: (Row | null)[], color: string) => {
    let out = ''
    for (let i = 0; i < spans.length; ) {
      const s = spans[i]
      let j = i + 1
      while (s && spans[j] && spans[j]![0] === s[0] && spans[j]![1] === s[1]) j++
      if (s) out += px(ox + s[0], oy + i, s[1] - s[0] + 1, j - i, color)
      i = j
    }
    return out
  }
  const inner = rows.map(([a, b], i): Row | null => {
    const up = rows[i - 1]
    const dn = rows[i + 1]
    if (!up || !dn) return null
    const l = Math.max(a + 1, up[0], dn[0])
    const r = Math.min(b - 1, up[1], dn[1])
    return r >= l ? [l, r] : null
  })
  return runs(rows, edge) + runs(inner, fill)
}

/** Pixel-circle rows of radius r (2r rows), centred on x = 0. */
function disc(r: number): Row[] {
  const rows: Row[] = []
  for (let y = 0; y < 2 * r; y++) {
    const w = Math.round(Math.sqrt(r * r - (y + 0.5 - r) ** 2))
    rows.push([-w, w - 1])
  }
  return rows
}

/** A one-pixel line of rects from (x0, y0) to (x1, y1). */
function line(x0: number, y0: number, x1: number, y1: number, color: string): string {
  const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))
  let out = ''
  for (let i = 0; i <= n; i++) out += px(Math.round(x0 + ((x1 - x0) * i) / n), Math.round(y0 + ((y1 - y0) * i) / n), 1, 1, color)
  return out
}

/** A gold nugget, 3 (small) or 4 (big) pixels wide, top-left at (x, y). */
const nug = (x: number, y: number, big = false) =>
  big
    ? px(x + 1, y, 2, 1, GOLD) + px(x, y + 1, 4, 2, GOLD) + px(x + 1, y + 3, 2, 1, GOLD_LO) + px(x + 3, y + 2, 1, 1, GOLD_LO) + px(x + 1, y + 1, 1, 1, GOLD_HI)
    : px(x + 1, y, 1, 1, GOLD_HI) + px(x, y + 1, 3, 1, GOLD) + px(x + 1, y + 2, 2, 1, GOLD_LO)

/** A plain nugget for things in flight: two colours, 4 pixels wide. */
const nugLite = (x: number, y: number) => px(x + 1, y, 2, 1, GOLD) + px(x, y + 1, 4, 2, GOLD) + px(x + 1, y + 3, 2, 1, GOLD_LO)

/** A four-point glint centred on (0, 0), 3 pixels across. */
const glint = (color = GOLD_HI) => px(0, -1, 1, 3, color) + px(-1, 0, 3, 1, color)

/** A red exclamation mark with its top-left at (x, y). */
const bang = (x: number, y: number) => px(x, y, 2, 5, RED) + px(x, y + 6, 2, 2, RED)

/** A small dust puff, centred near (0, 0). */
const PUFF = px(-1, -1, 3, 3, DUST) + px(1, -3, 2, 2, DUST)

// --- The sprite ----------------------------------------------------------------------------------

/** The sprite's top when its feet (rows 13 and 14) stand on the track. */
const feetTop = (c: PusherCtx) => c.trackY - 15 * SCALE

/** He leans about the foot on the side he leans toward, so neither foot sinks into the track. */
const pivotOf = (lean: number): [number, number] => (lean < 0 ? [4, 15] : [12 + 2.5 * Math.max(0, Math.min(1, (lean - 25) / 55)), 15])

/** A lean, keyframed in degrees. */
const leaning = (a: Kit, f: F1[]) => {
  const vals = f.map(k => `${r1(k[1])} ${pivotOf(k[1]).join(' ')}`)
  return `<animateTransform attributeName="transform" type="rotate" values="${vals.join(';')}" keyTimes="${times(f)}"${run(a.dur)} additive="sum"/>`
}

/** Where a point of the sprite (in its 16x16 pixels) lands in px, his left edge at sx, leaning `lean`. */
function spritePt(c: PusherCtx, sx: number, lean: number, ux: number, uy: number): [number, number] {
  const [ox, oy] = pivotOf(lean)
  const a = (lean * Math.PI) / 180
  const dx = ux - ox
  const dy = uy - oy
  return [sx + (ox + dx * Math.cos(a) - dy * Math.sin(a)) * SCALE, feetTop(c) + (oy + dx * Math.sin(a) + dy * Math.cos(a)) * SCALE]
}

const FEET = [px(4, 13, 3, 2, INK), px(9, 13, 3, 2, INK)] as const
const RECTS = /<rect [^>]*\/>/g

/** Feet that run: each pushes back on the ground, lifts and swings forward, half a step apart. */
function runningFeet(dur: number): string {
  const foot = (x: number, steps: string[]) =>
    `<path d="M${x} 13h3v2h-3z" fill="${INK}"><animateTransform attributeName="transform" type="translate" values="${steps.join(';')}" keyTimes="0;0.25;0.5;0.75;1" calcMode="discrete"${run(dur)} additive="sum"/></path>`
  return foot(4, ['1 0', '-1 0', '-2 -1', '0 -1', '1 0']) + foot(9, ['-2 -1', '0 -1', '1 0', '-1 0', '-2 -1'])
}

/** The body colour of the sprite (its costume's on a holiday): the first rect is the body. */
const bodyColor = (c: PusherCtx) => /fill="([^"]+)"/.exec(c.sprite('neutral'))?.[1] ?? '#ff7eb6'

type Swap = { face: Expression; spans: [number, number][] }

/**
 * The sprite in its own pixels with `face`, other faces shown over it inside their spans (only
 * the pixels that differ), and feet that run (all the time, or inside `legs.on` and still
 * outside it). A floating costume keeps no feet.
 */
function actor(c: PusherCtx, a: Kit, face: Expression, legs: { dur: number; on?: [number, number][] } | null, swaps: Swap[] = []): string {
  const base = c.sprite(face)
  const feet = !!legs && base.includes(FEET[0]) && base.includes(FEET[1])
  const was: string[] = base.match(RECTS) ?? []
  const skin = bodyColor(c)
  const over = swaps.map(w => {
    const now: string[] = c.sprite(w.face).match(RECTS) ?? []
    const cover = was.filter(r => !now.includes(r)).map(r => r.replace(/fill="[^"]*"/, `fill="${skin}"`))
    return a.show(w.spans, cover.join('') + now.filter(r => !was.includes(r)).join(''))
  })
  let legsOut = ''
  if (feet && legs) {
    legsOut = legs.on ? a.show(legs.on, runningFeet(legs.dur)) + a.show(others(legs.on), FEET.join('')) : runningFeet(legs.dur)
  }
  return (feet ? base.replace(FEET[0], '').replace(FEET[1], '') : base) + over.join('') + legsOut
}

/** The sprite's group: left edge at x, feet on the track, `motion` applied in his own pixels. */
const hero = (c: PusherCtx, x: number, motion: string, inner: string) => at(x, feetTop(c), `<g>${motion}${inner}</g>`, SCALE)

/** Content laid out in prop pixels with the origin on the track top at px x. */
const prop = (x: number, c: PusherCtx, inner: string) => at(x, c.trackY, inner, SCALE)

/** A "!" over his head (his left edge at sx, standing), shown inside `spans`. */
const alarm = (c: PusherCtx, a: Kit, sx: number, spans: [number, number][]) => {
  const [hx, hy] = spritePt(c, sx, 0, 8, -1)
  return a.show(spans, at(hx - 1, hy - 10, bang(0, 0), SCALE * 0.9))
}

/**
 * A scene needs `behind` px left of the bar's edge and `ahead` px right of it. Too near the
 * start for that, it is drawn mirrored about the bar's edge: he works from in front of it
 * instead, facing back.
 */
function place(c: PusherCtx, behind: number, ahead: number, scene: (c: PusherCtx) => string): string {
  if (c.x - behind >= 1) return scene(c)
  const edge = Math.max(c.x, ahead + 1)
  return `<g transform="translate(${c.width} 0) scale(-1 1)">${scene({ ...c, x: c.width - edge })}</g>`
}

/** Dust puffs kicked back from a heel at (x, y), once inside each span. */
const heelDust = (a: Kit, x: number, y: number, spans: [number, number][]) =>
  spans.map(([t0, t1]) => a.fly(x, y, [[t0, 0, 0], [(t0 + t1) / 2, -3, -2], [t1, -6, -4]], PUFF)).join('')

// 1. rush-rod: he walks a forked stick up to the bar's end; it trembles, then snaps down at a buried nugget and he jumps with a "!".
const ROD: Pusher = {
  name: 'rush-rod',
  caption: 'hunting for gold with a twitchy stick',
  draw: c => place(c, 50, 8, rodScene),
}

function rodScene(c: PusherCtx): string {
  const a = kit(3.2)
  const stem = 9
  const down = 24
  // The stick's tip, snapped down, lands on the mound at the bar's end.
  const gx = c.x - 3
  const tip = spritePt(c, 0, 8, 14 + (stem + 4) * Math.cos((down * Math.PI) / 180), 9.5 + (stem + 4) * Math.sin((down * Math.PI) / 180))[0]
  const sx = gx - tip
  const walk = 7
  const motion =
    a.mov([[0, -walk, 0], [0.4, 0, 0], [0.88, 0, 0], [1, -walk, 0]]) +
    leaning(a, [[0, 6], [0.4, 6], [0.5, 6], [0.71, 3], [0.74, 14], [0.88, 10], [1, 6]]) +
    a.mov([[0, 0, 0], [0.5, 0, 0], [0.53, 0.5, 0], [0.56, -0.5, 0], [0.59, 0.5, 0], [0.62, -0.5, 0], [0.65, 0.5, 0], [0.68, -0.5, 0], [0.71, 0, 0], [0.74, 0, -2.5], [0.8, 0, 0], [1, 0, 0]])
  const rest = -16
  const shake: F1[] = [[0.5, -4], [0.53, -30], [0.56, -2], [0.59, -34], [0.62, 0], [0.65, -36], [0.68, 2], [0.71, -38]]
  const rod =
    `<g transform="translate(14 9.5)"><g>` +
    a.rot([[0, rest], [0.1, rest - 5], [0.2, rest + 3], [0.3, rest - 5], [0.4, rest], [0.46, rest], ...shake, [0.74, down + 6], [0.78, down - 9], [0.81, down + 5], [0.84, down - 5], [0.88, down], [1, rest]], 0, 0) +
    px(0, -1, stem, 2, WOOD) + px(0, -1, stem, 1, WOOD_HI) + px(0, 1, stem, 1, WOOD_LO) +
    // the fork: two thick tines opening forward
    px(stem, -2, 2, 2, WOOD) + px(stem + 2, -3, 2, 2, WOOD) + px(stem + 3, -5, 2, 2, WOOD_HI) +
    px(stem, 0, 2, 2, WOOD) + px(stem + 2, 1, 2, 2, WOOD_LO) + px(stem + 3, 3, 2, 2, WOOD) +
    '</g></g>'
  const who = actor(c, a, 'neutral', { dur: 0.5, on: [[0, 0.4], [0.88, 1]] }, [
    { face: 'scowl', spans: [[0.44, 0.72]] },
    { face: 'smile', spans: [[0.76, 0.92]] },
  ])

  const mound = blob([[2, 6], [1, 7], [0, 8], [0, 8]], DIRT, DIRT_LO, -4, -4) + px(-2, -3, 2, 1, DIRT_HI) + px(2, -2, 2, 1, DIRT_HI)
  const nugget = a.show([[0.74, 1]], `<g>${a.mov([[0, 0, 4], [0.74, 0, 4], [0.8, 0, -0.5], [1, 0, -0.5]])}${nug(-2, -8, true)}</g>`)
  const sparks =
    a.show([[0.78, 0.84], [0.88, 0.94]], at(-8, -12, glint(), 1)) +
    a.show([[0.84, 0.9], [0.94, 1]], at(5, -13, glint(), 1))
  const stuff = prop(gx, c, nugget + mound + sparks)

  const [hx, hy] = spritePt(c, sx, 10, 8, -1)
  const yell = a.show([[0.74, 0.9]], at(hx - 1, hy - 9, bang(0, 0), SCALE * 0.9))
  return squeeze(hero(c, sx, motion, who + rod) + stuff + yell)
}

// 2. rush-stake: he hammers a claim stake with a red flag into a mound at the bar's end; three whacks sink it, he cheers, and the ground spits it back out.
const STAKE: Pusher = {
  name: 'rush-stake',
  caption: 'hammering a claim stake into the end',
  draw: c => place(c, 46, 18, stakeScene),
}

function stakeScene(c: PusherCtx): string {
  const a = kit(3)
  const flap = kit(0.4)
  // The mallet: a hand at (14, 5), a handle of 8 and a head of 4x8 across its end, so its flat end lands on the stake's top.
  const R = Math.hypot(10, 4)
  const phi = Math.atan2(4, 10)
  const hit = (topHeight: number) => ((Math.asin((15 - topHeight - 5) / R) - phi) * 180) / Math.PI
  const [h1, h2, h3] = [hit(9), hit(8), hit(7)] as [number, number, number]
  const sx = c.x - 1 - (14 + 10 * Math.cos((h1 * Math.PI) / 180)) * SCALE - 1.5
  const mallet =
    `<g transform="translate(14 5)"><g>` +
    a.rot(
      [[0, -100], [0.06, -112], [0.11, h1], [0.15, -38], [0.2, -108], [0.25, h2], [0.29, -38], [0.34, -108], [0.39, h3], [0.43, -30], [0.5, -88], [0.6, -92], [0.66, 18], [0.78, 14], [0.9, -100], [1, -100]],
      0,
      0,
    ) +
    px(0, -1, 8, 2, WOOD) + px(0, -1, 8, 1, WOOD_HI) +
    px(7, -5, 6, 10, c.ink) + px(8, -4, 4, 8, IRON) + px(8, -4, 1, 8, STONE_HI) + px(11, -4, 1, 8, STONE_LO) + px(8, -1, 4, 2, STONE_LO) +
    '</g></g>'
  const motion =
    a.mov([[0, 0, 0], [0.11, 0, 0], [0.12, 0.6, 0.3], [0.17, 0, 0], [0.25, 0, 0], [0.26, 0.6, 0.3], [0.31, 0, 0], [0.39, 0, 0], [0.4, 0.8, 0.3], [0.45, 0, 0], [0.52, 0, 0], [0.56, 0, -2], [0.6, 0, 0], [0.7, 0, 0], [0.74, 0, -2], [0.78, 0, 0], [1, 0, 0]]) +
    leaning(a, [[0, 3], [0.06, -3], [0.11, 9], [0.2, -2], [0.25, 9], [0.34, -2], [0.39, 10], [0.5, 4], [0.62, 4], [0.7, 12], [0.9, 3], [1, 3]])
  const who = actor(c, a, 'neutral', { dur: 0.5, on: [] }, [
    { face: 'scowl', spans: [[0, 0.5], [0.8, 1]] },
    { face: 'smile', spans: [[0.5, 0.62]] },
  ])

  // The stake: top at 9 above the ground, 1 lower after each whack; it pops up and spins at 0.66.
  const wood = px(-1, -9, 2, 6, WOOD) + px(-1, -9, 1, 6, WOOD_HI) + px(1, -9, 1, 6, WOOD_LO) + px(-1, -10, 2, 1, WOOD_HI)
  const flag =
    px(0, -17, 1, 8, WOOD_LO) +
    `<g transform="translate(1 -17)"><g>${flap.scl([[0, 1, 1], [0.5, 0.65, 1], [1, 1, 1]], 0, 0)}${px(0, 0, 5, 1, RED) + px(0, 1, 4, 1, RED) + px(0, 2, 3, 1, RED) + px(0, 3, 1, 1, RED) + px(0, 0, 4, 1, mix(RED, 255, 0.35))}</g></g>`
  const stake =
    `<g>${a.mov([[0, 0, 0], [0.11, 0, 0], [0.13, 0, 1], [0.25, 0, 1], [0.27, 0, 2], [0.39, 0, 2], [0.41, 0, 3], [0.62, 0, 3], [0.66, 0, 3], [0.72, 0, -10], [0.8, 0, 0], [0.84, 0, -1.5], [0.88, 0, 0], [1, 0, 0]])}` +
    `<g>${a.rot([[0, 0], [0.66, 0], [0.72, 360], [1, 360]], 0, -9)}${wood + flag}</g></g>`
  const mound = blob([[3, 8], [1, 10], [0, 11], [0, 11]], DIRT, DIRT_LO, -6, -4) + px(-4, -3, 2, 1, DIRT_HI) + px(1, -2, 2, 1, DIRT_HI) + px(4, -3, 1, 1, DIRT_HI)
  const hits = [0.11, 0.25, 0.39]
  const pow = a.show(hits.map(t => [t, t + 0.04]), `<g>${a.mov([[0, 0, -9], [0.15, 0, -9], [0.25, 0, -8], [0.29, 0, -8], [0.39, 0, -7], [1, 0, -7]])}${px(-1, -3, 2, 1, GOLD_HI) + px(2, -2, 1, 2, GOLD_HI) + px(-3, -1, 1, 2, GOLD_HI) + px(0, 1, 1, 1, GOLD_HI)}</g>`)
  const ring = (spans: [number, number][], y: number, reach: number) =>
    a.show(spans, `<g transform="translate(0 ${y})"><g>${a.scl([[0, 0.3, 0.3], ...spans.flatMap(([t0, t1]): F2[] => [[t0, 0.3, 0.3], [t1, reach, reach]]), [1, reach, reach]], 0, 0)}${px(-4, -1, 2, 2, DUST) + px(3, -1, 2, 2, DUST)}</g></g>`)
  const dust = ring(hits.map((t): [number, number] => [t, t + 0.1]), -4, 1.6) + ring([[0.62, 0.76]], -3, 2.2)
  const stuff = prop(c.x - 1, c, stake + mound + pow + dust)
  return squeeze(hero(c, sx, motion, who + mallet) + stuff + alarm(c, a, sx, [[0.64, 0.78]]))
}

// 3. rush-scale: he weighs nuggets against an iron weight, one more each time until the pan slams down, then pockets them all and starts over.
const SCALE_GAG: Pusher = {
  name: 'rush-scale',
  caption: 'weighing nuggets, one more every time',
  draw: c => place(c, 50, 20, scaleScene),
}

function scaleScene(c: PusherCtx): string {
  const a = kit(3.6)
  const gx = c.x - 5
  const sx = gx - 42
  const half = 7
  const beam: F1[] = [[0, 0], [0.06, -2.5], [0.12, 2], [0.19, 0], [0.24, 14], [0.28, 7], [0.32, 12], [0.36, 10], [0.54, 10], [0.59, 25], [0.63, 16], [0.67, 24], [0.7, 22], [0.82, 22], [0.86, -20], [0.9, -12], [0.94, -18], [0.97, -18], [1, 0]]
  const swing = (flip: number) => a.rot(beam.map((k): F1 => [k[0], k[1] * flip]), 0, 0)
  // A pan hung from the beam's end: strings, a bowl, and what rides in it.
  const pan = (x: number, inner: string) =>
    `<g transform="translate(${x} 1)"><g>${swing(-1)}<path d="M0 0l-5 5M0 0l4 5" stroke="${STONE_HI}" stroke-width=".7" fill="none"/>${blob([[0, 9], [1, 8]], IRON, STONE_LO, -5, 5) + inner}</g></g>`
  const weight = blob([[1, 4], [0, 5], [0, 5], [0, 5]], IRON, STONE_LO, -3, 1) + px(-1, 0, 2, 1, STONE_LO)
  const n1 = a.show([[0, 0.82], [0.97, 1]], nug(-4, 1, true))
  const n2 = a.show([[0.19, 0.82]], nug(1, 1, true))
  const n3 = a.show([[0.54, 0.82]], nug(-2, -3, true))
  const left = pan(-half, weight)
  const right = pan(half, n1 + n2 + n3)
  const brass = '#d9a62e'
  const frame =
    px(-5, -1, 10, 1, WOOD_LO) + px(-3, -2, 6, 1, WOOD) + px(-1, -15, 2, 13, WOOD) + px(-1, -15, 1, 13, WOOD_HI) +
    `<g transform="translate(0 -16)"><g>${swing(1)}${px(-half, -1, 2 * half, 2, brass) + px(-half, -1, 2 * half, 1, GOLD_HI) + px(-1, -2, 2, 4, GOLD_LO)}${left + right}</g></g>`

  // Nuggets in the air: tossed from his hand over the weight pan into the nugget pan, then swept to his pocket.
  const handX = (sx + 14 * SCALE - gx) / SCALE
  const handY = (feetTop(c) + 9.5 * SCALE - c.trackY) / SCALE
  const toss = (t0: number, t1: number, deg: number, top: number) => {
    const tx = half * Math.cos((deg * Math.PI) / 180)
    const ty = -16 + 1 + half * Math.sin((deg * Math.PI) / 180) + top
    return a.fly(handX, handY, arc(t0, t1, tx - handX, ty - handY, 7, 3), nug(-2, -2, true))
  }
  const sweep = a.fly(half, -8, arc(0.82, 0.88, handX - half, handY + 2 + 8, 8, 3), nug(-4, -2, true) + nug(0, -2, true) + nug(-2, -5, true))
  const glints = a.show([[0.64, 0.7], [0.74, 0.8]], at(half + 4, -23, glint(), 1))
  const stuff = prop(gx, c, frame + toss(0.13, 0.19, 0, 5) + toss(0.49, 0.54, 10, 1) + toss(0.9, 0.97, -18, 5) + sweep + glints)

  const motion = a.mov([[0, 0, 0], [0.11, 0, 0], [0.14, 0, -1.5], [0.19, 0, 0], [0.47, 0, 0], [0.5, 0, -1.5], [0.54, 0, 0], [0.84, 0, 0], [0.87, 0, -1.5], [0.92, 0, 0], [1, 0, 0]]) +
    leaning(a, [[0, 0], [0.5, 0], [0.55, 6], [0.8, 6], [0.9, 0], [1, 0]])
  const who = actor(c, a, 'neutral', null, [
    { face: 'smile', spans: [[0.2, 0.34], [0.56, 0.9]] },
    { face: 'scowl', spans: [[0.36, 0.5]] },
  ])
  return squeeze(hero(c, sx, motion, who) + stuff)
}

// 4. rush-strike: he swings a pickaxe at a rock at the bar's end: two plinks, then a crack, and a fountain of nuggets rains down; one bonks him.
const PICK_PTS = [[6, -5], [7, -4], [8, -3], [9, -2], [9, -1], [9, 0], [9, 1], [9, 2], [8, 3], [7, 4], [6, 5]]
const PICK =
  PICK_PTS.map(([x, y]) => px(x! - 1, y! - 1, 4, 3, INK)).join('') +
  PICK_PTS.map(([x, y]) => px(x!, y!, 2, 1, '#8a96a3')).join('') +
  px(9, -2, 1, 5, STONE_HI)

const STRIKE: Pusher = {
  name: 'rush-strike',
  caption: 'striking gold: it is raining nuggets',
  draw: c => place(c, 46, 27, strikeScene),
}

function strikeScene(c: PusherCtx): string {
  const a = kit(3.4)
  const gx = c.x - 1
  const sx = gx - 6 * SCALE - 23.2 * SCALE + 1
  const pickAngles: F1[] = [[0, -100], [0.04, -108], [0.1, 8], [0.14, -30], [0.2, -108], [0.25, 8], [0.29, -30], [0.34, -118], [0.42, 8], [0.47, -40], [0.55, -90], [0.74, -90], [0.82, 20], [0.9, -40], [1, -100]]
  const pick =
    `<g transform="translate(14 6)"><g>${a.rot(pickAngles, 0, 0)}` +
    px(0, -1, 8, 2, WOOD) + px(0, -1, 8, 1, WOOD_HI) +
    PICK +
    '</g></g>'
  const motion =
    a.mov([[0, 0, 0], [0.5, 0, 0], [0.54, 0, -3], [0.58, 0, 0], [0.62, 0, -3], [0.66, 0, 0], [1, 0, 0]]) +
    leaning(a, [[0, 2], [0.04, -4], [0.1, 10], [0.2, -4], [0.25, 10], [0.34, -6], [0.42, 12], [0.5, 2], [0.8, 8], [0.9, 2], [1, 2]])
  const who = actor(c, a, 'smile', { dur: 0.5, on: [] }, [
    { face: 'scowl', spans: [[0, 0.46], [0.94, 1]] },
    { face: 'xeyes', spans: [[0.77, 0.85]] },
  ])

  // The rock, with a vein of gold that shows once it cracks.
  const rows: Row[] = [[3, 8], [1, 10], [0, 11], [0, 11], [0, 11], [0, 11], [0, 11], [0, 11]]
  const rock =
    `<g>${a.mov([[0, 0, 0], [0.42, 0, 0], [0.44, 0, -2], [0.48, 0, 0], [1, 0, 0]])}` +
    blob(rows, STONE, STONE_LO, -6, -8) + px(-3, -6, 3, 1, STONE_HI) + px(-5, -5, 1, 2, STONE_HI) + px(2, -3, 3, 1, STONE_LO) + px(-4, -2, 2, 1, STONE_LO) +
    a.show([[0.42, 0.93]], px(-1, -7, 1, 3, GOLD) + px(1, -4, 2, 1, GOLD) + px(-1, -5, 1, 1, GOLD_HI) + px(2, -7, 2, 2, GOLD) + px(-2, -3, 2, 1, GOLD_LO)) +
    '</g>'

  // The spray: nuggets arc up from the crack and land on the bar; one lands on his head and bounces off.
  const head = spritePt(c, sx, 2, 8, 0)
  const hx = (head[0] - gx) / SCALE
  const hy = (head[1] - c.trackY) / SCALE
  const lob = (t0: number, t1: number, dx: number, rise: number, hop = 0): F2[] => {
    const up = arc(t0, t1, dx, 6, rise, 4).map((k): F2 => [k[0], k[1], k[2] - 8])
    if (!hop) return up
    return [...up, ...arc(t1, t1 + 0.04, 0, 0, hop, 2).slice(1).map((k): F2 => [k[0], dx + k[1], -2 + k[2]])]
  }
  const bonk: F2[] = [
    ...arc(0.5, 0.76, hx, hy - 2 + 8, 13, 4).map((k): F2 => [k[0], k[1], k[2] - 8]),
    ...arc(0.76, 0.86, -6, -hy, 5, 3).slice(1).map((k): F2 => [k[0], hx + k[1], hy - 2 + k[2]]),
  ]
  const n = (f: F2[]) => a.ride(f, nugLite(-2, -2))
  const spray = a.show([[0.5, 0.93]], n(bonk) + n(lob(0.5, 0.78, -9, 20, 2)) + n(lob(0.5, 0.8, 0, 21, 2)) + n(lob(0.5, 0.76, 9, 19)) + n(lob(0.5, 0.8, 14, 13)))
  const burst = a.show([[0.46, 0.62]], `<g transform="translate(0 -9)"><g>${a.scl([[0, 0.3, 0.3], [0.46, 0.3, 0.3], [0.62, 2, 2], [1, 2, 2]], 0, 0)}${[[-6, -5], [5, -6], [-9, 1], [8, 0], [-2, -9], [2, 3]].map(([x, y]) => px(x!, y!, 1, 1, GOLD_HI)).join('')}</g></g>`)
  const stuff = prop(gx, c, rock + burst + spray)
  return squeeze(hero(c, sx, motion, who + pick) + stuff)
}

// 5. rush-barrow: he runs a barrow heaped with gold up to the bar's end; a pebble bumps it, three nuggets spill out the back, and he scoops them back one by one.
// In prop pixels, ground at y = 0, wheel foot at x = 0, axle at (0.5, -4.5).
const TYRE: Row[] = [[-2, 2], [-3, 3], [-4, 4], [-4, 4], [-4, 4], [-4, 4], [-4, 4], [-3, 3], [-2, 2]]
const TRAY: Row[] = [[-15, 4], [-14, 3], [-13, 2], [-12, 1], [-11, 0], [-10, -1], [-9, -2]]
const HEAP: Row[] = [[-8, -5], [-11, -2], [-13, 0], [-14, 2], [-15, 4]]
const GRIP: [number, number] = [-20.5, -4.5]

const BARROW: Pusher = {
  name: 'rush-barrow',
  caption: 'wheeling a barrow of gold (and scooping up what falls out)',
  draw: c => place(c, 58, 16, barrowScene),
}

function barrowScene(c: PusherCtx): string {
  const a = kit(3.6)
  const steel = pick(c, ['#b5533c', '#4a90c2', '#5aa469'])
  const wx = c.x - 3
  const sx = wx + GRIP[0] * SCALE - spritePt(c, 0, 15, 14, 9.5)[0]

  // The barrow: wheel, then the body that rocks about the axle.
  const hub = '#c4cad0'
  const wheel =
    blob(TYRE, '#6d747b', c.ink, 0, -9) + px(-1, -7, 3, 5, hub) +
    `<g transform="translate(.5 -4.5)"><g>${a.rot([[0, 0], [0.3, 1080], [0.88, 1080], [1, 1440]], 0, 0)}${px(-3, -0.5, 7, 1, hub) + px(-0.5, -3, 1, 7, hub)}</g></g>` +
    px(0, -5, 1, 1, c.ink)
  const body =
    `<path d="M-11 -11L-21 -5" stroke="${WOOD}" stroke-width="1.5"/>` + px(-9, -9, 1, 3, c.ink) + px(-10, -6, 2, 1, c.ink) + px(-2, -9, 1, 2, c.ink) + px(-1, -7, 1, 2, c.ink) +
    blob(HEAP, GOLD, GOLD_DK, 0, -21) + px(-7, -20, 2, 1, GOLD_HI) + px(-10, -18, 2, 1, GOLD_HI) + px(-3, -18, 1, 2, GOLD_LO) + px(-8, -17, 1, 1, GOLD_LO) + px(-12, -17, 1, 1, GOLD_LO) + px(0, -18, 2, 1, GOLD_HI) + px(-5, -19, 1, 1, GOLD_LO) +
    blob(TRAY, steel, c.ink, 0, -16) + px(-13, -15, 15, 1, mix(steel, 255, 0.3))
  const barrow = prop(wx, c, `<g>${a.mov([[0, 0, 0], [0.26, 0, 0], [0.28, 0, -2], [0.31, 0, 0], [1, 0, 0]])}${wheel}<g>${a.rot([[0, 0], [0.3, 0], [0.34, -12], [0.4, 4], [0.45, -3], [0.5, 0], [1, 0]], 0.5, -4.5)}${body}</g></g>`)

  // A pebble rolls in under the wheel as he runs, and the wheel bumps over it.
  const pebble = `<g>${a.mov([[0, 12, 0], [0.26, 4, 0], [0.3, 2.8, 0], [1, 2.8, 0]])}${a.op([[0, 0], [0.08, 0], [0.14, 1], [0.3, 1], [0.3, 0], [1, 0]])}${px(0, -2, 3, 2, STONE_LO) + px(0, -2, 2, 1, STONE_HI)}</g>`

  // Three nuggets crown the heap, slide out the back, lie at his feet and are scooped back.
  const home: [number, number][] = [[-11, -19], [-4, -19], [-7.5, -22]]
  const rest: [number, number][] = [[-19, -2], [-16, -2], [-13, -2]]
  const loose = home
    .map(([hx, hy], i) => {
      const [rx, ry] = rest[i]!
      const t0 = 0.31 + i * 0.01
      const s0 = 0.52 + i * 0.12
      const f: F2[] = [
        [0, hx, hy], [0.26, hx, hy], [0.28, hx, hy - 2], [t0, hx, hy],
        ...arc(t0, t0 + 0.09, rx - hx, ry - hy, 4, 3).slice(1).map((k): F2 => [k[0], hx + k[1], hy + k[2]]),
        [t0 + 0.11, rx, ry - 1.5], [t0 + 0.13, rx, ry], [s0, rx, ry],
        ...arc(s0, s0 + 0.08, hx - rx, hy - ry, i === 2 ? 4 : 6, 3).slice(1).map((k): F2 => [k[0], rx + k[1], ry + k[2]]),
        [1, hx, hy],
      ]
      return `<g>${a.mov(f)}${nug(-2, -2, true)}</g>`
    })
    .join('')
  const glints = a.show([[0.06, 0.1], [0.17, 0.21], [0.6, 0.63], [0.72, 0.75], [0.84, 0.95]], at(-2, -24, glint(), 1))
  const pile = prop(wx, c, loose + glints)

  // Him: running behind the handles, then standing back, then bending to scoop.
  const motion =
    a.mov([[0, 0, 0], [0.3, 0, 0], [0.33, -2, -1.5], [0.4, -1, 0], [0.88, -1, 0], [0.95, 0, 0], [1, 0, 0]]) +
    leaning(a, [[0, 15], [0.3, 15], [0.36, -4], [0.46, 0], [0.5, 22], [0.57, 0], [0.62, 22], [0.69, 0], [0.74, 22], [0.81, 0], [0.9, 8], [1, 15]])
  const who = actor(c, a, 'neutral', { dur: 0.4, on: [[0, 0.3], [0.9, 1]] }, [
    { face: 'scowl', spans: [[0, 0.3], [0.92, 1]] },
    { face: 'xeyes', spans: [[0.34, 0.45]] },
    { face: 'smile', spans: [[0.84, 0.92]] },
  ])
  const [fx, fy] = spritePt(c, sx, 15, 5, 14)
  return squeeze(heelDust(a, fx, fy, [[0.02, 0.28]]) + prop(wx, c, pebble) + barrow + hero(c, sx, motion, who) + pile + alarm(c, a, sx - 2, [[0.31, 0.42]]))
}

// 6. rush-cart: he rocks back and forth through a dip in a mine cart; his miner's hat flies off, tumbles and drops back on his head as the cart bumps the bar's end.
const HAT = '#f2c230'

const CART: Pusher = {
  name: 'rush-cart',
  caption: 'riding a mine cart, hat and all',
  draw: c => place(c, 53, 6, cartScene),
}

function cartScene(c: PusherCtx): string {
  const a = kit(3.2)
  const swing = 8
  const gx = c.x - (swing + 7) * SCALE - 1
  const rail = (x: number) => -1.2 - 0.015 * x * x
  // Twelve samples of one swing: left end, bottom, right end, bottom, left end.
  const ride: F2[] = []
  const tilt: F1[] = []
  for (let i = 0; i <= 12; i++) {
    const x = -swing * Math.cos((i / 12) * 2 * Math.PI)
    ride.push([i / 12, x, rail(x) - 0.6])
    tilt.push([i / 12, (Math.atan(-0.03 * x) * 180) / Math.PI])
  }
  const track =
    px(-18, -6, 1, 6, WOOD_LO) + px(17, -6, 1, 6, WOOD_LO) + px(-10, -3, 1, 3, WOOD_LO) + px(9, -3, 1, 3, WOOD_LO) +
    '<path d="M-17.5 -5.6Q0 3.5 17.5 -5.6" stroke="#6f7a85" stroke-width="2.2" fill="none"/>' +
    '<path d="M-17.5 -6.4Q0 2.7 17.5 -6.4" stroke="#c4ccd4" stroke-width=".9" fill="none"/>'

  // The cart, with the sprite standing in it: only his head and shoulders show over the rim.
  const rust = '#8a5a3c'
  const iron = '#6f7a85'
  const cart =
    blob([[0, 13], [0, 13], [1, 12], [1, 12], [2, 11]], iron, c.ink, -7, -7) + px(-6, -6, 12, 1, STONE_HI) + px(-5, -3, 10, 1, rust) +
    px(-5, -2, 3, 3, c.ink) + px(-4, -1, 1, 1, STONE_HI) + px(2, -2, 3, 3, c.ink) + px(3, -1, 1, 1, STONE_HI) +
    px(-5, -8, 3, 1, GOLD) + px(-4, -9, 1, 1, GOLD_HI) + px(1, -8, 5, 1, GOLD) + px(2, -9, 3, 1, GOLD) + px(3, -9, 1, 1, GOLD_HI)
  const hat =
    px(5, 1, 6, 1, HAT) + px(4, 2, 8, 1, HAT) + px(3, 3, 10, 1, HAT) + px(2, 4, 12, 1, mix(HAT, 0, 0.3)) + px(7, 1, 2, 3, mix(HAT, 255, 0.35)) + px(11, 2, 2, 2, '#fffbe0')
  const flight: F2[] = [[0, 0, 0], [0.24, 0, 0], [0.26, 0.5, -1.5], [0.3, 2, -4.5], [0.36, 3.5, -7], [0.42, 2, -4.5], [0.49, 0.5, -1.5], [0.52, 0, 0], [1, 0, 0]]
  const spin: F1[] = [[0, 0], [0.26, 0], [0.36, 180], [0.49, 360], [1, 360]]
  const who = actor(c, a, 'smile', null, [{ face: 'neutral', spans: [[0.26, 0.52]] }])
  const cartGroup =
    `<g>${a.mov(ride)}${a.rot(tilt, 0, 0)}` +
    `<g transform="translate(-8 -18)">${who}<g>${a.mov(flight)}${a.rot(spin, 8, 3)}${hat}</g>${a.show([[0.27, 0.45]], bang(14, -3))}</g>` +
    cart +
    '</g>'
  const edge = (c.x - gx) / SCALE
  const bump = a.show([[0.5, 0.58]], px(edge, 0, 1.5, 4, c.fill) + px(edge + 1, -5, 1, 3, GOLD_HI) + px(edge + 3, -4, 2, 1, GOLD_HI))
  return squeeze(prop(gx, c, track + cartGroup + bump))
}

// 7. rush-fever: gold fever: coins spin in his eyes and he drools, sprinting flat out after a big nugget that bobs just ahead of the bar's end.
const FEVER: Pusher = {
  name: 'rush-fever',
  caption: 'running after gold with coins for eyes',
  draw: c => place(c, 49, 17, feverScene),
}

function feverScene(c: PusherCtx): string {
  const quick = kit(0.5)
  const slow = kit(1.2)
  const sx = c.x - 32
  const wide = (x: number, y: number) => px(x + 1, y, 2, 1, GOLD_DK) + px(x, y + 1, 4, 2, GOLD_DK) + px(x + 1, y + 3, 2, 1, GOLD_DK) + px(x + 1, y + 1, 2, 2, GOLD) + px(x + 1, y + 1, 1, 1, GOLD_HI)
  const edge = (x: number, y: number) => px(x + 1, y, 2, 4, GOLD_DK) + px(x + 1, y + 1, 1, 2, GOLD)
  const eyes =
    px(4, 5, 8, 5, bodyColor(c)) +
    quick.show([[0, 0.25], [0.5, 0.75]], wide(4, 5) + wide(9, 5)) + quick.show([[0.25, 0.5], [0.75, 1]], edge(4, 5) + edge(10, 5)) +
    px(5, 10, 6, 2, c.ink) + px(7, 11, 2, 1, '#e0556a')
  const drool = slow.fly(10, 12, [[0.1, 0, 0], [0.9, 0, 3]], px(0, 0, 1, 2, DROP))
  const who = actor(c, quick, 'smile', { dur: 0.3 })
  const lines = quick.show([[0, 0.5]], px(-9, 6, 8, 1, STONE) + px(-12, 9, 10, 1, STONE) + px(-7, 12, 6, 1, STONE)) + quick.show([[0.5, 1]], px(-11, 7, 9, 1, STONE) + px(-8, 10, 7, 1, STONE) + px(-12, 13, 9, 1, STONE))
  const pops = slow.fly(5, 5, [[0, 0, 0], [0.35, 1, -6], [0.5, 2, -10]], px(0, 0, 2, 2, GOLD) + px(0, 0, 1, 1, GOLD_HI)) + slow.fly(10, 5, [[0.5, 0, 0], [0.85, 1, -6], [1, 2, -10]], px(0, 0, 2, 2, GOLD) + px(0, 0, 1, 1, GOLD_HI))
  const body = `<g transform="rotate(14 12 15)">${who + eyes + drool + lines + pops}</g>`
  const bob = quick.mov([[0, 0, 0], [0.25, 0, -1], [0.5, 0, 0], [0.75, 0, -1], [1, 0, 0]])

  // The prize: a big nugget bobbing and glinting at the bar's end.
  const prize = prop(
    c.x - 1,
    c,
    `<g transform="translate(-5 -15)"><g>${slow.mov([[0, 0, 0], [0.25, 0, -1.5], [0.5, 0, 0], [0.75, 0, -1.5], [1, 0, 0]])}<g transform="scale(1.6)">${nug(0, 0, true)}</g></g></g>` +
      quick.show([[0, 0.4], [0.5, 0.9]], at(10, -17, glint(), 1)) + quick.show([[0.25, 0.65], [0.75, 1]], at(5, -3, glint(), 1)),
  )
  return squeeze(hero(c, sx, bob, body) + prize)
}

// 8. rush-saloon: he charges the saloon doors at the bar's end, bursts through as they flap wildly, skids into the bar's end, then saunters back through.
const SALOON: Pusher = {
  name: 'rush-saloon',
  caption: 'bursting through the saloon doors',
  draw: c => place(c, 57, 6, saloonScene),
}

function saloonScene(c: PusherCtx): string {
  const a = kit(3.6)
  const travel = 25
  const gx = c.x - 25.5
  const sx = gx - 20 * SCALE
  const motion =
    a.mov([[0, 0, 0], [0.1, 0, 0], [0.12, 0, -1], [0.2, 0, 0], [0.3, travel, 0], [0.34, travel + 2, 0], [0.37, travel, 0], [0.58, travel, 0], [0.9, 0, 0], [1, 0, 0]]) +
    leaning(a, [[0, -6], [0.08, -10], [0.1, 16], [0.3, 16], [0.33, -8], [0.37, 0], [0.58, 0], [0.62, 4], [0.9, 4], [0.95, 0], [1, -6]])
  const who = actor(c, a, 'neutral', { dur: 0.35, on: [[0.1, 0.3], [0.58, 0.9]] }, [
    { face: 'scowl', spans: [[0.08, 0.33]] },
    { face: 'smile', spans: [[0.37, 0.56]] },
  ])

  // The doorway behind him, and the two half doors in front, each swinging from the rail.
  const post = (x: number) => px(x, -14, 2, 14, WOOD_LO) + px(x, -14, 1, 14, WOOD)
  const frame = post(-8) + post(6) + px(-8, -13, 16, 2, WOOD) + px(-8, -13, 16, 1, WOOD_HI) + px(-2, -19, 4, 4, '#e8a33d') + px(-2, -20, 4, 1, '#ffffff') + px(2, -18, 1, 2, '#e8a33d') + px(0, -18, 1, 3, GOLD_HI)
  const door = (x: number, f: F1[]) =>
    `<g transform="translate(${x} -12)"><g>${a.rot(f, 2, 0)}${px(0, 0, 4, 9, WOOD) + px(0, 0, 1, 9, WOOD_HI) + px(3, 0, 1, 9, WOOD_LO) + px(1, 2, 2, 1, WOOD_LO) + px(1, 4, 2, 1, WOOD_LO) + px(1, 6, 2, 1, WOOD_LO) + px(0, 8, 4, 1, c.ink)}</g></g>`
  const left: F1[] = [[0, 0], [0.17, 0], [0.2, -55], [0.26, -30], [0.32, 25], [0.38, -18], [0.44, 12], [0.5, -6], [0.55, 3], [0.62, 0], [0.7, 0], [0.73, 40], [0.79, -20], [0.85, 14], [0.9, -6], [0.95, 2], [1, 0]]
  const right: F1[] = [[0, 0], [0.2, 0], [0.23, -60], [0.29, -33], [0.35, 28], [0.41, -18], [0.47, 12], [0.53, -6], [0.58, 3], [0.64, 0], [0.66, 0], [0.69, 45], [0.75, -22], [0.81, 15], [0.87, -7], [0.93, 2], [1, 0]]
  const edge = (c.x - gx) / SCALE
  const bump = a.show([[0.32, 0.4]], px(edge, 0, 1.5, 4, c.fill) + px(edge + 1, -9, 1, 3, GOLD_HI) + px(edge + 3, -7, 2, 1, GOLD_HI) + px(edge, -11, 2, 1, GOLD_HI))
  const [fx, fy] = spritePt(c, sx, 16, 5, 14)
  return squeeze(prop(gx, c, frame) + heelDust(a, fx, fy, [[0.1, 0.2]]) + hero(c, sx, motion, who) + prop(gx, c, door(-5, left) + door(1, right) + bump))
}

// 9. rush-tumbleweed: he chases a tumbleweed that hops along just ahead of the bar's end, pebbles streaming by, until he dives, misses and faceplants.
const TUMBLEWEED: Pusher = {
  name: 'rush-tumbleweed',
  caption: 'chasing a tumbleweed along the bar',
  draw: c => place(c, 44, 34, weedScene),
}

function weedScene(c: PusherCtx): string {
  const a = kit(3.2)
  const hop = kit(0.8)
  const roll = kit(0.4)
  const step = kit(0.3)
  const sx = c.x - 34
  const ball =
    blob(disc(4), TWIG, DIRT, 0, -8) +
    px(-3, -6, 2, 1, TWIG_HI) + px(0, -2, 3, 1, DIRT_HI) +
    `<g>${roll.rot([[0, 0], [1, 360]], 0, -4)}${line(-3, -6, 2, -1, DIRT) + line(-3, -2, 2, -7, DIRT) + px(-3, -4, 6, 1, DIRT_LO) + px(0, -7, 1, 7, TWIG_HI) + px(-2, -5, 1, 1, TWIG_HI) + px(1, -3, 1, 1, TWIG_HI)}</g>` +
    px(-5, -6, 1, 1, DIRT) + px(4, -5, 1, 1, DIRT) + px(-1, -9, 1, 1, DIRT) + px(2, -1, 1, 1, DIRT) + px(-5, -3, 1, 1, DIRT) + px(3, -9, 1, 1, DIRT)
  const hops = `<g>${hop.mov([[0, 0, 0], [0.25, 1, -6], [0.5, 2, 0], [0.62, 1, 0], [1, 0, 0]])}${hop.scl([[0, 1, 1], [0.45, 1, 1], [0.5, 1.2, 0.8], [0.58, 1, 1], [1, 1, 1]], 0, 0)}${ball}</g>`
  const dodge = `<g>${a.mov([[0, 0, 0], [0.5, 0, 0], [0.58, 5, -10], [0.66, 11, -5], [0.72, 12, 0], [0.8, 12, 0], [0.88, 6, 0], [0.94, 0, 0], [1, 0, 0]])}${hops}</g>`
  const motion =
    a.mov([[0, 0, 0], [0.5, 0, 0], [0.56, 2, -4], [0.64, 6, -3], [0.7, 8, 0], [0.78, 8, 0], [0.88, 0, 0], [1, 0, 0]]) +
    step.mov([[0, 0, 0], [0.5, 0, -1], [1, 0, 0]]) +
    leaning(a, [[0, 12], [0.5, 12], [0.54, -6], [0.6, 38], [0.68, 78], [0.78, 78], [0.86, 22], [0.92, 12], [1, 12]])
  const who = actor(c, a, 'scowl', { dur: 0.3, on: [[0, 0.58], [0.88, 1]] }, [{ face: 'xeyes', spans: [[0.7, 0.84]] }])
  // Pebbles stream back past his feet, so the chase looks fast.
  const pebble = (d: number, x: number) => {
    const k = kit(d)
    return `<g>${k.mov([[0, x, 0], [1, x - 12, 0]])}${k.op([[0, 0], [0.2, 1], [0.8, 1], [1, 0]])}${px(0, -1, 1, 1, DUST)}</g>`
  }
  const ground = pebble(0.64, -12) + pebble(0.8, 6) + pebble(1.0667, -16) + pebble(1.6, -2)
  const smash = a.fly(c.x + 4, c.trackY - 2, [[0.68, 0, 0], [0.74, 4, -3], [0.8, 8, -5]], PUFF)
  return squeeze(prop(c.x, c, ground) + heelDust(step, sx + 6, c.trackY - 2, [[0.05, 0.5]]) + hero(c, sx, motion, who) + prop(c.x + 3, c, dodge) + smash)
}

// 10. rush-raccoon: a raccoon creeps out of its den in a rock pile, snatches the nugget off the bar's end and bolts home, with him chasing and left dazed.
const RACCOON: Pusher = {
  name: 'rush-raccoon',
  caption: 'chasing a raccoon that stole a nugget',
  draw: c => place(c, 40, 44, raccoonScene),
}

function raccoonScene(c: PusherCtx): string {
  const a = kit(3.6)
  const legs = kit(0.2)
  const sx = c.x - 32
  const home = 13
  const stop = -15
  const den = 18
  const walk = (t0: number, t1: number, x0: number, x1: number, hop: number): F2[] =>
    Array.from({ length: 6 }, (_, i): F2 => [t0 + ((t1 - t0) * i) / 5, x0 + ((x1 - x0) * i) / 5, i % 2 ? -hop : 0])
  const trot: F2[] = [[0, 0, 0], [0.04, 0, 0], ...walk(0.06, 0.4, 0, stop, 0.8), [0.43, stop, -2], [0.46, stop, 0], ...walk(0.47, 0.76, stop, 0, 1.6), [0.8, 0, 0], [1, 0, 0]]
  const flip: F2[] = [[0, 0.01, 0.01], [0.04, 0.01, 0.01], [0.09, 1, 1], [0.46, 1, 1], [0.47, -1, 1], [0.69, -1, 1], [0.77, -0.01, 0.01], [0.8, -0.01, 0.01], [0.81, 0.01, 0.01], [1, 0.01, 0.01]]
  const leg = (x: number) => px(x, -2, 1, 2, GREY_LO)
  const raccoon =
    px(0, -10, 2, 1, MASK) + px(4, -10, 2, 1, MASK) + px(0, -9, 2, 1, GREY) + px(4, -9, 2, 1, GREY) +
    px(0, -8, 6, 1, GREY_HI) + px(0, -7, 6, 2, MASK) + px(1, -7, 1, 1, '#ffffff') + px(4, -7, 1, 1, '#ffffff') +
    px(0, -5, 6, 2, GREY_HI) + px(0, -5, 1, 1, MASK) + px(1, -3, 5, 1, GREY) +
    px(5, -6, 7, 4, GREY) + px(6, -3, 5, 1, GREY_HI) +
    px(12, -5, 2, 2, GREY_LO) + px(13, -7, 2, 2, GREY_HI) + px(13, -9, 2, 2, GREY_LO) + px(12, -10, 2, 1, GREY_HI) +
    `<g>${legs.mov([[0, 0, 0], [0.5, 0, -1], [1, 0, 0]])}${leg(5) + leg(9)}</g>` +
    `<g>${legs.mov([[0, 0, -1], [0.5, 0, 0], [1, 0, -1]])}${leg(7) + leg(11)}</g>`
  const carried = a.show([[0.42, 0.78]], `<g transform="translate(-4 -6)">${nug(0, 0, true)}</g>`)
  const thief = `<g transform="translate(${home} 0)"><g>${a.mov(trot)}${a.scl(flip, 7.5, 0)}${raccoon + carried}</g></g>`
  const pile =
    blob([[3, 7], [1, 9], [0, 10], [0, 10], [0, 10], [0, 10], [0, 10], [0, 10], [0, 10], [0, 10], [0, 10], [0, 10]], STONE, STONE_LO, den, -12) +
    px(den + 4, -10, 3, 1, STONE_HI) + px(den + 1, -8, 1, 2, STONE_HI) + px(den + 6, -6, 3, 1, STONE_LO) + px(den + 7, -3, 2, 1, STONE_LO) + px(den + 8, -9, 2, 1, STONE_HI) +
    px(den + 1, -4, 4, 4, '#2a2833') + px(den + 2, -5, 2, 1, '#2a2833')
  const poof = a.show([[0.77, 0.86]], `<g transform="translate(${den + 1} -3)">${blob(disc(3), mix(DUST, 255, 0.3), DUST, 0, -3)}</g>`)
  const nugget = a.show([[0, 0.42]], `<g>${a.scl([[0, 0.3, 0.3], [0.04, 1.3, 1.3], [0.08, 1, 1], [1, 1, 1]], 0, -2)}${nug(-2, -4, true)}</g>`)
  const motion =
    a.mov([[0, 0, 0], [0.42, 0, 0], [0.46, 0, -3], [0.5, 0, 0], [0.78, 13, 0], [0.9, 13, 0], [1, 0, 0]]) +
    leaning(a, [[0, 0], [0.42, 0], [0.46, -8], [0.5, 14], [0.78, 14], [0.82, -6], [0.88, 0], [1, 0]])
  const who =
    actor(c, a, 'neutral', { dur: 0.3, on: [[0.5, 0.8], [0.9, 1]] }, [
      { face: 'scowl', spans: [[0.46, 0.8]] },
      { face: 'xeyes', spans: [[0.82, 0.9]] },
    ]) + a.show([[0.42, 0.56]], bang(7, -9))
  return squeeze(heelDust(a, sx + 6, c.trackY - 2, [[0.5, 0.7]]) + hero(c, sx, motion, who) + prop(c.x - 6.5, c, nugget) + prop(c.x, c, pile + thief + poof))
}

export const GOLD_RUSH_GAGS: Pusher[] = [ROD, STAKE, SCALE_GAG, STRIKE, BARROW, CART, FEVER, SALOON, TUMBLEWEED, RACCOON]
