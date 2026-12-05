// The "pull" gags for the ETA bar: the sprite stands ahead of the bar's leading edge and
// hauls it forward: on a tug-of-war rope, a fishing line, a giant magnet, a lasso, a winch.
// Each is drawn from where the edge is, and every animation is a seamless SMIL loop.
import type { Pusher, PusherCtx } from './pusher-kit'
import { SCALE, at, px, round } from './pusher-kit'
import type { Expression } from './sprites'

/** The sprite's group starts this far above the track top, so its feet (grid rows 13 and 14) stand on it. */
const FEET = 15 * SCALE

const ROPE = '#b5894e'
const ROPE_DARK = '#7f5d2e'
const DUST = '#b8a07a'
const SWEAT = '#4fa3e0'
const STAR = '#f2a20c'
const RED = '#e5484d'
const STEEL = '#9aa0a6'
const FIELD = '#8b7cf6'

/** A keyframe: `t` is its time as a fraction of the loop; the other fields are whatever a gag animates. */
type Key = Record<string, number>

const n = (v: number) => String(round(v))
const pt = (x: number, y: number) => `${n(x)} ${n(y)}`
const f = (k: Key, field: string) => k[field] ?? 0

/** Fills each keyframe's missing fields from the one before, so timelines can be written sparsely. */
function carry(keys: Key[]): Key[] {
  let prev: Key = {}
  return keys.map(k => (prev = { ...prev, ...k }))
}

/** Loops forever; a begin offset is never negative (the app ignores those). */
const timing = (dur: number, begin = 0) => `dur="${dur}s"${begin > 0 ? ` begin="${begin}s"` : ''} repeatCount="indefinite"`
const keyTimes = (keys: Key[]) => keys.map(k => +f(k, 't').toFixed(3)).join(';')

/** An attribute that runs through keyframes on a loop of `dur` s. */
const kAnim = (attr: string, keys: Key[], value: (k: Key) => string, dur: number) =>
  `<animate attributeName="${attr}" values="${keys.map(value).join(';')}" keyTimes="${keyTimes(keys)}" ${timing(dur)}/>`

/** A transform that runs through keyframes, added to the element's others. */
const kMove = (type: string, keys: Key[], value: (k: Key) => string, dur: number) =>
  `<animateTransform attributeName="transform" type="${type}" values="${keys.map(value).join(';')}" keyTimes="${keyTimes(keys)}" ${timing(dur)} additive="sum"/>`

/** An attribute through `values`, evenly spaced unless `extra` gives keyTimes. */
const anim = (attr: string, values: string, dur: number, begin = 0, extra = '') =>
  `<animate attributeName="${attr}" values="${values}" ${timing(dur, begin)}${extra}/>`

const move = (values: string, dur: number, begin = 0, extra = '') =>
  `<animateTransform attributeName="transform" type="translate" values="${values}" ${timing(dur, begin)}${extra} additive="sum"/>`

const jiggle = (amount: number, dur: number) => move(`0 0;${-amount} 0;0 0;${amount} 0;0 0`, dur)

const kt = (v: number) => +v.toFixed(3)

/** `inner`, shown only from fraction `on` to `off` of the loop (or hidden then, when `hide`). */
const gate = (inner: string, dur: number, on: number, off: number, hide = false) =>
  `<g opacity="${hide ? 1 : 0}"><animate attributeName="opacity" calcMode="discrete" values="${hide ? '1;0;1' : '0;1;0'}" keyTimes="0;${on};${off}" ${timing(dur)}/>${inner}</g>`

/** `inner`, flashed on at each pair of fractions [on, off, on, off, ...] of the loop. */
const blink = (inner: string, dur: number, times: number[]) =>
  `<g opacity="0"><animate attributeName="opacity" calcMode="discrete" values="0;${times.map((_, i) => (i % 2 ? 0 : 1)).join(';')}" keyTimes="0;${times.map(kt).join(';')}" ${timing(dur)}/>${inner}</g>`

/** The pivot he leans about: his heels when leaning back (positive), his toes when lurching forward. */
const pivot = (a: number) => (a < 0 ? 5 : 11)

