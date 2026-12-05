// The "push" gags for the ETA bar: five ways the sprite shoves the bar's leading edge
// forward: a boulder, a wheelbarrow, a shovel, a sumo slap and a snowball.
// Props are pixel art at the sprite's own scale (one prop pixel = SCALE px). Runs of
// same-coloured pixel rects are merged into one path, so each gag stays near 6 KB.
import type { Pusher, PusherCtx } from './pusher-kit'
import { SCALE, at, px } from './pusher-kit'
import type { Expression } from './sprites'
import { INK } from './sprites'

type Row = [number, number]

const k3 = (n: number) => Math.round(n * 1000) / 1000
const r1 = (n: number) => Math.round(n * 10) / 10
const join = (ns: number[]) => ns.map(k3).join(';')

// --- Animation: SMIL only, every loop forever and seamless, begin never negative. -------------

const kt = (keyTimes: string) => ` keyTimes="${keyTimes}"`
const STEP = ' calcMode="discrete"'
const beginAt = (begin: number) => (begin > 0 ? ` begin="${begin}s"` : '')

/** An attribute animation that loops forever. */
const A = (attr: string, values: string, dur: number, extra = '', begin = 0) =>
  `<animate attributeName="${attr}" values="${values}" dur="${dur}s"${beginAt(begin)} repeatCount="indefinite"${extra}/>`

/** A transform animation that loops forever, added to the element's own transform. */
const T = (type: string, values: string[], dur: number, extra = '', begin = 0) =>
  `<animateTransform attributeName="transform" type="${type}" values="${values.join(';')}" dur="${dur}s"${beginAt(begin)} repeatCount="indefinite" additive="sum"${extra}/>`

/** A horizontal nudge keyframed in px, for content drawn at `scale`. */
const nudge = (dxs: number[], keyTimes: string, dur: number, scale = SCALE) =>
  T('translate', dxs.map(d => `${k3(d / scale)} 0`), dur, kt(keyTimes))

/** Content that is hidden except where `values` (stepped) says 1. */
const shown = (values: string, keyTimes: string, dur: number, inner: string) =>
  `<g opacity="0">${A('opacity', values, dur, kt(keyTimes) + STEP)}${inner}</g>`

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
    A('opacity', late ? '0;0;1;1;0;0' : '0;1;1;0;0', dur, kt(join(late ? [0, from, from + 0.02, fade, until, 1] : [0, 0.02, fade, until, 1])), begin) +
    T('translate', late ? [path[0]!, ...path, path[0]!] : [...path, path[0]!], dur, kt(join(late ? [0, ...tk, 1] : [...tk, 1])), begin) +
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

// --- The sprite -------------------------------------------------------------------------------

/** The sprite's top when its feet (rows 13 and 14) stand on the track. */
const feetTop = (c: PusherCtx) => c.trackY - 15 * SCALE

/** He leans about the foot on the side he leans toward, so neither foot sinks into the track. */
const pivotOf = (lean: number): [number, number] => (lean < 0 ? [4, 15] : [12, 15])

/** A lean, keyframed in degrees. */
const leanT = (leans: number[], keyTimes: string, dur: number) =>
  T('rotate', leans.map(a => `${a} ${pivotOf(a).join(' ')}`), dur, kt(keyTimes))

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
  const foot = (x: number, steps: string) =>
    `<path d="M${x} 13h3v2h-3z" fill="${INK}">${T('translate', steps.split(','), dur, kt('0;0.25;0.5;0.75;1') + STEP)}</path>`
  return foot(4, '1 0,-1 0,-2 -1,0 -1,1 0') + foot(9, '-2 -1,0 -1,1 0,-1 0,-2 -1')
}

/** The body colour of the sprite (its costume's on a holiday): the first rect is the body. */
const bodyColor = (c: PusherCtx) => /fill="([^"]+)"/.exec(c.sprite('neutral'))?.[1] ?? '#ff7eb6'

type Swap = { face: Expression; values: string; keyTimes: string }

/**
 * The sprite in its own pixels: `face`, other faces shown over it when their stepped `values`
 * say so (only the pixels that differ: the old face painted over in body colour, the new one
 * drawn), and, with legDur > 0, feet that run. A floating costume keeps no feet.
 */
