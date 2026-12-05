// The gold camp gags for the ETA bar: ten ways the sprite works a prospector's camp at the
// bar's leading edge (coffee, a crucible, an ore belt, a bucket, a canary, a pocket watch,
// a treasure chest, a gold pan canoe, a jackhammer and a stampede of tiny prospectors).
// Props are pixel art at the sprite's own scale (one prop pixel = SCALE px). Where a rig
// needs room behind the edge and the bar is too short to give it, the scene is drawn
// mirrored, in front of the edge instead.
import type { Pusher, PusherCtx } from './pusher-kit'
import { SCALE, at, px } from './pusher-kit'
import type { Expression } from './sprites'
import { INK } from './sprites'

type Row = [number, number]
type Key = [number, number | string]

const k3 = (n: number) => Math.round(n * 1000) / 1000
const r1 = (n: number) => Math.round(n * 10) / 10

// --- Animation: SMIL only, every loop forever and seamless, begin never negative. -------------

const STEP = ' calcMode="discrete"'
const beginAt = (begin: number) => (begin > 0 ? ` begin="${k3(begin)}s"` : '')

/** Keys (time fraction, value) padded so they start at 0 and end back at the first value at 1. */
function pad(ks: Key[]): Key[] {
  const out = [...ks]
  if (out[0]![0] > 0) out.unshift([0, out[0]![1]])
  if (out[out.length - 1]![0] < 1) out.push([1, out[0]![1]])
  return out
}

/**
 * The values and keyTimes for padded keys, as short as they draw the same: a stepped
 * animation needs no repeat of a held value (nor the key at 1, shown for no time), a smooth
 * one no middle of a flat stretch, and evenly spaced keys need no keyTimes at all (stepped
 * ones only when exact in three decimals, so two frames that hand over, one spelled out and
 * one not, meet with no gap between them).
 */
function keyed(ks: Key[], stepped: boolean): string {
  const all = pad(ks).map(([t, v]): Key => [k3(t), String(v)])
  let p = all.filter(([, v], i) => i === 0 || (stepped ? v !== all[i - 1]![1] : !(i < all.length - 1 && v === all[i - 1]![1] && v === all[i + 1]![1])))
  if (stepped && p.length > 1 && p[p.length - 1]![0] === 1) p = p.slice(0, -1)
  const n = p.length
  const even = n > 1 && p.every(([t], i) => Math.abs(t - i / (stepped ? n : n - 1)) < (stepped ? 1e-9 : 0.002))
  return `values="${p.map(k => k[1]).join(';')}"${even || n === 1 ? '' : ` keyTimes="${p.map(k => k[0]).join(';')}"`}`
}

/** An attribute that follows the keys over `dur`. */
const A = (attr: string, ks: Key[], dur: number, extra = '', begin = 0) =>
  `<animate attributeName="${attr}" ${keyed(ks, extra.includes('discrete'))} dur="${k3(dur)}s"${beginAt(begin)} repeatCount="indefinite"${extra}/>`

/** A transform that follows the keys over `dur`, added to the element's own transform. */
const T = (type: string, ks: Key[], dur: number, extra = '', begin = 0) =>
  `<animateTransform attributeName="transform" type="${type}" ${keyed(ks, extra.includes('discrete'))} dur="${k3(dur)}s"${beginAt(begin)} repeatCount="indefinite" additive="sum"${extra}/>`

/** Content shown only inside the given windows (fractions of the loop). */
function during(dur: number, wins: [number, number][], inner: string): string {
  const ev: [number, number][] = []
  for (const [a, b] of wins) {
    if (a > 0) ev.push([a, 1])
    if (b < 1) ev.push([b, 0])
  }
  ev.sort((p, q) => p[0] - q[0])
  const ks: Key[] = [[0, wins.some(([a, b]) => a <= 0 && b > 0) ? 1 : 0], ...ev]
  return `<g opacity="0">${A('opacity', pad(ks), dur, STEP)}${inner}</g>`
}

/** The windows of the loop that `wins` leaves out. */
function except(wins: [number, number][]): [number, number][] {
  const out: [number, number][] = []
  let at0 = 0
  for (const [a, b] of [...wins].sort((p, q) => p[0] - q[0])) {
    if (a > at0) out.push([at0, a])
    at0 = Math.max(at0, b)
  }
  if (at0 < 1) out.push([at0, 1])
  return out
}

/** Frames shown one after another, a full cycle every `dur` seconds. */
function cycle(frames: string[], dur: number): string {
  const n = frames.length
  return frames
    .map((f, i) => {
      const ks: Key[] = [...frames.map((_, j): Key => [j / n, j === i ? 1 : 0]), [1, i === 0 ? 1 : 0]]
      return `<g${i ? ' opacity="0"' : ''}>${A('opacity', ks, dur, STEP)}${f}</g>`
    })
    .join('')
}

/**
 * A particle at (x, y): it flies through `path` (offsets "dx dy") between `from` and `until`
 * (fractions of the loop), fading, then slips home unseen so the loop is seamless.
 */
function fly(x: number, y: number, inner: string, path: string[], dur: number, until = 0.7, from = 0, begin = 0): string {
  const n = path.length - 1
  const at = (i: number) => k3(from + (i / n) * (until - from))
  const fade = from + (until - from) * 0.75
  const op: Key[] = from > 0 ? [[0, 0], [from, 0], [from + 0.02, 1], [fade, 1], [until, 0], [1, 0]] : [[0, 0], [0.02, 1], [fade, 1], [until, 0], [1, 0]]
  const mv: Key[] = [...(from > 0 ? [[0, path[0]!] as Key] : []), ...path.map((p, i): Key => [Number(at(i)), p]), [1, path[0]!]]
  return `<g transform="translate(${r1(x)} ${r1(y)})"><g opacity="0">${A('opacity', op, dur, '', begin)}${T('translate', mv, dur, '', begin)}${inner}</g></g>`
}

// --- Pixels -----------------------------------------------------------------------------------

/** "x y" for a path, with no space before a minus sign. */
const pair = (x: number, y: number) => `${x}${y < 0 ? '' : ' '}${y}`

/**
 * Merges each run of adjacent same-coloured rects into one path, each rect after the first
 * placed relative to the one before, numbers to a tenth: the same pixels, a third the bytes.
 */
