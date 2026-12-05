// The silly gags: five daft ways for the ETA bar's sprite to keep the bar moving. He
// straps on a jetpack, blasts it with a leaf blower, runs in a hamster wheel bolted to it,
// floats it along under balloons, and shoves it for dear life with a crocodile at his heels.
// Near the start there is no room behind the leading edge, so the gags that work from
// behind turn round and tow it on a rope (or suck it along) from in front instead.
import type { Pusher, PusherCtx } from './pusher-kit'
import { SCALE, SIZE, at, px, round } from './pusher-kit'
import type { Expression } from './sprites'

const METAL = '#7d8794'
const DARK_METAL = '#5b636e'
const ROPE = '#c49a6c'
const KNOT = '#a07850'
const SWEAT = '#5ab4f0'
const SMOKE = '#9a9a9a'
const DUST = '#b8a07a'
const GOLD = '#e0b04a'

// Compact SMIL: every animation loops forever and starts at 0 unless a positive begin is given.
const rep = (dur: number, begin: number) => ` dur="${dur}s"${begin > 0 ? ` begin="${round(begin)}s"` : ''} repeatCount="indefinite"`
const anim = (attr: string, values: string, dur: number, begin = 0, extra = '') =>
  `<animate attributeName="${attr}" values="${values}"${extra ? ' ' + extra : ''}${rep(dur, begin)}/>`
/** A transform animation added to the element's own transform (so several compose). */
const tf = (type: string, values: string, dur: number, begin = 0, extra = '') =>
  `<animateTransform attributeName="transform" type="${type}" values="${values}"${extra ? ' ' + extra : ''}${rep(dur, begin)} additive="sum"/>`
const keys = (...t: number[]) => `keyTimes="${t.map(v => Math.round(v * 1000) / 1000).join(';')}"`
const pt = (x: number, y: number) => `${round(x)} ${round(y)}`

/** Shows each frame in turn (discrete), one `dur` loop for all of them. */
function frames(list: string[], dur: number): string {
  const n = list.length
  const times = keys(...list.map((_, i) => i / n), 1)
  return list
    .map((f, i) => {
      const values = [...list.map((_, j) => (j === i ? 1 : 0)), i === 0 ? 1 : 0].join(';')
      return `<g${i ? ' opacity="0"' : ''}>${anim('opacity', values, dur, 0, `calcMode="discrete" ${times}`)}${f}</g>`
    })
    .join('')
}

/** Skews its (sprite-local) content about the feet: negative leans forward, positive back. */
const lean = (values: string, dur: number, inner: string) =>
  `<g transform="translate(8 15)"><g>${tf('skewX', values, dur)}<g transform="translate(-8 -15)">${inner}</g></g></g>`

/**
 * A particle at (x, y) that flies through the waypoints (offsets) and fades out, over and
 * over; it slips back to the start while invisible, so the loop is seamless.
 */
function fly(x: number, y: number, to: [number, number][], dur: number, begin: number, inner: string, grow = false): string {
  const times = keys(0, ...to.map((_, i) => (0.9 * (i + 1)) / to.length), 1)
  return (
    `<g transform="translate(${pt(x, y)})" opacity="0">` +
    anim('opacity', '0;1;.7;0;0', dur, begin, keys(0, 0.12, 0.6, 0.9, 1)) +
    tf('translate', ['0 0', ...to.map(([a, b]) => pt(a, b)), '0 0'].join(';'), dur, begin, times) +
    (grow ? tf('scale', '.5;1.5;.5', dur, begin, keys(0, 0.9, 1)) : '') +
    inner +
    '</g>'
  )
}

/** Like fly, but once per `dur` loop, from the fraction t0 to t1 of it: a comic beat. */
function burst(x: number, y: number, dx: number, dy: number, t0: number, t1: number, dur: number, inner: string, grow = false): string {
  const times = keys(0, t0, t1, 1)
  return (
    `<g transform="translate(${pt(x, y)})" opacity="0">` +
    anim('opacity', '0;0;1;0;0', dur, 0, keys(0, t0, t0 + 0.03, t1, 1)) +
    tf('translate', `0 0;0 0;${pt(dx, dy)};0 0`, dur, 0, times) +
    (grow ? tf('scale', '.5;.5;1.5;.5', dur, 0, times) : '') +
    inner +
    '</g>'
  )
}

