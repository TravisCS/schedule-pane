// The "ride" gags for the ETA bar: the sprite keeps the bar moving on wheels, oars and
// hooves. Props are drawn in the sprite's own pixel units (SCALE px each), in a group whose
// origin sits on the track top, so they stay as chunky as he is.
import type { Pusher, PusherCtx } from './pusher-kit'
import { SCALE, at, loop, round, spin } from './pusher-kit'
import type { Expression } from './sprites'

type Rect = [number, number, number, number]

const ROPE = '#c8a165'
const TYRE = '#5f6873'
const STEEL = '#9aa4ae'
const DUST = '#b8a07a'
const WATER = '#4aa3df'
const WOOD = '#8b5e3c'
const RED = '#d1453b'
const BLUE = '#3d8bd9'
const SPARK = '#e8a33d'

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))
function pick<T>(c: PusherCtx, list: T[]): T {
  return list[Math.abs(c.seed) % list.length]!
}

/** Pixel rects ([x, y, w, h], integer units) of one colour, as one compact path. */
const pix = (fill: string, ...rects: Rect[]) => `<path fill="${fill}" d="${rects.map(([x, y, w, h]) => `M${x} ${y}h${w}v${h}h${-w}z`).join('')}"/>`

const RECT = /<rect x="(-?[\d.]+)" y="(-?[\d.]+)" width="([\d.]+)" height="([\d.]+)" fill="([^"]+)"\/>/g

/** Sprite pixels with each run of same-coloured rects merged into one path: the same pixels, far fewer bytes. */
function compact(pixels: string): string {
  const rects = [...pixels.matchAll(RECT)]
  if (rects.map(m => m[0]).join('') !== pixels) return pixels
  let out = ''
  let fill = ''
  let run: Rect[] = []
  for (const m of rects) {
    if (m[5] !== fill && run.length > 0) {
      out += pix(fill, ...run)
      run = []
    }
    fill = m[5]!
    run.push([Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])])
  }
  return run.length > 0 ? out + pix(fill, ...run) : out
}

/** The sprite with a face, compacted. */
const spr = (c: PusherCtx) => (f: Expression) => compact(c.sprite(f))

/** The sprite's body colour (the first rect of its pixels), so added arms and legs match it. */
const bodyOf = (c: PusherCtx) => /fill="([^"]+)"/.exec(c.sprite())?.[1] ?? '#ff7eb6'

/** A group holding animations (spin/loop strings) and the content they move. */
const g = (anims: string, inner: string) => `<g>${anims}${inner}</g>`

/** Content shifted by (x, y) in the current units. */
const tr = (x: number, y: number, inner: string) => `<g transform="translate(${x} ${y})">${inner}</g>`

const kt = (keyTimes?: string) => (keyTimes ? ` keyTimes="${keyTimes}"` : '')

/** Turns through `angles` (degrees, clockwise) about (x, y), on keyTimes, every dur. */
const rot = (angles: number[], x: number, y: number, dur: number, keyTimes?: string) =>
  spin(`type="rotate" values="${angles.map(a => `${a} ${x} ${y}`).join(';')}"${kt(keyTimes)}`, dur)

/** Moves through `steps` ("dx dy;dx dy;..."), on keyTimes, every dur. */
const move = (steps: string, dur: number, keyTimes?: string, begin = 0) => spin(`type="translate" values="${steps}"${kt(keyTimes)}`, dur, begin)

/** A w x h particle at (x, y) that travels `path` with opacities `fade`, both on keyTimes `kts`. */
const bit = (x: number, y: number, w: number, h: number, fill: string, path: string, fade: string, kts: string, dur: number, begin = 0) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" opacity="0">${move(path, dur, kts, begin)}${loop('opacity', fade, dur, begin, `keyTimes="${kts}"`)}</rect>`

/** A speed line (px) streaking `run` px left from x and fading, every dur. */
const streak = (x: number, y: number, w: number, run: number, dur: number, begin: number) =>
  bit(round(x), y, w, 1, STEEL, `0 0;${-run} 0;0 0`, '0;0.9;0', '0;0.9;1', dur, begin)

