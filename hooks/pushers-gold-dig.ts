// The gold-digging gags for the ETA bar: ten ways for the sprite to dig the bar forward (a
// pickaxe, a mine cart, a pan, dynamite, a mule, a sluice, a tunnel, a stamp mill, a bucket
// elevator and a nugget he bites). Each scene is drawn in a "world" whose origin is the hero's
// left edge on the top of the track, one unit = one sprite pixel (SCALE px), y growing downward,
// so things standing on the track have y <= 0. Gags that need room behind the leading edge turn
// round near the start and work from in front of it.
import type { Pusher, PusherCtx } from './pusher-kit'
import { SCALE, at, px } from './pusher-kit'
import type { Expression } from './sprites'
import { INK } from './sprites'

type Row = [number, number]
type KF = [number, number | string]

const k3 = (n: number) => Math.round(n * 1000) / 1000
const r1 = (n: number) => Math.round(n * 10) / 10

/** One of `xs`, picked by the seed. */
const pick = <T>(xs: readonly T[], seed: number): T => xs[((Math.floor(seed) % xs.length) + xs.length) % xs.length]!

// --- Animation: SMIL only, every loop forever and seamless, begin never negative. -------------

const kt = (keyTimes: string) => ` keyTimes="${keyTimes}"`
const STEP = ' calcMode="discrete"'

/** An attribute animation that loops forever. */
const A = (attr: string, values: string, dur: number, extra = '') =>
  `<animate attributeName="${attr}" values="${values}" dur="${dur}s" repeatCount="indefinite"${extra}/>`

/** A transform animation that loops forever, added to the element's own transform. */
const T = (type: string, values: string[], dur: number, extra = '') =>
  `<animateTransform attributeName="transform" type="${type}" values="${values.join(';')}" dur="${dur}s" repeatCount="indefinite" additive="sum"${extra}/>`

const times = (ks: KF[]) => ks.map(k => k3(k[0])).join(';')

/** An attribute through keyframes [fraction of the loop, value]. */
const AK = (attr: string, ks: KF[], dur: number, extra = '') => A(attr, ks.map(k => k[1]).join(';'), dur, kt(times(ks)) + extra)

/** A transform through keyframes [fraction of the loop, value]. */
const TK = (type: string, ks: KF[], dur: number) => T(type, ks.map(k => String(k[1])), dur, kt(times(ks)))

/** Content shown only inside the spans [from, to] (fractions of the loop). */
function win(dur: number, spans: Row[], inner: string): string {
  const ks: KF[] = [[0, spans[0]![0] <= 0 ? 1 : 0]]
  for (const [a, b] of spans) {
    if (a > 0) ks.push([a, 1])
    if (b < 1) ks.push([b, 0])
  }
  return `<g opacity="0">${AK('opacity', ks, dur, STEP)}${inner}</g>`
}

/**
 * A particle at (x, y): it flies through `path` (offsets "dx dy") between `from` and `until`
 * (fractions of the loop), fading, then waits unseen so the loop is seamless.
 */
function fly(x: number, y: number, inner: string, path: string[], dur: number, from: number, until: number): string {
  const n = path.length - 1
  const tk = path.map((_, i) => from + (i / n) * (until - from))
  const fade = from + (until - from) * 0.75
  const late = from > 0
  return (
    `<g transform="translate(${r1(x)} ${r1(y)})"><g opacity="0">` +
    A('opacity', late ? '0;0;1;1;0;0' : '0;1;1;0;0', dur, kt(late ? [0, from, from + 0.01, fade, until, 1].map(k3).join(';') : [0, 0.01, fade, until, 1].map(k3).join(';'))) +
    T('translate', late ? [path[0]!, ...path, path[0]!] : [...path, path[0]!], dur, kt((late ? [0, ...tk, 1] : [...tk, 1]).map(k3).join(';'))) +
    inner +
    '</g></g>'
  )
}

/** A path of absolute points as offsets from the first, for `fly`. */
const along = (pts: [number, number][]) => pts.map(([x, y]) => `${r1(x - pts[0]![0])} ${r1(y - pts[0]![1])}`)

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

/** Pixel art from text rows: each letter is a colour in `pal`, '.' is clear; one path per colour. */
function art(rows: string[], pal: Record<string, string>, ox = 0, oy = 0): string {
  const d: Record<string, string> = {}
  const used = rows.map(() => new Set<number>())
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; ) {
      const ch = row[x]!
      let j = x + 1
      while (row[j] === ch) j++
      if (ch !== '.' && ch !== ' ' && !used[y]!.has(x)) {
        let h = 1
        // The same run in the next row, bounded the same way, joins this rect.
        while (rows[y + h] && rows[y + h]!.slice(x, j) === row.slice(x, j) && rows[y + h]![x - 1] !== ch && rows[y + h]![j] !== ch) used[y + h]!.add(x), h++
        d[ch] = (d[ch] ?? '') + `M${ox + x} ${oy + y}h${j - x}v${h}h${x - j}z`
      }
      x = j
    }
  })
  return Object.entries(d).map(([ch, p]) => `<path d="${p}" fill="${pal[ch]}"/>`).join('')
}

/** Gathers pixel rects by colour into one path each, joining neighbours in a row (rects of different colours must not overlap). */
function pix() {
  const by: Record<string, [number, number, number, number][]> = {}
  return {
    r(x: number, y: number, w: number, h: number, fill: string) {
      ;(by[fill] ??= []).push([x, y, w, h])
    },
    out: () =>
      Object.entries(by)
        .map(([fill, rs]) => {
          rs.sort((a, b) => a[1] - b[1] || a[3] - b[3] || a[0] - b[0])
          const m: [number, number, number, number][] = []
          for (const r of rs) {
            const l = m[m.length - 1]
            if (l && l[1] === r[1] && l[3] === r[3] && l[0] + l[2] >= r[0]) l[2] = Math.max(l[2], r[0] + r[2] - l[0])
            else m.push([...r])
          }
          return `<path d="${m.map(([x, y, w, h]) => `M${x} ${y}h${w}v${h}h${-w}z`).join('')}" fill="${fill}"/>`
        })
        .join(''),
  }
}

// Colours: mid-tones that read on a dark pane and a white one.
const GOLD = '#f5c542'
const GOLD_HI = '#fff2a8'
const GOLD_DK = '#c98f1a'
const WOOD = '#a0693a'
const WOOD_HI = '#c48a52'
const WOOD_DK = '#7a4e27'
const STEEL = '#b9c1ca'
const STEEL_DK = '#7d8794'
const ROCK = '#8d8478'
const ROCK_HI = '#aaa296'
const ROCK_DK = '#6a645b'
const DUST = '#b8a07a'
const WATER = '#4fa8e8'
const WATER_HI = '#a8dcff'
const PAL = { g: GOLD, h: GOLD_HI, d: GOLD_DK, w: WOOD, l: WOOD_HI, k: WOOD_DK, s: STEEL, t: STEEL_DK, r: ROCK, q: ROCK_HI, o: ROCK_DK, i: INK, u: DUST, b: WATER, B: WATER_HI }

/** A gold nugget, 3 x 2 units, its top-left at (0, 0). */
const NUGGET = px(0, 0, 3, 2, GOLD) + px(0, 0, 1, 1, GOLD_HI) + px(2, 1, 1, 1, GOLD_DK)

/** A drop of water, 1 x 2 units, its top-left at (0, 0). */
const DROP = px(0, 0, 1, 2, WATER) + px(0, 0, 1, 1, WATER_HI)

/** A pixel plus-shaped glint centred on (0, 0), `r` units to a side. */
const glint = (r: number, fill = '#ffd84a') => px(-r, 0, 2 * r + 1, 1, fill) + px(0, -r, 1, 2 * r + 1, fill) + px(0, 0, 1, 1, '#ffffff')

/** The fresh bit of bar: a block as thick as the track on the unfilled side of the leading edge at e, with a lighter top. */
const bit = (c: PusherCtx, e: number, w: number, m: boolean) => px(side(m, e, 0, w), 0, w, c.trackH / SCALE, c.fill) + px(side(m, e, 0, w), 0, w, 1, mix(c.fill, 255, 0.35))