/** Shown only between the fractions t0 and t1 of each `dur` loop. */
const during = (t0: number, t1: number, dur: number, inner: string) =>
  `<g opacity="0">${anim('opacity', '0;1;0', dur, 0, `calcMode="discrete" ${keys(0, t0, t1)}`)}${inner}</g>`

const puff = (fill: string) => px(-2, -2, 4, 4, fill) + px(-1, -3, 2, 6, fill) + px(-3, -1, 6, 2, fill)
const drop = px(1, 0, 1, 1, SWEAT) + px(0, 1, 2, 2, SWEAT)
const spark = px(0, 0, 2, 2, '#ffc23d')
/** A pixel "!" with its top-left at (x, y). */
const bang = (x: number, y: number) => px(x, y, 2, 5, '#ff5a4f') + px(x, y + 6, 2, 2, '#ff5a4f')

/** Sweat flicked off his head, back over his shoulder. */
const sweat = (x: number, y: number, dur: number) =>
  fly(x, y, [[-4, -5], [-9, 2]], dur, 0, drop) + fly(x + 3, y + 2, [[-3, -6], [-7, 0]], dur, dur / 2, drop)

/** Smoke or dust that rolls back from (x, y) by up to `far` px, never past the drawing's left side. */
const rollBack = (x: number, y: number, far: number, dy: number, dur: number, begin: number, fill: string) =>
  fly(x, y, [[-Math.max(0, Math.min(far, x - 6)), dy]], dur, begin, puff(fill), true)

/**
 * The sprite with `base`'s face, switching to `alt`'s face while `on` is 1 (discrete values
 * over keyTimes). Only the face pixels swap, so the body is drawn once.
 */
function faces(c: PusherCtx, base: Expression, alt: Expression, t0: number, t1: number, dur: number): string {
  const a = c.sprite(base)
  const b = c.sprite(alt)
  let p = 0
  while (p < a.length && p < b.length && a[p] === b[p]) p += 1
  p = Math.max(0, a.lastIndexOf('<', p))
  let s = 0
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s += 1
  const tail = a.indexOf('<', a.length - s)
  s = s === 0 || tail < 0 ? 0 : a.length - tail
  const sw = (values: string) => anim('opacity', values, dur, 0, `calcMode="discrete" ${keys(0, t0, t1)}`)
  return (
    a.slice(0, p) +
    `<g>${sw('1;0;1')}${a.slice(p, a.length - s)}</g>` +
    `<g opacity="0">${sw('0;1;0')}${b.slice(p, b.length - s)}</g>` +
    a.slice(a.length - s)
  )
}

/** A taut rope from (x1, y1) to the bar's edge at (x2, y2), with a knot there; `follow` animates its ends. */
const rope = (x1: number, y1: number, x2: number, y2: number, follow: string, width = 1.5) =>
  `<line x1="${round(x1)}" y1="${round(y1)}" x2="${round(x2)}" y2="${round(y2)}" stroke="${ROPE}" stroke-width="${width}">${follow}</line>` +
  px(Math.round(x2) - 1, Math.round(y2) - 1, 3, 3, KNOT)