/** The sprite wearing face `a`, showing face `b` while the discrete `values` (on keyTimes) say 1. */
const moody = (sprite: (f: Expression) => string, a: Expression, b: Expression, values: string, keyTimes: string, dur: number) =>
  sprite(a) + `<g opacity="0">${loop('opacity', values, dur, 0, `calcMode="discrete" keyTimes="${keyTimes}"`)}${sprite(b)}</g>`

/** Where unit point (x, y) of a group placed at (gx, gy) px lands when the group turns `deg` about unit point (ox, oy). */
function turned(gx: number, gy: number, x: number, y: number, ox: number, oy: number, deg: number): [number, number] {
  const r = (deg * Math.PI) / 180
  const dx = x - ox
  const dy = y - oy
  return [gx + (ox + dx * Math.cos(r) - dy * Math.sin(r)) * SCALE, gy + (oy + dx * Math.sin(r) + dy * Math.cos(r)) * SCALE]
}

/** Animates a line's far end through the points given, on keyTimes. */
const ends = (pts: [number, number][], dur: number, keyTimes?: string) =>
  loop('x2', pts.map(p => round(p[0])).join(';'), dur, 0, kt(keyTimes).trim()) + loop('y2', pts.map(p => round(p[1])).join(';'), dur, 0, kt(keyTimes).trim())

/** A rope tied round the bar's leading edge, running to the first of `pts` (px) and following the rest. */
function rope(c: PusherCtx, pts: [number, number][], dur = 1, keyTimes?: string): string {
  const cx = Math.round(c.x)
  const [x, y] = pts[0]!
  return (
    `<line x1="${cx}" y1="${c.trackY + 3}" x2="${round(x)}" y2="${round(y)}" stroke="${ROPE}" stroke-width="1.5">${pts.length > 1 ? ends(pts, dur, keyTimes) : ''}</line>` +
    `<rect x="${cx - 2}" y="${c.trackY - 1}" width="2" height="${c.trackH + 2}" fill="${ROPE}"/>`
  )
}

/** A 9x9 pixel wheel with its top-left at (x, y), its spokes going round once per dur. */
function wheel(x: number, y: number, dur: number): string {
  const ring: Rect[] = [[3, 0, 3, 1], [1, 1, 2, 1], [6, 1, 2, 1], [0, 2, 1, 5], [8, 2, 1, 5], [1, 7, 2, 1], [6, 7, 2, 1], [3, 8, 3, 1], [4, 4, 1, 1]]
  return (
    g(rot([0, 360], x + 4.5, y + 4.5, dur), pix(STEEL, [x + 4, y + 1, 1, 7], [x + 1, y + 4, 7, 1])) +
    pix(TYRE, ...ring.map(([a, b, w, h]): Rect => [x + a, y + b, w, h]))
  )
}

/** A leg from the hip (hx, hy) to a pedal going round (cx, cy) at radius r, once per dur. */
function pedalLeg(hx: number, hy: number, cx: number, cy: number, r: number, dur: number, fill: string, phase: number, opacity = 1): string {
  const pts = Array.from({ length: 9 }, (_, k): [number, number] => {
    const a = ((phase - 90 + 45 * (k % 8)) * Math.PI) / 180
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)]
  })
  const [x2, y2] = pts[0]!
  return `<line x1="${hx}" y1="${hy}" x2="${round(x2)}" y2="${round(y2)}" stroke="${fill}" stroke-width="1.2"${opacity < 1 ? ` opacity="${opacity}"` : ''}>${ends(pts, dur)}</line>`
}

/**
 * A unicycle: he leans into a short tow rope tied under the seat, wheel and pedals turning,
 * arms windmilling, and every couple of seconds a big wobble backwards (with x-eyes).
 */
