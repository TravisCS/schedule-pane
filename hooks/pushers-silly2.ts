// More silly gags for the ETA bar's sprite: a pogo stick, stilts, a kite, a rubber duck
// boat, roller skates, a trampoline, a tiny piano, a snail, a crab and a parachute.
// Motion is sampled from small functions of the loop (u from 0 to 1) into evenly spaced
// SMIL values, so every loop is seamless and nothing needs a negative begin. Props are
// pixel art at the sprite's own scale (one prop pixel = SCALE px), with runs of same
// coloured pixels merged into paths to keep each gag well under 8 KB.
import type { Pusher, PusherCtx } from './pusher-kit'
import { SCALE, at, px } from './pusher-kit'
import type { Expression } from './sprites'
import { INK } from './sprites'

type Row = [number, number]

const r1 = (n: number) => Math.round(n * 10) / 10
const r3 = (n: number) => Math.round(n * 1000) / 1000
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
/** Where u is between a and b, from 0 to 1. */
const seg = (u: number, a: number, b: number) => clamp((u - a) / (b - a), 0, 1)
/** Smooth 0 to 1. */
const ease = (t: number) => t * t * (3 - 2 * t)
/** A parabola through 0 at s = 0 and 1, peaking at h in the middle. */
const arc = (s: number, h: number) => 4 * h * s * (1 - s)
/** Linear through [u, value] pairs. */
function through(u: number, pts: [number, number][]): number {
  for (let i = 1; i < pts.length; i++) {
    if (u <= pts[i]![0]) return lerp(pts[i - 1]![1], pts[i]![1], seg(u, pts[i - 1]![0], pts[i]![0]))
  }
  return pts[pts.length - 1]![1]
}

// --- Animation: SMIL only, every loop forever and seamless, begin never negative. ----------------

/** Samples per loop. */
const N = 40
const U = Array.from({ length: N + 1 }, (_, i) => i / N)
const loopOf = (dur: number) => `dur="${dur}s" repeatCount="indefinite"`
const nums = (f: (u: number) => number[]) => U.map(u => f(u).map(r1).join(' ')).join(';')

/** A transform animation sampled from f(u), added to the element's own transform. */
const T = (type: string, dur: number, f: (u: number) => number[]) =>
  `<animateTransform attributeName="transform" type="${type}" values="${nums(f)}" ${loopOf(dur)} additive="sum"/>`
/** A number attribute sampled from f(u). */
const A = (attr: string, dur: number, f: (u: number) => number[]) => `<animate attributeName="${attr}" values="${nums(f)}" ${loopOf(dur)}/>`
/** A text attribute (a path, say) sampled from f(u). */
const S = (attr: string, dur: number, f: (u: number) => string) => `<animate attributeName="${attr}" values="${U.map(f).join(';')}" ${loopOf(dur)}/>`
/** A transform animation through hand-picked keys [u, values] (u from 0 to 1); linear between them. */
const K = (type: string, dur: number, keys: [number, number[]][]) =>
  `<animateTransform attributeName="transform" type="${type}" values="${keys.map(k => k[1].map(r1).join(' ')).join(';')}" keyTimes="${keys.map(k => r3(k[0])).join(';')}" ${loopOf(dur)} additive="sum"/>`
/** A switch: on (1) or off (0), stepped, N values over the loop. */
const flip = (dur: number, on: (u: number) => boolean) =>
  `<animate attributeName="opacity" calcMode="discrete" values="${U.slice(0, N).map(u => (on(u + 0.5 / N) ? 1 : 0)).join(';')}" ${loopOf(dur)}/>`
/** Content shown only while on(u) is true. */
const shown = (dur: number, on: (u: number) => boolean, inner: string) => `<g opacity="0">${flip(dur, on)}${inner}</g>`
/** Content whose opacity follows f(u), smoothly. */
const fading = (dur: number, f: (u: number) => number, inner: string) => `<g>${A('opacity', dur, u => [f(u)])}${inner}</g>`
/** A quick, small loop of a transform, added to the element's own. */
const wig = (type: string, values: string, dur: number) =>
  `<animateTransform attributeName="transform" type="${type}" values="${values}" dur="${dur}s" repeatCount="indefinite" additive="sum"/>`

/**
 * A particle at (x, y): it flies through `path` (offsets "dx dy") between `from` and `until`
 * (fractions of the loop), fading, then slips home unseen so the loop is seamless.
 */
function fly(x: number, y: number, inner: string, path: string[], dur: number, until = 0.7, from = 0): string {
  const n = path.length - 1
  const tk = path.map((_, i) => from + (i / n) * (until - from))
  const late = from > 0
  const fade = from + (until - from) * 0.75
  const times = (list: number[]) => ` keyTimes="${list.map(r3).join(';')}"`
  return (
    `<g transform="translate(${r1(x)} ${r1(y)})"><g opacity="0">` +
    `<animate attributeName="opacity" values="${late ? '0;0;1;1;0;0' : '0;1;1;0;0'}"${times(late ? [0, from, from + 0.02, fade, until, 1] : [0, 0.02, fade, until, 1])} ${loopOf(dur)}/>` +
    `<animateTransform attributeName="transform" type="translate" values="${(late ? [path[0]!, ...path, path[0]!] : [...path, path[0]!]).join(';')}"${times(late ? [0, ...tk, 1] : [...tk, 1])} ${loopOf(dur)} additive="sum"/>` +
    inner +
    '</g></g>'
  )
}

// --- Pixels ---------------------------------------------------------------------------------