/** Where a point of the sprite's 16-px grid lands, for the sprite at (sx, sy) leaned `a` degrees and shifted (dx, dy) grid px. */
function onSprite(sx: number, sy: number, gx: number, gy: number, k: Key): [number, number] {
  const a = f(k, 'a')
  const r = (a * Math.PI) / 180
  const ox = pivot(a)
  const ux = gx - ox
  const uy = gy - 15
  return [
    sx + (ox + ux * Math.cos(r) - uy * Math.sin(r) + f(k, 'dx')) * SCALE,
    sy + (15 + ux * Math.sin(r) + uy * Math.cos(r) + f(k, 'dy')) * SCALE,
  ]
}

/** A timeline's lean and hop, as transforms for the sprite's group (shift applied after the lean). */
const pose = (keys: Key[], dur: number) =>
  kMove('translate', keys, k => pt(f(k, 'dx'), f(k, 'dy')), dur) +
  kMove('rotate', keys, k => `${n(f(k, 'a'))} ${pivot(f(k, 'a'))} 15`, dur)

/** The sprite with its left edge at sx and its feet on the track, `motion` inside its group. */
const body = (c: PusherCtx, sx: number, motion: string, inner: string) =>
  at(sx, c.trackY - FEET, `<g>${motion}${inner}</g>`, SCALE)

const rects = (s: string) => s.match(/<rect[^>]*\/>/g) ?? []

/**
 * The sprite wearing `base`, its face swapped for `alt` from fraction `on` to `off` of the
 * loop. Only the face pixels are doubled: the sprite's rects common to both faces (body,
 * costume, feet) are drawn once.
 */
function faces(c: PusherCtx, base: Expression, alt: Expression, dur: number, on: number, off: number) {
  const s = c.sprite(base)
  const a = rects(s)
  const b = rects(c.sprite(alt))
  if (a.join('') !== s) return s + gate(c.sprite(alt), dur, on, off)
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i += 1
  let j = 0
  while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j += 1
  const mid = (r: string[]) => r.slice(i, r.length - j).join('')
  return a.slice(0, i).join('') + gate(mid(a), dur, on, off, true) + gate(mid(b), dur, on, off) + a.slice(a.length - j).join('')
}

/** `shape` drifting by (dx, dy) as it fades in and out, every `dur` s; it slips back unseen. */
const drift = (shape: string, dx: number, dy: number, dur: number, begin: number) =>
  `<g opacity="0">${anim('opacity', '0;0.9;0;0', dur, begin, ' keyTimes="0;0.15;0.85;1"')}${move(`0 0;${pt(dx, dy)};0 0`, dur, begin, ' keyTimes="0;0.85;1"')}${shape}</g>`

const puff = (x: number, y: number, dx: number, dy: number, dur: number, begin: number) =>
  drift(`<circle cx="${n(x)}" cy="${n(y)}" r="2" fill="${DUST}">${anim('r', '1;3;1', dur, begin, ' keyTimes="0;0.85;1"')}</circle>`, dx, dy, dur, begin)

const drop = (x: number, y: number, dx: number, dy: number, dur: number, begin: number) =>
  drift(px(Math.round(x), Math.round(y), 2, 3, SWEAT), dx, dy, dur, begin)

/** Two dizzy stars circling round (x, y). */
const stars = (x: number, y: number) =>
  [0, 0.35]
    .map(b => `<g><animateMotion path="M5 0A5 2 0 1 1 -5 0A5 2 0 1 1 5 0" ${timing(0.7, b)}/>${px(Math.round(x) - 1, Math.round(y), 3, 1, STAR)}${px(Math.round(x), Math.round(y) - 1, 1, 3, STAR)}</g>`)
    .join('')

/** A poof of dust at (x, y) at fraction t0 of the loop. */
const burst = (x: number, y: number, dur: number, t0: number) =>
  `<g fill="${DUST}" opacity="0.8">` +
  gate([[-5, 0, 1.5], [-1, -2, 2], [3, -1, 1.5], [6, 0, 1]].map(([dx, dy, r]) => `<circle cx="${n(x + dx!)}" cy="${n(y + dy!)}" r="${r}"/>`).join(''), dur, t0, kt(t0 + 0.1)) +
  '</g>'

/** A spray of sparks round (x, y). */
const sparks = (x: number, y: number) =>
  [[-5, -8], [3, -9], [-8, 0], [6, 3], [-4, 6], [1, 8]].map(([dx, dy]) => px(x + dx!, y + dy!, 2, 2, STAR)).join('')