/** A pixel ring (outer radius ro, inner ri) round the integer point (cx, cy), as one path of row runs. */
function ring(cx: number, cy: number, ro: number, ri: number, fill: string): string {
  const spans = (y: number): string => {
    const yc = y + 0.5
    const xo = Math.round(Math.sqrt(Math.max(0, ro * ro - yc * yc)))
    if (Math.abs(yc) >= ri) return `${-xo},${xo}`
    const xi = Math.round(Math.sqrt(ri * ri - yc * yc))
    return xi >= xo ? '' : `${-xo},${-xi},${xi},${xo}`
  }
  let d = ''
  let start = -ro
  let key = spans(-ro)
  for (let y = -ro + 1; y <= ro; y += 1) {
    const next = y < ro ? spans(y) : 'end'
    if (next === key) continue
    const xs = key ? key.split(',').map(Number) : []
    for (let i = 0; i + 1 < xs.length; i += 2) d += `M${cx + xs[i]!} ${cy + start}h${xs[i + 1]! - xs[i]!}v${y - start}h${xs[i]! - xs[i + 1]!}z`
    start = y
    key = next
  }
  return `<path d="${d}" fill="${fill}"/>`
}

const RECT = /<rect x="([-\d.]+)" y="([-\d.]+)" width="([\d.]+)" height="([\d.]+)" fill="([^"]+)"\/>/g

/** Rewrites runs of plain same-coloured rects as one path each: same pixels, same paint order, a third the size. */
function squash(s: string): string {
  let out = ''
  let pos = 0
  let d = ''
  let fill = ''
  const flush = () => {
    if (d) out += `<path fill="${fill}" d="${d}"/>`
    d = ''
  }
  for (const m of s.matchAll(RECT)) {
    const i = m.index ?? 0
    if (i !== pos || m[5] !== fill) {
      flush()
      out += s.slice(pos, i)
      fill = m[5]!
    }
    d += `M${m[1]} ${m[2]}h${m[3]}v${m[4]}h-${m[3]}z`
    pos = i + m[0].length
  }
  flush()
  return out + s.slice(pos)
}

/**
 * 1. A jetpack: hovering at the edge and leaning into it while the pack roars, then it
 * sputters (x-eyes), coughs black smoke and kicks back in with a boost. Smoke rolls away
 * behind him. Near the start he flies ahead and tows the bar on a rope.
 */
export const JETPACK: Pusher = {
  name: 'jetpack',
  caption: 'rocketing it along on a jetpack',
  draw: c => {
    const ex = Math.round(c.x)
    const push = ex >= 33
    // Leaning in, his shoulder (not his feet) meets the edge.
    const sx = push ? ex - 25 : Math.min(ex + 24, c.width - 30)
    const sy = push ? c.trackY - SIZE - 1 : 12
    const T = 2.4
    const beat = keys(0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.78, 0.84, 0.92, 1)
    const flick = [1, 1.35, 0.9, 1.25, 0.95, 1.35, 0.85, 1.1, 0.3, 0.25, 1.45, 1]
    const tank = ['#d0563f', '#4f8fd6', '#9b6fd6'][c.seed % 3]!
    const flame =
      `<g transform="translate(0 12)"><g>${tf('scale', flick.map(v => `${round(0.85 + v / 6)} ${v}`).join(';'), T, 0, beat)}` +
      px(-2, 0, 4, 2, '#ff8c1a') +
      px(-2, 2, 3, 2, '#ff8c1a') +
      px(-2, 4, 2, 1, '#ff8c1a') +
      px(-2, 5, 1, 1, '#e8452c') +
      `<g>${anim('opacity', '1;.3;1', 0.4)}${px(-1, 0, 2, 2, '#ffe066') + px(-1, 2, 1, 1, '#ffe066')}</g>` +
      '</g></g>'
    const pack = px(-2, 3, 4, 8, tank) + px(-1, 4, 1, 5, '#ffffff66') + px(-2, 2, 4, 1, METAL) + px(-2, 11, 4, 1, DARK_METAL)
    const belt = px(3, 12, 10, 1, METAL) + px(7, 12, 2, 1, '#ffd166')
    const hover = tf('translate', '0 0;0 -1;0 0', 0.8)
    const surge = tf('translate', '0 0;0 0;1 0;0 0', T, 0, keys(0, 0.84, 0.92, 1))
    const actor = at(sx, sy, `<g>${hover}${surge}${lean('-16;-20;-16', 0.8, flame + pack + faces(c, 'scowl', 'xeyes', 0.72, 0.88, T) + belt)}</g>`, SCALE)

    // The flame's tip and the pack's top, in the bar's coordinates.
    const tipX = sx - 1
    const tipY = sy + 27
    const smoke = [0, 0.4, 0.8].map(b => rollBack(tipX, tipY, 12, -5, 1.2, b, SMOKE)).join('')
    const coughX = sx - 2
    const cough = burst(coughX, sy + 16, -Math.max(0, Math.min(5, coughX - 6)), -9, 0.74, 0.95, T, puff('#6e6e6e'), true)
    const handY = sy + 13.5
    const contact = push
      ? fly(ex + 1, c.trackY - 3, [[4, -7]], 0.5, 0, spark) + fly(ex, c.trackY - 2, [[6, -3]], 0.5, 0.25, spark)
      : rope(sx + 6, handY, ex + 1, c.trackY + 2, anim('y1', `${round(handY)};${round(handY - 1.5)};${round(handY)}`, 0.8))
    return squash(contact + smoke + actor + cough)
  },
}