export const UNICYCLE: Pusher = {
  name: 'unicycle',
  caption: 'wobbling along on a unicycle, towing it on a rope',
  draw: c => {
    const body = bodyOf(c)
    const frame = pick(c, ['#e5534b', '#2fa59a', '#8957e5'])
    const gx = Math.round(c.x + clamp(c.width - c.x - 34, 6, 14))
    const gy = c.trackY
    // The wobble, about the tyre's contact point: positive leans forward into the rope.
    const ANG = [6, 13, 3, 16, -6, 6]
    const KT = '0;0.2;0.4;0.6;0.8;1'
    const DUR = 2.4
    const PED = 0.8
    const tie = ANG.map(a => turned(gx, gy, 4.5, -12, 4.5, 0, a))
    const arms =
      g(rot([20, 60, -15, 45, 75, 20], -2, -21.5, 0.9), pix(body, [-6, -22, 4, 1], [-7, -23, 1, 2])) +
      g(rot([-20, -65, 10, -40, -75, -20], 10, -21.5, 0.7), pix(body, [10, -22, 4, 1], [14, -23, 1, 2]))
    const sweat =
      bit(-3, -25, 1, 2, WATER, '0 0;-2 -2;-4 1;0 0', '0;1;0;0', '0;0.3;0.7;1', 1.2) +
      bit(12, -25, 1, 2, WATER, '0 0;2 -2;4 1;0 0', '0;1;0;0', '0;0.3;0.7;1', 1.2, 0.6)
    const cycle =
      wheel(0, -9, PED) +
      pix(frame, [4, -13, 1, 9]) +
      pedalLeg(6.5, -12, 4.5, -4.5, 2.5, PED, body, 180, 0.75) +
      g(rot([0, 360], 4.5, -4.5, PED), pix(TYRE, [4, -7, 1, 5])) +
      pix(WOOD, [2, -14, 5, 1]) +
      tr(-4, -27, moody(spr(c), 'neutral', 'xeyes', '0;1;0', '0;0.62;0.84', DUR)) +
      pedalLeg(1.5, -12, 4.5, -4.5, 2.5, PED, body, 0) +
      arms +
      sweat
    return rope(c, tie, DUR, KT) + at(gx, gy, g(rot(ANG, 4.5, 0, DUR, KT), cycle), SCALE)
  },
}

/**
 * A bicycle with the bar hitched to its back axle: wheels spinning, legs pumping the pedals,
 * speed lines streaming off behind, and now and then a proud little wheelie.
 */
export const BICYCLE: Pusher = {
  name: 'bicycle',
  caption: 'pedalling a bicycle with it in tow',
  draw: c => {
    const body = bodyOf(c)
    const frame = pick(c, ['#2fa59a', BLUE, '#e5534b'])
    const gx = Math.round(c.x + clamp(c.width - c.x - 37, 6, 18))
    const gy = c.trackY
    // The wheelie, about the back tyre's contact point.
    const W = [0, 0, -14, -14, 0, -3, 0]
    const WKT = '0;0.55;0.64;0.8;0.88;0.94;1'
    const WDUR = 4
    const CRANK = 0.6
    const hitch = W.map(a => turned(gx, gy, -1, -4.5, 4.5, 0, a))
    const bike =
      pix(frame, [5, -5, 5, 1], [9, -11, 1, 6], [5, -6, 1, 1], [6, -7, 1, 1], [7, -8, 1, 1], [8, -9, 1, 1], [9, -10, 8, 1], [11, -6, 2, 1], [13, -7, 1, 1], [14, -8, 1, 1], [15, -9, 2, 1], [17, -12, 1, 4], [18, -8, 1, 4], [16, -13, 3, 1]) +
      pix(STEEL, [-1, -5, 5, 1], [9, -6, 3, 3]) +
      pix(WOOD, [7, -12, 4, 1]) +
      g(rot([0, 360], 10.5, -4.5, CRANK), pix(TYRE, [10, -7, 1, 5]))
    const rider = g(
      move('0 0;0 -1;0 0;0 -1;0 0', CRANK),
      tr(1, -25, moody(spr(c), 'scowl', 'smile', '0;1;0', '0;0.6;0.9', WDUR)) + pix(body, [15, -17, 1, 1], [16, -16, 1, 2], [17, -14, 1, 2]),
    )
    const inner =
      pedalLeg(9, -11, 10.5, -4.5, 2.5, CRANK, body, 180, 0.75) +
      wheel(0, -9, 0.45) +
      wheel(14, -9, 0.45) +
      bike +
      rider +
      pedalLeg(9, -11, 10.5, -4.5, 2.5, CRANK, body, 0) +
      bit(1, -1, 1, 1, DUST, '0 0;-2 -1;-4 -1;0 0', '0;0.8;0;0', '0;0.3;0.8;1', 0.5)
    const sx = gx - 3
    const run = Math.min(14, sx - 7)
    const streaks = run < 4 ? '' : streak(sx - 6, gy - 12, 6, run, 0.6, 0) + streak(sx - 4, gy - 18, 4, run, 0.6, 0.2) + streak(sx - 5, gy - 24, 5, run, 0.6, 0.4)
    return streaks + rope(c, hitch, WDUR, WKT) + at(gx, gy, g(rot(W, 4.5, 0, WDUR, WKT), inner), SCALE)
  },
}