/** A crank arm from (0, 0) and its knob, going once round radius r every `dur` s (clockwise when dir is 1). */
function crank(r: number, dur: number, dir: number, knob: number, width: number, grip = 0) {
  const xs: string[] = []
  const ys: string[] = []
  const kx: string[] = []
  const ky: string[] = []
  for (let i = 0; i <= 8; i += 1) {
    const a = (dir * 2 * Math.PI * i) / 8
    const x = r * Math.cos(a)
    const y = r * Math.sin(a)
    xs.push(n(x))
    ys.push(n(y))
    kx.push(n(x - knob / 2))
    ky.push(n(y - knob / 2))
  }
  return (
    `<line x1="0" y1="0" x2="${xs[0]}" y2="${ys[0]}" stroke="${STEEL}" stroke-width="${width}">${anim('x2', xs.join(';'), dur)}${anim('y2', ys.join(';'), dur)}</line>` +
    `<rect x="${kx[0]}" y="${ky[0]}" width="${knob + grip}" height="${knob}" fill="${RED}">${anim('x', kx.join(';'), dur)}${anim('y', ky.join(';'), dur)}</rect>`
  )
}

/** A rope band tied round the bar's end, its knot on top. */
const knot = (c: PusherCtx) => {
  const X = Math.round(c.x)
  return px(X - 3, c.trackY - 1, 3, c.trackH + 2, ROPE) + px(X - 3, c.trackY + 2, 3, 1, ROPE_DARK) + px(X - 2, c.trackY - 2, 2, 2, ROPE_DARK)
}

/** A path that runs through keyframes. */
const kPath = (keys: Key[], d: (k: Key) => string, dur: number, stroke: string, width: number) =>
  `<path d="${d(keys[0]!)}" fill="none" stroke="${stroke}" stroke-width="${width}">${kAnim('d', keys, d, dur)}</path>`

/** A straight line from a fixed (x1, y1) to an end that runs through keyframes. */
const kLine = (x1: number, y1: number, keys: Key[], end: (k: Key) => [number, number], dur: number, stroke: string, width: number) => {
  const [x2, y2] = end(keys[0]!)
  return (
    `<line x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}" stroke="${stroke}" stroke-width="${width}">` +
    kAnim('x2', keys, k => n(end(k)[0]), dur) +
    kAnim('y2', keys, k => n(end(k)[1]), dur) +
    '</line>'
  )
}

/**
 * Tug-of-war: a rope from the bar's end to his fists, and he leans way back on it, feet
 * scrabbling and dust flying, heave after heave, until one heave too many lands him on
 * his bottom, feet in the air and stars round his head. Then he bounces back up.
 */
const TUG: Pusher = {
  name: 'tug',
  caption: 'winning a one-man tug-of-war against it',
  draw: c => {
    const T = 3.2
    const sx = Math.min(c.x + 28, c.width - 36)
    const sy = c.trackY - FEET
    const keys = carry([
      { t: 0, a: 22, dy: 0 },
      { t: 0.07, a: 27 },
      { t: 0.14, a: 21 },
      { t: 0.21, a: 27 },
      { t: 0.28, a: 21 },
      { t: 0.35, a: 27 },
      { t: 0.42, a: 21 },
      { t: 0.5, a: 31 }, // one almighty heave...
      { t: 0.55, a: 62 }, // ...and he's on his bottom
      { t: 0.59, a: 52, dy: -2.5 },
      { t: 0.63, a: 62, dy: 0 },
      { t: 0.77, a: 60 },
      { t: 0.83, a: 6, dy: -3 }, // springs back up
      { t: 0.89, a: 28, dy: 0 },
      { t: 0.95, a: 20 },
      { t: 1, a: 22 },
    ])
    const [hx, hy] = onSprite(sx, sy, 8, 2, { a: 24 })
    const [qx, qy] = onSprite(sx, sy, 8, 2, { a: 60 })
    return (
      puff(sx + 13, c.trackY - 1.5, -7, -3, 0.8, 0) +
      puff(sx + 15, c.trackY - 1.5, -8, -2, 0.8, 0.4) +
      burst(sx + 20, c.trackY - 2, T, 0.55) +
      kLine(Math.round(c.x) + 1, c.trackY + 2.5, keys, k => onSprite(sx, sy, 2.5, 8.5, k), T, ROPE, 2) +
      knot(c) +
      body(c, sx, pose(keys, T), `<g>${jiggle(0.7, 0.4)}${faces(c, 'scowl', 'xeyes', T, 0.555, 0.83)}</g>`) +
      gate(drop(hx - 3, hy - 1, -5, -6, 0.6, 0.1), T, 0.52, 0.9, true) +
      gate(stars(qx - 2, qy - 7), T, 0.6, 0.8)
    )
  },
}