function squeeze(svg: string): string {
  return svg.replace(/(?:<rect x="[^"]*" y="[^"]*" width="[^"]*" height="[^"]*" fill="[^"]*"\/>)+/g, run => {
    let out = ''
    let d = ''
    let fill = ''
    let lx = 0
    let ly = 0
    for (const m of run.matchAll(/<rect x="([^"]*)" y="([^"]*)" width="([^"]*)" height="([^"]*)" fill="([^"]*)"\/>/g)) {
      const [x, y, w, h] = [m[1], m[2], m[3], m[4]].map(v => r1(Number(v))) as [number, number, number, number]
      if (m[5] !== fill) {
        if (d) out += `<path d="${d}" fill="${fill}"/>`
        d = ''
        fill = m[5]!
      }
      d += (d ? `m${pair(r1(x - lx), r1(y - ly))}` : `M${pair(x, y)}`) + `h${w}v${h}h-${w}z`
      lx = x
      ly = y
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

/** Horizontal spans stacked one pixel per row: spans[i] = [x0, x1] (inclusive) for row oy + i. */
function rows(spans: (Row | null)[], color: string, ox = 0, oy = 0): string {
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

/** A pixel shape outlined in ink: rows[i] = [x0, x1] (inclusive) for row oy + i. */
function blob(spans: Row[], fill: string, ink: string, ox = 0, oy = 0): string {
  const inner = spans.map((s, i): Row | null => {
    const up = spans[i - 1]
    const dn = spans[i + 1]
    if (!up || !dn) return null
    const l = Math.max(s[0] + 1, up[0], dn[0])
    const r = Math.min(s[1] - 1, up[1], dn[1])
    return r >= l ? [l, r] : null
  })
  return rows(spans, ink, ox, oy) + rows(inner, fill, ox, oy)
}

/** Pixel-circle rows of radius r (2r rows), centred on x = 0. */
function disc(r: number): Row[] {
  const out: Row[] = []
  for (let y = 0; y < 2 * r; y++) {
    const w = Math.round(Math.sqrt(r * r - (y + 0.5 - r) ** 2))
    out.push([-w, w - 1])
  }
  return out
}

/** A one-pixel line of rects from (x0, y0) to (x1, y1). */
function line(x0: number, y0: number, x1: number, y1: number, color: string): string {
  const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))
  let out = ''
  for (let i = 0; i <= n; i++) out += px(Math.round(x0 + ((x1 - x0) * i) / n), Math.round(y0 + ((y1 - y0) * i) / n), 1, 1, color)
  return out
}

/** A four-point sparkle centred on (x, y). */
const star = (x: number, y: number, color: string, arm = 1) => px(x - arm, y, 2 * arm + 1, 1, color) + px(x, y - arm, 1, 2 * arm + 1, color)

const GOLD = '#f5c542'
const GOLD_HI = '#fff3a8'
const GOLD_LO = '#c98f1e'
const WOOD = '#a0693a'
const WOOD_LO = '#7a4e27'
const WOOD_HI = '#c48a52'
const STEEL = '#a3acb5'
const STEEL_LO = '#6f7b87'
const ROCK = '#8d8478'
const DUST = '#b8a07a'
const STEAM = '#c4d0dc'
const FIRE = ['#e8552a', '#ff9a2e', '#ffe066'] as const

// --- The sprite -------------------------------------------------------------------------------

/** The sprite's top when its feet (rows 13 and 14) stand `lift` px above the track. */
const feetTop = (c: PusherCtx, lift = 0) => c.trackY - lift - 15 * SCALE

/** He leans about the foot on the side he leans toward, so neither foot sinks into the ground. */
const pivotOf = (lean: number): [number, number] => (lean < 0 ? [4, 15] : [12, 15])

/** A lean, keyed in degrees. */
const leanT = (ks: Key[], dur: number) => T('rotate', pad(ks).map((k): Key => [k[0], `${k[1]} ${pivotOf(Number(k[1])).join(' ')}`]), dur)

/** Where a point of the sprite (in its 16x16 pixels) lands in px, his left edge at sx, leaning `lean`. */
function spritePt(c: PusherCtx, sx: number, lean: number, ux: number, uy: number, lift = 0): [number, number] {
  const [ox, oy] = pivotOf(lean)
  const a = (lean * Math.PI) / 180
  const dx = ux - ox
  const dy = uy - oy
  return [sx + (ox + dx * Math.cos(a) - dy * Math.sin(a)) * SCALE, feetTop(c, lift) + (oy + dx * Math.sin(a) + dy * Math.cos(a)) * SCALE]
}

/** A point turned by `deg` (clockwise) about (cx, cy). */
const turn = ([x, y]: [number, number], deg: number, [cx, cy]: [number, number] = [0, 0]): [number, number] => {
  const a = (deg * Math.PI) / 180
  return [cx + (x - cx) * Math.cos(a) - (y - cy) * Math.sin(a), cy + (x - cx) * Math.sin(a) + (y - cy) * Math.cos(a)]
}

const FEET = [px(4, 13, 3, 2, INK), px(9, 13, 3, 2, INK)] as const
const RECTS = /<rect [^>]*\/>/g
const FACES: Expression[] = ['neutral', 'smile', 'xeyes', 'scowl']

/** The sprite split into the pixels every face shares (in paint order) and each face's own. */
function parts(c: PusherCtx) {
  const by: string[][] = FACES.map(f => [...(c.sprite(f).match(RECTS) ?? [])])
  const common = by[0]!.filter(r => by.every(b => b.includes(r)))
  return { common, face: (f: Expression) => by[FACES.indexOf(f)]!.filter(r => !common.includes(r)).join('') }
}

/** The body colour of the sprite (its costume's on a holiday): the first rect is the body. */
const bodyColor = (c: PusherCtx) => /fill="([^"]+)"/.exec(c.sprite('neutral'))?.[1] ?? '#ff7eb6'
/** The colour his face is drawn in. */
const faceInk = (c: PusherCtx) => /fill="([^"]+)"/.exec(parts(c).face('neutral'))?.[1] ?? INK

/** Feet that run: each pushes back on the ground, lifts and swings forward, half a step apart. */
function runningFeet(dur: number): string {
  const foot = (x: number, steps: string[]) =>
    `<path d="M${x} 13h3v2h-3z" fill="${INK}">${T('translate', steps.map((s, i): Key => [i / 4, s]), dur, STEP)}</path>`
  return foot(4, ['1 0', '-1 0', '-2 -1', '0 -1']) + foot(9, ['-2 -1', '0 -1', '1 0', '-1 0'])
}

/** His body without a face: feet standing, or, with `run` windows, running inside them. */
function body(c: PusherCtx, run?: { dur: number; wins: [number, number][] }): string {
  const { common } = parts(c)
  const feet = common.includes(FEET[0]) && common.includes(FEET[1])
  if (!run || !feet) return common.join('')
  const rest = common.filter(r => r !== FEET[0] && r !== FEET[1]).join('')
  return rest + during(run.dur, except(run.wins), FEET[0] + FEET[1]) + during(run.dur, run.wins, runningFeet(0.4))
}

type Mood = Expression | `<${string}`

/** His face over the loop: [from, face] steps (a face, or ready-drawn pixels), `motion` shaking it about. */
function moods(c: PusherCtx, dur: number, plan: [number, Mood][], motion = ''): string {
  const pix = (m: Mood) => (m.startsWith('<') ? m : parts(c).face(m as Expression))
  const faces = [...new Set(plan.map(p => p[1]))]
  const ks = (m: Mood): Key[] => [...plan.map((p): Key => [p[0], p[1] === m ? 1 : 0]), [1, plan[plan.length - 1]![1] === m ? 1 : 0]]
  const inner = faces.length === 1 ? pix(faces[0]!) : faces.map(m => `<g opacity="0">${A('opacity', ks(m), dur, STEP)}${pix(m)}</g>`).join('')
  return `<g>${motion}${inner}</g>`
}

/** The sprite's group: left edge at x, top at `top`, `motion` applied in his own pixels. */
const hero = (x: number, top: number, motion: string, inner: string) => at(x, top, `<g>${motion}${inner}</g>`, SCALE)

/** The scene drawn mirrored about the bar's edge: for when it is too near the start for a rig to fit behind the edge. */
const fromFront = (c: PusherCtx, scene: (c: PusherCtx, flip: boolean) => string) =>
  `<g transform="translate(${c.width} 0) scale(-1 1)">${scene({ ...c, x: c.width - c.x }, true)}</g>`

/**
 * A gag that needs `need` px behind the edge: drawn there when it fits, mirrored in front of
 * the edge when not. The edge is where the fill shows its end, never short of one track height.
 */
const sited = (need: number, scene: (c: PusherCtx, flip: boolean) => string) => (c: PusherCtx) => {
  const e = { ...c, x: Math.max(c.x, c.x0 + c.trackH) }
  return squeeze(e.x - need >= 2 ? scene(e, false) : fromFront(e, scene))
}

/** Room to the right of the edge in the frame being drawn, at most `most`. */
const roomRight = (c: PusherCtx, most: number) => Math.max(2, Math.min(most, c.width - 2 - c.x))

/** The bar's end puffing up a little: a fill-coloured nub over its rounded end, shown in `wins`. */
const bump = (c: PusherCtx, flip: boolean, dur: number, wins: [number, number][]) =>
  during(dur, wins, px(flip ? c.x - 3 : c.x - 2, c.trackY, 5, c.trackH, c.fill) + px(flip ? c.x - 3 : c.x, c.trackY, 3, 1, mix(c.fill, 255, 0.4)))

// 1. Campfire coffee: he lifts a tin pot off the fire and pours, the mug fills, he grins, and its steam curls into the end of the bar.

const POT_BODY: Row[] = [[2, 6], [1, 7], [1, 7], [1, 7], [1, 7], [1, 7]]
const MUG: Row[] = [[0, 5], [0, 5], [0, 5], [0, 5], [0, 5], [0, 5]]
/** A flame's top four rows, in three flickers, and the five rows under them that stay put. */
const FLAME_TIPS: Row[][] = [
  [[4, 5], [3, 6], [3, 6], [2, 7]],
  [[3, 4], [3, 5], [2, 6], [2, 7]],
  [[5, 6], [4, 6], [3, 6], [3, 7]],
]
const FLAME_BASE: Row[] = [[1, 8], [1, 8], [0, 9], [0, 9], [1, 8]]
const inset = (spans: Row[], k: number) => spans.map(([a, b]): Row => [a + k, b - k])

/** A flickering flame (outer, middle, core) with its top-left at (ox, oy). */
const flames = (ox: number, oy: number, dur = 0.45) =>
  rows(FLAME_BASE, FIRE[0], ox, oy + 4) + rows(inset(FLAME_BASE, 1), FIRE[1], ox, oy + 4) + rows(inset(FLAME_BASE.slice(1), 2), FIRE[2], ox, oy + 5) +
  cycle(FLAME_TIPS.map(t => rows(t, FIRE[0], ox, oy) + rows(inset(t.slice(3), 1), FIRE[1], ox, oy + 3)), dur)