/**
 * 2. A leaf blower: blasting the edge from behind, wind streaks and leaves flying off it,
 * scarf streaming; every so often he hits turbo, grins, and the kick shoves him back a step.
 * Near the start he stands in front and runs it backwards, sucking the edge along.
 */
export const BLOWER: Pusher = {
  name: 'blower',
  caption: 'giving it the leaf blower',
  draw: c => {
    const ex = Math.round(c.x)
    const push = ex >= 50
    const T = 2.4
    const sy = c.trackY - SIZE
    // The rig as if blowing from behind; in front it is mirrored about the edge.
    const sx = ex - 38
    const hx = sx + 17
    const hy = sy + 10
    const blue = '#4fa3ff'
    const navy = '#2f6fb5'
    // A scarf wound round him, its tail streaming and flapping behind.
    const scarf =
      px(3, 11, 10, 2, blue) +
      px(3, 11, 1, 3, navy) +
      frames(
        [
          px(0, 11, 3, 2, blue) + px(-3, 12, 3, 2, navy) + px(-5, 13, 2, 1, blue),
          px(0, 11, 3, 2, blue) + px(-3, 10, 3, 2, navy) + px(-5, 9, 2, 1, blue),
          px(0, 11, 3, 2, blue) + px(-3, 11, 3, 2, navy) + px(-5, 11, 2, 1, blue),
        ],
        0.45,
      )
    const shiver = faces(c, 'scowl', 'smile', 0.6, 0.8, T) + scarf
    const blower =
      `<line x1="${hx + 9}" y1="${hy + 4}" x2="${ex - 4}" y2="${c.trackY - 2}" stroke="#e8a33d" stroke-width="3"/>` +
      px(ex - 5, c.trackY - 5, 3, 5, DARK_METAL) +
      px(hx, hy, 10, 7, '#e0892b') +
      px(hx + 2, hy + 1, 3, 3, DARK_METAL) +
      px(hx + 6, hy + 2, 3, 1, '#ffd166') +
      px(hx + 2, hy - 2, 6, 2, DARK_METAL)
    const buzz = tf('translate', '0 0;.5 .5;0 0;-.5 0;0 0', 0.4)
    const kick = tf('translate', '0 0;0 0;-2 0;-2 0;0 0', T, 0, keys(0, 0.6, 0.64, 0.8, 1))
    const rig = `<g>${buzz}${kick}${at(sx, sy, shiver, SCALE)}${blower}</g>` + burst(sx + 6, c.trackY - 2, -4, -3, 0.6, 0.85, T, puff(DUST), true)

    const leaf = (col: string) => px(0, 0, 3, 2, col) + px(1, -1, 2, 1, col) + px(0, 1, 1, 1, '#4d6b2a')
    const streak = (x: number, y: number, len: number, b: number) => fly(x, y, [[len, 0]], 0.6, b, px(0, 0, 6, 1, '#6ec1f0'))
    // Air always flows forward over the edge: out of the nozzle (blowing) or into it (sucking).
    const from = push ? ex - 3 : Math.max(1, ex - 13)
    const air =
      streak(from, c.trackY - 3, 14, 0) +
      streak(from, c.trackY, 15, 0.12) +
      streak(from + 1, c.trackY - 5, 13, 0.24) +
      streak(from, c.trackY + 2, 14, 0.36) +
      streak(from + 1, c.trackY - 1, 15, 0.48) +
      (push
        ? fly(ex + 1, c.trackY - 2, [[8, -10], [17, -4]], 1, 0, leaf('#7cb342')) + fly(ex + 1, c.trackY - 1, [[7, -5], [15, -9]], 1, 0.5, leaf('#c58b3a'))
        : fly(Math.max(1, ex - 9), c.trackY - 7, [[5, 2], [10, 4]], 0.8, 0, leaf('#7cb342')) + fly(Math.max(1, ex - 7), c.trackY - 10, [[4, 4], [9, 7]], 0.8, 0.4, leaf('#c58b3a')))
    return squash(push ? rig + air : `<g transform="translate(${2 * ex} 0) scale(-1 1)">${rig}</g>` + air)
  },
}