/**
 * Fishing: rod up, line taut to a hook on the bar's end, reel handle whirring. He reels
 * happily until the catch bites back and drags him forward onto his toes ("!"), then he
 * heaves it in with a big bend of the rod.
 */
const FISHING: Pusher = {
  name: 'fishing',
  caption: 'reeling it in on a fishing line',
  draw: c => {
    const T = 3
    const X = Math.round(c.x)
    const sx = Math.min(c.x + 26, c.width - 29)
    const sy = c.trackY - FEET
    const rod = ['#3d7bd9', '#2f9e6e'][c.seed % 2]!
    // The rod is drawn in his own grid, so it leans with him; its tip bends by (tx, ty), bowing by b.
    const keys = carry([
      { t: 0, a: 8, dx: 0, tx: 0, ty: 0, b: 2 },
      { t: 0.1, a: 13, tx: -0.7, ty: 1.3, b: 3 },
      { t: 0.2, a: 8, tx: 0, ty: 0, b: 2 },
      { t: 0.3, a: 13, tx: -0.7, ty: 1.3, b: 3 },
      { t: 0.4, a: 8, tx: 0, ty: 0, b: 2 },
      { t: 0.5, a: 13, tx: -0.7, ty: 1.3, b: 3 },
      { t: 0.56, a: 8, tx: 0, ty: 0, b: 2 },
      { t: 0.6, a: -12, dx: -2, tx: -3, ty: 6, b: 6 }, // it bites back: he's dragged onto his toes
      { t: 0.66, a: -6, dx: -2.5, tx: -2, ty: 4.5, b: 5 },
      { t: 0.71, a: -13, dx: -3, tx: -3, ty: 6, b: 6 },
      { t: 0.8, a: 20, dx: 0, tx: 0.7, ty: 0, b: 0.5 }, // HEAVE
      { t: 0.88, a: 11, tx: 0, b: 2.5 },
      { t: 1, a: 8, b: 2 },
    ])
    const tipX = round((X + 10 - sx) / SCALE)
    const tipY = -6.5
    const rodD = (k: Key) => {
      const tx = tipX + f(k, 'tx')
      const ty = tipY + f(k, 'ty')
      const len = Math.hypot(tx - 2, ty - 9)
      const b = f(k, 'b')
      return `M2 9Q${pt((2 + tx) / 2 - ((ty - 9) / len) * b, (9 + ty) / 2 + ((tx - 2) / len) * b)} ${pt(tx, ty)}`
    }
    const hook = px(X + 1, c.trackY - 4, 1, 10, STEEL) + px(X - 1, c.trackY + 6, 3, 1, STEEL) + px(X - 1, c.trackY + 4, 1, 2, STEEL)
    const tackle =
      kPath(keys, rodD, T, rod, 1) +
      `<path d="M2.5 10L4 13" stroke="${ROPE}" stroke-width="2"/>` +
      `<g transform="translate(0.5 11)"><circle r="1.7" fill="${STEEL}" stroke="${c.ink}" stroke-width="0.7"/>${crank(2.4, 0.5, -1, 1.4, 0.7)}</g>`
    const [ex, ey] = onSprite(sx, sy, 8, 0, keys[7]!)
    return (
      kLine(X + 1.5, c.trackY - 4, keys, k => onSprite(sx, sy, tipX + f(k, 'tx'), tipY + f(k, 'ty'), k), T, STEEL, 1) +
      hook +
      body(c, sx, pose(keys, T), faces(c, 'smile', 'scowl', T, 0.58, 0.9) + tackle) +
      gate(px(Math.round(ex), 4, 2, 6, RED) + px(Math.round(ex), 11, 2, 2, RED), T, 0.6, 0.76) +
      gate(drop(ex + 4, ey + 2, 5, -6, 0.6, 0) + drop(ex + 2, ey, 1, -7, 0.6, 0.3), T, 0.6, 0.86) +
      burst(sx + 10, c.trackY - 1, T, 0.79)
    )
  },
}

/**
 * A giant red horseshoe magnet held low, its mouth on the bar's end: field lines pulse
 * through the edge, filings zip across and the edge strains toward it. Then CLANK: the
 * magnet slams onto the bar with him attached, he heaves and heaves, and POP, it comes off
 * and he flies back.
 */
