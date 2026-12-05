// The little pixel characters from the agent-sprites mod,
// one per schedule part: working parts bob and dance, finished ones smile, failed ones
// have x-eyes, blocked ones scowl and waiting ones stand faded. On a holiday they dress up.

/** How a part's sprite looks: its schedule status, with pending drawn as "waiting". */
export type SpriteStatus = 'running' | 'done' | 'failed' | 'blocked' | 'waiting'

// One sprite color per part, cycling.
export const PALETTE = ['#ff7eb6', '#6cc4ff', '#ffd166', '#8ce99a', '#c3a6ff', '#ffa94d']

// A costume a sprite wears on a holiday: its own body color and face color
// (so a face stays visible on any body), pixel layers drawn under and over
// the face, and whether it has feet (a ghost floats).
export type Costume = {
  name: string
  emoji: string
  fill?: string
  face: string
  under?: string
  over?: string
  floats?: true
}

type Holiday = { name: string; emoji: string; costumes: Costume[] }

const px = (x: number, y: number, w: number, h: number, fill: string) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`

export const INK = '#1a1a1a'

// Brights only: the pane sits on a dark background, so nothing here is black
// on black. Each body is the 10x9 block at (3,4); hats use rows 0 to 4.
const HALLOWEEN: Costume[] = [
  {
    name: "Frankenstein's monster",
    emoji: '🧟',
    fill: '#7ed957',
    face: INK,
    under:
      px(3, 2, 10, 2, '#2b2b2b') + // flat-top hair
      px(1, 8, 2, 2, '#c0c0c0') + px(13, 8, 2, 2, '#c0c0c0') + // neck bolts
      px(4, 5, 1, 1, '#3f7d2a') + px(5, 4, 1, 1, '#3f7d2a') + px(6, 5, 1, 1, '#3f7d2a'), // stitches
  },
  {
    name: "jack-o'-lantern",
    emoji: '🎃',
    fill: '#ff8c1a',
    face: '#fff07a',
    under: px(7, 1, 2, 3, '#3f7d2a') + px(6, 4, 1, 9, '#e06f0a') + px(9, 4, 1, 9, '#e06f0a'),
  },
  {
    name: 'skull',
    emoji: '💀',
    fill: '#f4f4f4',
    face: INK,
    over: px(5, 12, 1, 1, INK) + px(7, 12, 1, 1, INK) + px(9, 12, 1, 1, INK) + px(4, 11, 8, 1, '#cfcfcf'), // teeth
  },
  {
    name: 'witch',
    emoji: '🧙',
    fill: '#9be564',
    face: INK,
    under:
      px(2, 4, 12, 1, '#8a4fff') + px(5, 3, 6, 1, '#ffd166') + px(6, 2, 4, 1, '#8a4fff') + px(7, 1, 2, 1, '#8a4fff') + px(8, 0, 1, 1, '#8a4fff'),
  },
  {
    name: 'mummy',
    emoji: '🩹',
    fill: '#efe6cc',
    face: INK,
    over: px(3, 5, 10, 1, '#bfb08f') + px(3, 9, 10, 1, '#bfb08f') + px(3, 12, 10, 1, '#bfb08f') + px(2, 7, 2, 1, '#bfb08f') + px(12, 10, 2, 1, '#bfb08f'),
  },
  {
    name: 'werewolf',
    emoji: '🐺',
    fill: '#b07840',
    face: '#ffe066',
    under: px(3, 2, 2, 2, '#b07840') + px(11, 2, 2, 2, '#b07840') + px(3, 2, 1, 1, '#f2a0a0') + px(12, 2, 1, 1, '#f2a0a0'),
    over: px(6, 11, 4, 2, '#d9b382') + px(6, 12, 1, 1, '#ffffff') + px(9, 12, 1, 1, '#ffffff'), // snout and fangs
  },
  {
    name: 'goblin',
    emoji: '👺',
    fill: '#3fcf5a',
    face: '#ff5252',
    under: px(0, 5, 3, 3, '#3fcf5a') + px(13, 5, 3, 3, '#3fcf5a') + px(0, 4, 1, 1, '#3fcf5a') + px(15, 4, 1, 1, '#3fcf5a'),
    over: px(6, 11, 1, 1, '#ffffff') + px(9, 11, 1, 1, '#ffffff'), // little tusks
  },
  {
    name: 'ghost',
    emoji: '👻',
    fill: '#f3f3ff',
    face: INK,
    floats: true,
    under: px(4, 2, 8, 2, '#f3f3ff') + px(5, 1, 6, 1, '#f3f3ff'),
    over: px(3, 13, 2, 1, '#f3f3ff') + px(7, 13, 2, 1, '#f3f3ff') + px(11, 13, 2, 1, '#f3f3ff'), // wavy hem
  },
  {
    name: 'vampire',
    emoji: '🧛',
    fill: '#ead9c4',
    face: INK,
    under: px(3, 3, 10, 1, INK) + px(4, 4, 8, 1, INK) + px(7, 5, 2, 1, INK) + px(2, 5, 1, 8, '#d7263d') + px(13, 5, 1, 8, '#d7263d'),
    over: px(6, 11, 1, 1, '#ffffff') + px(9, 11, 1, 1, '#ffffff'), // fangs
  },
]

const HOLIDAYS: Record<string, Holiday> = {
  halloween: { name: 'Halloween', emoji: '🎃', costumes: HALLOWEEN },
  christmas: {
    name: 'Christmas',
    emoji: '🎄',
    // A Santa hat with a white brim and pom-pom.
    costumes: [{ name: 'Santa hat', emoji: '🎅', face: INK, under: px(3, 4, 10, 1, '#ffffff') + px(4, 3, 8, 1, '#e63946') + px(5, 2, 6, 1, '#e63946') + px(6, 1, 3, 1, '#e63946') + px(9, 0, 2, 2, '#ffffff') }],
  },
  newyear: {
    name: 'New Year',
    emoji: '🎉',
    costumes: [{ name: 'party hat', emoji: '🥳', face: INK, under: px(5, 4, 6, 1, '#ffd166') + px(6, 3, 4, 1, '#ff7eb6') + px(6, 2, 4, 1, '#ffd166') + px(7, 1, 2, 1, '#ff7eb6') + px(7, 0, 2, 1, '#6cc4ff') }],
  },
  valentine: {
    name: "Valentine's Day",
    emoji: '💝',
    costumes: [{ name: 'heart', emoji: '💘', face: INK, under: px(5, 0, 2, 1, '#ff4d6d') + px(9, 0, 2, 1, '#ff4d6d') + px(4, 1, 8, 1, '#ff4d6d') + px(5, 2, 6, 1, '#ff4d6d') + px(6, 3, 4, 1, '#ff4d6d') + px(7, 4, 2, 1, '#ff4d6d') }],
  },
  stpatrick: {
    name: "St. Patrick's Day",
    emoji: '☘️',
    costumes: [{ name: 'green top hat', emoji: '🍀', face: INK, under: px(3, 4, 10, 1, '#2ea043') + px(5, 3, 6, 1, '#ffd166') + px(5, 1, 6, 2, '#3fcf5a') + px(5, 0, 6, 1, '#2ea043') }],
  },
  july4: {
    name: 'Fourth of July',
    emoji: '🎆',
    costumes: [{ name: 'stars-and-stripes hat', emoji: '🇺🇸', face: INK, under: px(3, 4, 10, 1, '#4f7cff') + px(5, 3, 6, 1, '#ffffff') + px(5, 2, 6, 1, '#ff4d4d') + px(5, 1, 6, 1, '#ffffff') + px(5, 0, 6, 1, '#ff4d4d') }],
  },
  thanksgiving: {
    name: 'Thanksgiving',
    emoji: '🦃',
    costumes: [{ name: 'pilgrim hat', emoji: '🦃', face: INK, under: px(3, 4, 10, 1, '#a0693a') + px(5, 3, 6, 1, '#ffd166') + px(5, 1, 6, 2, '#a0693a') + px(5, 0, 6, 1, '#7a4e27') }],
  },
}

// Which holiday a date falls in, by the person's local calendar.
export function holidayOf(now: number): Holiday | null {
  const date = new Date(now)
  const month = date.getMonth() + 1
  const day = date.getDate()
  const between = (m: number, from: number, to: number) => month === m && day >= from && day <= to

  if (between(10, 15, 31)) return HOLIDAYS.halloween!
  if (between(12, 1, 26)) return HOLIDAYS.christmas!
  if (between(12, 27, 31) || between(1, 1, 2)) return HOLIDAYS.newyear!
  if (between(2, 10, 14)) return HOLIDAYS.valentine!
  if (between(3, 14, 17)) return HOLIDAYS.stpatrick!
  if (between(7, 1, 4)) return HOLIDAYS.july4!
  if (month === 11) {
    // Thanksgiving week: up to and including the fourth Thursday.
    const first = new Date(date.getFullYear(), 10, 1).getDay()
    const fourthThursday = 1 + ((4 - first + 7) % 7) + 21
    if (day >= fourthThursday - 4 && day <= fourthThursday) return HOLIDAYS.thanksgiving!
  }
  return null
}

// A stable "random" pick per agent: hashed from its id, so a sprite keeps its
// costume across redraws, and two agents usually differ.
export function costumeOf(holiday: Holiday | null, id: string): Costume | null {
  if (!holiday) return null
  let hash = 0
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) >>> 0
  return holiday.costumes[hash % holiday.costumes.length] ?? null
}

// A little pixel character, 16x16, drawn crisp. Its face changes with status,
// and on a holiday it wears a costume.
// The faces: neutral (working), smile (done), x-eyes (failed), scowl (a mood).
export type Expression = 'neutral' | 'smile' | 'xeyes' | 'scowl'

export function facePixels(expression: Expression, ink: string): string {
  switch (expression) {
    case 'neutral':
      return px(5, 7, 2, 2, ink) + px(9, 7, 2, 2, ink) + px(7, 10, 2, 1, ink)
    case 'smile':
      return px(5, 7, 1, 1, ink) + px(6, 6, 1, 1, ink) + px(9, 6, 1, 1, ink) + px(10, 7, 1, 1, ink) + px(6, 10, 4, 1, ink) + px(5, 9, 1, 1, ink) + px(10, 9, 1, 1, ink)
    case 'xeyes':
      return px(5, 6, 1, 1, ink) + px(6, 7, 1, 1, ink) + px(5, 8, 1, 1, ink) + px(7, 6, 1, 1, ink) + px(7, 8, 1, 1, ink) + px(9, 6, 1, 1, ink) + px(10, 7, 1, 1, ink) + px(9, 8, 1, 1, ink) + px(11, 6, 1, 1, ink) + px(11, 8, 1, 1, ink) + px(6, 11, 4, 1, ink)
    case 'scowl':
      // Angled brows, narrowed eyes, a frown.
      return px(4, 5, 1, 1, ink) + px(5, 6, 2, 1, ink) + px(11, 5, 1, 1, ink) + px(9, 6, 2, 1, ink) + px(5, 8, 2, 1, ink) + px(9, 8, 2, 1, ink) + px(6, 11, 4, 1, ink) + px(5, 10, 1, 1, ink) + px(10, 10, 1, 1, ink)
  }
}

// The pixel rows of one sprite, in a 16x16 box: body, costume, feet, and the
// face given (or the one its status implies).
export function spritePixels(color: number, status: SpriteStatus, costume: Costume | null, face?: string): string {
  const fill = costume?.fill ?? PALETTE[color % PALETTE.length] ?? PALETTE[0]!
  const ink = costume?.face ?? INK
  const expression: Expression =
    status === 'done' ? 'smile' : status === 'failed' ? 'xeyes' : status === 'blocked' ? 'scowl' : 'neutral'

  return (
    px(3, 4, 10, 9, fill) +
    px(2, 5, 1, 7, fill) +
    px(13, 5, 1, 7, fill) +
    (costume ? costume.under ?? '' : px(7, 0, 2, 1, '#ffffff') + px(7, 1, 2, 3, fill)) +
    (costume?.floats ? '' : px(4, 13, 3, 2, INK) + px(9, 13, 3, 2, INK)) +
    (face ?? facePixels(expression, ink)) +
    (costume?.over ?? '')
  )
}

// The moves a working sprite can own, one per sprite: picked by its seed, on
// top of the idle bob they all share. Each is an animateTransform (or two)
// added to the sprite's transform.
const MOVES = ['dance', 'spin', 'hop', 'shimmy', 'headbang'] as const

function moveOf(kind: (typeof MOVES)[number], begin: string): string {
  const at = (attrs: string) => `<animateTransform attributeName="transform" ${attrs} begin="${begin}" repeatCount="indefinite" additive="sum"/>`
  switch (kind) {
    case 'dance':
      return (
        at('type="translate" values="0 0;-2 0;0 0;2 0;0 0" dur="0.9s"') +
        at('type="rotate" values="0 8 9;-14 8 9;0 8 9;14 8 9;0 8 9" dur="0.9s"')
      )
    case 'spin':
      return at('type="rotate" values="0 8 9;0 8 9;360 8 9;360 8 9" keyTimes="0;0.55;0.85;1" dur="4s"')
    case 'hop':
      return at('type="translate" values="0 0;0 0;0 -4;0 0;0 -4;0 0;0 0" keyTimes="0;0.45;0.55;0.65;0.75;0.85;1" dur="3s"')
    case 'shimmy':
      return at('type="skewX" values="0;10;-10;10;-10;0;0" keyTimes="0;0.08;0.16;0.24;0.32;0.4;1" dur="2.5s"')
    case 'headbang':
      return at('type="rotate" values="0 8 13;-18 8 13;0 8 13;18 8 13;0 8 13" dur="1.4s"')
  }
}

// A little pixel character, 16x16, drawn crisp. Still, it shows the face its
// status implies. Working (`motion` given), it bobs like every other sprite,
// adds a move of its own, cycles its mood (neutral, smile, scowl), and wears
// its costume in a color of its own.
export function spriteSvg(color: number, status: SpriteStatus, costume: Costume | null, motion?: { seed: number }): string {
  if (!motion) {
    // A waiting sprite stands faded until its part starts.
    const fade = status === 'waiting' ? ' opacity="0.45"' : ''
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-3 -5 22 22" shape-rendering="crispEdges"><g${fade}>${spritePixels(color, status, costume)}</g></svg>`
  }
  const seed = motion.seed
  // Positive offsets only: the app's drawing frame seems not to honor a
  // negative begin, which left the sprites frozen.
  const begin = `${(seed % 7) / 10}s`
  const ink = costume?.face ?? INK

  // Moods: a 10-second loop, neutral most of the time, a smile, a scowl.
  const mood = (expression: Expression, values: string) =>
    `<g opacity="0"><animate attributeName="opacity" calcMode="discrete" values="${values}" keyTimes="0;0.35;0.55;0.7;0.85" dur="10s" begin="${seed % 4}s" repeatCount="indefinite"/>${facePixels(expression, ink)}</g>`
  const faces =
    mood('neutral', '1;0;1;0;1').replace('<g opacity="0">', '<g opacity="1">') +
    mood('smile', '0;1;0;0;0') +
    mood('scowl', '0;0;0;1;0')

  // The same costume in another color: a hue twist per sprite (none for the
  // first, so the original is among them).
  const twist = [0, 35, -35, 70, -70][seed % 5]!
  const tint = twist === 0 || !costume ? '' : `<defs><filter id="tint" color-interpolation-filters="sRGB"><feColorMatrix type="hueRotate" values="${twist}"/></filter></defs>`
  const tinted = (inner: string) => (tint ? `<g filter="url(#tint)">${inner}</g>` : inner)

  const bob = `<animateTransform attributeName="transform" type="translate" values="0 0;0 -1;0 0" dur="1.1s" begin="${begin}" repeatCount="indefinite" additive="sum"/>`
  const move = moveOf(MOVES[seed % MOVES.length]!, begin)

  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-3 -5 22 22" shape-rendering="crispEdges">' +
    tint +
    `<g>${bob}${move}${tinted(spritePixels(color, status, costume, faces))}</g>` +
    '</svg>'
  )
}

// A stable number from an agent's id, to stagger its animation.
export function seedOf(id: string): number {
  let hash = 0
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) >>> 0
  return hash
}

/** The terminal's sprite: a text face, with the costume's emoji on a holiday. */
export function spriteText(status: SpriteStatus, costume: Costume | null): string {
  const face =
    status === 'running' ? '(•_•)' : status === 'done' ? '(^‿^)' : status === 'failed' ? '(x_x)' : status === 'blocked' ? '(ಠ_ಠ)' : '(-_-)'
  return costume ? `${costume.emoji}${face}` : face
}