function coffeeScene(c: PusherCtx, flip: boolean): string {
  const dur = 3.2
  const sx = c.x - 44
  const top = feetTop(c)
  const y = c.trackY
  const tin = ['#4a90c2', '#d2644a', '#4caf6e'][c.seed % 3]!
  const HAND_UP = 1.5
  const TILT = 50
  const LEAN = 6
  // The pot, in sprite pixels with its handle at the origin; the hand rides up and the pot tips over.
  const pot =
    px(-1, -3, 2, 1, STEEL_LO) + px(-1, -2, 1, 3, STEEL_LO) + px(0, 1, 2, 1, STEEL_LO) +
    blob(POT_BODY, tin, c.ink, 0, -3) + px(2, -2, 1, 3, mix(tin, 255, 0.4)) + px(5, 0, 1, 1, mix(tin, 0, 0.3)) +
    px(3, -5, 3, 2, c.ink) + px(4, -5, 1, 1, STEEL) + px(7, -4, 3, 1, tin) + px(8, -5, 2, 1, tin) + px(9, -5, 1, 1, c.ink)
  const handUp = HAND_UP - 9
  const dy: Key[] = [[0, '0 0'], [0.1, '0 0'], [0.22, `0 ${handUp}`], [0.7, `0 ${handUp}`], [0.82, '0 0']]
  const tilt: Key[] = [[0, 0], [0.22, 0], [0.32, TILT], [0.6, TILT], [0.69, 0]]
  const potG = `<g transform="translate(14.5 9)"><g>${T('translate', dy, dur)}${T('rotate', tilt, dur)}${pot}</g></g>`
  const arm = `<line x1="13.5" y1="6.5" x2="14.5" y2="9" stroke="${bodyColor(c)}" stroke-width="1.4">${A('y2', [[0, 9], [0.1, 9], [0.22, HAND_UP], [0.7, HAND_UP], [0.82, 9]], dur)}</line>`
  const motion = leanT([[0, 0], [0.22, 0], [0.32, LEAN], [0.6, LEAN], [0.7, 0]], dur)
  const who = body(c) + moods(c, dur, [[0, 'scowl'], [0.36, 'neutral'], [0.64, 'smile'], [0.97, 'scowl']]) + arm + potG

  // Where the spout ends up, tipped, and the mug that waits under it.
  const tip = turn([9, -4], TILT)
  const [tx, ty] = spritePt(c, sx, LEAN, 14.5 + tip[0], HAND_UP + tip[1])
  const mx = tx
  const rim = y - 7
  const mug =
    px(mx + 3, rim + 1, 2, 1, STEEL_LO) + px(mx + 4, rim + 1, 1, 3, STEEL_LO) + px(mx + 3, rim + 4, 2, 1, STEEL_LO) +
    blob(MUG, STEEL, c.ink, mx - 3, rim) + px(mx - 2, rim + 1, 1, 4, '#e6ebf0') +
    `<g transform="translate(${r1(mx - 2)} ${y - 1})"><g>${T('scale', [[0, '1 0.001'], [0.31, '1 0.001'], [0.61, '1 1'], [0.66, '1 1'], [0.99, '1 0.001']], dur)}${px(0, -4, 4, 4, '#6b3f1f')}${px(0, -4, 4, 1, '#8a5a30')}</g></g>`
  const stream =
    during(dur, [[0.31, 0.61]], `<line x1="${r1(tx)}" y1="${r1(ty)}" x2="${r1(mx)}" y2="${rim + 1}" stroke="#7a4a24" stroke-width="1.5" stroke-dasharray="2 1">${A('stroke-dashoffset', [[0, 0], [1, -3]], 0.2)}</line>`)
  const splash = [0.33, 0.45].map(f => fly(mx, rim, px(0, 0, 1, 1, '#8a5a30') + px(-3, 1, 1, 1, '#8a5a30'), ['0 0', '-1 -3', '-3 0'], dur, f + 0.08, f)).join('')

  // The fire to his left: logs, a flickering flame, a spark.
  const fx = sx - 11
  const fire =
    px(fx, y - 4, 10, 3, WOOD_LO) + px(fx + 1, y - 4, 8, 1, WOOD) + px(fx - 1, y - 2, 12, 2, WOOD) + px(fx - 1, y - 2, 2, 2, WOOD_HI) + px(fx + 9, y - 2, 2, 2, WOOD_HI) +
    flames(fx, y - 13)
  const sparks = fly(fx + 4, y - 14, px(0, 0, 1, 1, FIRE[2]), ['0 0', '2 -6', '-1 -12'], 1, 0.8)

  // The steam: three wisps that rise, curl over and drop into the end of the bar.
  const wisp = px(-1, -1, 3, 3, STEAM) + px(0, -2, 1, 1, STEAM) + px(-2, 0, 1, 1, STEAM)
  const way = ['0 0', '-1 -5', '2 -9', '6 -10', '9 -6', `${r1(c.x - mx + 1)} ${r1(y - 3 - rim)}`]
  const steam = [[0.66, 0.9], [0.74, 0.96], [0.82, 0.99]].map(([a, b]) => fly(mx, rim - 1, wisp, way, dur, b, a)).join('')
  return fire + sparks + mug + hero(sx, top, motion, who) + stream + splash + steam + bump(c, flip, dur, [[0.9, 0.99]])
}

const COFFEE: Pusher = { name: 'camp-coffee', caption: 'pouring coffee while the steam curls into the bar', draw: sited(58, coffeeScene) }

// 2. A crucible: he tosses nuggets in, it glows, he pours a gold ingot on the end of the bar; it sets, glints and melts into the bar.

const CRUCIBLE: Row[] = [[0, 7], [0, 7], [1, 6], [1, 6], [1, 6], [2, 5]]

function ingotScene(c: PusherCtx, flip: boolean): string {
  const dur = 3.6
  const sx = c.x - 42
  const top = feetTop(c)
  const y = c.trackY
  const TILT = 55
  const LEAN = 5
  const clay = ['#c8743c', '#b8643c', '#c88a4a'][c.seed % 3]!
  const sp = (ax: number, ay: number): [number, number] => [(ax - sx) / SCALE, (ay - top) / SCALE]
  const forge = sp(c.x - 11.5, y - 16)
  // The lip of the tipped crucible must land over the mould: nudge its resting spot until it does.
  const lipAt = (m: [number, number]) => {
    const t = turn([3.5, -2.5], TILT)
    return spritePt(c, sx, LEAN, m[0] + t[0], m[1] + t[1])
  }
  const want: [number, number] = [c.x + 1, y - 14]
  const mold: [number, number] = sp(c.x - 3.5, y - 16)
  for (let i = 0; i < 2; i++) {
    const l = lipAt(mold)
    mold[0] += (want[0] - l[0]) / SCALE
    mold[1] += (want[1] - l[1]) / SCALE
  }
  const lip = lipAt(mold)
  const P: [number, number, number][] = [[0, 0, 0], [0.3, 0, 0], [0.44, mold[0] - forge[0], mold[1] - forge[1]], [0.8, mold[0] - forge[0], mold[1] - forge[1]], [0.96, 0, 0]]
  const tilt: Key[] = [[0, 0], [0.44, 0], [0.52, TILT], [0.78, TILT], [0.86, 0]]
  const art =
    `<g transform="translate(-4 -3)">${blob(CRUCIBLE, clay, c.ink)}${px(1, 2, 1, 2, mix(clay, 255, 0.3))}` +
    `<g opacity="0">${A('opacity', [[0, 0], [0.3, 0.75], [0.8, 0.75], [0.96, 0]], dur)}${px(1, 1, 6, 2, '#ff7a3a')}${px(2, 3, 4, 2, '#ff7a3a')}</g>` +
    `${during(dur, [[0.12, 0.8]], px(1, 0, 6, 1, '#ffd23f'))}</g>`
  const head = `<g transform="translate(${r1(forge[0])} ${r1(forge[1])})"><g>${T('translate', P.map(([t, a, b]): Key => [t, `${r1(a)} ${r1(b)}`]), dur)}${T('rotate', tilt, dur)}${art}</g></g>`
  const tongs = `<line x1="14.5" y1="9" x2="${r1(forge[0] - 3)}" y2="${r1(forge[1])}" stroke="${STEEL}" stroke-width="1.2">${A('x2', P.map(([t, a]): Key => [t, r1(forge[0] - 3 + a)]), dur)}${A('y2', P.map(([t, , b]): Key => [t, r1(forge[1] + b)]), dur)}</line>`
  const hop = (t: number): Key[] => [[t, '0 0'], [t + 0.03, '0 -1.2'], [t + 0.06, '0 0']]
  const motion = leanT([[0, 0], [0.3, 0], [0.44, LEAN], [0.8, LEAN], [0.9, 0]], dur) + T('translate', [...hop(0.04), ...hop(0.12), ...hop(0.2)], dur)
  const who = body(c) + moods(c, dur, [[0, 'scowl'], [0.3, 'neutral'], [0.8, 'smile'], [0.96, 'scowl']]) + tongs + head

  // The forge: a stone hearth under flames; the crucible sits in them.
  const hx = c.x - 18
  const hearth = blob([[0, 11], [0, 11], [0, 11], [0, 11], [0, 11]], ROCK, c.ink, hx, y - 5) + px(hx + 2, y - 4, 3, 1, mix(ROCK, 255, 0.25)) + px(hx + 7, y - 3, 3, 1, mix(ROCK, 0, 0.25))
  const forgeArt = flames(hx + 1, y - 14) + hearth

  // Nuggets tossed from his left hand in an arc into the crucible, a glint at each landing.
  const from: [number, number] = [sx + 3, top + 12]
  const to: [number, number] = [c.x - 11.5, y - 20.5]
  const arc = [0, 0.25, 0.5, 0.75, 1].map(u => `${r1((to[0] - from[0]) * u)} ${r1((to[1] - from[1]) * u - 4 * 17 * u * (1 - u))}`)
  const nugget = px(-1, -1, 3, 3, GOLD_LO) + px(0, -1, 2, 2, GOLD) + px(0, -1, 1, 1, GOLD_HI)
  const toss = [0.03, 0.11, 0.19].map(a => fly(from[0], from[1], nugget, arc, dur, a + 0.1, a)).join('')
  const plink = during(dur, [[0.13, 0.16], [0.21, 0.24], [0.29, 0.32]], star(Math.round(to[0]), Math.round(to[1]) - 1, GOLD_HI, 2))

  // The pour: a molten stream into the mould on the end of the bar, where the ingot sets.
  const ox = Math.round(lip[0] - 4.5)
  const stream = during(dur, [[0.5, 0.79]], `<line x1="${r1(lip[0])}" y1="${r1(lip[1])}" x2="${r1(lip[0])}" y2="${y - 4}" stroke="#ffd23f" stroke-width="2"/><line x1="${r1(lip[0])}" y1="${r1(lip[1])}" x2="${r1(lip[0])}" y2="${y - 4}" stroke="#fff6c8" stroke-width="1" stroke-dasharray="2 1">${A('stroke-dashoffset', [[0, 0], [1, -3]], 0.2)}</line>`)
  const BAR: Row[] = [[2, 6], [1, 7], [0, 8]]
  const rise = (a: number, b: number) => `<g transform="translate(${ox} ${y - 2})"><g>${T('scale', [[0, '1 0.001'], [a, '1 0.001'], [b, '1 1']], dur)}`
  const molten = during(dur, [[0.5, 0.8]], `${rise(0.5, 0.78)}${rows(BAR, '#ffd23f', 0, -3)}${px(2, -3, 5, 1, '#fff6c8')}</g></g>`)
  const set = during(dur, [[0.8, 0.95]], `<g transform="translate(${ox} ${y - 5})">${blob(BAR, GOLD, c.ink)}${px(2, 0, 5, 1, GOLD_HI)}${px(0, 2, 9, 1, GOLD_LO)}</g>`)
  const tray = px(ox - 1, y - 2, 11, 2, WOOD_LO) + px(ox, y - 2, 9, 1, WOOD)
  const glints = during(dur, [[0.82, 0.86], [0.89, 0.93]], star(ox + 2, y - 7, '#ffffff', 2) + star(ox + 7, y - 8, GOLD_HI, 1))
  return forgeArt + hero(sx, top, motion, who) + toss + plink + tray + stream + molten + set + glints + bump(c, flip, dur, [[0.93, 0.995]])
}