/**
 * A dinghy sitting in the track with the bar on a short painter: he heaves on the oars,
 * leaning into each stroke, the boat surging forward, drops splashing off the blades.
 */
export const ROWBOAT: Pusher = {
  name: 'rowboat',
  caption: 'rowing it upstream in a tiny dinghy',
  draw: c => {
    const [hull, trim] = pick(c, [
      ['#c27c3e', '#e8a85c'],
      [BLUE, '#8cc4f2'],
      ['#2fa59a', '#8fd9cf'],
    ])
    const gx = Math.round(c.x + clamp(c.width - c.x - 34, 5, 12))
    const gy = c.trackY
    const DUR = 1.4
    const KT = '0;0.45;0.55;0.95;1'
    // Oars pivot in the oarlock at (14.5, -4): catch with the blade forward, sweep back, lift out.
    const oar = (dx: number, dy: number, shaft: string, blade: string) =>
      tr(dx, dy, g(move('0 0;0 0;0 -3;0 -3;0 0', DUR, KT) + rot([-40, 35, 35, -40, -40], 14.5, -4, DUR, KT), pix(shaft, [14, -9, 1, 11]) + pix(blade, [13, 0, 3, 3])))
    const boat =
      pix('#8b5a2b', [0, -4, 20, 1], [0, -5, 1, 1], [19, -6, 1, 2], [4, 1, 12, 1]) +
      pix(hull, [1, -3, 18, 1], [2, -1, 16, 1], [3, 0, 14, 1]) +
      pix(trim, [1, -2, 18, 1]) +
      pix(STEEL, [14, -5, 1, 1])
    const rower = g(rot([-12, 10, 10, -12, -12], 10, -4, DUR, KT), tr(2, -16, moody(spr(c), 'neutral', 'smile', '0;1;0', '0;0.55;0.92', DUR * 2)))
    const splash =
      bit(10, 0, 1, 1, WATER, '0 0;0 0;-2 -4;-4 -1;0 0', '0;0;1;0;0', '0;0.45;0.6;0.8;1', DUR) +
      bit(11, 0, 1, 1, WATER, '0 0;0 0;1 -5;2 -2;0 0', '0;0;1;0;0', '0;0.45;0.62;0.82;1', DUR) +
      bit(18, 0, 1, 1, WATER, '0 0;1 -3;2 -1;2 -1;0 0', '0;1;0;0;0', '0;0.08;0.25;0.9;1', DUR) +
      bit(20, 0, 1, 1, WATER, '0 0;1 -1;0 0', '0;1;0', '0;0.5;1', 0.7)
    const wake =
      bit(-2, 0, 2, 1, WATER, '0 0;-3 0;-6 0;0 0', '0;0.9;0;0', '0;0.3;0.9;1', DUR) +
      bit(-1, 1, 2, 1, WATER, '0 0;-3 0;-6 0;0 0', '0;0.9;0;0', '0;0.3;0.9;1', DUR, 0.7)
    const surge = [0, 1.5, 1.5, 0, 0].map((d): [number, number] => [gx + d, gy - 4.5])
    return (
      at(gx, gy, wake, SCALE) +
      rope(c, surge, DUR, KT) +
      at(gx, gy, g(move('0 0;1 0;1 0;0 0;0 0', DUR, KT), oar(1, -1, '#a87a30', '#8b4f1d') + rower + boat + oar(0, 0, '#d9a54a', '#b5651d') + splash), SCALE)
    )
  },
}

