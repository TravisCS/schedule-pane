// The "barrow" gags for the ETA bar: ten gold-rush capers with a wheelbarrow and its friends
// (a rival, a cat, a lawnmower, a shopping cart, a vacuum, a hair dryer, a shovel).
// Props are pixel art at the sprite's own scale (one prop pixel = one sprite pixel, drawn at
// SCALE). Runs of same-coloured rects are merged into paths, so each gag stays well under 8 KB.
// Every loop is SMIL, seamless and forever; nothing varies but by ctx.seed.
import type { Pusher, PusherCtx } from './pusher-kit'
import { SCALE, at, px } from './pusher-kit'
import type { Expression } from './sprites'
import { INK } from './sprites'

type Row = [number, number]
type Rect = [number, number, number, number]
type Sprite = (face?: Expression) => string

const k3 = (n: number) => Math.round(n * 1000) / 1000
const r1 = (n: number) => Math.round(n * 10) / 10
const join = (ns: number[]) => ns.map(k3).join(';')
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))

// --- Animation: SMIL only, every loop forever and seamless, begin never negative. -------------

const kt = (keyTimes: string) => ` keyTimes="${keyTimes}"`
const STEP = ' calcMode="discrete"'
const beginAt = (begin: number) => (begin > 0 ? ` begin="${begin}s"` : '')

/** An attribute animation that loops forever. */
const anim = (attr: string, values: string, dur: number, extra = '', begin = 0) =>
  `<animate attributeName="${attr}" values="${values}" dur="${dur}s"${beginAt(begin)} repeatCount="indefinite"${extra}/>`

/** A transform animation that loops forever, added to the element's own transform. */
const tf = (type: string, values: string[], dur: number, extra = '', begin = 0) =>
  `<animateTransform attributeName="transform" type="${type}" values="${values.join(';')}" dur="${dur}s"${beginAt(begin)} repeatCount="indefinite" additive="sum"${extra}/>`

/** A move keyed on `keys`: one "dx dy" per key. */
const move = (steps: string[], keys: string, dur: number) => tf('translate', steps, dur, kt(keys))

/** A turn keyed on `keys`: one angle per key, about (ox, oy). */
const turn = (angles: number[], ox: number, oy: number, keys: string, dur: number) => tf('rotate', angles.map(a => `${k3(a)} ${ox} ${oy}`), dur, kt(keys))

/** Content that is hidden except where `values` (stepped) says 1. */
const shown = (values: string, keyTimes: string, dur: number, inner: string) =>
  `<g opacity="0">${anim('opacity', values, dur, kt(keyTimes) + STEP)}${inner}</g>`

/**
 * A particle at (x, y): it flies through `path` (offsets "dx dy") between `from` and `until`
 * (fractions of the loop), fading, then slips home unseen so the loop is seamless.
 */
function fly(x: number, y: number, inner: string, path: string[], dur: number, until = 0.7, from = 0, begin = 0): string {
  const n = path.length - 1
  const tk = path.map((_, i) => from + (i / n) * (until - from))
  const late = from > 0
  const fade = from + (until - from) * 0.75
  return (
    `<g transform="translate(${r1(x)} ${r1(y)})"><g opacity="0">` +
    anim('opacity', late ? '0;0;1;1;0;0' : '0;1;1;0;0', dur, kt(join(late ? [0, from, from + 0.02, fade, until, 1] : [0, 0.02, fade, until, 1])), begin) +
    tf('translate', late ? [path[0]!, ...path, path[0]!] : [...path, path[0]!], dur, kt(join(late ? [0, ...tk, 1] : [...tk, 1])), begin) +
    inner +
    '</g></g>'
  )
}

// --- Pixels -----------------------------------------------------------------------------------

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

/** Many rects of one colour as a single path. */
const pix = (fill: string, rects: Rect[]) => `<path d="${rects.map(([x, y, w, h]) => `M${x} ${y}h${w}v${h}h${-w}z`).join('')}" fill="${fill}"/>`

/** A colour moved toward white (255) or black (0) by t. */
function mix(hex: string, toward: number, t: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex)
  if (!m) return hex
  const n = parseInt(m[1]!, 16)
  const ch = (s: number) => Math.round(((n >> s) & 255) * (1 - t) + toward * t)
  return '#' + [16, 8, 0].map(s => ch(s).toString(16).padStart(2, '0')).join('')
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
  const inner = rows.map(([a, b], i): Row | null => {
    const up = rows[i - 1]
    const dn = rows[i + 1]
    if (!up || !dn) return null
    const l = Math.max(a + 1, up[0], dn[0])
    const r = Math.min(b - 1, up[1], dn[1])
    return r >= l ? [l, r] : null
  })
  return runs(rows, ink) + runs(inner, fill)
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

// --- Colours ----------------------------------------------------------------------------------

const WOOD = '#a0693a'
const GOLD = '#f5c542'
const GOLD_HI = '#ffe58a'
const GOLD_LO = '#c48f1e'
const DUST = '#b8a07a'
const METAL = '#a3acb5'
const STEEL = '#9aa5b1'
const SMOKE = '#c9ced6'
const GRASS = '#4fbf5a'
const GRASS_LIGHT = '#8fe38a'
const DROP = px(0, 0, 2, 3, '#4f9fe0') + px(0, 0, 1, 1, '#a8d8ff')
const BODIES = ['#4a90c2', '#c8553d', '#6aa84f']

// --- The sprite -------------------------------------------------------------------------------

const FEET = [px(4, 13, 3, 2, INK), px(9, 13, 3, 2, INK)] as const
const RECTS = /<rect [^>]*\/>/g

/** The body colour of a sprite (its costume's on a holiday): the first rect is the body. */
const bodyOf = (sprite: Sprite) => /fill="([^"]+)"/.exec(sprite('neutral'))?.[1] ?? '#ff7eb6'

/** The same sprite in another body colour. */
const recolor = (sprite: Sprite, to: string): Sprite => {
  const from = bodyOf(sprite)
  return face => sprite(face).split(`fill="${from}"`).join(`fill="${to}"`)
}

/** He leans about the foot on the side he leans toward, so neither foot sinks into the track. */
const pivotOf = (lean: number): [number, number] => (lean < 0 ? [4, 15] : [12, 15])

/** A lean, keyed, in degrees. */
const leanT = (leans: number[], keys: string, dur: number) => tf('rotate', leans.map(a => `${k3(a)} ${pivotOf(a).join(' ')}`), dur, kt(keys))

/** The sprite's top when its feet (rows 13 and 14) stand on the track. */
const feetTop = (c: PusherCtx) => c.trackY - 15 * SCALE

/** Where a point of the sprite (in its 16x16 pixels) lands in px, his left edge at sx, leaning `lean`. */
function spritePt(c: PusherCtx, sx: number, lean: number, ux: number, uy: number): [number, number] {
  const [ox, oy] = pivotOf(lean)
  const a = (lean * Math.PI) / 180
  const dx = ux - ox
  const dy = uy - oy
  return [sx + (ox + dx * Math.cos(a) - dy * Math.sin(a)) * SCALE, feetTop(c) + (oy + dx * Math.sin(a) + dy * Math.cos(a)) * SCALE]
}

/** Feet that run: each pushes back on the ground, lifts and swings forward, half a step apart. */
function runningFeet(dur: number): string {
  const foot = (x: number, steps: string) =>
    `<path d="M${x} 13h3v2h-3z" fill="${INK}">${tf('translate', steps.split(','), dur, kt('0;0.25;0.5;0.75;1') + STEP)}</path>`
  return foot(4, '1 0,-1 0,-2 -1,0 -1,1 0') + foot(9, '-2 -1,0 -1,1 0,-1 0,-2 -1')
}