const MAGNET: Pusher = {
  name: 'magnet',
  caption: 'luring it along with a giant magnet',
  draw: c => {
    const T = 3.2
    const X = Math.round(c.x)
    const sx = Math.min(c.x + 28, c.width - 31)
    const sy = c.trackY - FEET
    const mx = Math.round(sx - 10) // the poles' left edge
    const my = c.trackY + c.trackH / 2 - 4.5 * SCALE // so the mouth is on the bar
    const zip = X - 3 - mx // slams on, swallowing the bar's end
    const over = Math.max(0, Math.min(6, c.width - (sx + 32))) // how far he can fly back, leaning, and stay in
    const keys = carry([
      { t: 0, a: 4, z: 0, dy: 0 },
      { t: 0.12, a: 7 },
      { t: 0.24, a: 4 },
      { t: 0.36, a: 7 },
      { t: 0.48, a: 4 },
      { t: 0.53, a: 9 }, // it tugs back...
      { t: 0.57, a: -10, z: 1 }, // CLANK
      { t: 0.6, a: -4 },
      { t: 0.64, a: 16 },
      { t: 0.68, a: 10 },
      { t: 0.72, a: 20 },
      { t: 0.76, a: 12 },
      { t: 0.8, a: 24 },
      { t: 0.83, a: 24, z: -1, dy: -2 }, // POP, and he flies back
      { t: 0.88, a: -5, z: 0, dy: 0 },
      { t: 0.93, a: 7 },
      { t: 1, a: 4 },
    ])
    const zx = (k: Key) => n(f(k, 'z') > 0 ? f(k, 'z') * zip : -f(k, 'z') * over)
    const magnet =
      px(-1, -1, 9, 4, c.ink) + px(-1, 6, 9, 4, c.ink) + px(6, 0, 4, 9, c.ink) +
      px(0, 0, 8, 3, RED) + px(0, 6, 8, 3, RED) + px(7, 1, 2, 7, RED) +
      px(2, 0, 5, 1, '#ff8a8f') +
      px(0, 0, 2, 3, STEEL) + px(0, 6, 2, 3, STEEL)
    const y1 = my + 1.5 * SCALE
    const y2 = my + 7.5 * SCALE
    const arc = (L: number) => `M${pt(mx, y1)}Q${pt(2 * L - mx, (y1 + y2) / 2)} ${pt(mx, y2)}`
    const arcEl = (near: number, far: number, begin: number) =>
      `<path d="${arc(near)}" fill="none" stroke="${FIELD}" stroke-width="1.5">${anim('d', `${arc(near)};${arc(far)};${arc(near)}`, 0.8, begin)}${anim('opacity', '1;0.3;1', 0.8, begin)}</path>`
    const filing = (y: number, begin: number) =>
      `<rect x="${X}" y="${n(y)}" width="2" height="2" fill="${STEEL}" opacity="0">${anim('x', `${X};${mx - 1};${X}`, 0.6, begin, ' keyTimes="0;0.8;1"')}${anim('opacity', '0;1;1;0;0', 0.6, begin, ' keyTimes="0;0.1;0.7;0.8;1"')}</rect>`
    const lure =
      arcEl(X + 2, X - 3, 0) +
      arcEl(X - 1, X - 6, 0.4) +
      `<rect x="${X - 2}" y="${c.trackY}" width="2" height="${c.trackH}" fill="${c.fill}">${anim('width', '2;4;3;5;2', 0.4)}</rect>` +
      (mx - X > 5 ? filing(y1, 0) + filing(y2 - 2, 0.3) : '')
    return (
      gate(lure, T, 0.565, 0.86, true) +
      `<g>${kMove('translate', keys, k => `${zx(k)} 0`, T)}${jiggle(0.6, 0.4)}` +
      body(c, sx, pose(keys, T), faces(c, 'smile', 'scowl', T, 0.56, 0.86)) +
      kLine(mx + 11.3, my, keys, k => onSprite(sx, sy, 2, 9.5, k), T, STEEL, 2) +
      at(mx, my, magnet, SCALE) +
      '</g>' +
      blink(sparks(X, c.trackY + 2), T, [0.57, 0.64, 0.83, 0.88])
    )
  },
}