const INGOT: Pusher = { name: 'camp-ingot', caption: 'melting nuggets and pouring a gold ingot', draw: sited(46, ingotScene) }

// 3. An ore belt along the bar: he rides it to the end, teeters over the drop windmilling, then runs back against the belt.

const LUMP: Row[] = [[1, 4], [0, 5], [0, 5], [1, 4]]

function beltScene(c: PusherCtx, flip: boolean): string {
  const dur = 3
  const y = c.trackY
  const bx0 = c.x - 44
  const bx1 = c.x + 2
  const top = feetTop(c, 8)
  const sx = bx0 + 2
  const run: [number, number][] = [[0.44, 0.95]]
  const ride = 18 / SCALE
  const shift: Key[] = [[0, '0 0'], [0.2, `${r1(ride)} 0`], [0.44, `${r1(ride)} 0`], [0.95, '0 0']]
  const teeter: Key[] = [[0, 0], [0.2, 0], [0.23, 12], [0.26, 2], [0.29, 15], [0.32, 4], [0.35, 16], [0.38, 6], [0.41, 12], [0.44, -10], [0.95, -10], [1, 0]]
  const motion = T('translate', shift, dur) + T('translate', [[0, '0 0'], [0.5, '0 -0.5']], 0.12) + leanT(teeter, dur)
  const skin = bodyColor(c)
  const flail = (x0: number, x1: number, ph: number) => `<line x1="${x0}" y1="7" x2="${x1}" y2="3" stroke="${skin}" stroke-width="1.4">${A('y2', [[0, 3], [0.5, 9], [1, 3]], 0.3, '', ph)}</line>`
  const arms = during(dur, [[0.2, 0.44]], flail(2.5, -2, 0) + flail(13.5, 18, 0.15))
  const drops = fly(8, 2, px(0, 0, 1, 2, '#6ec1f0'), ['0 0', '-3 -3', '-6 1'], 0.6, 0.8) + fly(10, 3, px(0, 0, 1, 2, '#6ec1f0'), ['0 0', '2 -4', '5 1'], 0.6, 0.8, 0, 0.3)
  const who = body(c, { dur, wins: run }) + moods(c, dur, [[0, 'smile'], [0.2, 'scowl'], [0.9, 'neutral'], [0.97, 'smile']]) + arms + during(dur, [[0.2, 0.95]], drops)

  // The belt: legs, a body with end rollers, and a tread that steps along toward the edge.
  const dark = '#59626e'
  const legs = [4, 21, 38].map(o => px(bx0 + o, y - 4, 3, 4, WOOD_LO) + px(bx0 + o, y - 4, 1, 4, WOOD)).join('')
  const tread = cycle(
    [0, 2, 4].map(k => {
      let t = ''
      for (let x = bx0 + 4 + k; x < bx1 - 4; x += 6) t += px(x, y - 7, 2, 2, '#aab4c0')
      return t
    }),
    0.2,
  )
  const roller = (x: number) => blob([[0, 3], [0, 3], [0, 3], [0, 3]], STEEL, c.ink, x, y - 8) + px(x + 1, y - 7, 2, 2, STEEL_LO)
  const belt = legs + px(bx0, y - 8, bx1 - bx0, 4, dark) + px(bx0 + 1, y - 8, bx1 - bx0 - 2, 1, '#8d98a5') + tread + roller(bx0 - 1) + roller(bx1 - 3)
  const rig = `<g>${T('translate', [[0, '0 0'], [0.25, '0.5 0.4'], [0.5, '0 0.4'], [0.75, '-0.5 0']], 0.12)}${belt}${hero(sx, top, motion, who)}</g>`

  // Lumps ride the belt, drop off its end onto the bar and puff.
  const lump = blob(LUMP, ROCK, c.ink) + px(1, 0, 2, 1, mix(ROCK, 255, 0.3)) + px(3, 2, 1, 1, GOLD)
  const way = ['0 0', '9.8 0', '19.5 0', '29.3 0', '39 0', '41 2', '43 7']
  const lumps = [0, 0.17, 0.34].map(a => fly(bx0 + 3, y - 12, lump, way, dur, a + 0.5, a)).join('')
  const puffs = during(dur, [0.5, 0.67, 0.84].map((e): [number, number] => [e, e + 0.05]), px(bx1 + 1, y - 3, 5, 2, DUST) + px(bx1 + 2, y - 4, 3, 1, DUST))
  return rig + lumps + puffs
}

const BELT: Pusher = { name: 'camp-belt', caption: 'riding a rattling ore belt to the end', draw: sited(46, beltScene) }

// 4. An ore bucket on a pulley over the bar: he hauls it up, lets go, it thuds onto the end and the thud knocks him silly.