const FOOT = '<rect x="4" y="13" width="3" height="2" fill="#1a1a1a"/>'

/**
 * A skateboard: kick, push, and the board's nose bumps the bar's end along (sparks fly), then
 * he glides, grinning, and winds up again. Too near the start to fit behind, he skates out
 * ahead instead with the bar tied to his board's tail.
 */
export const SKATEBOARD: Pusher = {
  name: 'skateboard',
  caption: 'kick-pushing it along with his skateboard',
  draw: c => {
    const body = bodyOf(c)
    const deck = pick(c, ['#4c9be8', '#e5534b', '#8957e5'])
    const cx = Math.round(c.x)
    const behind = cx - 30 >= 8
    const gx = behind ? cx - 30 : cx + 7
    const gy = c.trackY
    const DUR = 1.2
    const KT = '0;0.2;0.32;0.5;0.65;0.85;1'
    const FX = [6, 5, 4, -2, 0, 6, 6]
    const FY = [-6, -4, -2, -2, -5, -6, -6]
    const CK = '0;0.2;0.5;0.7;1'
    const SK = '0;0.32;0.5;0.8;1'
    const board = pix(deck, [0, -5, 1, 1], [1, -4, 18, 1], [19, -5, 1, 1]) + pix(STEEL, [3, -3, 2, 1], [15, -3, 2, 1]) + pix('#e6b422', [3, -2, 2, 2], [15, -2, 2, 2])
    const sprite = (f: Expression) => compact(c.sprite(f).replace(FOOT, ''))
    const rider = g(move('0 0;0 1;0 1;0 0;0 0', DUR, CK) + rot([0, 6, 10, 0, 0], 10, -4, DUR, CK), tr(2, -19, moody(sprite, 'smile', 'scowl', '0;1;0', '0;0.12;0.6', DUR)))
    const leg =
      `<line x1="7.5" y1="-6" x2="7.5" y2="-6" stroke="${body}" stroke-width="1.2">` +
      loop('y1', '-6;-5;-5;-6;-6', DUR, 0, `keyTimes="${CK}"`) +
      ends(FX.map((x, i): [number, number] => [x + 1.5, FY[i]!]), DUR, KT) +
      '</line>'
    const foot = g(move(FX.map((x, i) => `${x - 6} ${FY[i]! + 6}`).join(';'), DUR, KT), pix(c.ink, [6, -6, 3, 1]) + pix(STEEL, [6, -5, 3, 1]))
    const dust =
      bit(-2, -1, 1, 1, DUST, '0 0;0 0;-2 -1;-3 -2;0 0', '0;0;0.9;0;0', '0;0.38;0.55;0.8;1', DUR) +
      bit(0, -1, 1, 1, DUST, '0 0;0 0;-1 -2;-2 -3;0 0', '0;0;0.9;0;0', '0;0.4;0.58;0.82;1', DUR)
    const rig = at(gx, gy, g(move('0 0;0 0;1 0;0 0;0 0', DUR, SK), board + rider + leg + foot + dust), SCALE)
    if (!behind) return rope(c, [0, 0, 1.5, 0, 0].map((d): [number, number] => [gx + d, gy - 4.5]), DUR, SK) + rig
    const PK = '0;0.48;0.56;0.72;1'
    const sparks =
      bit(cx + 1, gy - 9, 2, 2, SPARK, '0 0;0 0;3 -4;4 -6;0 0', '0;0;1;0;0', PK, DUR) +
      bit(cx + 1, gy - 7, 2, 2, SPARK, '0 0;0 0;4 0;6 0;0 0', '0;0;1;0;0', PK, DUR) +
      bit(cx + 1, gy - 5, 2, 2, SPARK, '0 0;0 0;3 3;4 4;0 0', '0;0;1;0;0', PK, DUR)
    const run = Math.min(10, gx - 6)
    const streaks = run < 4 ? '' : streak(gx - 3, gy - 14, 4, run, 0.6, 0) + streak(gx - 2, gy - 8, 3, run, 0.6, 0.3)
    return streaks + rig + sparks
  },
}