/**
 * 3. A hamster wheel bolted to the edge: he runs flat out inside it, the wheel spins and
 * rolls the bar along, and every few seconds he loses his footing and loops the loop.
 */
export const WHEEL: Pusher = {
  name: 'wheel',
  caption: 'running his little legs off in a hamster wheel',
  draw: c => {
    const R = 17
    const RI = 15
    const ex = Math.round(c.x)
    const wx = Math.min(ex + R + 3, c.width - R - 2)
    const wy = c.trackY - R
    const T = 4
    const rot = (a: number) => `${a} ${wx} ${wy}`
    const turn = tf('rotate', `${rot(0)};${rot(360)}`, 0.8)
    const stand =
      `<path d="M${wx - 10} ${c.trackY}L${wx} ${wy}L${wx + 10} ${c.trackY}" fill="none" stroke="${METAL}" stroke-width="2"/>` +
      px(wx - 12, c.trackY - 1, 4, 1, DARK_METAL) +
      px(wx + 8, c.trackY - 1, 4, 1, DARK_METAL)
    const spokes = `<g>${turn}${px(wx - RI, wy - 1, 2 * RI, 2, '#9aa4b1')}${px(wx - 1, wy - RI, 2, 2 * RI, '#9aa4b1')}</g>`
    let rungs = ''
    for (let i = 0; i < 8; i += 1) {
      const a = (i * Math.PI) / 4
      rungs += px(Math.round(wx + 16 * Math.cos(a)) - 1, Math.round(wy + 16 * Math.sin(a)) - 1, 2, 2, GOLD)
    }
    const wheel = spokes + ring(wx, wy, R, RI, '#7a92ad') + `<g>${turn}${rungs}</g>` + px(wx - 2, wy - 2, 4, 4, GOLD) + px(wx - 1, wy - 1, 2, 2, c.ink)
    const hitch =
      px(ex - 1, c.trackY + 1, wx - 10 - ex + 1, 2, METAL) +
      px(ex - 3, c.trackY - 1, 3, 8, DARK_METAL) +
      px(ex - 2, c.trackY + 1, 1, 1, '#ffd166') +
      px(ex - 2, c.trackY + 4, 1, 1, '#ffd166')
    const run = tf('translate', '0 0;0 -1;0 0', 0.4) + tf('rotate', '8 8 15;14 8 15;8 8 15', 0.4) + faces(c, 'scowl', 'xeyes', 0.6, 0.86, T)
    const loopTheLoop = tf('rotate', `${rot(0)};${rot(0)};${rot(360)};${rot(360)}`, T, 0, keys(0, 0.6, 0.8, 1))
    const runner = `<g>${loopTheLoop}${at(wx - 12, wy + RI - 1 - 22.5, `<g>${run}</g>`, SCALE)}</g>`
    const lines =
      `<g opacity="0">${anim('opacity', '0;1;0', 0.4)}${px(wx - 13, wy + 3, 4, 1, '#9aa4b1')}</g>` +
      `<g opacity="0">${anim('opacity', '0;1;0', 0.4, 0.2)}${px(wx - 12, wy + 8, 3, 1, '#9aa4b1')}</g>`
    const effort = sweat(wx - 4, wy - 6, 0.8) + rollBack(wx - 6, c.trackY - 2, 8, -3, 0.8, 0, DUST) + rollBack(wx + 4, c.trackY - 2, 8, -2, 0.8, 0.4, DUST)
    return squash(stand + hitch + wheel + lines + runner + effort)
  },
}