function bucketScene(c: PusherCtx, flip: boolean): string {
  const dur = 3.4
  const y = c.trackY
  const sx = c.x - 28.75
  const top = feetTop(c)
  const wx = r1(c.x - 3)
  const wy = 11
  const rope = '#c49a6c'
  const lift = (n: number) => -n
  // How high the bucket is over the loop: two hauls, a strain, the drop, a thud and a bounce.
  const rise: Key[] = [[0, 0], [0.04, 0], [0.15, lift(7.5)], [0.19, lift(7.5)], [0.3, lift(15)], [0.38, lift(15)], [0.41, lift(14)], [0.43, lift(11)], [0.45, lift(6)], [0.47, 0], [0.49, lift(2.5)], [0.51, 0], [0.53, lift(1)], [0.55, 0]]
  const high = (rise: Key[]): Key[] => rise.map(([t, v]): Key => [t, Number(v)])
  const hand: Key[] = [[0, 4], [0.04, 4], [0.15, 9], [0.19, 4], [0.3, 9], [0.38, 9], [0.4, 2], [0.5, 2], [0.58, 9], [0.9, 9], [0.97, 4]]
  const lean = leanT([[0, 0], [0.04, 0], [0.1, -6], [0.15, -2], [0.19, -2], [0.25, -6], [0.3, -2], [0.38, -2], [0.41, -14], [0.47, -4], [0.55, 0]], dur)
  const hop = T('translate', [[0, '0 0'], [0.46, '0 0'], [0.48, '0 -1.5'], [0.52, '0 0']], dur) + T('translate', [[0, '0 0'], [0.09, '0 1'], [0.15, '0 0'], [0.23, '0 1'], [0.3, '0 0']], dur)
  const skin = bodyColor(c)
  const arm = `<line x1="13.5" y1="7" x2="14.5" y2="4" stroke="${skin}" stroke-width="1.4">${A('y2', hand, dur)}</line>`
  const grip = `<g transform="translate(14.5 4)"><g>${T('translate', hand.map(([t, v]): Key => [t, `0 ${Number(v) - 4}`]), dur)}${px(-1, -1, 2, 2, skin)}</g></g>`
  const who = body(c) + moods(c, dur, [[0, 'scowl'], [0.36, 'neutral'], [0.46, 'xeyes'], [0.58, 'smile'], [0.9, 'scowl']]) + arm + grip

  // The frame: a post, a beam, a bracket and the pulley wheel (it turns as the rope runs).
  const px0 = c.x - 41
  const frame =
    px(px0, 3, 3, y - 3, WOOD) + px(px0, 3, 1, y - 3, WOOD_HI) + px(px0, y - 2, 3, 2, WOOD_LO) +
    px(px0, 3, c.x + 4 - px0, 3, WOOD) + px(px0, 3, c.x + 4 - px0, 1, WOOD_HI) +
    line(px0 + 3, 16, px0 + 13, 6, WOOD_LO) + line(px0 + 3, 17, px0 + 13, 7, WOOD_LO) +
    px(wx, 6, 1, 3, STEEL_LO)
  const wheel =
    blob(disc(4), STEEL, c.ink, wx + 1, wy - 4) +
    `<g transform="translate(${wx} ${wy})"><g>${T('rotate', rise.map(([t, v]): Key => [t, r1(Number(v) * 14.3)]), dur)}${px(-3, 0, 6, 1, STEEL_LO)}${px(0, -3, 1, 6, STEEL_LO)}</g></g>` +
    px(wx - 1, wy - 1, 2, 2, c.ink)
  const xl = r1(c.x - 7)
  const xr = r1(c.x + 1)
  const rope1 = `<line x1="${xl}" y1="${wy}" x2="${xl}" y2="${y - 3}" stroke="${rope}" stroke-width="1"/>` + px(xl - 2, y - 2, 4, 2, rope) + px(xl - 1, y - 3, 2, 1, rope)

  // The bucket, drawn about its bottom centre: it squashes on the thud.
  const PAIL: Row[] = [[0, 9], [0, 9], [1, 8], [1, 8], [1, 8], [2, 7], [2, 7], [2, 7]]
  const heap = px(2, -2, 6, 1, GOLD) + px(1, -1, 8, 1, GOLD) + px(3, -2, 2, 1, GOLD_HI) + px(6, -1, 2, 1, GOLD_LO)
  const art =
    `<g transform="translate(-5 -8)">${blob(PAIL, WOOD, c.ink)}${px(1, 2, 8, 1, STEEL_LO)}${px(2, 6, 6, 1, STEEL_LO)}${px(2, 1, 1, 6, WOOD_HI)}</g>` +
    `<g transform="translate(-5 -8)">${heap}</g>` + line(-4, -8, 0, -12, STEEL) + line(4, -8, 0, -12, STEEL) + px(-1, -14, 2, 2, STEEL)
  const bucketG = `<g transform="translate(${r1(xr)} ${y})"><g>${T('translate', high(rise).map(([t, v]): Key => [t, `0 ${v}`]), dur)}${T('scale', [[0, '1 1'], [0.46, '1 1'], [0.47, '1.18 0.78'], [0.51, '0.95 1.05'], [0.55, '1 1']], dur)}${art}</g></g>`
  const rope2 = `<line x1="${xr}" y1="${wy}" x2="${xr}" y2="${y - 14}" stroke="${rope}" stroke-width="1">${A('y2', rise.map(([t, v]): Key => [t, y - 14 + Number(v)]), dur)}</line>`

  // The thud: dust to both sides, nuggets thrown out, a ring of shock lines.
  const base = y - 2
  const room = roomRight(c, 12)
  const dust = [-8, Math.min(8, room - 8)].map(d => fly(xr + Math.sign(d) * 4, base, px(-1, -1, 3, 3, DUST) + px(1, -3, 2, 2, DUST), ['0 0', `${d / 2} -3`, `${d} -5`], dur, 0.62, 0.47)).join('')
  const nug = px(0, 0, 2, 2, GOLD) + px(0, 0, 1, 1, GOLD_HI)
  const out = [[-9, 0.47], [-4, 0.48], [Math.min(7, room - 1), 0.49]].map(([dx, f]) => fly(xr, y - 10, nug, ['0 0', `${dx! / 2} -9`, `${dx} 0`], dur, f! + 0.14, f)).join('')
  const shock = during(dur, [[0.47, 0.52]], px(xr - 9, y - 4, 3, 1, '#fff3a8') + px(xr + 7, y - 4, 3, 1, '#fff3a8') + px(xr - 7, y - 9, 2, 1, '#fff3a8') + px(xr + 6, y - 9, 2, 1, '#fff3a8'))
  return frame + wheel + rope1 + rope2 + hero(sx, top, lean + hop, who) + bucketG + dust + out + shock
}

const BUCKET: Pusher = { name: 'camp-bucket', caption: 'hauling an ore bucket up and dropping it on the end', draw: sited(42, bucketScene) }

// 5. A canary in a cage on a pole: he marches after its song, notes drifting back; it goes quiet, then a high note bonks him.

const NOTE_COLORS = ['#ffe066', '#8fd0ff', '#ffb0d8']

/** An eighth note, its head's bottom left at the origin. */
const note = (col: string) => px(1, -5, 1, 5, col) + px(-1, -2, 3, 2, col) + px(2, -5, 2, 1, col) + px(3, -4, 1, 1, col)

function canaryScene(c: PusherCtx, flip: boolean): string {
  const dur = 3.2
  const sx = c.x - 40
  const top = feetTop(c)
  const LEAN = 8
  const march: [number, number][] = [[0, 0.55], [0.88, 1]]
  const yellow = '#ffd23f'
  const orange = '#ff8c2a'
  const CAGE_DOME: Row[] = [[1, 5], [0, 6]]
  // The cage hangs from the pole's tip: dome, bars, a perch and a base, the canary inside.
  const cage =
    px(2, -2, 3, 1, STEEL_LO) + px(3, -3, 1, 1, STEEL_LO) +
    rows(CAGE_DOME, GOLD, 0, 0) + px(0, 2, 7, 1, GOLD_LO) +
    [0, 2, 4, 6].map(x => px(x, 3, 1, 6, GOLD_LO)).join('') +
    px(0, 9, 7, 2, WOOD) + px(0, 9, 7, 1, WOOD_HI) + px(1, 10, 5, 1, WOOD_LO)
  const BIRD: Row[] = [[0, 3], [0, 3], [1, 2]]
  const open = px(5, 0, 1, 1, orange) + px(5, 2, 1, 1, orange)
  const wing = px(0, 1, 3, 1, GOLD_LO) + px(0, 0, 2, 1, GOLD_LO)
  const bird =
    px(-1, 1, 1, 2, GOLD_LO) + rows(BIRD, yellow, 0, 1) + px(3, 0, 2, 2, yellow) + px(5, 1, 1, 1, orange) + px(4, 0, 1, 1, c.ink) +
    wing + during(dur, [[0, 0.55], [0.7, 0.8], [0.86, 1]], cycle([open, ''], 0.3)) + px(1, 4, 1, 1, orange) + px(3, 4, 1, 1, orange)
  const perch = px(0, 5, 7, 1, WOOD)
  const hop = T('translate', [[0, '0 0'], [0.5, '0 -1']], 0.4)
  const puffUp = T('scale', [[0, '1 1'], [0.68, '1 1'], [0.7, '1.5 1.5'], [0.78, '1.5 1.5'], [0.8, '1 1']], dur)
  const inCage = `<g transform="translate(1 4)">${perch}<g transform="translate(2.5 3)">${puffUp}<g transform="translate(-2.5 -3)">${hop}${bird}</g></g></g>`
  const swing = T('rotate', [[0, -6], [0.5, 6]], 0.8) + T('translate', [[0, '0 0'], [0.69, '0 0'], [0.7, '1.5 0'], [0.76, '0 0']], dur)
  // The pole from his hand, bobbing with his steps (and shaken in the quiet).
  const pole =
    `<g transform="translate(14.5 8)"><g>${T('rotate', [[0, 0], [0.5, 2.5]], 0.4)}${T('rotate', [[0, 0], [0.56, 0], [0.58, 6], [0.6, -6], [0.62, 6], [0.64, -6], [0.66, 0]], dur)}` +
    `<line x1="0" y1="0" x2="9" y2="-15" stroke="${WOOD_HI}" stroke-width="1.2"/>` +
    `<g transform="translate(9 -15)"><g>${swing}<g transform="translate(-3.5 1)">${cage}${inCage}</g></g></g></g></g>`
  const grip = px(13, 7, 3, 3, bodyColor(c)) + px(13, 7, 3, 1, c.ink)
  const bob = T('translate', [[0, '0 0'], [0.5, '0 -0.8']], 0.4)
  const recoil = leanT([[0, 0], [0.76, 0], [0.8, -16], [0.9, -4], [1, 0]], dur)
  const who =
    `<g transform="rotate(${LEAN} 12 15)"><g>${recoil}${body(c, { dur, wins: march })}${moods(c, dur, [[0, 'smile'], [0.55, 'scowl'], [0.77, 'xeyes'], [0.88, 'smile']])}${grip}${pole}` +
    `${during(dur, [[0.56, 0.7]], fly(7, 3, px(0, 0, 1, 2, '#6ec1f0'), ['0 0', '-1 4', '-2 9'], 0.5, 0.9))}</g></g>`

  // Notes drift back to him; the high one flies straight into his head.
  const [tx, ty] = spritePt(c, sx, LEAN, 23.5, -7)
  const cx = tx - 3
  const cy = ty + 14
  const flight = ['0 0', '-5 -4', '-10 -2', '-15 -5', '-21 -1']
  const small = (i: number, a: number, b: number) => fly(cx, cy, note(NOTE_COLORS[(c.seed + i) % 3]!), flight, dur, b, a)
  const notes = [small(0, 0, 0.3), small(1, 0.12, 0.42), small(2, 0.24, 0.54), small(3, 0.86, 0.99)].join('')
  const big = fly(cx, cy, `<g transform="scale(1.6)">${note('#ffe066')}</g>`, ['0 0', '-7 -2', '-14 0', '-20 2', '-24 4'], dur, 0.77, 0.7)
  const sparks = during(dur, [[0.77, 0.83]], star(Math.round(sx + 11), Math.round(top - 2), '#fff3a8', 2) + star(Math.round(sx + 20), Math.round(top + 4), '#ffffff', 1) + star(Math.round(sx + 3), Math.round(top + 3), '#ffffff', 1))
  return hero(sx, top, bob, who) + notes + big + sparks
}