function actor(c: PusherCtx, face: Expression, legDur: number, dur: number, swaps: Swap[] = []): string {
  const base = c.sprite(face)
  const run = legDur > 0 && base.includes(FEET[0]) && base.includes(FEET[1])
  const was: string[] = base.match(RECTS) ?? []
  const skin = bodyColor(c)
  const over = swaps.map(w => {
    const now: string[] = c.sprite(w.face).match(RECTS) ?? []
    const cover = was.filter(r => !now.includes(r)).map(r => r.replace(/fill="[^"]*"/, `fill="${skin}"`))
    return shown(w.values, w.keyTimes, dur, cover.join('') + now.filter(r => !was.includes(r)).join(''))
  })
  return (run ? base.replace(FEET[0], '').replace(FEET[1], '') : base) + over.join('') + (run ? runningFeet(legDur) : '')
}

/** The sprite's group: left edge at x, feet on the track, `motion` applied in his own pixels. */
const hero = (c: PusherCtx, x: number, motion: string, inner: string) => at(x, feetTop(c), `<g>${motion}${inner}</g>`, SCALE)

/**
 * The scene drawn mirrored about the bar's edge: for when it is too near the start for a rig
 * to fit behind the edge, he works from in front of it instead, back toward the end.
 */
const fromFront = (c: PusherCtx, scene: (c: PusherCtx) => string) =>
  `<g transform="translate(${c.width} 0) scale(-1 1)">${scene({ ...c, x: c.width - c.x })}</g>`

const DUST = '#b8a07a'
const DROP = px(0, 0, 2, 3, '#4f9fe0') + px(0, 0, 1, 1, '#a8d8ff')

/** Two dust puffs kicked back from his heel at (x, y), every `dur` seconds. */
const heelDust = (x: number, y: number, dur: number, color = DUST) =>
  fly(x, y, px(-1, -1, 3, 3, color) + px(1, -3, 2, 2, color), ['0 0', '-3 -2', '-6 -4'], dur, 0.6)

// ---------------------------------------------------------------------------------------------
// 1. A boulder at the head of the bar. He shoulders it, legs pumping, and it rocks forward with
//    every heave; then it rolls back and flattens him (x-eyes) and he digs in and shoves again.

const ROCK: Row[] = [[4, 9], [2, 11], [1, 12], [0, 13], [0, 13], [0, 13], [0, 13], [0, 13], [0, 13], [0, 13], [1, 12], [2, 11]]

const BOULDER: Pusher = {
  name: 'boulder',
  caption: 'shouldering a boulder along',
  draw: c => {
    const dur = 3
    const tint = ['#8d8478', '#7f8a90', '#97866f'][c.seed % 3]!
    const light = mix(tint, 255, 0.3)
    const dark = mix(tint, 0, 0.28)
    // His shoulder, leaning 20 degrees, touches the boulder's left side; its middle sits just past the edge.
    const shoulder = spritePt(c, 0, 20, 14, 8)[0]
    let bl = c.x - 7.5
    let sx = bl + 1 - shoulder
    if (sx < 5) {
      sx = 5
      bl = sx + shoulder - 1
    }
    const keys = '0;0.12;0.25;0.37;0.5;0.6;0.66;0.76;0.86;1'
    const rock =
      blob(ROCK, tint, c.ink) +
      px(3, 2, 3, 1, light) + px(2, 3, 1, 2, light) + px(4, 3, 1, 1, light) +
      px(8, 4, 1, 2, dark) + px(9, 6, 2, 1, dark) + px(4, 7, 2, 1, dark) + px(5, 8, 1, 1, dark) + px(9, 9, 3, 1, dark) + px(11, 7, 1, 2, dark)
    const roll =
      nudge([0, 2, 0, 2, 0, 2, -7, -7, 2.5, 0], keys, dur) +
      T('rotate', [0, 8, 0, 8, 0, 8, -16, -16, 10, 0].map(a => `${a} 7 6`), dur, kt(keys))
    const boulder = at(bl, c.trackY - 18, `<g>${roll}${rock}</g>`, SCALE)

    const motion = nudge([0, 2, 0, 2, 0, 2, -3, -3, 2.5, 0], keys, dur) + leanT([20, 25, 20, 25, 20, 25, -6, -6, 30, 20], keys, dur)
    const who = actor(c, 'scowl', 0.5, dur, [{ face: 'xeyes', values: '0;1;0;0', keyTimes: '0;0.65;0.82;1' }])

    const [hx, hy] = spritePt(c, sx, 20, 7, 3)
    const sweat =
      fly(hx, hy, DROP + `<g transform="translate(3 2)">${DROP}</g>`, ['0 0', '-4 -6', '-8 -6', '-11 -1'], 1, 0.75) +
      fly(hx + 2, hy + 1, DROP, ['0 0', '-3 -8', '-6 -9', '-9 -5'], 1, 0.75, 0, 0.5)
    const [fx, fy] = spritePt(c, sx, 20, 5, 14)
    return squeeze(heelDust(fx, fy, 0.5) + boulder + hero(c, sx, motion, who) + sweat)
  },
}

// ---------------------------------------------------------------------------------------------
// 2. A wheelbarrow heaped with bar. He runs it up to the edge, heaves the handles up (so hard
//    he leaves the ground) and lumps of bar tumble off the tipped tray onto the end; he grins.
//    Too near the start to fit behind the edge, he works from in front of it, tipping it back.

// In prop pixels, with the ground at y = 0 and the axle at (0.5, -4.5).
const TYRE: Row[] = [[-2, 2], [-3, 3], [-4, 4], [-4, 4], [-4, 4], [-4, 4], [-4, 4], [-3, 3], [-2, 2]]
const TRAY: Row[] = [[-15, 4], [-14, 3], [-13, 2], [-12, 1], [-11, 0], [-10, -1], [-9, -2]]
const HEAP: Row[] = [[-9, -4], [-12, -1], [-14, 2], [-15, 4]]
const GRIP: [number, number] = [-20.5, -4.5]
const LIP: [number, number] = [4.5, -17]

const WHEELBARROW: Pusher = {
  name: 'wheelbarrow',
  caption: 'tipping a wheelbarrow of bar onto the end',
  draw: c => barrowScene(c, false),
}

function barrowScene(c: PusherCtx, mirrored: boolean): string {
  const dur = 2
  const steel = ['#4a90c2', '#4caf6e', '#8a6fd0'][c.seed % 3]!
  const keys = '0;0.3;0.42;0.62;0.78;1'
  const tilts = [0, 0, 12, 12, 0, 0]
  const leans = [15, 20, 5, 5, 15, 15]
  const jolt = [0, 0, 1.5, 1.5, 0, 0]
  // A barrow point (prop pixels) tipped by a degrees about the axle, in px from the wheel's foot.
  const tip = ([ux, uy]: [number, number], a: number): [number, number] => {
    const t = (a * Math.PI) / 180
    const dx = ux - 0.5
    const dy = uy + 4.5
    return [(0.5 + dx * Math.cos(t) - dy * Math.sin(t)) * SCALE, (-4.5 + dx * Math.sin(t) + dy * Math.cos(t)) * SCALE]
  }
  // The lip, tipped, drops its lumps just ahead of itself, onto the end of the bar.
  const lip = tip(LIP, 12)
  let wx = c.x - lip[0] - 3
  const hand = spritePt(c, 0, leans[0]!, 14, 9.5)
  let sx = wx + tip(GRIP, 0)[0] - hand[0]
  if (sx < 2 && !mirrored) return fromFront(c, d => barrowScene(d, true))
  if (sx < 2) {
    wx += 2 - sx
    sx = 2
  }
  const hub = '#bdbdbd'
  const tyre = '#6d6d6d'
  const wheel =
    blob(TYRE, tyre, c.ink, 0, -9) +
    px(-1, -7, 3, 1, hub) + px(-2, -6, 5, 3, hub) + px(-1, -3, 3, 1, hub) +
    shown('1;0;1', '0;0.5;1', 0.4, px(-2, -5, 5, 1, tyre) + px(0, -7, 1, 5, tyre)) +
    shown('0;1;0', '0;0.5;1', 0.4, px(-2, -7, 1, 1, tyre) + px(-1, -6, 1, 1, tyre) + px(1, -6, 1, 1, tyre) + px(2, -7, 1, 1, tyre) + px(-2, -3, 1, 1, tyre) + px(-1, -4, 1, 1, tyre) + px(1, -4, 1, 1, tyre) + px(2, -3, 1, 1, tyre)) +
    px(0, -5, 1, 1, c.ink)
  const barrowArt =
    line(-11, -11, -21, -5, '#a0693a') +
    px(-9, -9, 1, 3, c.ink) + px(-10, -6, 2, 1, c.ink) +
    blob(HEAP, c.fill, c.ink, 0, -19) + px(-8, -18, 3, 1, mix(c.fill, 255, 0.35)) +
    blob(TRAY, steel, c.ink, 0, -16) + px(-13, -15, 15, 1, mix(steel, 255, 0.3)) +
    px(-2, -9, 1, 2, c.ink) + px(-1, -7, 1, 2, c.ink)
  const barrow = at(
    wx,
    c.trackY,
    `<g>${nudge(jolt, keys, dur)}${wheel}<g>${T('rotate', tilts.map(a => `${a} 0.5 -4.5`), dur, kt(keys))}${barrowArt}</g></g>`,
    SCALE,
  )

  // His hands ride the grips up: he hops with the heave.
  const follow = tilts.map((a, i) => {
    const g = tip(GRIP, a)
    const h = spritePt(c, sx, leans[i]!, 14, 9.5)
    return `${k3((wx + g[0] + jolt[i]! - h[0]) / SCALE)} ${k3((c.trackY + g[1] - h[1]) / SCALE)}`
  })
  const motion = T('translate', follow, dur, kt(keys)) + leanT(leans, keys, dur)
  const who = actor(c, 'scowl', 0.4, dur, [{ face: 'smile', values: '0;1;0;0', keyTimes: '0;0.6;0.85;1' }])

  const lx = wx + lip[0] + 1.5
  const ly = c.trackY + lip[1]
  const lump = (s: number) => px(-s, -s, 2 * s, 2 * s, c.ink) + px(1 - s, 1 - s, 2 * s - 2, 2 * s - 2, c.fill)
  const drop = (x: number, land: number) => {
    const dx = land - x
    const dy = c.trackY - 3 - ly
    return ['0 0', `${r1(dx * 0.4)} ${r1(dy * 0.15)}`, `${r1(dx * 0.8)} ${r1(dy * 0.6)}`, `${r1(dx)} ${r1(dy)}`]
  }
  const land = Math.max(c.x, lx + 2)
  const spill = fly(lx, ly, lump(3), drop(lx, land), dur, 0.64, 0.44) + fly(lx - 3, ly + 1, lump(2), drop(lx - 3, land - 3), dur, 0.7, 0.5)
  const pile = shown('0;1;0;0', '0;0.63;0.9;1', dur, px(land - 4, c.trackY - 2, 8, 2, c.fill) + px(land - 2, c.trackY - 3, 4, 1, c.fill))
  const [fx, fy] = spritePt(c, sx, 15, 5, 14)
  return squeeze(heelDust(fx, fy, 0.4) + barrow + hero(c, sx, motion, who) + pile + spill)
}

// ---------------------------------------------------------------------------------------------
// 3. Shovelling: he digs into a heap of bar behind him, swings the loaded shovel up over his
//    head and flings the lump forward; it lands on the end of the bar with a plop, and he grins.
//    Too near the start to fit behind the edge, he digs in front of it and flings it back.

const BLADE: Row[] = [[9, 11], [9, 12], [9, 12], [9, 12], [9, 11]]
const PILE: Row[] = [[4, 7], [2, 10], [1, 11], [0, 12]]

const SHOVEL: Pusher = {
  name: 'shovel',
  caption: 'shovelling more bar onto the end',
  draw: c => shovelScene(c, false),
}

function shovelScene(c: PusherCtx, mirrored: boolean): string {
  const dur = 2
  const keys = '0;0.1;0.2;0.3;0.45;0.55;0.62;0.78;1'
  const turns = [168, 177, 166, 210, 270, 300, 318, 300, 168]
  const leans = [-10, -14, -10, -6, 4, 12, 14, 6, -10]
  let sx = c.x - 44
  if (sx < 13 && !mirrored) return fromFront(c, d => shovelScene(d, true))
  if (sx < 13) sx = 13
  const hi = mix(c.fill, 255, 0.35)
  const wood = '#a0693a'
  const load = px(10, -3, 3, 3, c.ink) + px(10, -2, 2, 1, c.fill) + px(11, -3, 1, 1, c.fill)
  const shovel = px(-4, -1, 1, 3, wood) + px(-3, 0, 12, 1, wood) + blob(BLADE, '#a3acb5', c.ink, 0, -2) + shown('0;1;0;0', '0;0.18;0.55;1', dur, load)
  const tool = `<g transform="translate(12 9)"><g>${T('rotate', turns.map(String), dur, kt(keys))}${shovel}</g></g>`
  const who = actor(c, 'scowl', 0, dur, [{ face: 'smile', values: '0;1;0;0', keyTimes: '0;0.7;0.96;1' }])

  // The lump leaves the blade at the release (key 5), arcs high and lands on the end.
  const a = (turns[5]! * Math.PI) / 180
  const [rx, ry] = spritePt(c, sx, leans[5]!, 12 + 11 * Math.cos(a) + 1.5 * Math.sin(a), 9 + 11 * Math.sin(a) - 1.5 * Math.cos(a))
  const land = Math.max(c.x, rx + 8)
  const dx = land - rx
  const dy = c.trackY - 3 - ry
  const peak = Math.max(3, ry - 12) - ry
  const arc = [0, 0.25, 0.5, 0.75, 1].map(t => `${r1(dx * t)} ${r1(4 * (1 - t) * t * peak + t * t * dy)}`)
  const flight = fly(rx, ry, px(-2, -2, 5, 5, c.ink) + px(-1, -1, 3, 3, c.fill) + px(-1, -1, 1, 1, hi), arc, dur, 0.78, 0.55)
  const bit = px(0, 0, 2, 2, c.fill)
  const plop =
    shown('0;1;0;0', '0;0.77;0.96;1', dur, px(land - 4, c.trackY - 2, 8, 2, c.fill) + px(land - 2, c.trackY - 3, 4, 1, c.fill)) +
    fly(land, c.trackY - 4, bit + `<g transform="translate(-4 1)">${bit}</g>`, ['0 0', '3 -5', '6 -1'], dur, 0.92, 0.78)

  const pileX = sx - 10
  const pile = at(pileX, c.trackY - 4 * SCALE, blob(PILE, c.fill, c.ink) + px(4, 1, 2, 1, hi) + px(2, 2, 1, 1, hi), SCALE)
  const crumbs = fly(pileX + 9, c.trackY - 6, bit, ['0 0', '-2 -6', '-4 -2'], dur, 0.3, 0.1)
  return squeeze(pile + crumbs + hero(c, sx, leanT(leans, keys, dur), who + tool) + flight + plop)
}

// ---------------------------------------------------------------------------------------------
// 4. Sumo: the end of the bar stands up as a block. He stomps left, stomps right (dust flies),
//    crouches, then slap-slap-slap-slaps it forward; it pushes back while he stomps again.

const SUMO: Pusher = {
  name: 'sumo',
  caption: 'sumo-slapping it forward',
  draw: c => {
    const dur = 3.2
    let bx = c.x - 3
    let sx = bx - 25
    if (sx < 3) {
      sx = 3
      bx = sx + 25
    }
    const keys = '0;0.1;0.2;0.24;0.3;0.4;0.48;0.52;0.58;0.66;0.71;0.75;0.79;0.83;0.87;0.92;1'
    // Lift a leg (rotate about the other foot), hold, stomp; then crouch and slap.
    const turn = ['0 11 15', '14 11 15', '14 11 15', '0 11 15', '0 11 15', '-14 5 15', '-14 5 15', '0 5 15', '0 5 15', '-4 8 15', '6 8 15', '2 8 15', '6 8 15', '2 8 15', '6 8 15', '0 8 15', '0 11 15']
    // Squash and stretch about his feet: a stomp, a stomp, a crouch.
    const sq: [number, number][] = [[1, 1], [1, 1], [1, 1], [1.12, 0.84], [1, 1], [1, 1], [1, 1], [1.12, 0.84], [1, 1], [1.1, 0.86], [1, 1], [1, 1], [1, 1], [1, 1], [1, 1], [1, 1], [1, 1]]
    // He and the block go on with each slap, and the block pushes him back while he stomps.
    const pushKeys = '0;0.66;0.71;0.73;0.76;0.78;0.81;0.83;0.86;0.88;0.92;1'
    const shove = [4, 0, 0, 1.5, 1.5, 3, 3, 4.5, 4.5, 6, 6, 4]
    const motion =
      nudge(shove, pushKeys, dur) +
      T('rotate', turn, dur, kt(keys)) +
      T('translate', sq.map(([x, y]) => `${k3(8 - 8 * x)} ${k3(15 - 15 * y)}`), dur, kt(keys)) +
      T('scale', sq.map(([x, y]) => `${x} ${y}`), dur, kt(keys))
    const skin = bodyColor(c)
    const belt = ['#5a6fd0', '#3f9f8f', '#8a5fc0'][c.seed % 3]!
    const mawashi = px(3, 11, 10, 2, belt) + px(7, 11, 2, 3, belt) + px(7, 13, 2, 1, mix(belt, 0, 0.3))
    const slapKeys = '0;0.71;0.74;0.76;0.79;0.81;0.84;0.86;0.89;1'
    const palm = shown('0;1;0;1;0;1;0;1;0;0', slapKeys, dur, px(13, 6, 4, 4, c.ink) + px(13, 7, 3, 2, skin) + px(16, 5, 2, 6, c.ink) + px(16, 6, 1, 4, skin))
    const who = actor(c, 'neutral', 0, dur, [{ face: 'scowl', values: '0;1;0;0', keyTimes: '0;0.58;0.95;1' }])

    const y = c.trackY
    const block =
      `<g>${T('translate', shove.map(s => `${s} 0`), dur, kt(pushKeys))}` +
      px(bx, y - 14, 9, 14, c.ink) + px(bx + 1, y - 13, 7, 13, c.fill) + px(bx + 2, y - 12, 1, 10, mix(c.fill, 255, 0.3)) + px(bx + 6, y - 12, 1, 12, mix(c.fill, 0, 0.25)) +
      '</g>'
    const gold = '#e8b33a'
    const spark = (on: string, dx: number) =>
      shown(on, slapKeys, dur, px(bx + dx - 1, y - 18, 1, 3, gold) + px(bx + dx - 5, y - 11, 3, 1, gold) + px(bx + dx - 1, y - 5, 1, 3, gold))
    const sparks = spark('0;1;0;0;0;1;0;0;0;0', 2) + spark('0;0;0;1;0;0;0;1;0;0', 5)
    const [lx, fy] = spritePt(c, sx, 0, 5, 14)
    const rx = lx + 9
    const kick = (x: number, dir: number, from: number) =>
      fly(x, fy, px(-1, -1, 3, 3, DUST) + px(-dir * 4, -1, 2, 2, '#c9b28a'), ['0 0', `${dir * 4} -3`, `${dir * 7} -2`], dur, from + 0.12, from)
    return squeeze(block + kick(lx, -1, 0.24) + kick(rx, 1, 0.52) + hero(c, sx, motion, who + mawashi + palm) + sparks)
  },
}

// ---------------------------------------------------------------------------------------------
// 5. A snowball at the head of the bar. Each shove rolls it a quarter turn and it grows; at
//    full size a clump slides off the top onto his head, he shivers it off, and on he goes.

const SNOWBALL: Pusher = {
  name: 'snowball',
  caption: 'rolling a giant snowball along',
  draw: c => {
    const dur = 4
    const snow = '#e4ecf4'
    const shade = '#a9bdd1'
    const r = 7
    const keys = '0;0.1;0.2;0.3;0.4;0.5;0.6;0.7;0.78;0.84;1'
    const grow = [1, 1.07, 1.07, 1.14, 1.14, 1.21, 1.21, 1.28, 1.28, 1, 1]
    const shoulder = spritePt(c, 0, 18, 14, 8)[0]
    let cx = c.x + 3
    let sx = cx - r * SCALE + 1 - shoulder
    if (sx < 2) {
      sx = 2
      cx = sx + shoulder - 1 + r * SCALE
    }
    const ball =
      blob(disc(r), snow, c.ink, 0, -2 * r) +
      px(1, -6, 4, 4, shade) + px(3, -9, 3, 3, shade) + px(-4, -3, 6, 2, shade) + px(-4, -12, 3, 2, '#ffffff')
    // Packed-snow flecks in a pinwheel of fours, a quarter turn apart: a quarter turn per shove loops seamlessly.
    const flecks = [[3, -8], [0, -4], [-4, -7], [-1, -11]].map(([x, y]) => px(x!, y!, 1, 1, '#8fa6bd')).join('') +
      [[1, -6], [-2, -6], [-2, -9], [1, -9]].map(([x, y]) => px(x!, y!, 1, 1, '#bccbdb')).join('')
    const roll = T('rotate', ['0 0 -7', '22.5 0 -7', '22.5 0 -7', '45 0 -7', '45 0 -7', '67.5 0 -7', '67.5 0 -7', '90 0 -7', '90 0 -7', '0 0 -7'], dur, kt('0;0.1;0.2;0.3;0.4;0.5;0.6;0.7;0.9999;1'))
    const snowball = at(cx, c.trackY, `<g>${T('scale', grow.map(String), dur, kt(keys))}${ball}<g>${roll}${flecks}</g></g>`, SCALE)

    // He keeps his shoulder on it as it grows, heaving with every roll; then shivers off the snow.
    const motion =
      T('translate', grow.map(g => `${k3(-(g - 1) * r)} 0`), dur, kt(keys)) +
      leanT([18, 24, 18, 24, 18, 24, 18, 24, 18, 18, 18], keys, dur) +
      T('rotate', ['0 8 15', '0 8 15', '-8 8 15', '8 8 15', '-8 8 15', '8 8 15', '0 8 15', '0 8 15'], dur, kt('0;0.86;0.88;0.9;0.92;0.94;0.96;1'))
    const cap = shown('0;1;0;0', '0;0.84;0.95;1', dur, blob([[5, 10], [3, 12], [2, 13]], snow, c.ink, 0, 1) + px(6, 1, 3, 1, '#ffffff'))
    const who = actor(c, 'neutral', 0.5, dur, [
      { face: 'scowl', values: '0;1;0;0', keyTimes: '0;0.3;0.78;1' },
      { face: 'xeyes', values: '0;1;0;0', keyTimes: '0;0.84;0.96;1' },
    ])

    // The clump: off the top of the full-grown ball, up and over onto his head.
    const top = c.trackY - 2 * r * SCALE * grow[7]!
    const head = spritePt(c, sx, 18, 8, 1)
    const clump = `<g transform="scale(${SCALE})">${blob([[1, 4], [0, 5], [0, 5], [1, 4]], snow, c.ink)}${px(1, 1, 2, 1, '#ffffff')}</g>`
    const fall = fly(cx - 4.5, top - 4, clump, ['0 0', `${r1((head[0] - cx) * 0.5)} -8`, `${r1(head[0] - cx)} ${r1(head[1] - top)}`], dur, 0.84, 0.78)
    const flake = px(0, 0, 2, 2, shade)
    const flakes = fly(sx + 12, c.trackY - 24, flake + `<g transform="translate(-7 2)">${flake}</g><g transform="translate(6 1)">${flake}</g>`, ['0 0', '1 -3', '2 6'], dur, 0.99, 0.95)
    const [fx, fy] = spritePt(c, sx, 18, 5, 14)
    return squeeze(heelDust(fx, fy, 0.5, shade) + snowball + hero(c, sx, motion, who + cap) + fall + flakes)
  },
}

export const PUSH_GAGS: Pusher[] = [BOULDER, WHEELBARROW, SHOVEL, SUMO, SNOWBALL]