/**
 * 4. Balloons tied to his antenna lift him off the track; a string from his hand tows the
 * bar. He drifts forward, the string goes taut and yanks him back (hmph), feet paddling.
 */
export const BALLOONS: Pusher = {
  name: 'balloons',
  caption: 'floating it along on a bunch of balloons',
  draw: c => {
    const ex = Math.round(c.x)
    const sx = Math.min(ex + 14, c.width - 30)
    const sy = 15
    const T = 2.4
    const beat = keys(0, 0.55, 0.65, 0.8, 1)
    const sway: [number, number][] = [
      [0, 0],
      [3, 1],
      [-1, 2.5],
      [0.5, 1],
      [0, 0],
    ]
    const swing = [-4, 6, -6, 2, -4]
    // His hand (local 2, 10) at each beat, swinging about the knot on his antenna (local 8, 0).
    const hand = sway.map(([dx, dy], i) => {
      const a = (swing[i]! * Math.PI) / 180
      return [round(sx + SCALE * (8 - 6 * Math.cos(a) - 10 * Math.sin(a)) + dx), round(sy + SCALE * (-6 * Math.sin(a) + 10 * Math.cos(a)) + dy)] as const
    })
    const tether = rope(
      hand[0]![0],
      hand[0]![1],
      ex + 1,
      c.trackY + 2,
      anim('x1', hand.map(h => h[0]).join(';'), T, 0, beat) + anim('y1', hand.map(h => h[1]).join(';'), T, 0, beat),
      1,
    )
    const colors = ['#ff5d73', '#4fa3ff', '#ffc233', '#5ccf7a', '#c38bff']
    const spots: [number, number][] = [
      [1, -9],
      [6, -10],
      [11, -9],
    ]
    const balloons = spots
      .map(([bx, by], i) => {
        const col = colors[(c.seed + i * 2) % colors.length]!
        return (
          `<line x1="${bx + 2.5}" y1="${by + 6}" x2="8" y2=".5" stroke="#a8a8a8" stroke-width=".6"/>` +
          `<g>${tf('translate', '0 0;.5 .6;0 0;-.5 .3;0 0', 1.2, i * 0.3)}` +
          px(bx + 1, by, 3, 1, col) +
          px(bx, by + 1, 5, 3, col) +
          px(bx + 1, by + 4, 3, 1, col) +
          px(bx + 2, by + 5, 1, 1, col) +
          px(bx + 1, by + 1, 1, 1, '#ffffff88') +
          '</g>'
        )
      })
      .join('')
    const paddle = `<g transform="translate(0 4)"><g>${tf('skewX', '-8;8;-8', 0.5)}<g transform="translate(0 -4)">${faces(c, 'smile', 'scowl', 0.6, 0.8, T)}</g></g></g>`
    const swinging = `<g>${tf('rotate', swing.map(a => `${a} 8 0`).join(';'), T, 0, beat)}${paddle}</g>`
    const floater = `<g>${tf('translate', sway.map(([x, y]) => pt(x, y)).join(';'), T, 0, beat)}${at(sx, sy, balloons + swinging, SCALE)}</g>`
    const tug = burst(ex + 2, c.trackY - 1, 5, -4, 0.6, 0.8, T, puff(DUST), true)
    return squash(tether + tug + floater)
  },
}