const CANARY: Pusher = { name: 'camp-canary', caption: 'following a singing canary on a pole', draw: sited(44, canaryScene) }

// 6. A gold pocket watch swung before his face, wider each swing: spiral eyes, swaying, snoring Zs, the bar end swaying, then he snaps out.

/** An arm drawn as a body-coloured limb with an ink outline. */
const limb = (c: PusherCtx, x1: number, y1: number, x2: number, y2: number) =>
  `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${c.ink}" stroke-width="2.6"/>` +
  `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${bodyColor(c)}" stroke-width="1.3"/>`

/** A square spiral, 5x5 pixels, centred on the origin. */
const spiral = (col: string) => px(-2.5, -2.5, 5, 1, col) + px(1.5, -1.5, 1, 4, col) + px(-2.5, 1.5, 4, 1, col) + px(-2.5, -0.5, 1, 2, col) + px(-1.5, -0.5, 2, 1, col)

/** Swing angles over the loop: a sine of period `per` s whose size grows to `top`, holds, and dies away. */
function swung(dur: number, per: number, top: number, phase = 0, fn: (v: number) => number = v => v): Key[] {
  const n = Math.round((dur / per) * 8)
  const ks: Key[] = []
  for (let i = 0; i <= n; i++) {
    const t = i / n
    const env = t < 0.25 ? t / 0.25 : t < 0.8 ? 1 : Math.max(0, 1 - (t - 0.8) / 0.12)
    ks.push([t, r1(fn(top * env * Math.sin(2 * Math.PI * (i / 8) + phase)))])
  }
  return ks
}

function hypnoScene(c: PusherCtx, flip: boolean): string {
  const dur = 3.6
  const per = 0.9
  const sx = c.x - 34
  const top = feetTop(c)
  const y = c.trackY
  const skin = bodyColor(c)
  const fi = faceInk(c)
  const swing = T('rotate', swung(dur, per, 42), dur)
  const CASE: Row[] = [[2, 4], [1, 5], [0, 6], [0, 6], [0, 6], [1, 5], [2, 4]]
  const RING: (Row | null)[] = [null, [2, 4], [1, 5], [1, 5], [1, 5], [2, 4], null]
  const glint = [0.27, 0.4, 0.52, 0.65, 0.77].map(t => during(dur, [[t, t + 0.025]], star(0, 8.5, '#ffffff', 2))).join('')
  const watch =
    `<line x1="0.5" y1="0" x2="0.5" y2="5" stroke="${GOLD}" stroke-width="0.9"/>` +
    `<g transform="translate(-3 5)">${rows(CASE, c.ink)}${rows(RING, GOLD)}${px(2, 2, 3, 3, '#fff3c8')}${px(3, 2, 1, 2, c.ink)}${px(3, 3, 2, 1, c.ink)}${px(2, 1, 3, 1, GOLD_HI)}${px(3, -1, 1, 1, GOLD_LO)}${px(2, 0, 3, 1, GOLD_LO)}</g>` +
    `<g transform="translate(0.5 0)">${glint}</g>`
  const rig = limb(c, 13.5, 6.5, 14.5, 3) + `<g transform="translate(14.5 3)"><g>${swing}${watch}</g></g>` + px(13.5, 2, 2, 2, skin)

  // Dizzy eyes: two spirals turning, a dopey grin.
  const eye = (cx: number) => `<g transform="translate(${cx} 7.5) scale(0.9)"><g>${T('rotate', [[0, 0], [1, 360]], 0.9)}${spiral(fi)}</g></g>`
  const dizzy = `<g>${eye(5.5)}${eye(10.5)}${px(5, 10, 1, 1, fi)}${px(6, 11, 4, 1, fi)}${px(10, 10, 1, 1, fi)}</g>` as Mood
  const sway = leanT(swung(dur, per, 7, Math.PI / 2), dur)
  const who = body(c) + moods(c, dur, [[0, 'neutral'], [0.22, dizzy], [0.86, 'smile'], [0.96, 'neutral']]) + rig

  const zed = px(0, 0, 4, 1, '#b9a6ff') + px(3, 1, 1, 1, '#b9a6ff') + px(2, 2, 1, 1, '#b9a6ff') + px(1, 3, 1, 1, '#b9a6ff') + px(0, 4, 4, 1, '#b9a6ff')
  const zs = [[0.3, 0.55], [0.42, 0.67], [0.54, 0.79]].map(([a, b]) => fly(sx + 14, top + 2, zed, ['0 0', '4 -5', '1 -9', '5 -14'], dur, b, a)).join('')
  const snap = during(dur, [[0.86, 0.9]], star(Math.round(sx + 21), Math.round(top + 8), '#ffffff', 2))
  const bar = swung(dur, per, 0.5, 0, v => 0.5 + v).map(([t, v], i, all): Key => [t, `${i === 0 || i === all.length - 1 ? 0.01 : Math.max(0.01, v)} 1`])
  const nub = `<g transform="translate(${r1(c.x)} ${y})${flip ? ' scale(-1 1)' : ''}"><g>${T('scale', bar, dur)}${px(0, 0, 3, c.trackH, c.fill)}</g></g>`
  return hero(sx, top, sway, who) + zs + snap + nub
}

const WATCH: Pusher = { name: 'camp-watch', caption: 'hypnotizing himself with a gold pocket watch', draw: sited(36, hypnoScene) }

// 7. A treasure chest on the end of the bar: he cracks the lid and peeks, it flies open in a golden beam, and he goes starry eyed.

const BASE_ROWS: Row[] = [[0, 11], [0, 11], [0, 11], [0, 11], [0, 11], [0, 11]]
const LID_ROWS: Row[] = [[2, 9], [1, 10], [0, 11], [0, 11]]
const LINING = '#8a2f3a'

const glitter = (...bits: string[]) => `<g transform="scale(${SCALE})">${bits.join('')}</g>`
const coinAt = (x: number, y: number) => px(x - 1, y - 1, 2, 2, GOLD) + px(x - 1, y - 1, 1, 1, GOLD_HI) + px(x, y, 1, 1, GOLD_LO)