type Swap = { face: Expression; values: string; keyTimes: string }

/**
 * The sprite in its own pixels: `face`, other faces shown over it when their stepped `values`
 * say so (only the pixels that differ: the old face painted over in body colour, the new one
 * drawn), and, with legDur > 0, feet that run; `bare` drops the feet (the caller draws its own).
 * A floating costume keeps no feet.
 */
function actor(sprite: Sprite, face: Expression, legDur: number, dur: number, swaps: Swap[] = [], bare = false): string {
  const base = sprite(face)
  const feet = base.includes(FEET[0]) && base.includes(FEET[1])
  const run = (legDur > 0 || bare) && feet
  const was = base.match(RECTS) ?? []
  const skin = bodyOf(sprite)
  const over = swaps.map(w => {
    const now = sprite(w.face).match(RECTS) ?? []
    const cover = was.filter(r => !now.includes(r)).map(r => r.replace(/fill="[^"]*"/, `fill="${skin}"`))
    return shown(w.values, w.keyTimes, dur, cover.join('') + now.filter(r => !was.includes(r)).join(''))
  })
  return (run ? base.replace(FEET[0], '').replace(FEET[1], '') : base) + over.join('') + (run && legDur > 0 ? runningFeet(legDur) : '')
}

/** The sprite's group: left edge at x, feet `lift` prop pixels above the track, `motion` in his own pixels. */
const hero = (c: PusherCtx, x: number, motion: string, inner: string, lift = 0) => at(x, feetTop(c) - lift * SCALE, `<g>${motion}${inner}</g>`, SCALE)

/** The scene drawn mirrored about the bar's edge: for when it is too near the start for a rig to fit behind the edge. */
const fromFront = (c: PusherCtx, scene: (c: PusherCtx) => string) =>
  `<g transform="translate(${c.width} 0) scale(-1 1)">${scene({ ...c, x: c.width - c.x })}</g>`

/** A yellow "!" in an ink box, its top-left at (x, y) in prop pixels. */
const bang = (ink: string, x: number, y: number) => px(x, y, 3, 7, ink) + px(x + 1, y + 1, 1, 4, '#ffd84a') + px(x + 1, y + 6, 1, 1, '#ffd84a')

/** Two dust puffs kicked back from a heel at (x, y), every `dur` seconds. */
const heelDust = (x: number, y: number, dur: number, color = DUST, begin = 0) =>
  fly(x, y, px(-1, -1, 3, 3, color) + px(1, -3, 2, 2, color), ['0 0', '-3 -2', '-6 -4'], dur, 0.6, 0, begin)

// --- The barrow -------------------------------------------------------------------------------

/** Inside a prop group (origin at the wheel's foot): the sprite holding the barrow's grips. */
const GRIP_X = -20.5
const HAND_X = GRIP_X - 14
const heroIn = (motion: string, inner: string, dx = HAND_X) => `<g transform="translate(${dx} -15)"><g>${motion}${inner}</g></g>`

// In prop pixels, with the ground at y = 0 and the axle at (0.5, -4.5).
const TYRE: Row[] = [[-2, 2], [-3, 3], [-4, 4], [-4, 4], [-4, 4], [-4, 4], [-4, 4], [-3, 3], [-2, 2]]
const TRAY: Row[] = [[-15, 4], [-14, 3], [-13, 2], [-12, 1], [-11, 0], [-10, -1], [-9, -2]]
const HEAP: Row[] = [[-9, -4], [-12, -1], [-14, 2], [-15, 4]]

/** The wheel, its spokes turning (a plus, then a cross) every `flick` seconds. */
function wheelArt(ink: string, flick = 0.4): string {
  const hub = '#bdbdbd'
  const tyre = '#6d6d6d'
  const plus = px(-2, -5, 5, 1, tyre) + px(0, -7, 1, 5, tyre)
  const cross = [[-2, -7], [-1, -6], [1, -6], [2, -7], [-2, -3], [-1, -4], [1, -4], [2, -3]].map(([x, y]) => px(x!, y!, 1, 1, tyre)).join('')
  return (
    blob(TYRE, tyre, ink, 0, -9) +
    px(-1, -7, 3, 1, hub) + px(-2, -6, 5, 3, hub) + px(-1, -3, 3, 1, hub) +
    plus +
    (flick > 0 ? shown('0;1;0', '0;0.5;1', flick, cross) : '') +
    px(0, -5, 1, 1, ink)
  )
}

/** A heap of gold nuggets in the tray. */
const goldHeap = (ink: string) =>
  blob(HEAP, GOLD, ink, 0, -19) + px(-8, -18, 3, 1, GOLD_HI) + px(-2, -17, 2, 1, GOLD_HI) + px(-11, -17, 1, 1, GOLD_HI) + px(-6, -17, 1, 1, GOLD_LO) + px(0, -18, 1, 1, GOLD_LO) + px(-4, -19, 1, 1, GOLD_HI)

/** The barrow's two handles, as one stroke from the tray to the grips. */
const handle = `<path d="M-11 -10.5L-20.5 -5.5" stroke="${WOOD}" stroke-width="1.4"/>`

/** The barrow without its wheel: handles, leg, what it carries, and the tray. */
function frameArt(steel: string, ink: string, cargo: string): string {
  return (
    handle +
    px(-9, -9, 1, 3, ink) + px(-10, -6, 2, 1, ink) +
    cargo +
    blob(TRAY, steel, ink, 0, -16) + px(-13, -15, 15, 1, mix(steel, 255, 0.3)) +
    px(-2, -9, 1, 2, ink) + px(-1, -7, 1, 2, ink)
  )
}

const steelOf = (c: PusherCtx) => BODIES[c.seed % 3]!

// --- The gags ---------------------------------------------------------------------------------

// 1. A wheelbarrow race against a rival in another colour, won by a nose at the finish line (the bar's edge).
const RIVALS = ['#6cc4ff', '#ffa94d', '#8ce99a', '#c3a6ff']

const RACE: Pusher = {
  name: 'barrow-race',
  caption: 'racing a rival to the line, wheelbarrows and all',
  draw: c => {
    const dur = 3.2
    const keys = '0;0.2;0.45;0.65;0.8;0.9;1'
    const fx = Math.max(c.x + 4, 48)
    const mine = bodyOf(c.sprite)
    const rival = recolor(c.sprite, RIVALS.filter(k => k !== mine)[c.seed % 3]!)
    // One lane: the barrow and its runner, who surges and falls back by `leads` px from the line.
    const lane = (ground: number, sprite: Sprite, steel: string, leads: number[], motion: string, swaps: Swap[], lively = false) => {
      const barrow = wheelArt(c.ink, 0.3) + frameArt(steel, c.ink, goldHeap(c.ink))
      const bumpy = lively ? `<g>${move(['0 0', '0 -0.5', '0 0'], '0;0.5;1', 0.3)}${barrow}</g>` : barrow
      const rig = `<g>${move(leads.map(d => `${d} 0`), keys, dur)}${lively ? heelDust(-30, -1, 0.3) : ''}${bumpy}${heroIn(motion, actor(sprite, 'scowl', 0.3, dur, swaps))}</g>`
      return at(fx - 5, ground, rig, 1)
    }
    // He is behind until the last strides, then noses ahead at the line; the rival is stunned.
    const back = lane(c.trackY - 20, rival, mix(steelOf(c), 255, 0.2), [-2, -1, 0, -1, -2, -3, -2], leanT([7, 8, 9, 8, 6, 4, 7], keys, dur), [])
    const front = lane(c.trackY, c.sprite, steelOf(c), [-4, -5, -6, -4, 0, 0, -4], leanT([4, 6, 5, 9, 11, 7, 4], keys, dur), [{ face: 'smile', values: '0;1;0;0', keyTimes: '0;0.8;0.93;1' }], true)
    const lane2 = `<path d="M${Math.max(1, fx - 56)} ${c.trackY - 20}H${fx + 8}" stroke="#8b6b43" stroke-dasharray="3 4"/>`
    // The finish line stands at the edge: a checked strip across both lanes, and a flash as he noses it.
    const strip = (dash: number, col: string) => `<path d="M${fx + 2 + dash} 8v36" stroke="${col}" stroke-width="2" stroke-dasharray="2 2"${dash ? ' stroke-dashoffset="2"' : ''}/>`
    const finish = px(fx + 1, 8, 4, 36, '#6b7280') + strip(0, '#e8e8e8') + strip(2, '#e8e8e8')
    const cx = fx + 3
    const cy = c.trackY - 26
    const flash = shown('0;1;0;1;0;0', '0;0.79;0.82;0.84;0.88;1', dur, px(cx - 1, cy - 5, 2, 11, '#fff6c8') + px(cx - 5, cy - 1, 11, 2, '#fff6c8') + pix('#fff6c8', [[cx - 3, cy - 3, 1, 1], [cx + 3, cy - 3, 1, 1], [cx - 3, cy + 3, 1, 1], [cx + 3, cy + 3, 1, 1]]))
    return squeeze(lane2 + back + front + finish + flash)
  },
}

// 2. He tiptoes a barrow with a cat asleep on the gold; it opens one eye, he freezes in a sweat, then creeps on.
const FUR = '#f0a04b'
const FUR_LO = '#c47a2a'
const FUR_HI = '#ffd9a0'
const ZED = '#7db8f5'
const HEAD: Row[] = [[-6, 1], [-6, 1], [-6, 1], [-6, 1], [-5, 0]]
const LOAF: Row[] = [[-10, -5], [-12, -3], [-13, -3], [-13, -3]]

/** A thin leg on tiptoe, from the body's raised hem down to a pointed toe. */
const toeLeg = (x: number, steps: string[], keys: string, dur: number) =>
  `<path d="M${x} 11h1v3h-1zM${x} 14h2v1h-2z" fill="${INK}">${move(steps, keys, dur)}</path>`

const CAT: Pusher = {
  name: 'barrow-cat',
  caption: 'tiptoeing a wheelbarrow past a sleeping cat',
  draw: c => {
    const dur = 4.8
    const wx = Math.max(c.x - 3, 54)
    // Four creeping steps, a freeze while the cat looks, relief, then a rest.
    const keys: number[] = [0, 0.02]
    const body = ['0 0', '0 -2']
    const legA = ['0 0', '-2 0']
    const legB = ['0 0', '2 0']
    for (let i = 0; i < 4; i++) {
      const t = 0.02 + i * 0.1
      const swing = i % 2 === 0
      keys.push(t + 0.04, t + 0.08, t + 0.1)
      body.push('0 -3', '0 -2', '0 -2')
      legA.push(swing ? '0 -2' : '0 0', swing ? '2 0' : '-2 0', swing ? '2 0' : '-2 0')
      legB.push(swing ? '0 0' : '0 -2', swing ? '-2 0' : '2 0', swing ? '-2 0' : '2 0')
    }
    // Trembling while frozen, then down off his toes.
    for (let t = 0.44; t < 0.61; t += 0.04) {
      keys.push(t)
      body.push(Math.round(t * 25) % 2 ? '0.5 -2.3' : '-0.5 -2')
      legA.push('-2 0')
      legB.push('2 0')
    }
    keys.push(0.62, 0.64, 1)
    body.push('0 -2', '0 0', '0 0')
    legA.push('-2 0', '0 0', '0 0')
    legB.push('2 0', '0 0', '0 0')
    const tk = join(keys)
    const who =
      `<g>${move(body, tk, dur)}${actor(c.sprite, 'neutral', 0, dur, [{ face: 'smile', values: '0;1;0;0', keyTimes: '0;0.64;0.95;1' }], true)}</g>` +
      shown('1;0;1;1', '0;0.02;0.64;1', dur, FEET[0] + FEET[1]) +
      shown('0;1;0;0', '0;0.02;0.64;1', dur, toeLeg(5, legA, tk, dur) + toeLeg(10, legB, tk, dur))

    const awake = '0;0.44;0.6;1'
    const eyes = px(-5, -21, 2, 1, c.ink) + px(-1, -21, 2, 1, c.ink)
    const cat =
      `<g>${move(['0 0', '0 -0.5', '0 0'], '0;0.5;1', 1.4)}` +
      // The tail twitches while the cat is awake.
      `<g>${turn([0, 0, 16, -10, 16, -10, 0, 0], -12, -20, '0;0.44;0.47;0.5;0.53;0.56;0.6;1', dur)}${px(-15, -21, 3, 1, FUR_LO) + px(-16, -22, 1, 2, FUR_LO) + px(-16, -23, 1, 1, c.ink)}</g>` +
      blob(LOAF, FUR, c.ink, 0, -22) + px(-11, -20, 1, 2, FUR_LO) + px(-8, -20, 1, 2, FUR_LO) + px(-6, -19, 2, 1, FUR_LO) +
      px(-6, -25, 2, 2, c.ink) + px(0, -25, 2, 2, c.ink) + px(-5, -24, 1, 1, '#ff9aa8') + px(0, -24, 1, 1, '#ff9aa8') +
      blob(HEAD, FUR, c.ink, 0, -23) + px(-4, -22, 4, 1, FUR_HI) + eyes + px(-3, -20, 2, 1, '#ff9aa8') +
      shown('0;1;0;0', awake, dur, px(-5, -22, 2, 2, '#d9ff4a') + px(-4, -22, 1, 2, c.ink)) +
      '</g>'
    const zed = (from: number) => fly(2, -23, pix(ZED, [[0, 0, 3, 1], [1, 1, 1, 1], [0, 2, 3, 1]]), ['0 0', '2 -2', '1 -4'], dur, from + 0.22, from)
    const mark = shown('0;1;0;0', awake, dur, bang(c.ink, -28, -27))
    const sweat = fly(-22, -11, DROP, ['0 0', '2 -4', '3 2'], dur, 0.62, 0.46)
    const rig = `<g>${wheelArt(c.ink)}${frameArt(steelOf(c), c.ink, goldHeap(c.ink))}${cat}${zed(0.06)}${zed(0.68)}${heroIn('', who)}${mark}${sweat}</g>`
    return squeeze(at(wx, c.trackY, rig, SCALE))
  },
}

// 3. The wheel pops off and rolls away; he hops after it on the handles, it bonks a rock and rolls back on.
const ROCK: Row[] = [[1, 3], [0, 4], [0, 4], [0, 4], [0, 4]]

const RUNAWAY: Pusher = {
  name: 'barrow-runaway',
  caption: 'chasing his runaway wheelbarrow wheel',
  draw: c => {
    const dur = 4.4
    const wx = Math.max(c.x - 3, 54)
    // How far the chase may run: shorter near the end of the bar.
    const R = clamp((c.x1 + 14 - wx) / 46, 0.5, 0.9)
    // Per key: time, barrow x and y, frame turn about the grips, wheel x and y from its axle, lean.
    const rows: [number, number, number, number, number, number, number][] = [
      [0, 0, 0, 0, 0, 0, 4],
      [0.08, 0, 0, 0, 0, 0, 4],
      [0.12, 0, 0, 6, 1, -8, 2],
      [0.17, 0, 0, 12, 3, 0, 10],
      [0.24, 1.5, -4, 3, 5.5, -2.5, 4],
      [0.29, 3, 0, 12, 7, 0, 12],
      [0.35, 4.5, -4, 3, 9.5, -2, 4],
      [0.4, 6, 0, 12, 11, 0, 12],
      [0.46, 7.5, -4, 3, 13, -1.5, 4],
      [0.5, 9, 0, 12, 13, 0, 12],
      [0.53, 9, 0, 12, 12, -4, 12],
      [0.6, 9, 0, 12, 8, -1, 10],
      [0.68, 9, 0, 12, 4, 0, 8],
      [0.74, 9, 0, 12, 1, -2, 6],
      [0.77, 9, 0, 6, 0, 0, 6],
      [0.8, 9, 0, -4, 0, -1.5, 0],
      [0.83, 9, 0, 0, 0, 0, 2],
      [0.86, 7.5, -4, 0, 0, 0, 4],
      [0.885, 6, 0, 0, 0, 0, 2],
      [0.915, 4.5, -4, 0, 0, 0, 4],
      [0.94, 3, 0, 0, 0, 0, 2],
      [0.965, 1.5, -4, 0, 0, 0, 4],
      [1, 0, 0, 0, 0, 0, 4],
    ]
    const tk = join(rows.map(r => r[0]))
    const rig = rows.map(r => `${k3(r[1] * R)} ${r[2]}`)
    const rot = rows.map(r => r[3])
    const roll = rows.map(r => `${k3(r[4] * R)} ${r[5]}`)
    const lean = rows.map(r => r[6])
    const steel = steelOf(c)
    // The rock at the end of the wheel's run, and the sparks when it hits.
    const rockX = Math.round(25 * R)
    const rock = blob(ROCK, '#8d8f99', c.ink, rockX, -5) + px(rockX + 1, -4, 2, 1, '#b4b6c0') + px(rockX + 3, -2, 1, 1, GOLD) + px(rockX + 1, -1, 1, 1, GOLD)
    const star = (x: number, y: number) => pix(GOLD_HI, [[x, y - 2, 1, 5], [x - 2, y, 5, 1], [x - 1, y - 1, 1, 1], [x + 1, y - 1, 1, 1], [x - 1, y + 1, 1, 1], [x + 1, y + 1, 1, 1]])
    const bonk = shown('0;1;0;0', '0;0.5;0.57;1', dur, star(rockX - 1, -6))
    const pop = shown('0;1;0;0', '0;0.1;0.18;1', dur, star(1, -5)) + shown('0;1;0;0', '0;0.8;0.86;1', dur, star(R * 9 + 1, -5))
    // Nuggets tumble out of the tipped tray.
    const nugget = () => px(0, 0, 2, 2, c.ink) + px(0, 0, 1, 1, GOLD)
    const spill = fly(2, -17, nugget(), ['0 0', '4 -6', `${R * 9 + 6} 12`], dur, 0.36, 0.15) + fly(-3, -17, nugget(), ['0 0', '3 -7', `${R * 9 + 2} 12`], dur, 0.4, 0.17)
    const who = actor(c.sprite, 'scowl', 0.3, dur, [
      { face: 'neutral', values: '0;1;0;0', keyTimes: '0;0.1;0.5;1' },
      { face: 'smile', values: '0;1;0;0', keyTimes: '0;0.8;0.98;1' },
    ])
    const mark = shown('0;1;0;0', '0;0.1;0.3;1', dur, bang(c.ink, -28, -25))
    const frame = `<g>${turn(rot, GRIP_X, -5.5, tk, dur)}${frameArt(steel, c.ink, goldHeap(c.ink))}</g>`
    const wheel = `<g>${move(roll, tk, dur)}${wheelArt(c.ink, 0.3)}</g>`
    const all = `<g>${move(rig, tk, dur)}${frame}${wheel}${heroIn(tf('rotate', lean.map(a => `${a} 12 15`), dur, kt(tk)), who)}${mark}${spill}${pop}</g>`
    return squeeze(at(wx, c.trackY, rock + bonk + all, SCALE))
  },
}

// 4. He leaps onto the handles, the tray flips a block of bar over onto the end, and a new block drops in.
const CATAPULT: Pusher = {
  name: 'barrow-catapult',
  caption: 'stomping a wheelbarrow catapult to launch more bar',
  draw: c => {
    const dur = 3.6
    const wx = Math.max(c.x - 24, 57)
    const landU = Math.max((c.x - wx) / SCALE + 1, 12)
    const hi = mix(c.fill, 255, 0.35)
    // He: time, x and y (prop px) and squash.
    const hop: [number, number, number, number][] = [
      [0, -36.5, 0, 1], [0.06, -36.5, 0, 1], [0.1, -36.5, 0, 0.8], [0.13, -36.5, 0, 0.8], [0.155, -32.5, -13, 1.1], [0.205, -28.5, -5.5, 1],
      [0.225, -28.5, 0, 0.85], [0.26, -28.5, 0, 0.85], [0.3, -28.5, 0, 1], [0.34, -28.5, 0, 1], [0.375, -32.5, -9, 1], [0.42, -36.5, 0, 0.9],
      [0.44, -36.5, 0, 1], [0.48, -36.5, -3.5, 1], [0.51, -36.5, 0, 1], [0.55, -36.5, -3.5, 1], [0.58, -36.5, 0, 1], [1, -36.5, 0, 1],
    ]
    const hk = join(hop.map(h => h[0]))
    const motion =
      move(hop.map(h => `${k3(h[1] + 36.5)} ${k3(h[2] + 15 * (1 - h[3]))}`), hk, dur) + tf('scale', hop.map(h => `1 ${h[3]}`), dur, kt(hk))
    const who = actor(c.sprite, 'neutral', 0, dur, [
      { face: 'scowl', values: '0;1;0;0', keyTimes: '0;0.1;0.3;1' },
      { face: 'smile', values: '0;1;0;0', keyTimes: '0;0.44;0.8;1' },
    ])
    // The barrow turns about its axle: handles down on the slam, up again when he hops off.
    const rk = '0;0.205;0.225;0.34;0.4;0.42;0.46;0.5;1'
    const tilt = turn([0, 0, -16, -16, 0, 4, -2, 0, 0], 0.5, -4.5, rk, dur)
    const block = (fill: string) => px(-3, -3, 6, 6, c.ink) + px(-2, -2, 4, 4, fill) + px(-2, -2, 2, 1, hi)
    const loaded = shown('1;0;1;1', '0;0.225;0.62;1', dur, `<g>${move(['0 0', '0 0', '0 0', '0 -5', '0 0', '0 -1.5', '0 0', '0 0'],'0;0.225;0.6;0.62;0.66;0.68;0.7;1', dur)}<g transform="translate(-2 -21)">${block(c.fill)}</g></g>`)
    const frame = `<g>${tilt}${frameArt(steelOf(c), c.ink, goldHeap(c.ink))}${loaded}</g>`
    // Where the block leaves the tipped tray, its arc, and the bump where it lands.
    const sx = -6.2
    const sy = -18.7
    const dx = landU - sx
    const dy = -3 - sy
    const peak = -9
    const arc = [0, 0.25, 0.5, 0.75, 1].map(t => `${r1(dx * t)} ${r1(4 * (1 - t) * t * peak + t * t * dy)}`)
    const flight = fly(sx, sy, block(c.fill), arc, dur, 0.44, 0.225)
    const pile = shown('0;1;0;0', '0;0.43;0.62;1', dur, px(landU - 4, -5, 8, 5, c.ink) + px(landU - 3, -4, 6, 4, c.fill) + px(landU - 3, -4, 3, 1, hi))
    // The slam kicks up dust at the handles.
    const dust = fly(-21, -1, px(-1, -1, 2, 2, DUST) + px(1, -2, 2, 2, DUST), ['0 0', '-5 -2', '-9 -1'], dur, 0.35, 0.225) + fly(-16, -1, px(0, -1, 2, 2, DUST), ['0 0', '4 -2', '7 -1'], dur, 0.35, 0.23)
    const rig = `<g>${wheelArt(c.ink, 0)}${frame}${heroIn(motion, who, -36.5)}${dust}${flight}${pile}</g>`
    return squeeze(at(wx, c.trackY, rig, SCALE))
  },
}

// 5. He hauls the handles down into a wheelie, the wheel spinning in the air, wobbles harder and harder, then drops it.
/** How far his hands move when he leans back `deg` about his heels (sprite pixels). */
function handShift(deg: number): [number, number] {
  const a = (deg * Math.PI) / 180
  return [4 + 10 * Math.cos(a) + 5.5 * Math.sin(a) - 14, 15 + 10 * Math.sin(a) - 5.5 * Math.cos(a) - 9.5]
}

const WHEELIE: Pusher = {
  name: 'barrow-wheelie',
  caption: 'popping a wheelbarrow wheelie',
  draw: c => {
    const dur = 3.6
    const wx = Math.max(c.x - 3, 54)
    const keys = '0;0.1;0.2;0.3;0.4;0.5;0.58;0.66;0.72;0.78;0.84;0.88;0.92;0.96;1'
    const rear = [0, 0, -24, -20, -26, -19, -25, -21, -27, -17, -24, 4, -2, 0, 0]
    const lean = [0, 0, -10, -8, -12, -7, -11, -9, -14, -6, -11, 5, 0, 0, 0]
    const shifts = lean.map(a => handShift(a))
    const tip = rear.map((a, i) => `${k3(shifts[i]![0])} ${k3(shifts[i]![1])}`)
    // The barrow turns about his hands, which go where they must as he leans back.
    const lift = `<g>${move(tip, keys, dur)}<g>${turn(rear, GRIP_X, -5.5, keys, dur)}${wheelArt(c.ink, 0.2)}${frameArt(steelOf(c), c.ink, goldHeap(c.ink))}</g></g>`
    const who = actor(c.sprite, 'scowl', 0.4, dur, [
      { face: 'neutral', values: '0;1;0;0', keyTimes: '0;0.7;0.82;1' },
      { face: 'smile', values: '0;1;0;0', keyTimes: '0;0.9;0.99;1' },
    ])
    const sweat = fly(-24, -11, DROP, ['0 0', '-3 -5', '-5 1'], dur, 0.8, 0.5) + fly(-22, -10, DROP, ['0 0', '-4 -4', '-6 2'], dur, 0.9, 0.72)
    const rig = `<g>${heelDust(-30, -1, 0.4)}${lift}${heroIn(leanT(lean, keys, dur), who)}${sweat}</g>`
    return squeeze(at(wx, c.trackY, rig, SCALE))
  },
}

// 6. A push mower: he mows long grass off the bar's end, a light stripe out and a dark one back (turned round near the start).
const MOWER: Pusher = {
  name: 'barrow-mower',
  caption: 'mowing a neat stripe into the bar',
  draw: c => (c.x < 69 ? fromFront(c, mowerScene) : mowerScene(c)),
}

function mowerScene(c: PusherCtx): string {
  const dur = 4
  const keys = '0;0.05;0.425;0.5;0.85;0.95;1'
  const wd = Math.max(12, Math.min(24, c.x - 57))
  const paint = ['#e5533d', '#4a90c2', '#f08c2a'][c.seed % 3]!
  const fs = c.x - wd
  const wx = c.x - 28.5 - wd
  const hand = spritePt(c, 0, 8, 14, 5.5)
  const sx = wx - 8 - hand[0]

  const tyre = '#7d838c'
  const wheel = (cx: number, r: number, cy: number) =>
    blob(disc(r), tyre, c.ink, cx, cy) + `<g>${tf('rotate', [`0 ${cx} ${cy + r}`, `360 ${cx} ${cy + r}`], 0.4)}${px(cx - 1, cy + r - 2, 2, 1, '#e3e6ea')}</g>`
  const art =
    `<path d="M1 -8L-6 -10" stroke="#8b95a3" stroke-width="1.6"/>` + px(-8, -13, 2, 5, c.ink) + px(-7, -12, 1, 3, GOLD) +
    blob([[1, 17], [0, 18], [0, 18], [0, 18], [1, 17]], paint, c.ink, 0, -9) + px(2, -8, 15, 1, mix(paint, 255, 0.45)) + px(1, -6, 17, 1, mix(paint, 0, 0.3)) +
    blob([[4, 10], [3, 11], [3, 11], [3, 11]], GOLD, c.ink, 0, -13) + px(5, -12, 5, 1, mix(GOLD, 255, 0.5)) + px(13, -12, 2, 3, STEEL) + px(13, -12, 2, 1, c.ink) +
    wheel(4, 4, -8) + wheel(15, 3, -6)
  const mower = at(wx, c.trackY, `<g>${tf('translate', ['0 0', '0 -0.5', '0 0'], 0.14)}${art}</g>`, SCALE)

  const who = actor(c.sprite, 'scowl', 0.45, dur, [
    { face: 'smile', values: '0;0;1;0', keyTimes: '0;0.85;0.95;1' },
  ])
  const motion = leanT([10, 10, 10, 6, 6, 6, 10], keys, dur)
  const puff = fly(wx + 21, c.trackY - 21, px(0, 0, 3, 3, SMOKE) + px(2, -2, 2, 2, SMOKE), ['0 0', '1 -5', '3 -9', '4 -12'], 0.7, 0.9)
  const bit = (dx: number) => `<g transform="translate(${dx * 2} 0)">${px(0, 0, 2, 2, GRASS_LIGHT)}</g>`
  const spray = shown('0;1;0;0', '0;0.05;0.425;1', dur, fly(wx + 27, c.trackY - 12, bit(0) + bit(2), ['0 0', '1 -9', '2 -11', '3 -3'], 0.5, 0.9))
  const slide = tf('translate', ['0 0', '0 0', `${wd} 0`, `${wd} 0`, '0 0', '0 0', '0 0'], dur, kt(keys))
  const moving = `<g>${slide}${mower}${hero(c, sx, motion, who)}${puff}${spray}</g>`

  const n = Math.round(wd / 8)
  let grass = ''
  for (let i = 0; i < n; i++) {
    const gone = 0.05 + (0.375 * (i + 0.6)) / n
    const tuft = px(0, -3, 1, 3, GRASS) + px(1, -5, 1, 5, GRASS_LIGHT) + px(2, -2, 1, 2, GRASS) + px(3, -4, 1, 4, GRASS_LIGHT) + px(4, -3, 1, 3, GRASS) + px(5, -5, 1, 5, GRASS_LIGHT) + px(6, -3, 1, 3, GRASS) + px(7, -4, 1, 4, GRASS_LIGHT)
    grass += at(fs + (i * wd) / n + 0.5, c.trackY, `<g>${anim('opacity', '1;0;1;1', dur, kt(join([0, gone, 0.96 + (0.03 * i) / n, 1])) + STEP)}${tuft}</g>`, SCALE)
  }
  const fade = anim('opacity', '1;1;0;0', dur, kt('0;0.92;0.97;1'))
  const stripe =
    `<rect x="${r1(fs)}" y="${c.trackY}" width="0" height="3" fill="${mix(c.fill, 255, 0.45)}">${anim('width', `0;0;${wd};${wd};0`, dur, kt('0;0.05;0.425;0.97;1'))}${fade}</rect>` +
    `<rect x="${r1(c.x)}" y="${c.trackY + 3}" width="0" height="3" fill="${mix(c.fill, 0, 0.4)}">${anim('width', `0;0;${wd};${wd};0`, dur, kt('0;0.5;0.85;0.97;1'))}${anim('x', `${r1(c.x)};${r1(c.x)};${r1(fs)};${r1(fs)};${r1(c.x)}`, dur, kt('0;0.5;0.85;0.97;1'))}${fade}</rect>`
  return squeeze(stripe + grass + moving)
}

// 7. A shopping cart: he coasts on its back step with his arms out; hops, a wobbly front wheel, a bump (turned round near the start).
const CART: Pusher = {
  name: 'barrow-cart',
  caption: 'riding a shopping cart, coasting',
  draw: c => (c.x < 66 ? fromFront(c, cartScene) : cartScene(c)),
}

function cartScene(c: PusherCtx): string {
  const dur = 3.2
  const wx = c.x + 0.5
  const step = ['#e5533d', '#4a90c2', '#6aa84f'][c.seed % 3]!
  const body = bodyOf(c.sprite)
  const sx = wx - 57
  const tyre = '#7d838c'
  const wheel = (cx: number, extra = '') =>
    `<g>${extra}${blob(disc(2), tyre, c.ink, cx, -4)}${shown('1;0;1', '0;0.5;1', 0.2, px(cx - 1, -2, 2, 1, '#e3e6ea'))}${shown('0;1;0', '0;0.5;1', 0.2, px(cx - 1, -4, 2, 1, '#e3e6ea'))}</g>`
  const wobble = shown('0;1;0;0', '0;0.56;0.78;1', dur, '<g>' + tf('translate', ['0 0', '1.2 0', '-1.2 0', '0 0'], 0.1) + '</g>')
  const hop = '0;0.15;0.2;0.25;0.33;0.38;0.43;0.92;0.95;1'
  const lag = '0;0.18;0.23;0.28;0.36;0.41;0.46;0.92;0.95;1'
  const up = (h: number) => ['0 0', '0 0', `0 -${h}`, '0 0', '0 0', `0 -${h}`, '0 0', '0 0', '0 0', '0 0']
  const goods =
    blob([[0, 4], [0, 4], [0, 4], [0, 4], [0, 4]], c.fill, c.ink, -9, -18) + px(-8, -17, 3, 1, mix(c.fill, 255, 0.4)) +
    blob([[0, 3], [0, 5], [0, 6], [0, 6]], GOLD, c.ink, -17, -17) + px(-16, -16, 3, 1, mix(GOLD, 255, 0.5)) +
    line(-14, -14, -10, -19, '#e0a95a') + line(-13, -14, -9, -19, '#b97b3a')
  let mesh = ''
  for (let x = -15; x < -1; x += 3) mesh += px(x, -12, 1, 4, c.ink)
  const art =
    `<g>${tf('translate', up(3), dur, kt(lag))}${goods}</g>` +
    blob([[-18, 0], [-18, 0], [-17, 0], [-17, -1], [-16, -1], [-16, -2], [-15, -2]], mix(STEEL, 255, 0.35), c.ink, 0, -13) + mesh + px(-17, -10, 15, 1, c.ink) +
    px(-22, -13, 5, 2, c.ink) + px(-21, -12, 4, 1, STEEL) + px(-16, -6, 1, 2, c.ink) + px(-3, -6, 1, 2, c.ink) + px(-16, -5, 14, 1, STEEL) +
    px(-36, -3, 19, 1, step) + px(-36, -2, 19, 1, c.ink) + px(-37, -3, 1, 2, c.ink) +
    wheel(-14) + wheel(-2, wobble)
  const cart = at(wx, c.trackY, `<g>${art}</g>`, SCALE)

  const bob = tf('rotate', ['-8 12 15', '-14 12 15', '-8 12 15'], dur, kt('0;0.5;1'))
  const arms =
    px(14, 5, 5, 1, body) + px(19, 4, 1, 3, c.ink) +
    `<g>${tf('translate', ['0 0', '0 -2', '0 0'], 0.8)}${px(-3, 6, 4, 1, body)}</g>`
  const who = actor(c.sprite, 'smile', 0, dur, [{ face: 'scowl', values: '0;1;0;0', keyTimes: '0;0.56;0.78;1' }]) + arms
  const lines = [20, 12, 4].map((h, i) => fly(sx + 3, c.trackY - h - 3, px(0, 0, 6, 1, '#cfd8e6'), ['0 0', '-5 0', '-9 0'], 0.5, 0.9, 0, i * 0.17)).join('')
  const rig =
    `<g>${tf('translate', up(2).map((v, i) => (i === 8 ? '-2.5 0' : v)), dur, kt(hop))}${lines}${cart}${hero(c, sx, bob, who, 3)}</g>`
  return squeeze(rig)
}

// 8. A vacuum ahead of the bar stretches its end out, sucks him in, whirls him round its clear bin and spits him out dizzy.
const NOZZLE: Row[] = [[0, 13], [0, 14], [0, 14], [0, 14], [0, 14], [0, 14], [1, 14]]

const VACUUM: Pusher = {
  name: 'barrow-vacuum',
  caption: 'being vacuumed up with the bar',
  draw: c => {
    const dur = 4
    // The vacuum stands 20 px past the edge, and never past the drawing's end.
    const base = clamp(c.x, 22, c.x1 - 2)
    const sx = base - 20
    const ox = base + 20
    const hi = mix(c.fill, 255, 0.3)
    const body = ['#7a5fc0', '#2fa59a', '#e8863a'][c.seed % 3]!
    // The vacuum, nozzle at its left foot: a head, a column, a clear bin of swirling dust, a handle.
    const bin = '#cdeefa'
    const lite = mix(body, 255, 0.35)
    const vac =
      blob(NOZZLE, body, c.ink, 0, -7) + px(1, -5, 13, 1, lite) + px(0, -3, 3, 3, c.ink) + px(0, -2, 3, 1, '#6d6d6d') + px(1, -6, 2, 1, '#ffe066') + px(10, -2, 3, 1, METAL) +
      px(9, -27, 6, 20, c.ink) + px(10, -26, 4, 19, body) + px(10, -26, 1, 19, lite) +
      px(9, -29, 8, 2, c.ink) + px(10, -28, 6, 1, WOOD) +
      blob([[2, 11], [1, 12], [1, 12], [1, 12], [1, 12], [1, 12], [1, 12], [1, 12], [2, 11]], bin, c.ink, 4, -23) +
      `<g>${tf('rotate', ['0 10.5 -16', '360 10.5 -16'], 0.6)}${px(7, -19, 1, 1, DUST) + px(14, -14, 1, 1, '#9aa4b0') + px(8, -13, 1, 1, GOLD) + px(14, -20, 1, 1, GOLD)}</g>`
    const rattle = move(['0 0', '0 0', '0.5 0', '-0.5 0', '0 0'], '0;0.78;0.8;0.82;1', 0.14)
    const rig = `<g>${rattle}${vac}</g>`
    // The bar's end stretched toward the nozzle: pulled out, held, then snapped back.
    const L = Math.round(ox - c.x + 1)
    const tk = '0;0.05;0.2;0.3;0.4;0.5;0.56;0.62;0.7;0.78;1'
    const tipW = [0.02, 0.85, 1, 1, 0.9, 1, 0.5, 0.05, 0.2, 0.02, 0.02]
    const tip = `<g transform="translate(${r1(c.x)} ${c.trackY})"><g>${tf('scale', tipW.map(w => `${w} 1`), dur, kt(tk))}${[0.55, 0.85, 1, 1, 0.85, 0.55].map((f, i) => px(0, i, Math.max(1, Math.round(L * f)), 1, c.fill)).join('')}</g></g>`
    // Dust and gold flecks streaming into the nozzle.
    const speck = (fill: string, y: number, from: number) => fly(c.x + 8, c.trackY - y, px(0, 0, 2, 2, fill), ['0 0', `${r1((ox - c.x) * 0.5)} ${-y * 0.2}`, `${r1(ox - c.x - 6)} ${r1(-y * 0.5)}`], dur, from + 0.16, from)
    const flow = speck(DUST, 6, 0.05) + speck(GOLD, 3, 0.15) + speck(hi, 8, 0.25) + speck(GOLD, 5, 0.34)
    // He: time, centre (sprite pixels, from his own top-left), turn and size. Dragged, lifted, whirled in, spat out.
    const ride: [number, number, number, number, number][] = [
      [0, 8, 8, 0, 1], [0.04, 8, 8, 0, 1], [0.14, 8.5, 8, 4, 1], [0.24, 11, 8, 12, 1], [0.34, 15, 7, 22, 1], [0.42, 19, 5.5, 40, 0.9],
      [0.5, 24, 9, 140, 0.6], [0.55, 28, 13.5, 250, 0.35], [0.6, 31, 8, 360, 0.3], [0.64, 36.5, -1, 520, 0.3], [0.7, 35.5, 0, 700, 0.3], [0.74, 37.5, -1.5, 880, 0.3],
      [0.78, 36.5, -1, 1000, 0.3], [0.84, 24, -8, 1200, 0.7], [0.9, 12, 2, 1320, 0.95], [0.94, 8, 8, 1440, 1], [1, 8, 8, 1440, 1],
    ]
    const rk = join(ride.map(r => r[0]))
    const place = ride.map(([, cx, cy, a, z]) => {
      const t = (a * Math.PI) / 180
      return `${k3(cx - z * 8 * (Math.cos(t) - Math.sin(t)))} ${k3(cy - z * 8 * (Math.sin(t) + Math.cos(t)))}`
    })
    const motion = move(place, rk, dur) + tf('rotate', ride.map(r => String(r[3])), dur, kt(rk)) + tf('scale', ride.map(r => String(r[4])), dur, kt(rk))
    const who = actor(c.sprite, 'scowl', 0.25, dur, [
      { face: 'neutral', values: '0;1;0;0', keyTimes: '0;0.14;0.62;1' },
      { face: 'xeyes', values: '0;1;0;0', keyTimes: '0;0.92;0.995;1' },
    ])
    const pop = shown('0;1;0;0', '0;0.78;0.85;1', dur, pix('#fff6c8', [[ox + 17, c.trackY - 44, 2, 9], [ox + 13, c.trackY - 40, 10, 2]]))
    return squeeze(tip + at(ox, c.trackY, rig, SCALE) + flow + hero(c, sx, '', `<g>${motion}${who}</g>`) + pop)
  },
}

// 9. A hair dryer stood on its end blasts his hat up and away; it hangs there, he scoots under it, and it drops back on.
const DRYER: Pusher = {
  name: 'barrow-dryer',
  caption: 'having his hat blown off and back on',
  draw: c => dryerScene(c),
}

// Per key: time, how far he scoots, the hat's x and y, its turn, and his lean.
const GALE: [number, number, number, number, number, number][] = [
  [0, 0, 0, 0, 0, 0], [0.13, 0, 0, 0, 0, 0], [0.15, 0, 0.5, -1, 6, 14], [0.17, 0, 0, 0, -4, 14], [0.19, 0, 0.5, -1.5, 8, 14], [0.21, 0, -1, -2, -12, 14],
  [0.3, 0, -5, -6, -200, 14], [0.42, 0, -8, -9, -380, 4], [0.5, 0, -8, -8.5, -395, 0], [0.55, 0, -8, -9, -380, 0], [0.6, -3, -8, -7, -366, 0],
  [0.65, -7, -8, -3, -352, 0], [0.69, -8, -8, 0, -346, 0], [0.71, -8, -8, -2, -350, 0], [0.73, -8, -8, 0, -346, 0], [0.8, -8, -8, 0, -362, 0],
  [0.86, -8, -8, 0, -360, 0], [0.88, -8, -8, 0, -360, 0], [0.97, 0, 0, 0, -360, 0], [1, 0, 0, 0, -360, 0],
]

function dryerScene(c: PusherCtx): string {
  const dur = 3.6
  const shell = ['#35c4b0', '#8a6fd0', '#f08c2a'][c.seed % 3]!
  const felt = ['#a0693a', '#e5533d', '#4a90c2'][c.seed % 3]!
  const ex = c.x + Math.max(0, 36 - c.x)
  const sx = ex - 20
  const wx = ex + 12
  const tk = kt(join(GALE.map(g => g[0])))

  const hat =
    px(6, -1, 4, 1, c.ink) + px(5, 0, 1, 3, c.ink) + px(10, 0, 1, 3, c.ink) + px(1, 3, 1, 1, c.ink) + px(14, 3, 1, 1, c.ink) + px(2, 4, 12, 1, c.ink) +
    px(6, 0, 4, 2, felt) + px(2, 3, 12, 1, felt) + px(6, 2, 4, 1, GOLD) + px(3, 3, 5, 1, mix(felt, 255, 0.35))
  const hatMove =
    tf('translate', GALE.map(g => `${r1(g[2] - g[1])} ${g[3]}`), dur, tk) +
    tf('rotate', GALE.map(g => `${g[4]} 8 2`), dur, tk)
  const who =
    actor(c.sprite, 'scowl', 0.4, dur, [
      { face: 'neutral', values: '0;1;0;0', keyTimes: '0;0.42;0.55;1' },
      { face: 'smile', values: '0;0;1;0', keyTimes: '0;0.72;0.88;1' },
    ]) + `<g>${hatMove}${hat}</g>`
  const motion = tf('translate', GALE.map(g => `${g[1]} 0`), dur, tk) + leanT(GALE.map(g => g[5]), join(GALE.map(g => g[0])), dur)

  const hot = '#ff8f5a'
  const nozzle = mix(shell, 0, 0.25)
  const art =
    blob([[0, 10], [-1, 11], [-1, 11], [-1, 11], [-1, 11], [-1, 11], [0, 10]], shell, c.ink, 0, -17) + px(1, -16, 9, 1, mix(shell, 255, 0.45)) + px(1, -12, 9, 1, mix(shell, 0, 0.3)) +
    blob([[-3, 0], ...Array.from({ length: 7 }, (): Row => [-4, 0]), [-3, 0]], nozzle, c.ink, 0, -18) + px(-3, -16, 1, 5, mix(shell, 0, 0.6)) + px(-1, -16, 1, 5, mix(shell, 0, 0.6)) +
    shown('0;1;0;0', '0;0.14;0.43;1', dur, px(-4, -16, 1, 5, hot)) +
    blob(Array.from({ length: 11 }, (_, i): Row => [6 + (i >> 2), 10 + (i >> 2)]), shell, c.ink, 0, -11) + px(7, -8, 3, 1, GOLD) + px(8, -6, 3, 1, mix(shell, 0, 0.4)) +
    px(10, -2, 7, 1, '#7d838c') + px(16, -3, 1, 1, '#7d838c') + px(17, -4, 1, 1, '#7d838c')
  const dryer = at(wx, c.trackY, art, SCALE)
  const gust = (y: number, begin: number) => fly(wx - 5, c.trackY - y, px(0, 0, 7, 1, '#ffe3c4') + px(2, 1, 5, 1, hot), ['0 0', '-9 -2', '-18 1', '-28 -1'], 0.3, 0.9, 0, begin)
  const blast = shown('0;1;0;0', '0;0.14;0.43;1', dur, gust(18, 0) + gust(23, 0.1) + gust(28, 0.2))
  return squeeze(hero(c, sx, motion, who) + dryer + blast)
}

// 10. The bar's end curls into a big wave and he surfs it on a shovel, pumping and spinning the board.
const SURF: Pusher = {
  name: 'barrow-surf',
  caption: 'surfing the bar on a shovel',
  draw: c => surfScene(c),
}

const OUTER: [number, number][] = [[-22, 0], [-19, 3], [-16, 8], [-13, 13], [-10, 18], [-7, 22], [-4, 24.5], [-1, 25], [2, 24], [4, 22], [5.5, 19.5], [6.5, 16], [7.5, 12]]
const ROOF: [number, number][] = [[-12, 0], [-10.5, 3], [-9, 8], [-7, 13], [-4, 17], [-1, 19.5], [2, 19.5], [4, 18], [5.5, 15.5], [6.5, 13.5], [7.5, 12]]

function along(pts: [number, number][], u: number): number {
  for (let i = 1; i < pts.length; i++) {
    const [u1, h1] = pts[i]!
    const [u0, h0] = pts[i - 1]!
    if (u <= u1) return h0 + ((h1 - h0) * Math.max(0, u - u0)) / (u1 - u0)
  }
  return 0
}

function surfScene(c: PusherCtx): string {
  const dur = 3.2
  const xo = c.x + Math.max(0, 36 - c.x)
  const body = bodyOf(c.sprite)
  const foam = '#eaf6ff'
  const lit = mix(c.fill, 255, 0.35)

  const cells: Record<string, Rect[]> = { ink: [], foam: [], fill: [], lit: [] }
  const add = (k: string, u: number, k1: number, k2: number) => k2 >= k1 && cells[k]!.push([u, -k2, 1, k2 - k1 + 1])
  for (let u = -22; u < 8; u++) {
    const h = Math.round(along(OUTER, u + 0.5))
    const roof = u + 0.5 < -12 ? 0 : Math.round(along(ROOF, u + 0.5))
    if (h < 1) continue
    add('ink', u, h, h)
    add('foam', u, h - 1, h - 1)
    if (roof > 0) {
      add('ink', u, roof, roof)
      add('fill', u, roof + 1, h - 2)
    } else add('fill', u, 1, h - 2)
    if (u % 3 === 0) add('lit', u, Math.max(roof + 1, h - 5), h - 3)
  }
  const wave = pix(c.fill, cells.fill!) + pix(lit, cells.lit!) + pix(foam, cells.foam!) + pix(c.ink, cells.ink!)
  const waveG = at(xo, c.trackY, wave, SCALE)

  const N = 16
  const frames = Array.from({ length: N + 1 }, (_, i) => {
    const t = i / N
    return { t, x: xo - 3 * Math.cos(2 * Math.PI * t) * SCALE, tilt: -8 * Math.sin(2 * Math.PI * t) }
  })
  const tk = kt(join(frames.map(f => f.t)))
  const flipKeys = kt('0;0.2;0.245;0.29;0.335;0.38;1')
  const flip = tf('scale', ['1 1', '1 1', '0.05 1', '-1 1', '0.05 1', '1 1', '1 1'], dur, flipKeys)
  const hopT = tf('translate', ['0 0', '0 0', '0 -1.5', '0 -2', '0 -1.5', '0 0', '0 0'], dur, flipKeys)
  const board =
    `<g>${flip}` + px(-9, -2, 10, 1, WOOD) + px(-9, -1, 19, 1, c.ink) + px(1, -2, 8, 1, STEEL) + px(9, -3, 1, 2, c.ink) + px(-1, -2, 1, 1, c.ink) +
    px(-11, -6, 6, 1, c.ink) + px(-11, -5, 1, 5, c.ink) + px(-10, -5, 4, 1, WOOD) + px(-10, -4, 1, 3, WOOD) + '</g>'
  const arms =
    `<g>${tf('translate', ['0 0', '0 -1.5', '0 0'], 0.5)}${px(-3, 6, 4, 1, body)}</g>` +
    `<g>${tf('translate', ['0 -1.5', '0 0', '0 -1.5'], 0.5)}${px(13, 5, 4, 1, body)}</g>`
  // Scowling (the swap, shown from the first frame) until he pops the spin, then smiling.
  const who = actor(c.sprite, 'smile', 0, dur, [{ face: 'scowl', values: '1;0;0', keyTimes: '0;0.2;1' }]).replace('<g opacity="0">', '<g opacity="1">') + arms
  const rider = `<g transform="translate(-8 -17)"><g>${hopT}${tf('rotate', frames.map(f => `${r1(f.tilt * -0.7)} 8 15`), dur, tk)}${who}</g></g>`
  const drop = px(0, 0, 2, 2, c.fill) + px(0, 0, 1, 1, foam)
  const spray = fly(-10, -4, drop, ['0 0', '-4 -5', '-8 -1'], 0.4, 0.9) + fly(-9, -3, drop, ['0 0', '-3 -7', '-6 -2'], 0.4, 0.9, 0, 0.2)
  const surfer =
    `<g transform="translate(0 ${c.trackY - 1.5})">${tf('translate', frames.map(f => `${r1(f.x)} 0`), dur, tk)}${tf('rotate', frames.map(f => `${r1(f.tilt)}`), dur, tk)}` +
    `<g transform="scale(${SCALE})">${board}${rider}${spray}</g></g>`
  const tipx = xo + 7 * SCALE
  const drip = (begin: number) => fly(tipx, c.trackY - 11 * SCALE, drop, ['0 0', '0 4', '1 13', '1 21'], 0.9, 0.9, 0, begin)
  return squeeze(waveG + surfer + drip(0) + drip(0.45))
}

export const BARROW_GAGS: Pusher[] = [RACE, CAT, RUNAWAY, CATAPULT, WHEELIE, MOWER, CART, VACUUM, DRYER, SURF]