/**
 * A lasso: the loop twirls over his head, the rope swinging round with it; he lets fly,
 * it sails over and drops round the bar's end, cinches, and he yanks, yanks, yanks. Then
 * it slips off and whips back overhead for another go.
 */
const LASSO: Pusher = {
  name: 'lasso',
  caption: 'roping it like a rodeo star',
  draw: c => {
    const T = 3.6
    const X = Math.round(c.x)
    const sx = Math.min(c.x + 30, c.width - 33)
    const sy = c.trackY - FEET
    const ox = sx + 17
    const oy = 11
    const twirl: Key[] = []
    for (let i = 0; i <= 4; i += 1) {
      twirl.push({ t: i * 0.05, th: i * 90, rx: i % 2 ? 6 : 9, ry: i % 2 ? 3.5 : 2.5, lx: ox, ly: oy, up: 1, a: 0, dy: 0, sag: 0 })
    }
    const keys = carry([
      ...twirl,
      { t: 0.24, a: 8, th: 450, lx: ox + 1, ly: oy - 1, rx: 8, ry: 2.5 }, // wind up...
      { t: 0.28, a: -10, dy: -1.5, up: 0, th: 0, lx: (sx + X) / 2 + 3, ly: 5, rx: 6, ry: 3, sag: 5 }, // ...let fly
      { t: 0.32, a: -4, dy: 0, lx: X + 3, ly: 28, rx: 4, ry: 4, sag: 4 },
      { t: 0.35, a: 0, lx: X - 1, ly: c.trackY + c.trackH / 2, rx: 3, ry: 5.5, sag: 2 }, // over the end
      { t: 0.38, a: 14, rx: 2, ry: 4.5, sag: 0 }, // cinched
      { t: 0.44, a: 26 },
      { t: 0.5, a: 14 },
      { t: 0.56, a: 27 },
      { t: 0.62, a: 14 },
      { t: 0.68, a: 28 },
      { t: 0.74, a: 15 },
      { t: 0.8, a: 29 },
      { t: 0.85, a: 16 },
      { t: 0.89, a: 6, lx: X + 4, ly: 33, rx: 4, ry: 4, sag: 3 }, // slips off
      { t: 0.95, a: 0, up: 1, lx: sx + 10, ly: 8, rx: 7, ry: 3, sag: 2, th: 270 },
      { t: 1, lx: ox, ly: oy, rx: 9, ry: 2.5, sag: 0, th: 360 },
    ])
    const ropeD = (k: Key) => {
      const up = f(k, 'up')
      const [hx, hy] = onSprite(sx, sy, 2.5 + 11 * up, 8.5 - 3 * up, k)
      const th = (f(k, 'th') * Math.PI) / 180
      const ax = f(k, 'lx') + f(k, 'rx') * Math.cos(th)
      const ay = f(k, 'ly') + f(k, 'ry') * Math.sin(th)
      return `M${pt(hx, hy)}Q${pt((hx + ax) / 2, (hy + ay) / 2 + f(k, 'sag'))} ${pt(ax, ay)}`
    }
    const k0 = keys[0]!
    const loopEl =
      `<ellipse cx="${n(f(k0, 'lx'))}" cy="${oy}" rx="9" ry="2.5" fill="none" stroke="${ROPE}" stroke-width="1.5">` +
      kAnim('cx', keys, k => n(f(k, 'lx')), T) +
      kAnim('cy', keys, k => n(f(k, 'ly')), T) +
      kAnim('rx', keys, k => n(f(k, 'rx')), T) +
      kAnim('ry', keys, k => n(f(k, 'ry')), T) +
      '</ellipse>'
    const whoosh = `<path d="M${pt(ox - 12, oy - 3)}q-2 3 0 6M${pt(ox + 12, oy - 3)}q2 3 0 6" fill="none" stroke="${STEEL}" stroke-width="1"/>`
    return (
      loopEl +
      kPath(keys, ropeD, T, ROPE, 1.5) +
      body(c, sx, pose(keys, T), faces(c, 'smile', 'scowl', T, 0.36, 0.88)) +
      gate(whoosh, T, 0.23, 1, true) +
      gate(
        puff(sx + 13, c.trackY - 1.5, -7, -3, 0.6, 0) + puff(sx + 15, c.trackY - 1.5, -8, -2, 0.6, 0.3),
        T,
        0.38,
        0.86,
      )
    )
  },
}