function chestScene(c: PusherCtx, flip: boolean): string {
  const dur = 3.2
  const sx = c.x - 45
  const cl = c.x - 21
  const ink = c.ink
  const faceColor = faceInk(c)
  const handKeys = (f: (up: number, out: number) => number): Key[] => [[0.1, f(0, 0)], [0.17, f(1, 0)], [0.26, f(1, 1)], [0.34, f(1, 1)], [0.38, f(0, 0)]]
  const arm = `<line x1="13.5" y1="7" x2="14" y2="9.5" stroke="${bodyColor(c)}" stroke-width="1.4">${A('x2', handKeys((u, o) => 14 + u * 2.2 + o * 0.7), dur)}${A('y2', handKeys((u, o) => 9.5 - u * 1.5 - o * 2.2), dur)}</line>`
  const motion = leanT([[0.1, 0], [0.22, 6], [0.34, 6], [0.4, -10], [0.52, -10], [0.62, 0]], dur) + T('translate', [[0.36, '0 0'], [0.41, '0 -2'], [0.47, '0 0']], dur)
  const stars = `<g>${star(5, 7, faceColor)}${star(10, 7, faceColor)}${px(5, 7, 1, 1, GOLD_HI)}${px(10, 7, 1, 1, GOLD_HI)}${px(5, 10, 6, 1, faceColor)}${px(6, 11, 4, 1, faceColor)}</g>`
  const who =
    body(c) +
    moods(c, dur, [[0, 'neutral'], [0.1, 'scowl'], [0.3, 'neutral'], [0.37, stars as Mood], [0.8, 'smile'], [0.92, 'neutral']]) +
    arm
  const base =
    blob(BASE_ROWS, WOOD, ink, 0, -6) + px(1, -5, 10, 1, WOOD_HI) + px(1, -3, 10, 1, WOOD_LO) +
    px(2, -5, 1, 4, GOLD) + px(9, -5, 1, 4, GOLD) + px(5, -4, 2, 2, GOLD) + px(5, -4, 1, 1, GOLD_HI) + px(6, -3, 1, 1, ink)
  const heap = rows([[3, 8], [1, 10]], GOLD, 0, -8) + px(4, -8, 2, 1, GOLD_HI) + px(8, -7, 1, 1, GOLD_HI) + px(2, -7, 1, 1, GOLD_LO) + px(6, -7, 1, 1, GOLD_LO)
  const lidArt =
    blob(LID_ROWS, WOOD, ink) + px(2, 1, 8, 1, WOOD_HI) + px(2, 1, 1, 2, GOLD) + px(9, 1, 1, 2, GOLD) + px(1, 3, 10, 1, LINING)
  const lid = `<g transform="translate(12 -6)"><g>${T('rotate', [[0.12, 0], [0.26, 22], [0.34, 22], [0.38, 106], [0.43, 96], [0.46, 100], [0.76, 100], [0.8, 0], [0.83, 6], [0.86, 0]], dur)}<g transform="translate(-12 -4)">${lidArt}</g></g></g>`
  const rattle = T('translate', [[0.26, '0 0'], [0.29, '0.5 0'], [0.32, '-0.5 0'], [0.35, '0 0']], dur)
  const chest = at(cl, c.trackY, `<g>${rattle}${base}${heap}${lid}</g>`, SCALE)
  const mx = r1(cl + 9)
  const my = c.trackY - 9
  const lit: Key[] = [[0.26, 0], [0.3, 0.3], [0.37, 0.3], [0.39, 1], [0.5, 0.65], [0.62, 0.9], [0.72, 0.6], [0.8, 0.5], [0.84, 0]]
  const beam = (half: number, fill: string, op: number) => `<path d="M${r1(mx - 7 * half)} ${my}L${r1(mx - 15 * half)} 4L${r1(mx + 15 * half)} 4L${r1(mx + 7 * half)} ${my}z" fill="${fill}" fill-opacity="${op}"/>`
  const glow = `<g opacity="0">${A('opacity', lit, dur)}${beam(1, GOLD, 0.3)}${beam(0.5, GOLD_HI, 0.35)}</g>`
  const pour = (path: string[], from: number, inner: string) => fly(mx, my - 2, inner, path, dur, from + 0.3, from)
  const sparks =
    pour(['0 0', '-6 -17', '-12 -10'], 0.37, glitter(star(0, 0, '#ffe066', 2), coinAt(3, -3))) +
    pour(['0 0', '6 -20', '10 -12'], 0.44, glitter(star(0, 0, '#ffd23f', 1), star(-3, -3, GOLD, 2))) +
    pour(['0 0', '-2 -22', '-5 -12'], 0.52, glitter(coinAt(0, 0), star(4, -4, '#ffe066', 1))) +
    pour(['0 0', '8 -12', '12 -4'], 0.6, glitter(coinAt(0, 0), star(-3, -2, GOLD, 1)))
  return glow + chest + hero(sx, feetTop(c), motion, who) + sparks + bump(c, flip, dur, [[0.46, 0.6], [0.64, 0.8]])
}

const CHEST: Pusher = { name: 'camp-chest', caption: 'opening a treasure chest on the end of the bar', draw: sited(45, chestScene) }

// 8. A gold pan for a canoe: he sits in it on the bar and paddles with a two-bladed paddle, rocking and splashing, a wake behind.

const PAN_OUT: Row[] = [[1, 14], [-3, 18], [-5, 20], [-6, 21], [-6, 21], [-5, 20], [-3, 18], [1, 14]]
const PAN_DISH: Row[] = [[-3, 18], [-4, 19], [-4, 19], [-3, 18], [-1, 16]]
const SPLASH = px(0, 0, 1, 1, '#a8d8ff') + px(2, -1, 1, 1, '#4f9fe0') + px(-2, 1, 1, 1, '#4f9fe0') + px(1, 2, 1, 1, '#a8d8ff')

function canoeScene(c: PusherCtx, flip: boolean): string {
  const dur = 3
  const sx = c.x - 30
  const ink = c.ink
  const faceColor = faceInk(c)
  const n = 16
  const at16 = (f: (i: number) => number | string): Key[] => Array.from({ length: n + 1 }, (_, i): Key => [i / n, f(i)])
  const stroke = at16(i => k3(13 * Math.sin((Math.PI * i) / 4)))
  const rock = at16(i => k3(3 * Math.sin((Math.PI * i) / 4)))
  const surge = at16(i => `${k3(0.8 * Math.sin((Math.PI * i) / 2))} ${k3(0.4 * Math.cos((Math.PI * i) / 2))}`)
  const strain = parts(c).face('scowl').replace(/<rect x="\d+" y="1\d"[^>]*\/>/g, '') + px(6, 10, 4, 1, faceColor)
  const RIM = '#b4bec8'
  const back =
    blob(PAN_OUT, RIM, ink, 0, 9) + rows(PAN_DISH, STEEL_LO, 0, 11) +
    px(-3, 12, 1, 1, GOLD) + px(16, 12, 1, 1, GOLD) + px(17, 13, 1, 1, GOLD_HI) + px(15, 14, 1, 1, GOLD_LO) +
    px(-2, 10, 2, 1, GOLD_HI) + px(-3, 11, 4, 1, GOLD) + px(-3, 12, 4, 1, GOLD_LO)
  const front =
    blob([[-5, 20], [-3, 18], [1, 14]], RIM, ink, 0, 14) + px(-4, 14, 24, 1, '#eef3f7') + px(-2, 15, 20, 1, RIM) +
    px(3, 15, 1, 1, GOLD) + px(12, 14, 1, 1, GOLD) + px(14, 15, 1, 1, GOLD_HI)
  const paddle =
    `<g transform="translate(8 13)"><g>${T('rotate', stroke, dur)}` +
    px(-11, 0, 22, 1, WOOD_LO) + px(11, -1, 4, 3, WOOD) + px(11, -1, 4, 1, WOOD_HI) + px(14, -1, 1, 3, WOOD_LO) +
    px(-15, -1, 4, 3, WOOD) + px(-15, -1, 4, 1, WOOD_HI) + px(-15, -1, 1, 3, WOOD_LO) + '</g></g>'
  const splash = (x: number, from: number, dir: number) => fly(x, 17.5, SPLASH, ['0 0', `${dir * 1.5} -4`, `${dir * 3} 0`], dur / 2, from + 0.2, from)
  const who =
    back + `<g transform="translate(0 1)">${body(c)}${moods(c, dur, [[0, strain as Mood], [0.45, 'smile'], [0.56, strain as Mood]])}</g>` +
    front + paddle + splash(20.5, 0.2, 1) + splash(-4.5, 0.7, -1)
  const motion = T('translate', surge, dur) + T('rotate', rock.map((k): Key => [k[0], `${k[1]} 8 17`]), dur)
  const dash = `<g transform="scale(${SCALE})">${px(0, 0, 3, 1, '#e8f4ff')}</g>`
  const d = Math.max(0, Math.min(12, sx - 14))
  const trail = [`0 0`, `${-d / 2} 0`, `${-d} 0`]
  const wake = fly(sx - 8, c.trackY + 2, dash, trail, dur / 4, 0.9, 0) + fly(sx - 8, c.trackY + 2, dash, trail, dur / 4, 0.95, 0.5)
  const water = `<rect x="${r1(sx - 9)}" y="${c.trackY}" width="46" height="1.5" fill="#e8f4ff" fill-opacity="0.5"/>`
  return wake + hero(sx, feetTop(c), motion, who) + water + bump(c, flip, dur, [[0.03, 0.1], [0.28, 0.35], [0.53, 0.6], [0.78, 0.85]])
}