/**
 * A pony on a trace rope trots ahead with him riding, bouncing in the saddle and dangling a
 * carrot on a stick just out of the pony's reach.
 */
export const PONY: Pusher = {
  name: 'pony',
  caption: 'riding a pony that tows it, steering with a carrot on a stick',
  draw: c => {
    const [coat, shade, mane] = pick(c, [
      ['#d9a65a', '#b0823c', '#f3e6c0'],
      ['#c47a45', '#9a5a2e', '#ecd9a0'],
      ['#a3a9b1', '#7d848d', '#5d6470'],
    ])
    const hoof = '#6e5a48'
    const gx = Math.round(Math.min(c.x + clamp(c.width - c.x - 43, 6, 16), c.width - 41)) // the swinging carrot stays in
    const gy = c.trackY
    const T = 0.5
    const BOB = [-1, 0, -1, 0, -1]
    const leg = (x: number, fill: string, a: number) => g(rot([a, -a, a], x + 1, -6, T), pix(fill, [x, -6, 2, 5]) + pix(hoof, [x, -1, 2, 1]))
    const head = g(
      rot([0, -6, 0], 16, -16, T),
      pix(coat, [17, -19, 5, 3], [17, -21, 1, 2]) + pix(shade, [20, -17, 3, 2]) + pix(c.ink, [18, -18, 1, 1], [22, -17, 1, 1]) + pix(mane, [18, -20, 1, 1]),
    )
    const pony =
      leg(2, shade, 20) +
      leg(13, shade, -20) +
      g(rot([0, 18, -6, 0], 1, -11, T, '0;0.3;0.7;1'), pix(mane, [-1, -11, 2, 1], [-2, -10, 2, 2], [-2, -8, 1, 2])) +
      pix(coat, [1, -11, 16, 4], [14, -14, 4, 3], [15, -17, 4, 3]) +
      pix(shade, [2, -7, 14, 1]) +
      pix(mane, [13, -14, 1, 3], [14, -17, 1, 3], [15, -18, 2, 1]) +
      head +
      pix(ROPE, [1, -9, 13, 1]) +
      pix(RED, [14, -12, 1, 4]) +
      pix(BLUE, [4, -12, 8, 2]) +
      leg(4, coat, -20) +
      leg(15, coat, 20)
    const carrot = g(
      rot([-14, 14, -14], 25, -23, 1),
      `<line x1="25" y1="-23" x2="25" y2="-21" stroke="${STEEL}" stroke-width="0.5"/>` + pix('#3fb950', [24, -21, 2, 1]) + pix('#f08a24', [24, -20, 2, 2], [24, -18, 1, 1]),
    )
    const rider = g(
      move('0 0;0 -2;0 0', T, '0;0.4;1'),
      tr(0, -25, spr(c)('smile')) +
        `<line x1="14" y1="-16" x2="20" y2="-16" stroke="#a0522d" stroke-width="0.6"/>` +
        `<line x1="14" y1="-17" x2="25" y2="-23" stroke="${WOOD}" stroke-width="1"/>` +
        carrot,
    )
    const dust =
      bit(3, -1, 1, 1, DUST, '0 0;-2 -1;-4 -2;0 0', '0;0.8;0;0', '0;0.3;0.8;1', T) +
      bit(14, -1, 1, 1, DUST, '0 0;-2 -1;-4 -2;0 0', '0;0.8;0;0', '0;0.3;0.8;1', T, T / 2)
    const tie = BOB.map((b): [number, number] => [gx + 1.5, gy + (b - 8.5) * SCALE])
    return rope(c, tie, T) + at(gx, gy, dust + g(move(BOB.map(b => `0 ${b}`).join(';'), T), pony + rider), SCALE)
  },
}

export const RIDE_GAGS: Pusher[] = [UNICYCLE, BICYCLE, ROWBOAT, SKATEBOARD, PONY]