/** Two bright stars circling his head, inside the spans. */
const circlingStars = (dur: number, spans: Row[]) =>
  win(dur, spans, `<g transform="translate(8 -2)"><g>${T('rotate', ['0', '360'], 0.5)}${px(-6, 0, 2, 2, GOLD) + px(5, -1, 2, 2, GOLD_HI)}</g></g>`)

/** Pixel-circle rows of radius r (2r rows), centred on x = 0. */
function disc(r: number): Row[] {
  const rows: Row[] = []
  for (let y = 0; y < 2 * r; y++) {
    const w = Math.round(Math.sqrt(r * r - (y + 0.5 - r) ** 2))
    rows.push([-w, w - 1])
  }
  return rows
}

/** A pixel shape outlined in `edge`: rows[i] = [x0, x1] (inclusive) for row oy + i. */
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

/** A cartoon puff of smoke at (x, y): it swells from a speck to radius r between `from` and `until`, then fades. */
function cloud(x: number, y: number, r: number, dur: number, from: number, until: number, fill = '#e6e6e6'): string {
  const body = blob(disc(r), fill, '#6f6f78', 0, -r) + px(-r + 2, -r + 1, 2, 1, '#ffffff') + px(1, 1, Math.max(1, r - 2), 1, mix(fill, 0, 0.18))
  const mid = from + (until - from) * 0.6
  return (
    `<g transform="translate(${r1(x)} ${r1(y)})"><g opacity="0">` +
    AK('opacity', [[0, 0], [from, 0], [from + 0.01, 1], [mid, 1], [until, 0], [1, 0]], dur) +
    `<g>${TK('scale', [[0, 0.3], [from, 0.3], [until, 1], [1, 0.3]], dur)}${body}</g></g></g>`
  )
}

/** Sweat flicked off his head from (x, y), over his shoulder. */
const sweat = (x: number, y: number, dur: number, from = 0.02, until = 0.45) =>
  fly(x, y, DROP, ['0 0', '-3 -5', '-6 -2'], dur, from, until)

/** Rails laid on the bar: sleepers every 4 units and a steel rail on top, from `a` to `b` (world x). */
function rails(a: number, b: number): string {
  let out = px(a, -2, b - a, 1, STEEL) + px(a, -1, b - a, 0.5, STEEL_DK)
  for (let x = Math.ceil(a / 4) * 4; x < b - 1; x += 4) out += px(x, -1.5, 2, 1.5, WOOD_DK)
  return out
}

// --- The sprite -------------------------------------------------------------------------------

/** He leans about the foot on the side he leans toward, so neither foot sinks into the track. */
const pivotOf = (lean: number): [number, number] => (lean < 0 ? [4, 15] : [12, 15])

/** A lean, keyframed in degrees. */
const leanT = (ks: KF[], dur: number) => TK('rotate', ks.map(([t, a]): KF => [t, `${a} ${pivotOf(Number(a)).join(' ')}`]), dur)

/** Where a point of the sprite (in its 16x16 pixels) lands in world units, leaning `lean`. */
function hp(lean: number, ux: number, uy: number): [number, number] {
  const [ox, oy] = pivotOf(lean)
  const a = (lean * Math.PI) / 180
  const dx = ux - ox
  const dy = uy - oy
  return [ox + dx * Math.cos(a) - dy * Math.sin(a), oy + dx * Math.sin(a) + dy * Math.cos(a) - 15]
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

/** The colour of his face pixels (a costume may give it its own). */
function faceInk(c: PusherCtx): string {
  const plain = c.sprite('neutral')
  const mark = (c.sprite('smile').match(RECTS) ?? []).find(r => !plain.includes(r))
  return /fill="([^"]+)"/.exec(mark ?? '')?.[1] ?? INK
}

type Swap = { face: Expression; spans: Row[] }

/**
 * The sprite in its own pixels: `face`, other faces shown over it inside their spans (only the
 * pixels that differ: the old face painted over in body colour, the new one drawn), and, with
 * legDur > 0, feet that run. A floating costume keeps no feet.
 */