const CANOE: Pusher = { name: 'camp-canoe', caption: 'paddling a gold pan along the bar', draw: sited(42, canoeScene) }

// 9. A jackhammer chewing the bar's end: it shakes him all over, eyes squeezed shut and teeth chattering, while chunks of bar fly off.

const HAMMER = '#f59e0b'
const SWEAT = px(0, 0, 1, 2, '#4f9fe0') + px(0, 0, 1, 1, '#a8d8ff')

function hammerScene(c: PusherCtx, flip: boolean): string {
  const dur = 2.4
  const sx = c.x - 26.25
  const ink = c.ink
  const faceColor = faceInk(c)
  const eyes = px(4, 6, 1, 1, faceColor) + px(5, 7, 2, 1, faceColor) + px(4, 8, 1, 1, faceColor) + px(11, 6, 1, 1, faceColor) + px(9, 7, 2, 1, faceColor) + px(11, 8, 1, 1, faceColor)
  const chatter = cycle([px(6, 10, 4, 2, faceColor) + px(7, 10, 2, 1, '#ffffff'), px(6, 10, 4, 1, faceColor)], 0.16)
  const machine =
    `<g>${T('translate', [[0, '0 0'], [0.5, '0 1']], 0.1, STEP)}` +
    px(14, 6, 7, 3, HAMMER) + px(14, 6, 7, 1, '#ffd166') + px(14, 8, 7, 1, mix(HAMMER, 0, 0.3)) + px(14, 6, 1, 3, STEEL_LO) + px(20, 6, 1, 3, STEEL_LO) +
    px(17, 9, 2, 1, STEEL_LO) + px(15, 10, 6, 3, HAMMER) + px(15, 10, 6, 1, '#ffd166') + px(15, 12, 6, 1, mix(HAMMER, 0, 0.3)) + px(16, 11, 1, 1, ink) + px(19, 11, 1, 1, ink) +
    px(16, 13, 4, 1, STEEL_LO) + px(17, 14, 2, 1, STEEL) + px(17, 15, 1, 1, STEEL_LO) + '</g>'
  const shake = T('translate', [[0, '0 0'], [0.25, '1.2 -0.7'], [0.5, '-1.2 0.7'], [0.75, '0.6 0']], 0.24, STEP) + T('rotate', [[0, '0 8 15'], [0.25, '3 8 15'], [0.5, '0 8 15'], [0.75, '-3 8 15']], 0.2, STEP)
  const sweat = fly(3, 4, SWEAT, ['0 0', '-4 -3', '-7 3'], 0.8, 0.8, 0) + fly(13, 4, SWEAT, ['0 0', '4 -3', '7 3'], 0.8, 0.8, 0.5)
  const who = body(c) + moods(c, dur, [[0, `<g>${eyes}${chatter}</g>` as Mood]]) + machine + sweat
  const bit = [c.x, c.trackY] as const
  const chunk = (color: string, size: number) => px(0, 0, size, size, color) + px(0, 0, size, 1, mix(color, 255, 0.4))
  const debris =
    fly(bit[0], bit[1], chunk(c.fill, 3), ['0 0', '-2 -9', '-4 -12', '-6 -5'], dur / 4, 0.5, 0) +
    fly(bit[0], bit[1], chunk(ROCK, 3), ['0 0', '2 -10', '3 -13', '5 -5'], dur / 4, 0.8, 0.33) +
    fly(bit[0], bit[1], chunk(c.fill, 2), ['0 0', '1 -8', '2 -10', '4 -4'], dur / 4, 1, 0.66) +
    fly(bit[0], bit[1], px(0, 0, 4, 2, DUST), ['0 0', '-3 -2', '-6 -3'], dur / 6, 0.8, 0)
  const nub = `<g opacity="0">${A('opacity', [[0, 0], [0.5, 1]], 0.2, STEP)}${px(flip ? c.x - 3 : c.x - 2, c.trackY, 5, c.trackH, c.fill)}</g>`
  return nub + hero(sx, feetTop(c), shake, who) + debris
}

const JACKHAMMER: Pusher = { name: 'camp-jackhammer', caption: 'jackhammering the end of the bar', draw: sited(36, hammerScene) }

// 10. A stampede of tiny prospectors runs right over him into the bar's end; he pops back up and smiles at the straggler.

const SKIN = '#f2c6a0'
const BEARD = '#e6dfcf'
const BOOT = '#5b3a1e'
const HATS = [WOOD_HI, GOLD, '#d2644a', '#4a90c2']
const SHIRTS = ['#4a90c2', '#d2644a', '#4caf6e', '#8a6fd0']

function stampedeScene(c: PusherCtx, flip: boolean): string {
  const dur = 3
  const sx = c.x - 34
  const faceColor = faceInk(c)
  const laneL = c.x - 70
  const laneR = c.x - 4
  const runners: [number, number][] = [[0, 1.3], [0.22, 1.3], [0.4, 1.3], [1, 1.6]]
  const runner = ([start, run]: [number, number], i: number) => {
    const a = start / dur
    const b = (start + run) / dur
    const hat = HATS[(i + c.seed) % 4]!
    const shirt = SHIRTS[(i + c.seed) % 4]!
    const art =
      px(1, -8, 3, 1, hat) + px(0, -7, 5, 1, hat) + px(0, -6, 5, 1, SKIN) + px(1, -6, 1, 1, c.ink) + px(3, -6, 1, 1, c.ink) +
      px(0, -5, 5, 1, BEARD) + px(1, -4, 3, 1, BEARD) + px(0, -3, 5, 1, shirt) + px(1, -2, 3, 1, shirt) + px(1, -2, 1, 1, BOOT) + px(3, -2, 1, 1, BOOT) +
      (i % 2 === 0 ? px(5, -6, 1, 5, WOOD) + px(4, -8, 3, 1, STEEL) : '') +
      (i === 3 ? px(-2, -5, 2, 3, WOOD_LO) + px(-2, -5, 2, 1, GOLD) : '') +
      px(-3, -2, 2, 2, DUST) + px(-5, -1, 1, 1, DUST) +
      `<g>${T('translate', [[0, '0 0'], [0.5, '1 0']], 0.2, STEP)}${px(0, -1, 2, 1, BOOT)}${px(3, -1, 2, 1, BOOT)}</g>`
    const dx: Key[] = [[a, '0 0'], [b, `${laneR - laneL} 0`]]
    const op: Key[] = [[0, 0], [a, 0], [a + 0.04, 1], [b - 0.03, 1], [b, 0]]
    return `<g opacity="0">${A('opacity', op, dur)}<g transform="translate(${r1(laneL)} 0)">${T('translate', dx, dur)}<g transform="scale(${SCALE})">${art}</g></g></g>`
  }
  const bob = (idx: number[], phase: number) =>
    `<g>${T('translate', [[0, '0 0'], [0.5, '0 -1.5']], 0.2, STEP, phase)}${idx.map(i => runner(runners[i]!, i)).join('')}</g>`
  const pack = `<g transform="translate(0 ${c.trackY})">${bob([0, 2], 0)}${bob([1, 3], 0.1)}</g>`
  const ring = (x: number, y: number) => px(x, y, 3, 1, faceColor) + px(x, y + 1, 1, 1, faceColor) + px(x + 2, y + 1, 1, 1, faceColor) + px(x, y + 2, 3, 1, faceColor)
  const wide = `<g>${ring(4, 6)}${ring(9, 6)}${px(7, 10, 2, 2, faceColor)}</g>`
  // Flattened as the pack runs over him, he pops back up, startled, and smiles at the straggler.
  const squash: Key[] = [[0, '1 1'], [0.19, '1 1'], [0.21, '1.3 0.3'], [0.52, '1.3 0.3'], [0.55, '0.85 1.25'], [0.59, '1.1 0.9'], [0.62, '1 1']]
  const who = body(c) + moods(c, dur, [[0, 'neutral'], [0.14, wide as Mood], [0.21, 'xeyes'], [0.55, wide as Mood], [0.66, 'smile'], [0.9, 'neutral']])
  const flat = `<g transform="translate(8 15)"><g>${T('scale', squash, dur)}<g transform="translate(-8 -15)">${who}</g></g></g>`
  const poof = during(dur, [[0.43, 0.6], [0.87, 0.95]], px(laneR + 2, c.trackY - 3, 3, 3, DUST) + px(laneR + 6, c.trackY - 5, 2, 2, DUST) + star(laneR + 7, c.trackY - 9, GOLD, 2))
  return hero(sx, feetTop(c), '', flat) + pack + poof + bump(c, flip, dur, [[0.43, 0.62], [0.87, 0.95]])
}

const STAMPEDE: Pusher = { name: 'camp-stampede', caption: 'being stampeded by tiny prospectors', draw: sited(79, stampedeScene) }

export const GOLD_CAMP_GAGS: Pusher[] = [COFFEE, INGOT, BELT, BUCKET, CANARY, WATCH, CHEST, CANOE, JACKHAMMER, STAMPEDE]