/**
 * A winch: rope from the bar's end onto a drum, and he cranks the handle so hard his whole
 * body goes round with it, until the handle gets away from him, whizzes back and bowls him
 * over. He lies there seeing stars, legs still cranking, then hops up and grabs it again.
 */
const WINCH: Pusher = {
  name: 'winch',
  caption: 'winching it in with a hand crank',
  draw: c => {
    const T = 4
    const C = 0.8 // one turn of the crank; five fit the loop
    const X = Math.round(c.x)
    const wx = Math.round(Math.min(c.x + 20, c.width - 36)) // the drum's axle, with room for him to be bowled over
    const wy = c.trackY - 9
    const sx = wx + 1.5
    const sy = c.trackY - FEET
    const keys = carry([
      { t: 0, a: 0, dy: 0 },
      { t: 0.6, a: 0 },
      { t: 0.63, a: 32 }, // the handle gets away from him and bowls him over
      { t: 0.67, a: 26, dy: -1.5 },
      { t: 0.7, a: 32, dy: 0 },
      { t: 0.82, a: 30 },
      { t: 0.87, a: -6, dy: -3 }, // up he gets
      { t: 0.92, a: 0, dy: 0 },
      { t: 1, a: 0 },
    ])
    const slack = carry([{ t: 0, s: 0 }, { t: 0.6 }, { t: 0.64, s: 6 }, { t: 0.9 }, { t: 0.94, s: 0 }, { t: 1 }])
    const x0 = X + 1
    const y0 = c.trackY + 2.5
    const x1 = wx - 3
    const y1 = wy + 5.5
    const ropeD = (k: Key) => `M${pt(x0, y0)}Q${pt((x0 + x1) / 2, (y0 + y1) / 2 + f(k, 's'))} ${pt(x1, y1)}`
    const tick =
      `<g opacity="0">${anim('opacity', '0;1;1;0;0', C, 0, ' keyTimes="0;0.1;0.8;0.9;1"')}${move(`0 0;${pt(x1 - x0, y1 - y0)};0 0`, C, 0, ' keyTimes="0;0.9;1"')}${px(x0 - 1, round(y0 - 1), 2, 2, ROPE_DARK)}</g>`
    // His body goes round with the handle, so his fist stays on its grip.
    const orbit: string[] = []
    for (let i = 0; i <= 8; i += 1) orbit.push(pt(2 * Math.cos((-Math.PI * i) / 4), 2 * Math.sin((-Math.PI * i) / 4)))
    const winch =
      px(wx - 5, wy + 5, 3, 4, '#7d8590') + px(wx + 2, wy + 5, 3, 4, '#7d8590') + px(wx - 7, wy + 7, 14, 2, '#5b636e') +
      `<circle cx="${wx}" cy="${wy}" r="6" fill="${ROPE}" stroke="${c.ink}" stroke-width="1.5"/>` +
      `<circle cx="${wx}" cy="${wy}" r="3.5" fill="none" stroke="${ROPE_DARK}" stroke-width="1"/><circle cx="${wx}" cy="${wy}" r="1.5" fill="${STEEL}"/>`
    const still = `<path d="M${wx} ${wy}v3" stroke="${STEEL}" stroke-width="1.5"/>${px(wx - 1, wy + 2, 6.5, 2, RED)}`
    const whoosh = `<path d="M${pt(wx - 9, wy - 3)}Q${pt(wx, wy - 13)} ${pt(wx + 9, wy - 3)}" fill="none" stroke="${STEEL}" stroke-width="1"/>`
    const [qx, qy] = onSprite(sx, sy, 8, 2, { a: 32 })
    return (
      kPath(slack, ropeD, T, ROPE, 2) +
      knot(c) +
      body(c, sx, pose(keys, T), `<g>${move(orbit.join(';'), C)}${faces(c, 'scowl', 'xeyes', T, 0.62, 0.86)}</g>`) +
      winch +
      gate(`<g transform="translate(${wx} ${wy})">${crank(3, C, -1, 2, 1.5, 4.5)}</g>` + tick, T, 0.6, 0.92, true) +
      gate(still, T, 0.6, 0.92) +
      gate(whoosh, T, 0.6, 0.68) +
      burst(sx + 20, c.trackY - 1, T, 0.63) +
      gate(stars(qx - 2, qy - 7), T, 0.66, 0.84)
    )
  },
}

export const PULL_GAGS: Pusher[] = [TUG, FISHING, MAGNET, LASSO, WINCH]