/** Merges each run of adjacent same-coloured rects into one path: the same pixels, a third the bytes. */
function squeeze(svg: string): string {
  return svg.replace(/(?:<rect x="[^"]*" y="[^"]*" width="[^"]*" height="[^"]*" fill="[^"]*"\/>)+/g, run => {
    let out = ''
    let d = ''
    let fill = ''
    for (const m of run.matchAll(/<rect x="([^"]*)" y="([^"]*)" width="([^"]*)" height="([^"]*)" fill="([^"]*)"\/>/g)) {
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

/** The inside of a pixel shape (rows[i] = [x0, x1] inclusive): each row less its outline. */
function inside(rows: Row[]): (Row | null)[] {
  return rows.map(([a, b], i): Row | null => {
    const up = rows[i - 1]
    const dn = rows[i + 1]
    if (!up || !dn) return null
    const l = Math.max(a + 1, up[0], dn[0])
    const r = Math.min(b - 1, up[1], dn[1])
    return r >= l ? [l, r] : null
  })
}

/** A pixel shape outlined in ink: rows[i] = [x0, x1] (inclusive) for row oy + i. */
function blob(rows: Row[], fill: string, ink: string, ox = 0, oy = 0): string {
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
  return runs(rows, ink) + runs(inside(rows), fill)
}

/** Vertical bands of colour (columns [x0, x1] of the shape) over the inside of a blob. */
function bands(rows: Row[], cols: Row[], color: string, ox = 0, oy = 0): string {
  let out = ''
  inside(rows).forEach((r, i) => {
    if (!r) return
    for (const [x0, x1] of cols) {
      const l = Math.max(x0, r[0])
      const h = Math.min(x1, r[1])
      if (h >= l) out += px(ox + l, oy + i, h - l + 1, 1, color)
    }
  })
  return out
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

/** A straight line of the given colour and width (px). */
const wire = (x1: number, y1: number, x2: number, y2: number, color: string, w = 1.5) =>
  `<line x1="${r1(x1)}" y1="${r1(y1)}" x2="${r1(x2)}" y2="${r1(y2)}" stroke="${color}" stroke-width="${w}"/>`

// --- The sprite -----------------------------------------------------------------------------

/** The sprite's top when its feet (rows 13 and 14) stand on the track. */
const feetTop = (c: PusherCtx) => c.trackY - 15 * SCALE

const FEET = [px(4, 13, 3, 2, INK), px(9, 13, 3, 2, INK)] as const
const RECTS = /<rect [^>]*\/>/g

/** The body colour of the sprite (its costume's on a holiday): the first rect is the body. */
const bodyColor = (c: PusherCtx) => /fill="([^"]+)"/.exec(c.sprite('neutral'))?.[1] ?? '#ff7eb6'
/** Whether the sprite has feet to draw (a floating costume has none). */
const hasFeet = (c: PusherCtx) => c.sprite('neutral').includes(FEET[0])

type Swap = { face: Expression; on: (u: number) => boolean }

const FACES: Expression[] = ['neutral', 'smile', 'xeyes', 'scowl']

/**
 * The sprite in its own pixels with `face`, minus its feet when `bare` (the gag draws them).
 * The other faces in `swaps` take over while their `on(u)` says so (the first listed wins):
 * each face is its own group of pixels, shown or hidden, so no seams show when he turns.
 */
function actor(c: PusherCtx, face: Expression, dur: number, swaps: Swap[] = [], bare = false): string {
  const sets = FACES.map(f => c.sprite(f).match(RECTS) ?? [])
  const common = sets[0]!.filter(r => sets.every(set => set.includes(r)))
  const own = (f: Expression) => (c.sprite(f).match(RECTS) ?? []).filter(r => !common.includes(r))
  let body = c.sprite(face)
  for (const r of own(face)) body = body.replace(r, '')
  if (bare && hasFeet(c)) body = body.replace(FEET[0], '').replace(FEET[1], '')
  if (swaps.length === 0) return body + own(face).join('')
  const idle = (u: number) => !swaps.some(w => w.on(u))
  const wins = (w: Swap, i: number) => (u: number) => w.on(u) && !swaps.slice(0, i).some(o => o.on(u))
  return body + shown(dur, idle, own(face).join('')) + swaps.map((w, i) => shown(dur, wins(w, i), own(w.face).join(''))).join('')
}

/** The sprite's group: left edge at x, feet on the track, `motion` applied in his own pixels. */
const hero = (c: PusherCtx, x: number, motion: string, inner: string) => at(x, feetTop(c), `<g>${motion}${inner}</g>`, SCALE)

/** `inner` turned or scaled about (x, y) by the animation `anim` (in sprite pixels), which needs no pivot of its own. */
const pivot = (x: number, y: number, anim: string, inner: string) => `<g transform="translate(${x} ${y})"><g>${anim}<g transform="translate(${-x} ${-y})">${inner}</g></g></g>`

/** Feet that run: stepped, half a step apart. */
const runFeet = (dur: number) => {
  const foot = (x: number, steps: string) =>
    `<path d="M${x} 13h3v2h-3z" fill="${INK}"><animateTransform attributeName="transform" type="translate" calcMode="discrete" values="${steps}" keyTimes="0;0.25;0.5;0.75" ${loopOf(dur)} additive="sum"/></path>`
  return foot(4, '1 0;-1 0;-2 -1;0 -1') + foot(9, '-2 -1;0 -1;1 0;-1 0')
}

/** His feet: running while `walking(u)`, standing otherwise (a floating costume has none). */
const feetFor = (c: PusherCtx, dur: number, walking: (u: number) => boolean) =>
  hasFeet(c) ? shown(dur, walking, runFeet(0.5)) + shown(dur, u => !walking(u), FEET[0] + FEET[1]) : ''

/** One of the colours (or anything else) in `list`, picked by the seed. */
const pick = <T>(c: PusherCtx, list: T[]): T => list[Math.abs(c.seed) % list.length]!

/** px to sprite units, for motion keyed in px. */
const un = (n: number) => n / SCALE

const DUST = '#b8a07a'
const DROP = px(0, 0, 2, 3, '#4f9fe0') + px(0, 0, 1, 1, '#a8d8ff')
const GOLD = '#f5c542'
const WOOD = '#a0693a'
const DARK_WOOD = '#7a4e27'
const STEEL = '#aab4be'
const METAL = '#7d8794'
const MAT = '#4aa3df'
const TAN = '#e3c88f'
const SMOKE = '#e9edf0'

/** A puff of dust at (x, y) that drifts left, between fractions `from` and `until` of the loop. */
const puff = (x: number, y: number, dur: number, from: number, until: number) =>
  fly(x, y, px(-1, -1, 3, 3, DUST) + px(1, -3, 2, 2, DUST), ['0 0', '-3 -2', '-6 -4'], dur, until, from)

/**
 * A stub of the bar's own colour on both sides of its edge, with sparks, while on(u): the bar
 * nudged on. It spans both sides so a mirrored scene still shows it past the edge.
 */
const bump = (c: PusherCtx, dur: number, on: (u: number) => boolean) => {
  const x = Math.round(c.x)
  const spark = px(x + 1, c.trackY - 3, 1, 2, GOLD) + px(x + 4, c.trackY - 5, 2, 1, GOLD) + px(x + 6, c.trackY - 2, 1, 1, GOLD)
  return shown(dur, on, px(x - 4, c.trackY, 8, c.trackH, c.fill) + px(x - 3, c.trackY + 1, 6, 1, mix(c.fill, 255, 0.4)) + spark)
}

/** A bar-coloured stub on both sides of the edge, `w(u)` px wide each way (up to `max`). */
const stub = (c: PusherCtx, dur: number, max: number, w: (u: number) => number) =>
  `<g transform="translate(${r1(c.x)} 0)"><g>${T('scale', dur, u => [w(u) / max, 1])}${px(-max, c.trackY, 2 * max, c.trackH, c.fill)}</g></g>`

/**
 * The scene drawn mirrored about the bar's edge: for when it is too near the start for the
 * rig to fit behind the edge, so he works from in front of it instead. `left` is the room it
 * needs behind the edge, `right` the room it takes ahead of it.
 */
function fromBehindOrFront(c: PusherCtx, left: number, right: number, scene: (c: PusherCtx) => string): string {
  if (c.x - left >= 2) return scene(c)
  return `<g transform="translate(${c.width} 0) scale(-1 1)">${scene({ ...c, x: Math.min(c.width - c.x, c.width - right) })}</g>`
}

// 1. Pogo stick: two small hops forward, then a big boing with a backflip back to the start.
const POGO: Pusher = {
  name: 'silly-pogo',
  caption: 'bouncing along on a pogo stick',
  draw: c => {
    const dur = 2.6
    const stick = 9
    const cx = clamp(c.x - 4, 15, c.width - 28)
    // Hops: start, end, height, and the step from and to (px).
    const hops: [number, number, number, number, number][] = [
      [0, 0.27, 5, 0, 5],
      [0.27, 0.54, 5, 5, 10],
      [0.54, 1, 11, 10, 0],
    ]
    // His lift above the stick's rest height (down to -3 as the spring squashes), the step and the flip.
    const pose = (u: number) => {
      const h = hops.find(([, e]) => u < e) ?? hops[2]!
      const v = (u - h[0]) / (h[1] - h[0])
      const w = seg(v, 0.12, 0.88)
      const lift = v < 0.12 ? lerp(-3, 0, v / 0.12) : v > 0.88 ? lerp(0, -3, (v - 0.88) / 0.12) : arc(w, h[2])
      return { lift, x: lerp(h[3], h[4], ease(w)), spin: h === hops[2] ? -360 * ease(seg(v, 0.2, 0.8)) : 0 }
    }
    const move = T('translate', dur, u => [un(pose(u).x), -un(stick + pose(u).lift)])
    const turn = T('rotate', dur, u => [pose(u).spin, 8, 8.5])
    // The stick: a rubber foot, a coloured spring and a steel rod, squashing as he lands.
    const coil = pick(c, ['#e5534b', '#4a90c2', '#8957e5'])
    const pole = px(-2, -2, 4, 2, '#6b7380') + px(-1, -9, 2, 8, STEEL) + [3, 5.5, 8].map(y => px(-3, -y, 6, 1.5, coil)).join('') + px(-7, -10, 14, 2, STEEL)
    const rig =
      `<g transform="translate(${r1(cx)} ${c.trackY})"><g>` +
      T('translate', dur, u => [pose(u).x, -Math.max(pose(u).lift, 0)]) +
      T('scale', dur, u => [1, (stick + Math.min(pose(u).lift, 0)) / stick]) +
      pole +
      '</g></g>'
    const bars = px(-1, 9, 18, 1, STEEL) + px(-1, 8, 2, 3, coil) + px(15, 8, 2, 3, coil)
    const who = actor(c, 'neutral', dur, [{ face: 'smile', on: u => u > 0.62 || u < 0.04 }], true) + (hasFeet(c) ? FEET[0] + FEET[1] : '')
    const dust = puff(cx + 5, c.trackY - 2, dur, 0.27, 0.4) + puff(cx + 10, c.trackY - 2, dur, 0.54, 0.67) + puff(cx, c.trackY - 2, dur, 0, 0.12)
    return squeeze(dust + rig + at(cx - 12, feetTop(c), `<g>${move}${bars}<g>${turn}${who}</g></g>`, SCALE))
  },
}

/** An arm hanging from the shoulder (sx, 8): ink-edged, in the body's colour, `len` long. */
const armShape = (c: PusherCtx, sx: number, len: number) =>
  wire(sx, 8, sx, 8 + len, INK, 2.6) + wire(sx, 8, sx, 8 + len, bodyColor(c), 1.2) + px(sx - 1, 7.5 + len, 2, 2, INK)

/** An arm that hangs at `lean` degrees and, between u0 and u1, windmills `turns` times. */
const arm = (c: PusherCtx, sx: number, lean: number, turns: number, u0: number, u1: number, dur: number, len = 5) => {
  const end = lean + 360 * turns
  return `<g>${K('rotate', dur, [[0, [lean, sx, 8]], [u0, [lean, sx, 8]], [u1, [end, sx, 8]], [1, [end, sx, 8]]])}${armShape(c, sx, len)}</g>`
}

// 2. Stilts: two long strides up to the bar's end, a teeter with arms windmilling, then a shuffle back.
const STILTS: Pusher = {
  name: 'silly-stilts',
  caption: 'teetering along on stilts',
  draw: c => {
    const dur = 3.2
    const len = 10
    const top = c.trackY - (15 + len) * SCALE
    const cMax = Math.max(c.x - 1, 28)
    const walk = clamp(cMax - 14, 9, 14)
    // Each stilt swings to cover half the stride of one of his two steps.
    const swing = (Math.asin(walk / 2 / (2 * 11 * SCALE)) * 180) / Math.PI
    const paint = pick(c, [WOOD, '#4a90c2', '#d1453b'])
    const feet = hasFeet(c)
    const leg = (fx: number, sign: number, lifts: [number, number[]][]) => {
      const hx = fx + 1.5
      const a = sign * swing
      const shape =
        (feet ? px(fx, 13, 3, 2, INK) : '') +
        px(fx - 1, 15, 5, 1, mix(paint, 0, 0.35)) + px(fx + 0.5, 16, 2, len - 1, paint) + px(fx + 0.5, 16, 1, len - 1, mix(paint, 255, 0.3)) + px(fx, 14 + len, 3, 1, '#6b7380')
      const rot = [[0, a], [0.23, -a], [0.46, a], [0.88, a], [0.94, -a], [1, a]].map(([u, v]): [number, number[]] => [u!, [v!, hx, 12]])
      return `<g>${K('translate', dur, lifts)}${K('rotate', dur, rot)}${shape}</g>`
    }
    const hump = (...us: number[]): [number, number[]][] => [[0, [0, 0]], ...us.map((u, i): [number, number[]] => [u, [0, i % 3 === 1 ? -2 : 0]]), [1, [0, 0]]]
    const legs =
      leg(4, -1, hump(0.23, 0.345, 0.46, 0.88, 0.91, 0.94)) +
      leg(9, 1, hump(0.115, 0.2, 0.23, 0.94, 0.97, 1))
    const move = K('translate', dur, [[0, [0, 0]], [0.46, [un(walk), 0]], [0.88, [un(walk), 0]], [1, [0, 0]]])
    const teeter = K('rotate', dur, [[0, 0], [0.46, 0], [0.54, 16], [0.64, -10], [0.74, 9], [0.82, -3], [0.88, 0], [1, 0]].map(([u, v]): [number, number[]] => [u!, [v!, 8, 15 + len]]))
    const who = actor(c, 'neutral', dur, [{ face: 'scowl', on: u => u > 0.46 && u < 0.87 }, { face: 'smile', on: u => u > 0.9 }], true)
    const arms = arm(c, 2, 12, 3, 0.5, 0.86, dur) + arm(c, 14, -12, 4, 0.5, 0.86, dur)
    const sweat =
      fly(cMax + 2, top + 6, DROP, ['0 0', '4 -4', '9 0'], dur, 0.78, 0.5) +
      fly(cMax - 4, top + 8, DROP, ['0 0', '-4 -5', '-8 0'], dur, 0.82, 0.58)
    return squeeze(at(cMax - walk - 12, top, `<g>${move}${teeter}${legs}${arms}${who}</g>`, SCALE) + sweat)
  },
}

// 3. Kite: a gust yanks him along by the string, a second lifts him off his feet, then he floats down and trudges back.
const KITE: Pusher = {
  name: 'silly-kite',
  caption: 'being dragged along by a kite',
  draw: c => {
    const dur = 3.2
    const cx = clamp(c.x, 17, c.width - 44)
    const sx = cx - 12
    const top = feetTop(c)
    // How hard the wind pulls: the string goes taut in two gusts and sags between.
    const gust = (u: number) => through(u, [[0, 0.35], [0.1, 0.35], [0.2, 1], [0.42, 1], [0.52, 0.15], [0.6, 0.3], [0.68, 1], [0.82, 1], [0.9, 0.15], [1, 0.35]])
    const drag = (u: number) => through(u, [[0, 0], [0.12, 0], [0.34, 9], [0.46, 9], [0.6, 6], [0.82, 6], [1, 0]])
    const lift = (u: number) => through(u, [[0, 0], [0.6, 0], [0.68, 3], [0.74, 9], [0.82, 8], [0.9, 0], [1, 0]])
    const lean = (u: number) => through(u, [[0, 0], [0.12, 0], [0.2, -14], [0.34, -8], [0.46, -2], [0.6, 0], [0.68, 12], [0.74, 22], [0.82, 14], [0.9, 0], [1, 0]])
    // His raised hand, where the string is tied (in his own pixels, then leaned about his feet).
    const hand = (u: number): [number, number] => {
      const a = (lean(u) * Math.PI) / 180
      const dx = 16.5 - 8
      const dy = 5.5 - 15
      return [sx + (8 + dx * Math.cos(a) - dy * Math.sin(a)) * SCALE + drag(u), top + (15 + dx * Math.sin(a) + dy * Math.cos(a)) * SCALE - lift(u)]
    }
    const sway = (u: number, ph = 0) => Math.sin(2 * Math.PI * (3 * u + ph))
    const kite = (u: number) => {
      const g = gust(u)
      return { x: cx + 20 + drag(u) * 0.6 + 3 * sway(u) + 3 * g, y: lerp(21, 12, g) - 1.5 * sway(u, 0.3), t: 10 * sway(u, 0.1) + 8 * g }
    }
    // The kite's middle, where the string is tied (it runs out behind the kite).
    const tie = (u: number): [number, number] => {
      const k = kite(u)
      const a = (k.t * Math.PI) / 180
      return [k.x - 2 * Math.sin(a), k.y + 2 * Math.cos(a)]
    }
    const line = (u: number) => {
      const [hx, hy] = hand(u)
      const [ex, ey] = tie(u)
      const i = Math.round
      return `M${i(hx)} ${i(hy)}Q${i((hx + ex) / 2)} ${i((hy + ey) / 2 + 9 * (1 - gust(u)))} ${i(ex)} ${i(ey)}`
    }
    const string = `<path fill="none" stroke="#e8edf2" stroke-width="1" d="${line(0)}">${S('d', dur, line)}</path>`
    const [red, blue] = pick<[string, string]>(c, [['#e5534b', '#4a90c2'], ['#8957e5', '#3fb6c4'], ['#d1453b', '#7ed957']])
    const wing = (pts: string, fill: string) => `<polygon points="${pts}" fill="${fill}"/>`
    const bows = [[-1, 12, red], [1, 16, blue], [-1, 20, GOLD]].map(([x, y, f]) => px(x as number, y as number, 3, 2, f as string)).join('')
    const sail =
      `<polygon points="0,-8.5 5.5,0 0,8.5 -5.5,0" fill="${INK}" stroke="${INK}" stroke-width="1.6"/>` +
      wing('0,-8 0,0 -5,0', red) + wing('0,-8 5,0 0,0', GOLD) + wing('-5,0 0,0 0,8', blue) + wing('0,0 5,0 0,8', red) +
      `<path d="M0 -8V8.5M-5.5 0H5.5" stroke="${INK}" stroke-width="0.8" fill="none"/>`
    const tail = `<g>${wig('rotate', '9 0 8.5;-9 0 8.5;9 0 8.5', 0.8)}<path d="M0 8.5q-3 4 0 8t0 8" stroke="#e8edf2" stroke-width="0.8" fill="none"/>${bows}</g>`
    const flyer = `<g>${T('translate', dur, u => [kite(u).x, kite(u).y])}${T('rotate', dur, u => [kite(u).t])}${tail + sail}</g>`
    // He leans back, then is hauled up; the raised hand holds the string.
    const who = actor(c, 'neutral', dur, [{ face: 'scowl', on: u => u > 0.12 && u < 0.5 }, { face: 'smile', on: u => u > 0.62 && u < 0.88 }], true)
    const arms =
      `<g>${wig('rotate', '-8 2 8;10 2 8;-8 2 8', 0.4)}${wire(2, 8, -1, 5, INK, 2.6)}${wire(2, 8, -1, 5, bodyColor(c), 1.2)}</g>` +
      wire(13.5, 8, 16.5, 5.5, INK, 2.6) + wire(13.5, 8, 16.5, 5.5, bodyColor(c), 1.2) + px(15.5, 4.5, 2, 2, INK)
    const motion = T('translate', dur, u => [un(drag(u)), -un(lift(u))]) + T('rotate', dur, u => [lean(u), 8, 15])
    const dust = puff(cx + 2, c.trackY - 2, dur, 0.18, 0.28) + puff(cx + 7, c.trackY - 2, dur, 0.3, 0.4) + puff(cx + 6, c.trackY - 2, dur, 0.9, 1)
    const lx = Math.max(cx - 14, 8)
    const streaks = fly(lx, top + 14, px(0, 0, 7, 1, '#cfd8e3'), ['0 0', '-7 0'], dur, 0.44, 0.2)
    const feet = hasFeet(c) ? runFeet(0.4) : ''
    return squeeze(dust + streaks + string + flyer + hero(c, sx, motion, who + feet + arms))
  },
}

const DUCK_ROWS: Row[] = [[14, 17], [13, 18], [13, 18], [13, 18], [2, 18], [1, 19], [0, 19], [0, 19], [1, 18], [2, 17], [4, 15]]

// 4. Rubber duck boat: he rides a giant duck under a little sail as if the bar were a river, spray off its beak.
const DUCK: Pusher = {
  name: 'silly-duck',
  caption: 'sailing a giant rubber duck',
  draw: c => {
    const dur = 2.4
    const left = Math.max(c.x - 30, 18)
    const top = c.trackY + 4 - 11 * SCALE
    const yel = '#ffd54a'
    const trim = pick(c, ['#e5534b', '#4a90c2', '#3fb6c4'])
    const duck =
      blob(DUCK_ROWS, yel, c.ink) +
      px(5, 6, 9, 2, mix(yel, 0, 0.18)) + px(6, 6, 4, 1, mix(yel, 255, 0.5)) + px(14, 1, 2, 1, mix(yel, 255, 0.6)) +
      px(19, 1, 4, 4, c.ink) + px(19, 2, 3, 2, '#f08a24') + px(16, 2, 1, 2, c.ink) +
      px(0, 3, 2, 2, c.ink) + px(0, 3, 1, 1, yel) +
      px(2, 2, 3, 2, c.ink) + px(3, 1, 2, 1, c.ink) + px(2, 3, 3, 1, GOLD) + px(3, 2, 2, 1, '#fff3b0')
    // The mast and sail stand behind him, over the stern; the sail swells in the wind.
    const sail =
      px(0, -17, 1, 21, WOOD) +
      `<g>${wig('scale', '1 1;1.2 1;1 1', 1.2)}<polygon points="0.5,-16 0.5,2 -8,2" fill="#f7f2e3" stroke="${c.ink}" stroke-width="1"/><path d="M0.5 -8L-4 2" stroke="${trim}" stroke-width="1.5" fill="none"/></g>` +
      `<g>${wig('scale', '1 1;0.6 1;1 1', 0.4)}<polygon points="0.5,-17 5,-16 0.5,-14.5" fill="${trim}"/></g>`
    const who = actor(c, 'smile', dur, [{ face: 'neutral', on: u => u > 0.3 && u < 0.5 }])
    const bob = T('translate', dur, u => [0, 0.8 * Math.sin(4 * Math.PI * u)]) + T('rotate', dur, u => [3 * Math.sin(4 * Math.PI * u + 1), 11, 8])
    const boat = at(left, top, `<g>${bob}${duck}${sail}<g transform="translate(-1 -11)">${who}</g></g>`, SCALE)
    // The water: a see-through blue band over the duck's belly, ripples sliding by.
    const w = 46
    const ripples = [0, 12, 24, 36, 48].map(x => px(left - 6 + x, 45, 5, 1.5, '#cfeeff')).join('')
    const water =
      `<clipPath id="dkw"><rect x="${r1(left - 6)}" y="44" width="${w}" height="6"/></clipPath>` +
      `<rect x="${r1(left - 6)}" y="45.5" width="${w}" height="4.5" fill="#3b8fd6" opacity="0.6"/>` +
      `<g clip-path="url(#dkw)"><g>${wig('translate', '0 0;-12 0', 1)}${ripples}</g></g>`
    const spray = fly(left + 33, c.trackY - 3, DROP, ['0 0', '3 -7', '7 -2'], dur, 0.45, 0.05) + fly(left + 32, c.trackY - 2, DROP, ['0 0', '2 -6', '5 -1'], dur, 0.95, 0.55)
    return squeeze(boat + water + spray)
  },
}

// 5. Roller skates: he glides to and fro, arms windmilling, hits a wobble (x-eyes), rights himself and grins.
const SKATES: Pusher = {
  name: 'silly-skates',
  caption: 'roller skating, arms flapping',
  draw: c => {
    const dur = 2.4
    const cx = clamp(c.x - 2, 28, c.width - 34)
    const top = c.trackY - 17 * SCALE
    const tau = 2 * Math.PI
    const glide = (u: number) => 7 * Math.sin(tau * u)
    const wobble = (u: number) => through(u, [[0, 0], [0.42, 0], [0.52, 1], [0.7, 1], [0.8, 0], [1, 0]])
    const lean = (u: number) => 12 * Math.cos(tau * u) + 2.5 * Math.sin(tau * 4 * u) + wobble(u) * 20 * Math.sin(tau * 5 * u)
    const motion = T('translate', dur, u => [un(glide(u)), 0]) + T('rotate', dur, u => [lean(u), 8, 17])
    const red = pick(c, ['#e5534b', '#4a90c2', '#8957e5'])
    const skate = (x: number) =>
      px(x, 13, 5, 2, red) + px(x, 13, 3, 1, mix(red, 255, 0.35)) + px(x, 15, 5, 1, INK) +
      [x, x + 3].map(wx => px(wx, 15, 2, 2, '#e8edf2') + px(wx + 1, 16, 1, 1, GOLD)).join('')
    const who = actor(c, 'smile', dur, [{ face: 'scowl', on: u => u > 0.44 && u < 0.56 }, { face: 'xeyes', on: u => u >= 0.56 && u < 0.7 }, { face: 'neutral', on: u => u >= 0.7 && u < 0.82 }], true)
    const arms = arm(c, 2, 14, 3, 0, 1, dur, 4.5) + arm(c, 14, -14, 4, 0, 1, dur, 4.5)
    const boots = hasFeet(c) ? skate(3) + skate(8) : ''
    const streaks =
      fly(cx - 14, top + 22, px(0, 0, 7, 1, '#cfd8e3'), ['0 0', '-8 0'], dur, 0.98, 0.8) +
      fly(cx - 14, top + 28, px(0, 0, 5, 1, '#cfd8e3'), ['0 0', '-6 0'], dur, 0.98, 0.86) +
      fly(cx + 10, top + 24, px(0, 0, 7, 1, '#cfd8e3'), ['0 0', '8 0'], dur, 0.48, 0.3)
    return squeeze(streaks + at(cx - 12, top, `<g>${motion}${arms}${who}${boots}</g>`, SCALE))
  },
}

/** The trampoline in prop pixels, ground at y = 0, 14 wide: springs, legs and a taut or dipped mat. */
const trampoline = (dur: number, dipped: (u: number) => boolean, pad: string) => {
  const ends = (y: number) => px(0, y, 3, 1, INK) + px(0, y + 1, 3, 1, pad) + px(0, y + 2, 3, 1, INK) + px(11, y, 3, 1, INK) + px(11, y + 1, 3, 1, pad) + px(11, y + 2, 3, 1, INK)
  const legs = px(0, -2, 2, 2, METAL) + px(0, -2, 1, 1, STEEL) + px(12, -2, 2, 2, METAL) + px(13, -2, 1, 1, STEEL) + px(5, -2, 1, 2, STEEL) + px(8, -2, 1, 2, STEEL)
  const flat = px(3, -5, 8, 1, INK) + px(3, -4, 8, 1, MAT) + px(3, -3, 8, 1, INK) + px(4, -4, 6, 1, mix(MAT, 255, 0.35))
  const dip = px(3, -4, 1, 1, INK) + px(3, -3, 1, 1, MAT) + px(3, -2, 1, 1, INK) + px(10, -4, 1, 1, INK) + px(10, -3, 1, 1, MAT) + px(10, -2, 1, 1, INK) + px(4, -3, 6, 1, INK) + px(4, -2, 6, 1, MAT) + px(4, -1, 6, 1, INK)
  return legs + ends(-5) + shown(dur, u => !dipped(u), flat) + shown(dur, dipped, dip)
}

function trampolineScene(c: PusherCtx): string {
  const dur = 3
  const lx = c.x - 4
  const tx = lx - 26
  const FLAT = 7.5
  const DIP = 4.5
  // Stages in seconds: from, to, his place from and to (px), his height from and to (px), and how high he rises between.
  const stages: [from: number, to: number, x0: number, x1: number, y0: number, y1: number, rise: number][] = [
    [0, 0.14, 0, 0, DIP, FLAT, 0],
    [0.14, 0.55, 0, 0, FLAT, DIP, 6],
    [0.55, 0.68, 0, 0, DIP, FLAT, 0],
    [0.68, 1.15, 0, 0, FLAT, DIP, 9],
    [1.15, 1.3, 0, 0, DIP, FLAT, 0],
    [1.3, 1.95, 0, 26, FLAT, 0, 14],
    [1.95, 2.45, 26, 26, 0, 0, 0],
    [2.45, 3, 26, 0, 0, DIP, 8],
  ]
  const pose = (u: number) => {
    const t = u * dur
    const g = stages.find(s => t <= s[1]) ?? stages[stages.length - 1]!
    const s = seg(t, g[0], g[1])
    return { x: lerp(g[2], g[3], s), y: lerp(g[4], g[5], s) + arc(s, g[6]) }
  }
  const hit = (u: number) => Math.max(...[0, 0.55, 1.15, 1.95].map(h => Math.sin(Math.PI * seg(u * dur, h, h + 0.18))))
  const dipped = (u: number) => u * dur < 0.14 || (u * dur > 0.55 && u * dur < 0.68) || (u * dur > 1.15 && u * dur < 1.3) || u * dur > 2.93
  const between = (a: number, b: number) => (u: number) => u * dur > a && u * dur < b
  const move = T('translate', dur, u => [un(pose(u).x), -un(pose(u).y)])
  const squash = T('scale', dur, u => [1 + hit(u) * 0.12, 1 - hit(u) * 0.2])
  const who = actor(c, 'neutral', dur, [
    { face: 'xeyes', on: between(1.95, 2.45) },
    { face: 'smile', on: u => u * dur > 0.5 },
  ])
  const body = pivot(8, 8.5, T('rotate', dur, u => [360 * ease(seg(u * dur, 1.36, 1.92))]), pivot(8, 15, squash, who))
  const dizzy = shown(
    dur,
    between(1.97, 2.45),
    `<g transform="translate(${r1(lx)} ${r1(feetTop(c) + 3)}) scale(1 0.45)"><g>${wig('rotate', '0;360', 0.8)}${px(7, -1, 2, 2, GOLD)}${px(-5, 6, 2, 2, '#ffffff')}${px(-5, -8, 2, 2, GOLD)}</g></g>`,
  )
  const dust = puff(lx + 7, c.trackY - 2, dur, 0.65, 0.8)
  const pad = pick(c, ['#e5534b', '#f08a3c', '#b57be8'])
  return squeeze(at(tx - 7 * SCALE, c.trackY, trampoline(dur, dipped, pad), SCALE) + bump(c, dur, between(1.97, 2.75)) + dust + hero(c, tx - 12, move, body) + dizzy)
}

// 6. Trampoline: two bounces behind the end, then a somersault that lands him on it, dizzy, before he hops back.
const TRAMPOLINE: Pusher = {
  name: 'silly-trampoline',
  caption: 'somersaulting off a trampoline onto the end',
  draw: c => fromBehindOrFront(c, 43, 10, trampolineScene),
}

function pianoScene(c: PusherCtx): string {
  const dur = 2.4
  const sx = c.x - 58
  const top = feetTop(c)
  const beats = [0.06, 0.39, 0.72]
  const red = pick(c, ['#c0504a', '#4a7fc2', '#7a5bc9'])
  const keys = (up: number, down: number): [number, number[]][] => [
    [0, [down, 13.5, 8]],
    ...beats.flatMap((b): [number, number[]][] => [[b - 0.07, [up, 13.5, 8]], [b, [down, 13.5, 8]]]),
    [1, [down, 13.5, 8]],
  ]
  const hop = K('translate', dur, [
    [0, [0, 0]],
    ...beats.flatMap((b): [number, number[]][] => [[b - 0.02, [0, 0]], [b + 0.01, [0, -1.2]], [b + 0.06, [0, 0]]]),
    [1, [0, 0]],
  ])
  // Keys on a ledge at the near end, the body with a gold stripe, three legs and the lid propped open.
  const lid = (color: string, w: number) => wire(17, 8, 32, 3, color, w)
  const piano =
    px(14, 9, 4, 3, c.ink) + px(15, 10, 3, 1, '#f8f8f8') + px(16, 10, 1, 1, c.ink) +
    px(16, 13, 2, 2, DARK_WOOD) + px(23, 13, 2, 2, DARK_WOOD) + px(30, 13, 2, 2, DARK_WOOD) +
    blob([[1, 15], [0, 15], [0, 15], [1, 14]], red, c.ink, 16, 9) + px(18, 11, 12, 1, GOLD) +
    wire(24, 5.5, 24, 9, STEEL, 0.8) + lid(c.ink, 3) + lid('#d9e2f2', 1.4)
  const who = actor(c, 'neutral', dur, [{ face: 'smile', on: u => beats.some(b => u > b - 0.03 && u < b + 0.12) }])
  const waving = `<g>${wig('rotate', '130 2 8;175 2 8;130 2 8', 0.6)}${armShape(c, 2, 4.5)}</g>`
  const playing = `<g>${K('rotate', dur, keys(-22, -46))}${armShape(c, 13.5, 3)}</g>`
  const player = at(sx, top, `<g>${hop}${waving}${who}${playing}${piano}</g>`, SCALE)
  // The notes: out of the piano's lid, over and down onto the bar's edge.
  const colors = ['#ff7eb6', '#6cc4ff', '#ffd166']
  const nx = sx + 30 * SCALE
  const ny = top + 2 * SCALE
  const dx = c.x - nx
  const dy = c.trackY - 4 - ny
  const note = (col: string) => `<g transform="scale(1.5)">${px(0, 3, 3, 2, col) + px(2, 0, 1, 4, col) + px(3, 0, 2, 1, col) + px(4, 1, 1, 1, col)}</g>`
  const notes = beats.map((b, i) => fly(nx, ny, note(colors[i]!), ['0 0', `${r1(dx * 0.35)} -9`, `${r1(dx * 0.75)} -6`, `${r1(dx)} ${r1(dy)}`], dur, b + 0.2, b)).join('')
  const landed = (u: number) => beats.some(b => u >= b + 0.2 && u < b + 0.3)
  return squeeze(player + notes + bump(c, dur, landed))
}

// 7. Tiny piano: he plays a little grand beside the end, and each note arcs over and lands on it, nudging the bar on.
const PIANO: Pusher = {
  name: 'silly-piano',
  caption: 'playing the bar along on a tiny piano',
  draw: c => fromBehindOrFront(c, 63, 9, pianoScene),
}

/** The snail facing right, 12 by 9 prop pixels, ground at y = 0, with a little flag raised while flag(u). */
const snail = (dur: number, flag: (u: number) => boolean, color: string) => {
  const foot = blob([[1, 10], [0, 11], [1, 10]], TAN, INK, 0, -3)
  const shell = blob(disc(3), color, INK, 4, -8) + px(3, -7, 1, 1, '#ffc27a') + px(3, -5, 3, 1, '#a85a24') + px(5, -6, 1, 2, '#a85a24') + px(4, -6, 1, 1, '#a85a24')
  const head =
    `<g>${wig('translate', '0 0;1 0;0 0', 0.7)}` +
    px(9, -7, 1, 4, TAN) + px(11, -7, 1, 4, TAN) + px(9, -9, 2, 2, '#ffffff') + px(11, -9, 2, 2, '#ffffff') + px(9, -9, 1, 1, INK) + px(11, -9, 1, 1, INK) + px(9, -8, 4, 1, INK) +
    '</g>'
  const pennant = shown(dur, flag, px(4, -13, 1, 5, INK) + `<g>${wig('translate', '0 0;1 0;0 0', 0.4)}${px(5, -13, 3, 2, '#e5534b')}</g>`)
  return foot + shell + head + pennant
}

function snailScene(c: PusherCtx): string {
  // The story is timed in beats, 4.4 of them played over the 4 second loop.
  const beats = 4.4
  const dur = 4
  const e = c.x
  const t = (u: number) => u * beats
  const hero0 = e - 30
  const walkX = (u: number) => lerp(hero0, e - 24, seg(t(u), 0, 1.6)) - lerp(0, 6, seg(t(u), 3.3, 4.2))
  // The snail crawls to the end, plants its flag, fades out, and is back at the start (unseen) to fade in again.
  const snailX = (u: number) => (t(u) < 4 ? lerp(e - 52, e + 1, seg(t(u), 0, 3)) : e - 52)
  const show = (u: number) => 1 - seg(t(u), 3.6, 3.9) + seg(t(u), 4.1, 4.4)
  const walking = (u: number) => t(u) < 1.6 || (t(u) > 3.3 && t(u) < 4.2)
  const huff = (u: number) => -11 * ease(seg(t(u), 1.55, 1.8)) - 4 * Math.sin(Math.PI * seg(t(u), 1.55, 1.9)) + 11 * ease(seg(t(u), 3.2, 3.5))
  const sulk = (u: number) => t(u) > 1.2 && t(u) < 3.7
  const stompX = e - 24
  const anger = px(11, -2, 2, 1, '#ff4d4d') + px(11, -2, 1, 3, '#ff4d4d') + px(15, -2, 1, 3, '#ff4d4d') + px(14, -2, 2, 1, '#ff4d4d') + px(11, 2, 2, 1, '#ff4d4d') + px(14, 2, 2, 1, '#ff4d4d')
  const who =
    actor(c, 'neutral', dur, [{ face: 'scowl', on: sulk }], true) +
    feetFor(c, dur, walking) +
    shown(dur, u => t(u) > 1.85 && t(u) < 3.2 && Math.floor(t(u) * 3) % 2 === 0, anger)
  const move = T('translate', dur, u => [un(walkX(u) - hero0), 0])
  const steam = (x: number, from: number, until: number, dx: number) =>
    fly(x, feetTop(c) + 8, px(-1, -1, 3, 3, SMOKE) + px(1, -2, 2, 2, SMOKE), ['0 0', `${dx} -4`, `${dx * 2} -9`], dur, until / beats, from / beats)
  const trailX = e - 61
  const trail = `<rect x="${r1(trailX)}" y="${c.trackY + 3}" width="0" height="2" fill="#ffffff66">${A('width', dur, u => [snailX(u) - trailX])}</rect>`
  const crawler =
    `<g transform="translate(${r1(e - 52 - 9)} ${c.trackY + 3})"><g>${T('translate', dur, u => [snailX(u) - (e - 52), 0])}` +
    `<g transform="scale(${SCALE})">${snail(dur, u => t(u) > 3 && t(u) < 3.7, pick(c, ['#f08a3c', '#d96ba0', '#5fb36f']))}</g></g></g>`
  return squeeze(
    stub(c, dur, 4, u => 4 * seg(t(u), 2.4, 3) * (1 - seg(t(u), 3.9, 4.2))) +
      fading(dur, show, trail) +
      hero(c, hero0 - 12, move, pivot(8, 15, T('rotate', dur, u => [huff(u)]), who)) +
      steam(stompX - 9, 1.9, 2.6, -3) + steam(stompX + 9, 2.3, 3, 3) + steam(stompX - 7, 2.7, 3.2, -2) +
      fading(dur, show, crawler),
  )
}

// 8. Snail: a snail glides past him to the end and plants a flag on it; he rears up, steaming, then stomps back.
const SNAIL: Pusher = {
  name: 'silly-snail',
  caption: 'being overtaken by a snail, and not happy about it',
  draw: c => fromBehindOrFront(c, 63, 14, snailScene),
}

const CRAB_BODY: Row[] = [[3, 7], [2, 8], [2, 8], [3, 7]]

// 9. Crab: it has him by the toe, swinging from his foot, while he hops about on the other (x-eyes and a "!" each landing).
const CRAB: Pusher = {
  name: 'silly-crab',
  caption: 'hopping about with a crab on his toe',
  draw: c => {
    const dur = 2.4
    const cx = clamp(c.x - 2, 22, c.width - 34)
    const top = feetTop(c)
    const tau = 2 * Math.PI
    const phase = (u: number) => (u * 3) % 1
    const hop = (u: number) => arc(phase(u), 7)
    const sway = (u: number) => 6 * Math.sin(tau * u)
    const tilt = (u: number) => 5 * Math.sin(tau * 3 * u + 1)
    const red = pick(c, ['#e5534b', '#f08a24', '#d1453b'])
    const crab =
      px(-1, -1, 3, 2, red) + px(-1, -1, 1, 1, c.ink) + px(1, 1, 2, 1, red) +
      blob(CRAB_BODY, red, c.ink, 0, 1) + px(4, 2, 3, 1, '#ff9a90') + px(3, 5, 1, 1, c.ink) + px(5, 5, 1, 1, c.ink) + px(7, 5, 1, 1, c.ink) +
      px(4, -1, 1, 2, red) + px(6, -1, 1, 2, red) + px(4, -2, 1, 1, '#ffffff') + px(6, -2, 1, 1, '#ffffff') +
      `<g>${wig('rotate', '-14 9 1;10 9 1;-14 9 1', 0.4)}${px(9, -1, 2, 2, red)}${px(10, -1, 1, 1, c.ink)}${px(8, 1, 2, 1, red)}${px(10, -3, 2, 2, GOLD)}${px(10, -3, 1, 1, '#fff3b0')}</g>`
    const feet = hasFeet(c)
    const dangle = `<g transform="translate(0 -2.5)">${feet ? FEET[1] : ''}<g>${wig('rotate', '-24 12 14;24 12 14;-24 12 14', 0.5)}<g transform="translate(12 14) scale(1.3)">${crab}</g></g></g>`
    const ouch = (u: number) => phase(u) < 0.2 || phase(u) > 0.92
    const who = actor(c, 'scowl', dur, [{ face: 'xeyes', on: ouch }], true) + (feet ? FEET[0] : '')
    const bang = shown(dur, ouch, px(12, -6, 2, 5, red) + px(12, 0, 2, 2, red))
    const motion = T('translate', dur, u => [un(sway(u)), -un(hop(u))]) + T('rotate', dur, u => [tilt(u), 8, 15])
    const dust = [0, 1, 2].map(i => puff(cx + sway(i / 3), c.trackY - 2, dur, i / 3, i / 3 + 0.12)).join('')
    return squeeze(dust + at(cx - 12, top, `<g>${motion}${who}${dangle}${bang}</g>`, SCALE))
  },
}

const CANOPY: Row[] = [[4, 11], [2, 13], [1, 14], [0, 15], [0, 15], [0, 15]]

function parachuteScene(c: PusherCtx): string {
  const dur = 3.6
  const hx = c.x - 1
  const xs = hx - 22
  const top = feetTop(c)
  const base = top - 5
  const landing = 0.6
  const fall = (u: number) => seg(u, 0.04, landing)
  const sway = (u: number) => 10 * (1 - fall(u)) * Math.sin(2 * Math.PI * 2.5 * fall(u))
  const drift = T('translate', dur, u => [(xs - hx) * (1 - ease(fall(u))), -4 * (1 - fall(u)) + 0.6 * Math.sin(2 * Math.PI * 3 * fall(u)) * (1 - fall(u))])
  const swing = T('rotate', dur, u => [sway(u), hx, base])
  // How far the flopped canopy slides back behind him (prop pixels).
  const room = 10
  const [gold, cream] = pick<[string, string]>(c, [[GOLD, '#fff1c1'], ['#e5534b', '#fdf5e6'], ['#4a90c2', '#fdf5e6']])
  const dome = blob(CANOPY, gold, c.ink) + bands(CANOPY, [[4, 7], [12, 15]], cream) + px(0, 5, 1, 1, c.ink) + px(15, 5, 1, 1, c.ink)
  const strings = shown(dur, u => u < landing, wire(hx - 11, base, hx - 9, top + 8, '#e8edf2', 1) + wire(hx + 11, base, hx + 9, top + 8, '#e8edf2', 1) + wire(hx - 4, base, hx, top, '#e8edf2', 1) + wire(hx + 4, base, hx, top, '#e8edf2', 1))
  // After he lands the canopy sags, then flops down behind him and lies flat.
  const flop = K('translate', dur, [[0, [0, 0]], [landing, [0, 0]], [0.72, [-room * 0.4, 6]], [0.82, [-room, 17.5]], [1, [-room, 17.5]]]) + K('scale', dur, [[0, [1, 1]], [landing, [1, 1]], [0.72, [1.05, 0.75]], [0.82, [1.2, 0.25]], [1, [1.2, 0.25]]])
  const canopy = at(hx - 12, base - 6 * SCALE, `<g>${flop}${dome}</g>`, SCALE)
  const squash = K('translate', dur, [[0, [0, 0]], [landing - 0.01, [0, 0]], [landing + 0.02, [8 - 8 * 1.16, 15 - 15 * 0.8]], [landing + 0.07, [0, 0]], [0.78, [0, 0]], [0.82, [0, -2]], [0.86, [0, 0]], [1, [0, 0]]]) + K('scale', dur, [[0, [1, 1]], [landing - 0.01, [1, 1]], [landing + 0.02, [1.16, 0.8]], [landing + 0.07, [1, 1]], [1, [1, 1]]])
  const who = actor(c, 'smile', dur, [{ face: 'neutral', on: u => u > landing - 0.04 && u < landing + 0.12 }])
  const person = hero(c, hx - 12, squash, who)
  const scene = fading(dur, u => (u < 0.04 ? u / 0.04 : u > 0.94 ? (1 - u) / 0.06 : 1), `<g>${drift}<g>${swing}${strings}${canopy}${person}</g></g>`)
  return squeeze(puff(hx - 4, c.trackY - 2, dur, landing, landing + 0.12) + puff(hx + 6, c.trackY - 2, dur, landing, landing + 0.12) + bump(c, dur, u => u >= landing && u < landing + 0.1) + scene)
}

// 10. Parachute: he drifts down swinging under a striped canopy, lands on the end (it jolts on) and the canopy flops behind him.
const PARACHUTE: Pusher = {
  name: 'silly-parachute',
  caption: 'parachuting down onto the end',
  draw: c => fromBehindOrFront(c, 37, 12, parachuteScene),
}

export const SILLY2_GAGS: Pusher[] = [POGO, STILTS, KITE, DUCK, SKATES, TRAMPOLINE, PIANO, SNAIL, CRAB, PARACHUTE]