/**
 * 5. A crocodile: he shoves the edge flat out, sweating buckets, while a little croc
 * scurries behind snapping at his heels; every lunge ends in a CHOMP, x-eyes, a "!" and a
 * panicked hop. Near the start he runs ahead towing the bar, the croc between him and it.
 */
export const CROC: Pusher = {
  name: 'croc',
  caption: 'pushing it for dear life, a crocodile snapping at his heels',
  draw: c => {
    const ex = Math.round(c.x)
    const push = ex >= 60
    // Leaning in flat out, his shoulder (not his feet) meets the edge.
    const sx = push ? ex - 24 : ex + 32
    const sy = c.trackY - SIZE
    const kx = sx - 28
    const T = 1.6
    const G = '#58a84a'
    const D = '#2f6b2a'
    const W = '#eeeeee'
    const crocBody =
      px(0, 5, 2, 1, G) +
      px(1, 4, 3, 2, G) +
      px(4, 3, 9, 3, G) +
      px(5, 5, 7, 1, '#a9cf62') +
      px(5, 2, 1, 1, D) +
      px(7, 2, 1, 1, D) +
      px(9, 2, 1, 1, D) +
      px(11, 2, 1, 1, D) +
      px(13, 1, 3, 5, G) +
      px(14, 1, 1, 1, '#f2e94e') +
      px(15, 1, 1, 1, c.ink)
    const shut = px(16, 3, 4, 1, G) + px(19, 3, 1, 1, D) + px(16, 4, 1, 1, W) + px(18, 4, 1, 1, W) + px(16, 5, 4, 1, G)
    const gape = px(16, 1, 4, 1, G) + px(19, 1, 1, 1, D) + px(16, 2, 1, 1, W) + px(18, 2, 1, 1, W) + px(16, 3, 2, 2, '#d9534f') + px(17, 5, 1, 1, W) + px(19, 5, 1, 1, W) + px(16, 6, 4, 1, G)
    const legs = frames([px(5, 6, 1, 2, D) + px(11, 6, 1, 2, D), px(6, 6, 1, 2, D) + px(10, 6, 1, 2, D)], 0.4)
    const croc =
      `<g>${tf('translate', '0 0;0 0;6 0;6 0;0 0', T, 0, keys(0, 0.5, 0.65, 0.72, 1))}${tf('translate', '0 0;0 -1;0 0', 0.4)}` +
      at(kx, c.trackY - 12, crocBody + legs + frames([gape, shut], 0.4), SCALE) +
      '</g>'

    const hop = keys(0, 0.62, 0.7, 0.8, 1)
    const body = lean('-18;-24;-18', 0.4, faces(c, 'scowl', 'xeyes', 0.62, 0.85, T))
    const runner =
      `<g>${tf('translate', '0 0;0 0;0 -3;0 0;0 0', T, 0, hop)}` +
      at(sx, sy, `<g>${tf('translate', '0 0;1 0;0 0;-1 0;0 0', 0.4)}${body}</g>`, SCALE) +
      during(0.62, 0.85, T, bang(sx + 26, sy - 2)) +
      '</g>'
    const handY = sy + 12
    const contact = push
      ? fly(ex + 1, c.trackY - 3, [[4, -6]], 0.5, 0, spark)
      : rope(sx + 7, handY, ex + 1, c.trackY + 2, anim('y1', `${handY};${handY};${handY - 3};${handY};${handY}`, T, 0, hop))
    const dust = rollBack(sx + 6, c.trackY - 2, 5, -2, 0.4, 0, DUST) + rollBack(kx + 7, c.trackY - 2, 4, -2, 0.4, 0.2, DUST)
    return squash(contact + dust + croc + runner + sweat(sx + 8, sy + 2, 0.8))
  },
}

export const SILLY_GAGS: Pusher[] = [JETPACK, BLOWER, WHEEL, BALLOONS, CROC]