function actor(c: PusherCtx, face: Expression, legDur: number, dur: number, swaps: Swap[] = []): string {
  const base = c.sprite(face)
  const run = legDur > 0 && base.includes(FEET[0]) && base.includes(FEET[1])
  const was = base.match(RECTS) ?? []
  const skin = bodyColor(c)
  const over = swaps.map(w => {
    const now = c.sprite(w.face).match(RECTS) ?? []
    const cover = was.filter(r => !now.includes(r)).map(r => r.replace(/fill="[^"]*"/, `fill="${skin}"`))
    return win(dur, w.spans, cover.join('') + now.filter(r => !was.includes(r)).join(''))
  })
  return (run ? base.replace(FEET[0], '').replace(FEET[1], '') : base) + over.join('') + (run ? runningFeet(legDur) : '')
}

/** The hero's group in the world: his top-left is at (0, -15), `motion` applies in his own pixels. */
const heroG = (motion: string, inner: string) => `<g transform="translate(0 -15)"><g>${motion}${inner}</g></g>`

/** A world whose origin is (sx, the top of the track), in units of SCALE px. */
const world = (c: PusherCtx, sx: number, inner: string) => at(sx, c.trackY, inner, SCALE)

/** The scene drawn mirrored about the drawing's middle: near the start he works from in front of the edge instead. */
const fromFront = (c: PusherCtx, scene: (c: PusherCtx) => string, shift = 0) =>
  `<g transform="translate(${c.width} 0) scale(-1 1)">${scene({ ...c, x: c.width - c.x - shift })}</g>`

/**
 * Runs `scene(c, sx, e, m)` with the hero's left edge `reach` px behind the leading edge, and at
 * least `room` px more than the usual 2 from the drawing's left (e is the edge in the scene's own
 * units; m says it is mirrored). Too near the start for that, it runs mirrored, in front of the
 * edge. What then sticks out `ahead` px past the edge lands on the bar's side, so a scene that
 * would run off the left moves out by the shortfall and the bar is filled out to meet it: a few
 * px, and only at the very start.
 */
function placed(c: PusherCtx, reach: number, ahead: number, scene: (c: PusherCtx, sx: number, e: number, m: boolean) => string, room = 0, mirrored = false): string {
  const sx = c.x - reach
  if (sx < 2 + room && !mirrored) {
    const shift = Math.max(0, ahead - c.x + 2)
    const meet = shift > 0 ? px(c.x - 3, c.trackY, shift + 3, c.trackH, c.fill) : ''
    return meet + fromFront(c, d => placed(d, reach, ahead, scene, room, true), shift)
  }
  const left = Math.max(2 + room, sx)
  return squeeze(scene(c, left, (c.x - left) / SCALE, mirrored))
}

/** Where something spanning [e + k, e + k + w] on the unfilled side of the edge starts (mirrored scenes put that side to the left). */
const side = (m: boolean, e: number, k: number, w = 0) => (m ? e - k - w : e + k)

// --- The gags ---------------------------------------------------------------------------------

const PICK_HEAD = [
  '...........st..',
  '............st.',
  '.............st',
  '.............st',
  '.............st',
  'lllllllllllllst',
  'wwwwwwwwwwwwwst',
  '.............st',
  '.............st',
  '.............st',
  '............st.',
  '...........st..',
]

/** Handle and head colours, picked by the seed. */
const PICK_SETS = [{}, { l: '#d9b27a', w: '#b98a52', s: '#d3a56a', t: '#9a6f3c' }, { l: '#8f5a30', w: '#6b4224', s: '#9fb4d0', t: '#6a7f9c' }]

// 1. Pickaxe: the first swing only clangs and dazes him; the second chips off nuggets and the bar grows a notch.
const PICKAXE: Pusher = {
  name: 'dig-pickaxe',
  caption: 'chipping a notch off the end with a pickaxe',
  draw: c => {
    const dur = 3
    const pivot: [number, number] = [13, 4]
    const strike = 38
    const lean = 12
    // The lower tip of the pick head at the strike, where it meets the bar's end.
    const a = (strike * Math.PI) / 180
    const tip = hp(lean, pivot[0] + 9.5 * Math.cos(a) - 6.5 * Math.sin(a), pivot[1] + 9.5 * Math.sin(a) + 6.5 * Math.cos(a))
    const reach = tip[0] * SCALE
    return placed(c, reach, 20, (c, sx, e, m) => {
      const swing: KF[] = [[0, -75], [0.1, -75], [0.19, -145], [0.23, strike], [0.25, strike], [0.29, -40], [0.32, -25], [0.46, -155], [0.5, -155], [0.525, strike], [0.88, strike], [0.95, -75], [1, -75]]
      const body: KF[] = [[0, 0], [0.1, 0], [0.19, -12], [0.23, lean], [0.25, lean + 2], [0.29, 4], [0.32, 0], [0.46, -14], [0.5, -14], [0.525, lean], [0.88, lean], [0.95, 0], [1, 0]]
      const hop: KF[] = [[0, '0 0'], [0.6, '0 0'], [0.64, '0 -2'], [0.69, '0 0'], [0.73, '0 -2'], [0.78, '0 0'], [1, '0 0']]
      const wobble: KF[] = [[0, 0], [0.25, 0], [0.265, 5], [0.28, -5], [0.295, 3], [0.31, -2], [0.325, 0], [1, 0]]
      const pickaxe = `<g transform="translate(${pivot[0]} ${pivot[1]})"><g>${TK('rotate', swing, dur)}<g>${TK('rotate', wobble, dur)}${art(PICK_HEAD, { ...PAL, ...pick(PICK_SETS, c.seed) }, -2, -6)}</g></g></g>`
      const stars = circlingStars(dur, [[0.27, 0.37]])
      const who = actor(c, 'scowl', 0, dur, [{ face: 'xeyes', spans: [[0.27, 0.37]] }, { face: 'smile', spans: [[0.54, 0.93]] }])
      const motion = TK('translate', hop, dur) + leanT(body, dur)
      // Sparks for the clang, nuggets and chips for the chunk that breaks off.
      const spark = win(dur, [[0.25, 0.29]], `<g transform="translate(${r1(e - 1)} -1)">${glint(3)}</g>`)
      const dir = m ? -1 : 1
      const chip = (dx: number, dy: number, from: number, fill: string) =>
        fly(e, -1, px(0, 0, 2, 2, fill), ['0 0', `${dx * 0.5} ${dy}`, `${dx} ${r1(dy * 0.2 + 1)}`], dur, from, from + 0.2)
      const flung =
        win(dur, [[0.52, 0.56]], `<g transform="translate(${r1(e - 1)} -1)">${glint(4)}</g>`) +
        fly(e, -2, NUGGET, ['0 0', `${4 * dir} -10`, `${9 * dir} -3`], dur, 0.525, 0.74) +
        fly(e, -2, NUGGET, ['0 0', '-3 -9', '-9 -2'], dur, 0.525, 0.7) +
        chip(14 * dir, -8, 0.525, ROCK_HI) + chip(-12, -6, 0.53, ROCK) + chip(7 * dir, -12, 0.53, c.fill)
      // The notch: a block of bar that pops up at the blow and stays, topped with a nugget.
      const notch = win(dur, [[0.53, 0.97]], bit(c, e, 5, m) + `<g transform="translate(${r1(side(m, e, 1, 3))} -2)">${NUGGET}</g>`)
      return world(c, sx, notch + spark + heroG(motion, who + pickaxe + stars) + flung)
    }, 6)
  },
}

const CART = [
  '.....hg.g.....',
  '..hgggggggdg..',
  '.gggdggggggdg.',
  'ggggggdgggggdg',
  'tttttttttttttt',
  '.wlwwwwwwwwlw.',
  '.wwtwwwwwwtww.',
  '.wwtwwwwwwtww.',
  '.wwtwwwwwwtww.',
  '.kkkkkkkkkkkk.',
  '..tt......tt..',
]

/** A 4x4 cart wheel: a ring with two bright spokes that turn in quarter steps. */
const cartWheel = (x: number) =>
  `<g transform="translate(${x} -6)">${art(['.tt.', 'tttt', 'tttt', '.tt.'], PAL)}` +
  `<g>${T('rotate', ['0 2 2', '90 2 2', '180 2 2', '270 2 2'], 0.32, kt('0;0.25;0.5;0.75') + STEP)}${px(1, 1, 1, 1, STEEL) + px(2, 2, 1, 1, STEEL)}</g></g>`

/** Cart body colours (light, plank, dark), picked by the seed: bare wood, blue and green paint. */
const CART_SETS = [{}, { l: '#6ea0d4', w: '#4a7fb5', k: '#2f5a85' }, { l: '#7ac28c', w: '#4c9a62', k: '#2f6b40' }]

// 2. Mine cart: he pushes a cart of gold along rails into the buffer; nuggets pop onto the bar end and the spring knocks him back.
const MINECART: Pusher = {
  name: 'dig-minecart',
  caption: 'pushing a mine cart along rails on the bar',
  draw: c => {
    const dur = 3.2
    return placed(c, 36 * SCALE, 16, (c, sx, e, m) => {
      const d = e - 30
      const post = e + 1
      const travel: KF[] = [[0, '0 0'], [0.5, `${d - 1.5} 0`], [0.56, `${d} 0`], [0.6, `${d} 0`], [0.66, `${r1(d * 0.3)} 0`], [0.72, '0 0'], [1, '0 0']]
      const lean: KF[] = [[0, 6], [0.5, 10], [0.55, 10], [0.6, 18], [0.66, -10], [0.74, -4], [0.9, 4], [1, 6]]
      const spring: KF[] = [[0, 1], [0.5, 1], [0.56, 0.5], [0.6, 0.5], [0.64, 1.1], [0.7, 1], [1, 1]]
      const left = Math.max(-sx / SCALE + 1, (c.x0 - sx) / SCALE, e - 44)
      const cart = `<g transform="translate(15 0)"><g>${T('translate', ['0 0', '0 -0.5', '0 0'], 0.22)}${art(CART, { ...PAL, ...pick(CART_SETS, c.seed) }, 0, -17)}${cartWheel(2)}${cartWheel(9)}</g></g>`
      const who = actor(c, 'scowl', 0.35, dur, [{ face: 'xeyes', spans: [[0.56, 0.66]] }, { face: 'smile', spans: [[0.66, 0.9]] }])
      const buffer =
        `<g transform="translate(${post} 0)">${art(['kk', 'kk', 'kk', 'ww', 'ww', 'ww'], { ...PAL, w: '#d9534f' }, 0, -6)}` +
        `<g transform="translate(0 -4.5)"><g>${TK('scale', spring.map(([t, v]): KF => [t, `${v} 1`]), dur)}${art(['t.t.', '.t.t'], PAL, -4, 0)}</g></g></g>`
      // Nuggets jump out of the heap at the bang and land on the new bit of bar.
      const hop = (dx: number, peak: number, from: number) =>
        fly(d + 24, -17, NUGGET, ['0 0', `${r1(dx * 0.5)} ${peak}`, `${dx} ${r1(15 + peak * 0.1)}`], dur, from, from + 0.2)
      const spill = hop(e - d - 21, -11, 0.56) + hop(e - d - 17, -13, 0.6)
      const bang = win(dur, [[0.6, 0.64]], `<g transform="translate(${e - 2} -12)">${glint(4)}</g>`)
      const notch = win(dur, [[0.64, 0.97]], bit(c, e, 6, m) + `<g transform="translate(${side(m, e, 3.5, 3)} -2)">${NUGGET}</g>`)
      const ride = `<g>${TK('translate', travel, dur)}${cart}${heroG(leanT(lean, dur), who)}${sweat(8, -10, dur, 0.02, 0.5)}</g>`
      return world(c, sx, rails(left, e + 4) + notch + buffer + ride + bang + spill)
    })
  },
}

const PAN = ['..uuhuuu..', 'sssssssssss', '.ttttttttt.', '..ttttttt..']

/** Pan metal (rim, dish), picked by the seed: tin, copper, pewter. */
const PAN_SETS = [{}, { s: '#e6a874', t: '#b0703c' }, { s: '#a9b0c4', t: '#6f7691' }]

// 3. Gold panning: he dips and swirls a pan in the stream under the bar; a glinting nugget hops out as the next bit.
const PANNING: Pusher = {
  name: 'dig-pan',
  caption: 'panning for gold in the stream under the bar',
  draw: c => {
    const dur = 3.6
    return placed(c, 14 * SCALE, 17, (c, sx, e, m) => {
      const lean: KF[] = [[0, 0], [0.08, 0], [0.2, 25], [0.45, 25], [0.58, -5], [0.97, -5], [1, 0]]
      const hands: KF[] = [[0, '18 11'], [0.08, '18 11'], [0.2, '20 15'], [0.45, '20 15'], [0.6, '18 9'], [0.97, '18 9'], [1, '18 11']]
      const tilt: KF[] = [[0, 0], [0.25, 0], [0.28, 10], [0.31, -10], [0.34, 10], [0.37, -10], [0.4, 10], [0.43, -6], [0.46, 0], [1, 0]]
      const pan = `<g>${TK('translate', hands, dur)}<g>${TK('rotate', tilt, dur)}${art(PAN, { ...PAL, u: '#6b5a44', h: GOLD_HI, ...pick(PAN_SETS, c.seed) }, -5, -2)}</g></g>`
      const who = actor(c, 'scowl', 0, dur, [{ face: 'smile', spans: [[0.62, 0.96]] }])
      const dip = hp(25, 20, 15)
      const up = hp(-5, 18, 9)
      // The stream under the bar: blue, with ripples sliding along it.
      const x1 = Math.max(e - 18, -sx / SCALE)
      const x2 = Math.min(e + 26, (c.width - sx) / SCALE)
      let ripples = ''
      for (let x = x1 + 1; x + 8 <= x2; x += 6) ripples += px(x, 6, 2, 1, WATER_HI)
      const water = px(x1, 4.5, x2 - x1, 3.5, '#3f8fd8') + px(x1, 4.5, x2 - x1, 0.5, '#7fbdf0') + `<g>${T('translate', ['0 0', '6 0'], 1.2)}${ripples}</g>`
      const splash = (dx: number, from: number) => fly(dip[0] + dx, dip[1] - 1, DROP, ['0 0', `${dx * 0.8} -6`, `${dx * 1.4} 0`], dur, from, from + 0.12)
      const slop = splash(-4, 0.17) + splash(2, 0.3)
      const drips = fly(up[0] - 3, up[1] + 2, DROP, ['0 0', '-1 4', '-1 9'], dur, 0.6, 0.72)
      // A glint swells and fades over the pan, then the nugget hops out onto the bar.
      const shine = win(dur, [[0.66, 0.78]], `<g transform="translate(${r1(up[0])} ${r1(up[1] - 2)})"><g>${TK('scale', [[0, 1], [0.66, 0.4], [0.72, 1.2], [0.78, 0.4], [1, 1]], dur)}${glint(4)}</g></g>`)
      const land = side(m, e, 1.5, 3) - up[0] + 1
      const pop = fly(up[0] - 1, up[1] - 1, NUGGET, ['0 0', `${r1(land * 0.5)} -9`, `${r1(land)} ${r1(-1 - up[1])}`], dur, 0.76, 0.88)
      const notch = win(dur, [[0.86, 0.97]], bit(c, e, 5, m) + `<g transform="translate(${side(m, e, 1.5, 3)} -2)">${NUGGET}</g>`)
      return world(c, sx, water + notch + heroG(leanT(lean, dur), who + pan) + slop + drips + shine + pop)
    })
  },
}

const SOOT = '#57504a'
const SOOT_DK = '#3f3a36'
const STICKS = ['..k...', '..k...', 'uuuuuu', 'HRHRHR', 'HRHRHR', 'uuuuuu', 'HRHRHR', 'HRHRHR']
const BOX = ['llllllll', 'wwwwwwww', 'wwRwwRww', 'wwwwwwww', 'kkkkkkkk']
const BLINKS: Row[] = [[0.5, 0.53], [0.72, 0.75], [0.84, 0.87]]

/** Detonator box wood (light, plank, dark), picked by the seed. */
const BOX_SETS = [{}, { l: '#8aa0b4', w: '#5f7a92', k: '#3d566b' }, { l: '#c7b27a', w: '#a08c52', k: '#756538' }]

// 4. Dynamite: he slams the plunger; a flash and a puff of smoke leave a notch of bar and him sooty, blinking white eyes.
const DYNAMITE: Pusher = {
  name: 'dig-dynamite',
  caption: 'blasting the end open with dynamite',
  draw: c => {
    const dur = 3.6
    return placed(c, 31 * SCALE, 13, (c, sx, e, m) => {
      const ex = side(m, e, 0, 6)
      const cx = ex + 3
      const dir = m ? -1 : 1
      const red = { ...PAL, R: '#d9453f', H: '#ff8a80', ...pick(BOX_SETS, c.seed) }
      const handle = pick(['#b9c1ca', '#e5694f', '#e8b33a'], c.seed)
      const skin = bodyColor(c)
      const blown: KF[] = [[0, '0 0'], [0.3, '0 0'], [0.33, '-5 0'], [0.4, '-3 0'], [0.9, '-3 0'], [0.95, '-1 0'], [1, '0 0']]
      const lean: KF[] = [[0, 0], [0.2, -8], [0.3, -8], [0.32, 14], [0.4, -14], [0.5, -10], [0.9, -10], [0.95, 0], [1, 0]]
      const press: KF[] = [[0, '0 0'], [0.14, '0 -1'], [0.3, '0 -1'], [0.32, '0 5'], [0.9, '0 5'], [0.95, '0 0'], [1, '0 0']]
      const plunger = `<g transform="translate(16 -5)">${art(BOX, red)}<g>${TK('translate', press, dur)}${px(3, -6, 2, 6, STEEL_DK) + px(-1, -8, 10, 2, handle) + px(-1, -6, 10, 0.5, STEEL_DK) + px(-1, -8, 2, 2, skin) + px(7, -8, 2, 2, skin)}</g></g>`
      const wire = px(24, -1, Math.max(0, ex - 24), 1, '#b5453f')
      const sticks = win(dur, [[0, 0.31]], `<g transform="translate(${ex} -8)">${art(STICKS, red)}</g>`)
      // Sooty: a dark face with white eyes that look about and blink, and a little "o" of a mouth.
      const look = T('translate', ['0 0', '1 0', '0 0'], dur, kt('0;0.6;0.8') + STEP)
      const eyes = `<g>${AK('opacity', [[0, 1], [0.5, 0], [0.53, 1], [0.72, 0], [0.75, 1], [0.84, 0], [0.87, 1]], dur, STEP)}${px(5, 6, 2, 3, '#f4f4f4') + px(9, 6, 2, 3, '#f4f4f4')}<g>${look}${px(5, 7, 1, 2, INK) + px(9, 7, 1, 2, INK)}</g></g>`
      const soot =
        win(dur, [[0.32, 0.93]], px(4, 5, 8, 7, SOOT) + px(5, 11, 6, 1, SOOT_DK) + px(7, 0, 2, 4, SOOT) + px(2, 5, 1, 2, SOOT) + px(13, 8, 1, 3, SOOT) + px(7, 10, 2, 2, INK) + eyes) +
        win(dur, BLINKS, px(5, 8, 2, 1, INK) + px(9, 8, 2, 1, INK))
      const who = actor(c, 'scowl', 0, dur) + soot
      const flash = win(dur, [[0.3, 0.34]], `<g transform="translate(${cx} -5)">${glint(9, '#ffb81c') + glint(5, '#fff6c8')}</g>`)
      const smoke = cloud(cx - 1, -6, 5, dur, 0.31, 0.62) + cloud(cx + 3, -6, 7, dur, 0.31, 0.68, '#d4d4d4') + cloud(cx, -12, 6, dur, 0.33, 0.72, '#bdbdbd')
      const debris = (dx: number, peak: number, big: boolean, from: number) =>
        fly(cx, -5, big ? NUGGET : px(0, 0, 2, 2, ROCK_HI), ['0 0', `${r1(dx * dir * 0.5)} ${peak}`, `${dx * dir} 4`], dur, from, from + 0.2)
      const shower = debris(-9, -13, false, 0.32) + debris(11, -15, true, 0.33) + debris(5, -11, true, 0.34)
      const notch = win(dur, [[0.36, 0.97]], bit(c, e, 6, m) + px(side(m, e, 1, 2), -1, 2, 1, SOOT) + `<g transform="translate(${side(m, e, 3.5, 3)} -2)">${NUGGET}</g>`)
      const shake = TK('translate', [[0, '0 0'], [0.31, '0 0'], [0.33, '1 -1.5'], [0.35, '-1 1'], [0.37, '1 0'], [0.4, '0 0'], [1, '0 0']], dur)
      return world(c, sx, wire + plunger + sticks + `<g>${shake}${notch}${heroG(TK('translate', blown, dur) + leanT(lean, dur), who)}</g>` + flash + smoke + shower)
    }, 6)
  },
}

const HOOF = '#3d3a38'
const EAR_IN = '#e8a0a0'

const leg = (x: number, fill: string) => px(x, -4, 2, 3, fill) + px(x, -1, 2, 1, HOOF)

/** Coat colours (coat, shade, muzzle), picked by the seed: brown, grey, dun. */
const COATS = [['#8b6b4a', '#6b4f35', '#d8c3a5'], ['#8d949c', '#656b73', '#dfe3e6'], ['#bf9d6a', '#8f7448', '#efe0bc']] as const

// 5. Stubborn mule: he shoves a mule that digs in and brays, steps on (the bar grows) and kicks him off his feet.
const MULE: Pusher = {
  name: 'dig-mule',
  caption: 'shoving a stubborn mule along the bar',
  draw: c => {
    const dur = 3.6
    return placed(c, 31 * SCALE, 18, (c, sx, e, m) => {
      const [coat, shade, muzzle] = pick(COATS, c.seed)
      const mule: KF[] = [[0, '0 0'], [0.3, '-2 0'], [0.45, '-2 0'], [0.62, '3 0'], [0.78, '3 0'], [0.95, '0 0'], [1, '0 0']]
      const dig: KF[] = [[0, 0], [0.1, -5], [0.45, -5], [0.6, 0], [1, 0]]
      const push: KF[] = [[0, '0 0'], [0.3, '-2.5 0'], [0.45, '-2.5 0'], [0.6, '1.5 0'], [0.66, '1.5 0'], [0.7, '-6 0'], [0.82, '-6 0'], [0.95, '0 0'], [1, '0 0']]
      const lean: KF[] = [[0, 20], [0.3, 26], [0.45, 8], [0.6, 28], [0.66, 28], [0.7, -32], [0.82, -32], [0.9, 0], [1, 20]]
      const kick: KF[] = [[0, 0], [0.62, 0], [0.66, 65], [0.76, 65], [0.84, 0], [1, 0]]
      const nod: KF[] = [[0, 0], [0.28, 0], [0.33, -16], [0.44, -16], [0.5, 0], [1, 0]]
      const head =
        `<g transform="translate(14 -9)"><g>${TK('rotate', nod, dur)}<g transform="translate(-14 9)">` +
        px(13, -12, 3, 4, coat) + px(12, -13, 1, 5, WOOD_DK) + px(13, -13, 2, 1, WOOD_DK) +
        px(15, -14, 6, 4, coat) + px(18, -12, 4, 3, muzzle) + px(21, -12, 1, 1, shade) + px(17, -13, 2, 1, INK) + px(16, -14, 3, 1, shade) +
        `<g transform="translate(17.5 -14)"><g>${T('rotate', ['0', '-12', '0', '10', '0'], 0.7)}<g transform="translate(-17.5 14)">` +
        px(15, -17, 2, 3, coat) + px(16, -16, 1, 2, EAR_IN) + px(18, -17, 2, 3, shade) + px(18, -16, 1, 2, EAR_IN) +
        '</g></g></g>' +
        win(dur, [[0.3, 0.45]], px(18, -10, 4, 2, '#7a3b3b') + px(18, -10, 4, 1, '#f4f4f4')) +
        win(dur, [[0.7, 0.9]], px(19, -10, 3, 1, '#e56b8a') + px(21, -9, 1, 1, '#e56b8a')) +
        '</g></g></g>'
      const rear = `<g transform="translate(6 -4)"><g>${TK('rotate', kick, dur)}<g transform="translate(-6 4)">${leg(5, coat)}</g></g></g>`
      const tail = `<g transform="translate(2 -9)"><g>${T('rotate', ['0', '14', '0', '-8', '0'], 0.9)}${px(-2, 0, 2, 1, WOOD_DK) + px(-2, 1, 1, 4, WOOD_DK)}</g></g>`
      const body = px(2, -9, 14, 6, coat) + px(2, -4, 14, 1, shade) + px(3, -9, 12, 1, mix(coat, 255, 0.2)) + leg(3, shade) + leg(12, shade) + leg(14, coat)
      const beast = `<g>${TK('translate', mule, dur)}<g transform="translate(15 0)"><g>${TK('rotate', dig.map(([t, a]): KF => [t, `${a} 8 0`]), dur)}${body + rear + tail + head}</g></g></g>`
      const bray = win(dur, [[0.32, 0.45]], `<g transform="translate(38 -12)">${px(0, 0, 1, 3, '#f2b134') + px(2, -2, 1, 7, '#f2b134') + px(4, -4, 1, 11, '#f2b134')}</g>`)
      const who = actor(c, 'scowl', 0.3, dur, [{ face: 'smile', spans: [[0.6, 0.68]] }, { face: 'xeyes', spans: [[0.7, 0.85]] }])
      const hero = heroG(TK('translate', push, dur) + leanT(lean, dur), who + circlingStars(dur, [[0.7, 0.85]]))
      const dust = fly(19, -1, px(-1, -1, 3, 3, DUST) + px(1, -3, 2, 2, DUST), ['0 0', '-3 -2', '-6 -3'], dur, 0.04, 0.3)
      const smack = win(dur, [[0.66, 0.7]], `<g transform="translate(20 -4)">${glint(4)}</g>`)
      const notch = win(dur, [[0.62, 0.95]], bit(c, e, 6, m) + `<g transform="translate(${side(m, e, 4.5, 3)} -2)">${NUGGET}</g>`)
      return world(c, sx, notch + beast + hero + bray + dust + smack)
    }, 21)
  },
}

const PAIL = ['kkkkkk', 'lwwwwk', 'ssssss', 'lwwwwk', '.kkkk.']

/** Pail and sack colours, picked by the seed. */
const TONES = [{}, { w: '#5a8fb0', l: '#7fb2d4', k: '#3d6a88' }, { w: '#b05a4a', l: '#d07f6e', k: '#85402f' }]

// 6. Sluice box: he tips a pail of water and ore down a wooden sluice, gets splashed in the face, and nuggets wash onto the end.
const SLUICE: Pusher = {
  name: 'dig-sluice',
  caption: 'washing ore down a sluice onto the end',
  draw: c => {
    const dur = 3
    return placed(c, 40 * SCALE, 8, (c, sx, e, m) => {
      const lean: KF[] = [[0, 0], [0.12, 0], [0.26, -8], [0.34, -8], [0.44, 14], [0.62, 14], [0.78, 4], [0.9, 0], [1, 0]]
      const pos: KF[] = [[0, '15 7'], [0.12, '15 7'], [0.26, '16 -2'], [0.34, '16 -2'], [0.44, '17 -4'], [0.62, '17 -4'], [0.78, '15 6'], [0.9, '15 7'], [1, '15 7']]
      const tilt: KF[] = [[0, '0 3 2.5'], [0.34, '0 3 2.5'], [0.44, '80 3 2.5'], [0.6, '80 3 2.5'], [0.74, '0 3 2.5'], [1, '0 3 2.5']]
      const pail = `<g>${TK('translate', pos, dur)}<g>${TK('rotate', tilt, dur)}${art(PAIL, { ...PAL, ...pick(TONES, c.seed) })}${win(dur, [[0, 0.46]], px(1, 0, 4, 1, WATER))}</g></g>`

      // The box: planks stepping down 8 units over 20, on two legs, riffles along the top.
      const x0 = 17
      const x1 = 37
      const top = (x: number) => -12 + Math.floor(((x - x0) * 8) / (x1 - x0))
      const wood = pix()
      for (let x = x0; x < x1; x++) {
        const t = top(x)
        wood.r(x, t, 1, 1, WOOD_HI)
        wood.r(x, t + 1, 1, 1, WOOD)
        wood.r(x, t + 2, 1, 1, WOOD_DK)
        if ((x - x0) % 4 === 3) wood.r(x, t - 2, 1, 2, WOOD_DK)
      }
      for (const x of [x0 + 2, x1 - 3]) wood.r(x, top(x) + 3, 1, -top(x) - 3, WOOD_DK)
      // Muddy water running down it once the pail pours.
      const wet = pix()
      for (let x = x0 + 3; x < x1; x++) if ((x - x0) % 4 !== 3) wet.r(x, top(x) - 1, 1, 1, WATER)
      const flow = win(dur, [[0.4, 0.88]], wet.out())
      const stream = win(dur, [[0.4, 0.62]], px(22, -14, 2, top(22) + 14, WATER))

      // Ore lumps and nuggets tumble down the slope and off the end.
      const pts = (dy: number): [number, number][] => [[x0 + 4, top(x0 + 4) - 2 + dy], [x0 + 9, top(x0 + 9) - 2 + dy], [x0 + 14, top(x0 + 14) - 2 + dy], [x1 - 1, top(x1 - 1) - 2 + dy], [e, -1]]
      const lump = (fill: string, hi: string) => px(0, 0, 2, 2, fill) + px(0, 0, 1, 1, hi)
      const start = pts(0)[0]!
      const tumble =
        fly(start[0], start[1], lump(ROCK, ROCK_HI) + `<g transform="translate(-3 0)">${NUGGET}</g>`, along(pts(0)), dur, 0.46, 0.78) +
        fly(start[0], start[1], NUGGET + `<g transform="translate(-3 0)">${lump(ROCK_DK, ROCK)}</g>`, along(pts(0)), dur, 0.58, 0.9)
      // Splash back at his face.
      const splash = fly(22, -10, DROP + `<g transform="translate(-2 -3)">${DROP}</g><g transform="translate(1 -1)">${DROP}</g>`, ['0 0', '-4 -5', '-8 -1'], dur, 0.41, 0.52)
      const heap = pix()
      heap.r(e - 3, -2, 6, 2, GOLD)
      heap.r(e - 2, -3, 4, 1, GOLD)
      heap.r(e - 2, -3, 1, 1, GOLD_HI)
      heap.r(e + 2, -2, 1, 2, GOLD_DK)
      const pile = win(dur, [[0.8, 0.97]], bit(c, e, 3, m) + heap.out() + `<g transform="translate(${side(m, e, 3)} -5)">${glint(2)}</g>`)

      const who = actor(c, 'scowl', 0, dur, [{ face: 'xeyes', spans: [[0.44, 0.54]] }, { face: 'smile', spans: [[0.8, 0.96]] }])
      const hero = heroG(leanT(lean, dur), who + pail)
      return world(c, sx, wood.out() + flow + stream + hero + tumble + splash + pile)
    })
  },
}

const MOUND = [
  '.....qqqrrrro.....',
  '...qqrrrrrrrrro...',
  '..qqrrrrrrrrrroo..',
  '.qqrrrrrrrrrrrroo.',
  'kkkkkkrrkkkkrrrroo',
  'kw.......kw...rrro',
  'kw.......kw...rrro',
  'kw.......kw...rrro',
  'kw.......kw...rrro',
  'kw.......kw...rrro',
  'kw.......kw...rrro',
  'kw.......kw...rrro',
  'kw.......kw...rrro',
  'kw.......kw...rrro',
]
const CAVE = '#2a2540'
const CAVE_HI = '#3d3560'
const HATS: [string, string, string][] = [[GOLD, GOLD_HI, GOLD_DK], ['#ff8c1a', '#ffb866', '#c26408'], ['#e85d5d', '#ff9a9a', '#a83a3a']]

/** His miner's hat with the lamp on its front, in the hat colours the seed picks. */
const hatOf = (seed: number) => {
  const [a, b, d] = pick(HATS, seed)
  return px(3, 2, 10, 2, a) + px(3, 2, 2, 1, b) + px(2, 4, 12, 1, d) + px(6, 2, 4, 2, '#fffbe0') + px(6, 2, 1, 1, '#ffffff')
}

// 7. Headlamp from a tunnel: his lamp beam sweeps the dark as he crawls out of a mine mouth on the bar end, finds gold, and a fresh bit pops out.
const TUNNEL: Pusher = {
  name: 'dig-tunnel',
  caption: 'crawling out of a tunnel with a headlamp',
  draw: c => {
    const dur = 3.6
    return placed(c, 31 * SCALE, 8, (c, sx, e, m) => {
      const m0 = e - 18
      // His keyframes: [time, x, squash x, squash y]. He inches out in five wriggles, then stands.
      const x0 = m0 - 0.5
      const step = x0 / 5
      const kf: [number, number, number, number][] = [[0, x0, 1, 0.68]]
      for (let k = 0; k < 5; k++) {
        const t0 = 0.05 + k * 0.09
        kf.push([t0, x0 - k * step, 1, 0.68], [t0 + 0.045, x0 - (k + 1) * step, 1.14, 0.56])
      }
      kf.push([0.5, 0, 1, 0.68], [0.56, 0, 0.92, 1.18], [0.62, 0, 1, 1], [1, 0, 1, 1])
      const at3 = (f: (k: (typeof kf)[number]) => string): KF[] => kf.map(k => [k[0], f(k)])
      const crawl = TK('translate', at3(k => `${r1(k[1])} 0`), dur) + TK('translate', at3(k => `${k3(8 - 8 * k[2])} ${k3(15 - 15 * k[3])}`), dur) + TK('scale', at3(k => `${k[2]} ${k[3]}`), dur)
      const fade = AK('opacity', [[0, 0], [0.04, 1], [0.92, 1], [0.97, 0], [1, 0]], dur)

      // The beam hangs from his lamp and sweeps: about the dark while he crawls, then up, over and onto the end.
      const sweep: KF[] = [[0, 0], [0.12, 16], [0.2, -6], [0.28, -18], [0.36, 8], [0.44, 22], [0.52, 0], [0.62, 60], [0.72, 120], [0.8, 170], [0.84, 215], [0.93, 215], [0.97, 40], [1, 0]]
      const beam =
        `<g opacity="0">${fade}<g>${TK('translate', at3(k => `${r1(k[1] + 8)} ${r1(-12.5 * k[3])}`), dur)}<g>${TK('rotate', sweep, dur)}` +
        `<path d="M0 0L-14 -4V5z" fill="#ffd84a" opacity="0.4"/><path d="M0 0L-8 -1.5V2z" fill="#ffffff" opacity="0.4"/></g></g></g>`

      // The mound: the cave behind, the rock and timbers over it, the vein in its shoulder.
      const cave = pix()
      cave.r(m0 + 2, -9, 12, 9, CAVE)
      cave.r(m0 + 2, -9, 12, 1, CAVE_HI)
      const rock = art(MOUND, PAL, m0, -14)
      const vein = px(m0 + 12, -12, 2, 2, GOLD) + px(m0 + 11, -11, 1, 1, GOLD_DK) + px(m0 + 14, -12, 1, 1, GOLD_HI)
      const stash = `<g transform="translate(${m0 + 3} -2)">${NUGGET}</g>`
      const flash = win(dur, [[0.84, 0.94]], `<g transform="translate(${m0 + 4} -4)">${glint(3)}</g>`)
      const pop = win(dur, [[0.88, 0.97]], bit(c, e, 5, m) + `<g transform="translate(${side(m, e, 3)} -3)">${glint(2)}</g>`)

      const poof = win(dur, [[0.93, 0.99]], px(1, -8, 5, 5, DUST) + px(6, -13, 5, 5, mix(DUST, 255, 0.4)) + px(10, -7, 5, 5, DUST))
      const who = actor(c, 'neutral', 0, dur, [{ face: 'smile', spans: [[0.54, 0.97]] }])
      const hero = `<g opacity="0">${fade}${heroG(crawl, who + hatOf(c.seed))}</g>`
      return world(c, sx, cave.out() + stash + rock + vein + beam + hero + poof + flash + pop)
    }, 9)
  },
}

/** The pixels of a ring about (0, 0): cells whose centre is between r - 1.3 and r + 0.2 from it. */
function ring(r: number, fill: string): string {
  const p = pix()
  for (let y = -Math.ceil(r); y < Math.ceil(r); y++) {
    for (let x = -Math.ceil(r); x < Math.ceil(r); x++) {
      const d = Math.hypot(x + 0.5, y + 0.5)
      if (d > r - 1.3 && d <= r + 0.2) p.r(x, y, 1, 1, fill)
    }
  }
  return p.out()
}

// 8. Stamp mill: he cranks a flywheel and three stamps pound a lump of bar, spreading it forward in a shower of sparks.
const STAMPMILL: Pusher = {
  name: 'dig-stampmill',
  caption: 'cranking a stamp mill that pounds it forward',
  draw: c => {
    const dur = 3.2
    const turn = dur / 2
    return placed(c, 36 * SCALE, 8, (c, sx, e, m) => {
      const hub: [number, number] = [15, -6.5]
      const orbit = 1.5
      // The hand (his, and the handle's) circles the hub: eight points a turn.
      const circle: KF[] = [0, 1, 2, 3, 4, 5, 6, 7, 8].map(i => {
        const a = (i / 8) * 2 * Math.PI
        return [i / 8, `${r1(1.5 + orbit * Math.cos(a))} ${r1(-1 + orbit * Math.sin(a))}`]
      })
      const flywheel =
        `<g transform="translate(${hub[0]} ${hub[1]})">${ring(6.5, pick(['#b9c1ca', '#e0b070', '#9fc4a8'], c.seed))}<g>${T('rotate', ['0', '360'], turn)}${px(-6, 0, 13, 1, STEEL_DK)}${px(0, -6, 1, 13, STEEL_DK)}</g>${px(-1, -1, 2, 2, WOOD_DK)}</g>`
      // The belt up to the camshaft, its links running.
      const belt = (x: number, from: string, to: string) =>
        `<path d="M${x} -22V-9" stroke="${STEEL_DK}" stroke-width="1" stroke-dasharray="2 2" fill="none">${A('stroke-dashoffset', `${from};${to}`, turn)}</path>`
      const drive = belt(13.5, '0', '-4') + belt(16.5, '0', '4') + px(13, -24, 5, 3, STEEL_DK) + px(14, -23, 3, 1, STEEL)

      // The frame: two posts, a rail on top, two guides the stamps slide through, the camshaft.
      const x0 = 22
      const x1 = e + 3
      const cx = [e - 9.5, e - 5, e - 0.5]
      const frame = pix()
      for (const x of [x0, x1]) frame.r(x, -28, 2, 28, WOOD)
      frame.r(x0, -28, x1 + 2 - x0, 1, WOOD_HI)
      frame.r(x0, -20, x1 + 2 - x0, 1, WOOD_DK)
      frame.r(x0, -9, x1 + 2 - x0, 1, WOOD_DK)
      frame.r(15, -23, x1 - 15, 1, STEEL)
      for (const x of cx) frame.r(x - 1, -24, 3, 3, STEEL_DK)

      // The stamps: slow lift, hard drop. Hit times as fractions of a turn.
      const hits = [0.2, 0.5, 0.8]
      const lift = (hit: number): KF[] => {
        const h = (u: number) => {
          const d = (((u - hit) % 1) + 1) % 1
          return d < 0.55 ? 0 : d < 0.97 ? (6 * (d - 0.55)) / 0.42 : (6 * (1 - d)) / 0.03
        }
        const ts = [...new Set([0, 1, hit, (hit + 0.55) % 1, (hit + 0.97) % 1])].sort((a, b) => a - b)
        return ts.map((t): KF => [t, `0 ${r1(-h(t))}`])
      }
      const stamp = (x: number, hit: number) =>
        `<g transform="translate(${r1(x)} 0)"><g>${TK('translate', lift(hit), turn)}` +
        px(0, -21, 1, 16, STEEL) + px(-1, -17, 3, 2, WOOD_DK) + px(-1, -5, 3, 3, STEEL_DK) + px(-1, -5, 3, 1, STEEL) + '</g></g>'
      const stamps = cx.map((x, i) => stamp(x, hits[i]!)).join('')

      // The lump of bar they pound: it squashes and spreads forward at each hit.
      const squash: KF[] = [[0, 1], [0.19, 1], [0.2, 0.62], [0.32, 1], [0.49, 1], [0.5, 0.62], [0.62, 1], [0.79, 1], [0.8, 0.62], [0.92, 1], [1, 1]]
      const lx = e - 13
      const dough = px(lx, -3, 14, 3, c.fill) + px(lx, -3, 14, 1, mix(c.fill, 255, 0.35))
      const pound =
        `<g>${TK('translate', squash.map(([t, y]): KF => [t, `${k3(lx * (1 - (y === 1 ? 1 : 1.12)))} 0`]), turn)}${TK('scale', squash.map(([t, y]): KF => [t, y === 1 ? '1 1' : `1.12 ${y}`]), turn)}${dough}</g>`
      const sparks = cx
        .map((x, i) => win(turn, [[hits[i]!, hits[i]! + 0.07]], px(x - 4, -5, 2, 1, GOLD) + px(x + 3, -5, 2, 1, GOLD) + px(x - 3, -7, 1, 1, GOLD_HI) + px(x + 3, -7, 1, 1, GOLD_HI)))
        .join('')

      const knob = px(12, 8, 3, 3, WOOD_DK) + px(12, 8, 3, 1, WOOD_HI)
      const drops = fly(3, -12, DROP + `<g transform="translate(5 1)">${DROP}</g>`, ['0 0', '-3 -5', '-5 0'], turn, 0.15, 0.6)
      const who = actor(c, 'scowl', 0, dur, [{ face: 'smile', spans: [[0.86, 0.97]] }])
      const hero = heroG(TK('translate', circle, turn), who + knob)
      const popBit = win(dur, [[0.88, 0.97]], bit(c, e, 4, m) + `<g transform="translate(${side(m, e, 3)} -3)">${glint(2)}</g>`)
      return world(c, sx, drive + flywheel + frame.out() + hero + drops + stamps + pound + sparks + popBit)
    }, 3)
  },
}

const CUP = ['llll', 'w...', 'w...', 'w...']
const BOOT = ['bb..', 'bb..', 'bbb.', 'bbbb', 'kkkk']

// 9. Bucket elevator: he hauls the chain, cups tip ore (and one old boot) onto the end, and the heap grows a fresh bit of bar.
const ELEVATOR: Pusher = {
  name: 'dig-elevator',
  caption: 'hauling ore up a bucket elevator onto the end',
  draw: c => {
    const dur = 3.2
    const beat = dur / 4
    return placed(c, 37 * SCALE, 8, (c, sx, e, m) => {
      // The tower: belt rails at x = 24.5 and 28.5, pulleys 14 apart, a post and a top beam.
      const frame = pix()
      frame.r(19, -24, 2, 24, WOOD)
      frame.r(19, -24, 15, 1, WOOD_HI)
      frame.r(18, -1, 15, 1, WOOD_DK)
      frame.r(24, -19, 1, 14, STEEL_DK)
      frame.r(28, -19, 1, 14, STEEL_DK)
      frame.r(16, -20, 10, 1, STEEL_DK)
      // The chute, stepping down to the end of the bar on a leg.
      const top = (x: number) => -15 + Math.floor(((x - 31) * 7) / (e - 31))
      for (let x = 31; x < e; x += 2) {
        frame.r(x, top(x), 2, 1, WOOD_HI)
        frame.r(x, top(x) + 1, 2, 1, WOOD_DK)
      }
      frame.r(e - 3, top(e - 3) + 2, 1, -top(e - 3) - 2, WOOD_DK)
      const pulley = (x: number, y: number) => {
        frame.r(x - 1, y - 3, 3, 1, STEEL)
        frame.r(x - 2, y - 2, 5, 3, STEEL)
        frame.r(x - 1, y + 1, 3, 1, STEEL)
      }
      pulley(26, -19)
      pulley(26, -5)
      pulley(16, -19)
      const chain = `<path d="M16 -17V-4" stroke="${STEEL}" stroke-width="1" stroke-dasharray="2 2" fill="none">${A('stroke-dashoffset', '0;-4', beat / 2)}</path>`

      // Four cups ride the belt (a loop 14 up, 6 round, 14 down, 6 round), a quarter-loop apart. Each
      // is loaded from the bottom up to the top, where it tips; the second carries the boot.
      const arc = (x: number) => `A2 2 0 0 1 ${x} -19`
      const starts = [
        `M24.5 -19${arc(28.5)}V-5A2 2 0 0 1 24.5 -5V-19z`,
        `M24.5 -9V-19${arc(28.5)}V-5A2 2 0 0 1 24.5 -5V-9z`,
        `M28.5 -5A2 2 0 0 1 24.5 -5V-19${arc(28.5)}V-5z`,
        `M28.5 -15V-5A2 2 0 0 1 24.5 -5V-19${arc(28.5)}V-15z`,
      ]
      const loaded: Row[][] = [[[0, 0.077], [0.655, 1]], [[0, 0.327], [0.905, 1]], [[0.155, 0.577]], [[0.405, 0.827]]]
      const ore = px(-1, -2, 2, 2, ROCK) + px(0, -2, 2, 1, GOLD) + px(0, 0, 1, 1, GOLD_DK)
      const leather = pick(['#c0643a', '#4a7fb5', '#7f9a3a'], c.seed)
      const boot = art(BOOT, { b: leather, k: WOOD_DK })
      const cups = starts
        .map((d, i) => `<g><animateMotion path="${d}" dur="${dur}s" repeatCount="indefinite" rotate="auto"/>${art(CUP, PAL, -2, -3)}${win(dur, loaded[i]!, i === 1 ? `<g transform="translate(-1 -3)">${boot}</g>` : ore)}</g>`)
        .join('')

      // What they tip over the top: down the chute and off the end onto the bar.
      const lump = px(0, 0, 2, 2, GOLD) + px(0, 0, 1, 1, GOLD_HI)
      const route: [number, number][] = [[29.5, -21], [31, -16.5], [34, -13], [e - 1, -9], [e, -4]]
      const tipped =
        fly(route[0]![0], route[0]![1], lump, along(route), beat, 0.31, 0.875) +
        fly(route[0]![0], route[0]![1], boot, along(route), dur, 0.327, 0.467)
      // The heap grows with each landing (the boot is the second), then the bar does.
      const nug = (x: number, y: number, from: number) => win(dur, [[from, 0.99]], `<g transform="translate(${r1(x)} ${y})">${NUGGET}</g>`)
      const heaped =
        nug(e - 2, -2, 0.22) +
        win(dur, [[0.47, 0.99]], `<g transform="translate(${e} -5)">${boot}</g>`) +
        nug(e - 3, -4, 0.72)
      const popBit = win(dur, [[0.92, 0.99]], bit(c, e, 4, m) + `<g transform="translate(${side(m, e, 3)} -6)">${glint(2)}</g>`)

      // He jumps at the chain and hangs off it, once a beat.
      const hop: KF[] = [[0, '0 0'], [0.2, '0 -3'], [0.45, '0 0'], [1, '0 0']]
      const who = actor(c, 'scowl', 0, dur, [{ face: 'neutral', spans: [[0.47, 0.6]] }, { face: 'smile', spans: [[0.92, 0.99]] }])
      const hero = `<g transform="translate(1.5 0)">${heroG(TK('translate', hop, beat), who)}</g>`
      return world(c, sx, chain + frame.out() + cups + hero + tipped + heaped + popBit)
    })
  },
}

const BIGNUG = ['.hgg.', 'hgggd', 'ggggd', '.gddd']
const BITTEN = ['.hg..', 'hggg.', 'ggggd', '.gddd']
const SACK = ['.kkk.', 'lllll', 'lllll', 'lllwk', 'wwwwk']
const TOOTH = ['.tt.', 'twwt', 'twwt', 'tt.t']

// 10. Bites a nugget: he bites it to test it, a tooth pings out, he grins gap-toothed, then tosses the real gold onto the end.
const NUGGET_TEST: Pusher = {
  name: 'dig-nugget',
  caption: 'biting a nugget to test it, and losing a tooth',
  draw: c => {
    const dur = 3.4
    return placed(c, 26 * SCALE, 8, (c, sx, e, m) => {
      const skin = bodyColor(c)
      const ink = faceInk(c)
      const lean: KF[] = [[0, 0], [0.05, 12], [0.1, 12], [0.16, 0], [0.26, 0], [0.29, 7], [0.31, 0], [0.33, 7], [0.355, -14], [0.45, -8], [0.55, 0], [0.68, 0], [0.73, 12], [0.8, 0], [1, 0]]
      // The nugget in his hands, in his own pixels: off the sack, up to his mouth, away to look at it.
      const carry: KF[] = [[0, '16 6'], [0.06, '16 6'], [0.16, '13 0'], [0.26, '5.5 8.5'], [0.5, '5.5 8.5'], [0.58, '10 6'], [0.72, '12 7'], [1, '12 7']]
      const nug = `<g>${TK('translate', carry, dur)}${win(dur, [[0, 0.355]], art(BIGNUG, PAL))}${win(dur, [[0.355, 0.725]], art(BITTEN, PAL))}</g>`
      const grin = win(
        dur,
        [[0.62, 0.97]],
        px(5, 9, 1, 1, skin) + px(10, 9, 1, 1, skin) + px(6, 10, 4, 1, skin) +
          px(5, 9, 6, 1, ink) + px(5, 10, 1, 1, ink) + px(10, 10, 1, 1, ink) + px(6, 10, 4, 1, '#ffffff') + px(7, 10, 1, 1, ink) + px(6, 11, 4, 1, ink),
      )
      const who = actor(c, 'neutral', 0, dur, [{ face: 'xeyes', spans: [[0.355, 0.5]] }, { face: 'smile', spans: [[0.62, 0.97]] }]) + grin

      // The ping: a flash at his mouth, the tooth up and over and down onto the end, where it plinks.
      const flash = win(dur, [[0.355, 0.43]], `<g transform="translate(8 -4.5)">${glint(3)}</g>`)
      const arc: [number, number][] = [[7, -6], [10, -17], [15, -21], [19, -15], [e - 1, -4], [e, -8], [e + 1, -3]]
      const tooth = fly(arc[0]![0], arc[0]![1], art(TOOTH, { t: '#8a929c', w: '#ffffff' }), along(arc), dur, 0.36, 0.64)
      const sack = art(SACK, { ...PAL, ...pick(TONES, c.seed) }, 16, -5)

      // The toss at the end, and what it earns.
      const toss: [number, number][] = [[12, -8], [15, -16], [e - 6, -13], [e - 2, -4]]
      const thrown = fly(toss[0]![0], toss[0]![1], art(BITTEN, PAL), along(toss), dur, 0.725, 0.87)
      const landed = win(dur, [[0.87, 0.97]], bit(c, e, 4, m) + `<g transform="translate(${e - 2} -4)">${art(BITTEN, PAL)}</g><g transform="translate(${side(m, e, 3)} -6)">${glint(2)}</g>`)

      return world(c, sx, sack + heroG(leanT(lean, dur), who + nug) + flash + tooth + thrown + landed)
    })
  },
}

export const GOLD_DIG_GAGS: Pusher[] = [PICKAXE, MINECART, PANNING, DYNAMITE, MULE, SLUICE, TUNNEL, STAMPMILL, ELEVATOR, NUGGET_TEST]
