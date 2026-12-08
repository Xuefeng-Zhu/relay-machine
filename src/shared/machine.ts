// The generator, editor, and replays all use these same integer rules.
export const COLS = 10
export const ROWS = 8
export const PART_LIMIT = 3
export const TWIST_START = '2026-12-08'
export const DIFFICULTY_START = '2026-12-09'
const CELL_TIME = 2

const weeklyCurve = [
  {day: 'Sunday', level: 'Hard', parts: 3, posts: 24},
  {day: 'Monday', level: 'Easy', parts: 1, posts: 4},
  {day: 'Tuesday', level: 'Easy', parts: 2, posts: 7},
  {day: 'Wednesday', level: 'Medium', parts: 2, posts: 10},
  {day: 'Thursday', level: 'Medium', parts: 2, posts: 13},
  {day: 'Friday', level: 'Hard', parts: 3, posts: 17},
  {day: 'Saturday', level: 'Hard', parts: 3, posts: 20},
]

function dailyDifficulty(date: string) {
  return date >= DIFFICULTY_START
    ? weeklyCurve[new Date(date).getUTCDay()]
    : undefined
}

export function difficultyText(date: string) {
  const difficulty = dailyDifficulty(date)
  return difficulty ? `${difficulty.day} · ${difficulty.level}` : ''
}

export type PartType = 'lift' | 'drop' | 'spring' | 'fan' | 'peg'
export type Cell = {x: number; y: number}
export type Placement = Cell & {type: PartType}
export type Twist =
  | {kind: 'updraft' | 'downdraft'; column: number}
  | {kind: 'slick-rails'}
  | {kind: 'double-spring'}
  | {kind: 'short-tray'; part: PartType}
  | {kind: 'golden-bell'; row: number}
export type Puzzle = {
  date: string
  entry: {row: number; speed: number}
  exit: {row: number}
  tray: PartType[]
  blocks: Cell[]
  twist?: Twist
}
export type Outcome = 'passed' | 'missed' | 'fell' | 'blocked'
export type TraceStep = Cell & {
  tick: number
  progress: number
  dy: number
  hit?: PartType | 'post'
}
type Part = {
  name: string
  hint: string
  dy: number
  distance: number
  speed?: number
  wait?: number
}

export const PARTS: Record<PartType, Part> = {
  lift: {name: 'Up ramp', hint: 'Up one row', dy: -1, distance: 1},
  drop: {name: 'Down ramp', hint: 'Down one row', dy: 1, distance: 1},
  spring: {name: 'Spring', hint: 'Up two rows', dy: -1, distance: 2},
  fan: {
    name: 'Fan',
    hint: 'Down two rows, then fast',
    dy: 1,
    distance: 2,
    speed: 2,
  },
  peg: {
    name: 'Brake',
    hint: 'Levels and slows the marble',
    dy: 0,
    distance: 0,
    speed: 1,
    wait: 3,
  },
}

export function twistText(twist: Twist): string {
  switch (twist.kind) {
    case 'updraft':
      return `Updraft at column ${twist.column + 1} · Up one row`
    case 'downdraft':
      return `Downdraft at column ${twist.column + 1} · Down one row`
    case 'slick-rails':
      return 'Slick rails · Fast start, fan boost'
    case 'double-spring':
      return 'Double spring · Up three rows'
    case 'short-tray':
      return `Short tray · No ${PARTS[twist.part].name.toLowerCase()}`
    case 'golden-bell':
      return `Golden bell · Bonus exit at row ${twist.row + 1}`
  }
}

export function nearestExitRow(puzzle: Puzzle, row: number) {
  const normal = puzzle.exit.row
  const bonus = puzzle.twist?.kind === 'golden-bell' ? puzzle.twist.row : normal
  return Math.abs(row - bonus) < Math.abs(row - normal) ? bonus : normal
}

function partDistance(type: PartType, twist?: Twist) {
  return type === 'spring' && twist?.kind === 'double-spring'
    ? 3
    : PARTS[type].distance
}

function draftOffset(twist: Twist | undefined, from: number, to: number) {
  if (
    (twist?.kind === 'updraft' || twist?.kind === 'downdraft') &&
    from < twist.column &&
    twist.column <= to
  )
    return twist.kind === 'updraft' ? -1 : 1
  return 0
}

function availableParts(puzzle: Puzzle) {
  const {twist, tray} = puzzle
  return twist?.kind === 'short-tray'
    ? tray.filter(type => type !== twist.part)
    : tray
}

export function seededRandom(seed: string) {
  let state = 2166136261
  for (const char of seed) {
    state = Math.imul(state ^ char.charCodeAt(0), 16777619)
  }
  return (length: number) => {
    state = (state + 0x6d2b79f5) | 0
    let n = Math.imul(state ^ (state >>> 15), state | 1)
    n ^= n + Math.imul(n ^ (n >>> 7), n | 61)
    return ((n ^ (n >>> 14)) >>> 0) % length
  }
}

const cellKey = (x: number, y: number) => y * COLS + x

export function validateLayout(puzzle: Puzzle, layout: unknown): Placement[] {
  if (!Array.isArray(layout) || layout.length > PART_LIMIT) {
    throw new Error('Use up to three parts.')
  }
  const available = new Set(availableParts(puzzle))
  const occupied = new Set(puzzle.blocks.map(({x, y}) => cellKey(x, y)))
  return layout.map((part: unknown) => {
    if (!part || typeof part !== 'object')
      throw new Error('Place parts in empty cells.')
    const {x, y, type} = part as Record<string, unknown>
    if (
      typeof x !== 'number' ||
      typeof y !== 'number' ||
      !Number.isInteger(x) ||
      x < 0 ||
      x >= COLS ||
      !Number.isInteger(y) ||
      y < 0 ||
      y >= ROWS ||
      occupied.has(cellKey(x, y))
    ) {
      throw new Error('Place parts in empty cells.')
    }
    if (typeof type !== 'string' || !available.delete(type as PartType))
      throw new Error('Use each available part once.')
    occupied.add(cellKey(x, y))
    return {x, y, type: type as PartType}
  })
}

export function simulate(
  puzzle: Puzzle,
  layout: readonly Placement[],
  recordTrace = true,
) {
  const {twist} = puzzle
  const slick = twist?.kind === 'slick-rails'
  // Thirds of a tick let speed 3 cross cells without skipping any contacts.
  const stepsPerTick = slick ? 3 : 1
  const cellTime = CELL_TIME * stepsPerTick
  const outOfStock = twist?.kind === 'short-tray' ? twist.part : undefined
  const goldenRow = twist?.kind === 'golden-bell' ? twist.row : undefined
  const parts = Array<PartType | 'post' | undefined>(COLS * ROWS)
  for (const block of puzzle.blocks) parts[cellKey(block.x, block.y)] = 'post'
  for (const part of layout) {
    if (part.type !== outOfStock) parts[cellKey(part.x, part.y)] = part.type
  }

  let x = -1
  let y = puzzle.entry.row
  let speed = slick ? 2 : puzzle.entry.speed
  let progress = 0
  let dy = 0
  let remaining = 0
  let wait = 0
  let steps = 0
  let distinctTouches = 0
  let status: Outcome | 'rolling' = 'rolling'
  const trace: TraceStep[] = recordTrace
    ? [{tick: 0, x, y, progress, dy: 0}]
    : []
  const visited: Cell[] = []

  while (status === 'rolling') {
    steps++
    let hit: TraceStep['hit']
    if (wait > 0) {
      wait--
    } else {
      progress += speed
      if (progress >= cellTime) {
        progress -= cellTime
        x++
        if (remaining > 0) {
          y += dy
          remaining--
        }
        y += draftOffset(twist, x - 1, x)
        if (y < 0 || y >= ROWS) {
          status = 'fell'
        } else if (x === COLS) {
          status =
            y === puzzle.exit.row || y === goldenRow ? 'passed' : 'missed'
        } else {
          const type = parts[cellKey(x, y)]
          if (type === 'post') {
            status = 'blocked'
            hit = type
          } else if (type) {
            const part = PARTS[type]
            dy = part.dy
            remaining = partDistance(type, twist)
            speed = slick && type === 'fan' ? 3 : (part.speed ?? speed)
            wait = (part.wait ?? 0) * stepsPerTick
            distinctTouches++
            hit = type
          } else {
            visited.push({x, y})
          }
        }
      }
    }
    if (recordTrace)
      trace.push({
        tick: steps / stepsPerTick,
        x,
        y,
        progress: progress / stepsPerTick,
        dy: remaining > 0 ? dy : 0,
        hit,
      })
  }

  const ticks = steps / stepsPerTick
  return {
    status,
    golden: status === 'passed' && y === goldenRow,
    trace,
    visited,
    ticks,
    distinctTouches,
    style: ticks / Math.max(1, distinctTouches),
  }
}

// Enumerate every useful layout left to right. The first added part must be
// on the current trace, since the marble cannot respond to an untouched cell.
export function findSolutions(
  puzzle: Puzzle,
  {maxParts = PART_LIMIT, limit = 1} = {},
) {
  const solutions: Placement[][] = []
  const tray = availableParts(puzzle)

  function search(layout: Placement[], remaining: number, lastColumn: number) {
    const run = simulate(puzzle, layout, false)
    if (remaining === 0) {
      if (run.status === 'passed') solutions.push(layout)
      return
    }

    for (const cell of run.visited) {
      if (cell.x <= lastColumn || COLS - cell.x < remaining) continue
      for (const type of tray) {
        if (layout.some(part => part.type === type)) continue
        search([...layout, {...cell, type}], remaining - 1, cell.x)
        if (solutions.length >= limit) return
      }
    }
  }

  for (let count = 0; count <= maxParts && solutions.length < limit; count++) {
    search([], count, -1)
  }
  return solutions
}

export function isDateKey(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false
  const date = new Date(value)
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value
}

export function shiftDate(value: string, days: number) {
  const date = new Date(value)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

const twistKinds: readonly Twist['kind'][] = [
  'updraft',
  'downdraft',
  'slick-rails',
  'double-spring',
  'short-tray',
  'golden-bell',
]
const partTypes: PartType[] = ['lift', 'drop', 'spring', 'fan', 'peg']

function dailyTwist(date: string): Twist | undefined {
  if (date < TWIST_START) return
  const roll = seededRandom(`relay-twist-v1:${date}`)
  const day = (Date.parse(date) - Date.parse(TWIST_START)) / 86_400_000
  // Odd days choose around their two independently seeded neighbors.
  const neighbors =
    day % 2
      ? [-1, 1].map(offset =>
          seededRandom(`relay-twist-v1:${shiftDate(date, offset)}`)(
            twistKinds.length,
          ),
        )
      : []
  const choices = twistKinds.filter((_, index) => !neighbors.includes(index))
  const kind = choices[roll(choices.length)]
  switch (kind) {
    case 'updraft':
    case 'downdraft':
      return {kind, column: 2 + roll(6)}
    case 'short-tray':
      return {kind, part: partTypes[roll(partTypes.length)] ?? 'peg'}
    case 'golden-bell':
      return {kind, row: roll(ROWS)}
    case 'slick-rails':
    case 'double-spring':
      return {kind}
  }
}

export function generatePuzzle(date: string): Puzzle {
  if (!isDateKey(date)) throw new Error('Expected a UTC date (YYYY-MM-DD).')
  const twist = dailyTwist(date)
  const difficulty = dailyDifficulty(date)
  const roll = seededRandom(`relay-v1:${date}`)
  const legacyTarget = roll(5) === 0 ? 3 : 2
  const target = difficulty?.parts ?? legacyTarget
  const withBrake = roll(4) !== 0
  const tray =
    twist?.kind === 'short-tray'
      ? partTypes.filter(type => type !== twist.part)
      : partTypes.slice(0, withBrake ? 5 : 4)

  let fallback: {puzzle: Puzzle; parts: number} | undefined
  for (let attempt = 0; attempt < (difficulty ? 160 : 65); attempt++) {
    const entry = {row: 2 + roll(4), speed: 1 + roll(2)}
    const layout: Placement[] = []
    if (twist?.kind === 'slick-rails') entry.speed = 2
    const choices = new Set(tray.filter(type => type !== 'peg'))
    const columns =
      target === 1
        ? [1 + roll(5)]
        : target === 2
          ? [1 + roll(2), 5 + roll(2)]
          : [1, 4, 7]
    let row = entry.row
    let lastColumn = -1

    for (const x of columns) {
      row += draftOffset(twist, lastColumn, x)
      if (row < 0 || row >= ROWS) break
      const legal = [...choices].filter(type => {
        const part = PARTS[type]
        const destination = row + part.dy * partDistance(type, twist)
        return destination >= 0 && destination < ROWS
      })
      if (!legal.length) break
      const type = legal[roll(legal.length)]
      if (!type) break
      layout.push({x, y: row, type})
      row += PARTS[type].dy * partDistance(type, twist)
      choices.delete(type)
      lastColumn = x
    }
    if (layout.length !== target) continue

    row += draftOffset(twist, lastColumn, COLS)
    if (twist?.kind === 'golden-bell' && row === twist.row) continue
    const puzzle: Puzzle = {date, entry, exit: {row}, tray, blocks: []}
    if (twist) puzzle.twist = twist
    const guide = simulate(puzzle, layout)
    if (guide.status !== 'passed') continue

    const route = new Set(
      guide.trace
        .filter(({x}) => x >= 0 && x < COLS)
        .map(({x, y}) => cellKey(x, y)),
    )
    const blocked = new Set()
    function addPost(x: number, y: number) {
      const key = cellKey(x, y)
      if (route.has(key) || blocked.has(key)) return
      blocked.add(key)
      puzzle.blocks.push({x, y})
    }

    // The former lane closes just after each turn. Seed more posts around it.
    for (const part of layout) {
      for (let x = part.x + 1; x <= part.x + 2; x++) addPost(x, part.y)
    }
    if (difficulty) {
      fillPosts(puzzle, difficulty.posts, roll, addPost)
    } else {
      for (
        let i = 0;
        i < 34 && puzzle.blocks.length < 14 + (target - 2) * 3;
        i++
      ) {
        addPost(1 + roll(COLS - 2), roll(ROWS))
      }
    }

    // Search for shortcuts. If the full retry budget is spent, the hardest
    // board found still has a verified solution within the tray limit.
    const solution = findSolutions(puzzle)[0]
    if (!solution || (difficulty && solution.length === 0)) continue
    if (
      twist?.kind === 'golden-bell' &&
      !findSolutions({...puzzle, exit: {row: twist.row}, twist: undefined})[0]
    )
      continue
    if (solution.length === target) return puzzle
    if (!fallback || solution.length > fallback.parts)
      fallback = {puzzle, parts: solution.length}
  }
  if (fallback) return fallback.puzzle
  if (difficulty)
    return openRouteFallback(date, twist, tray, difficulty.posts, roll)
  throw new Error('Could not verify a playable bench for this date.')
}

function fillPosts(
  puzzle: Puzzle,
  count: number,
  roll: (length: number) => number,
  addPost: (x: number, y: number) => void,
) {
  const pool = Array.from({length: (COLS - 2) * ROWS}, (_, i) => i)
  while (puzzle.blocks.length < count && pool.length) {
    const [i] = pool.splice(roll(pool.length), 1)
    if (i !== undefined)
      addPost(1 + (i % (COLS - 2)), Math.floor(i / (COLS - 2)))
  }
}

// Two opposite ramps from a row next to a golden bell keep both exits open.
// Other twists can always use a ramp from the middle, even with a draft.
function openRouteFallback(
  date: string,
  twist: Twist | undefined,
  tray: PartType[],
  posts: number,
  roll: (length: number) => number,
): Puzzle {
  const bonus = twist?.kind === 'golden-bell' ? twist.row : undefined
  const y = bonus === undefined ? 3 : bonus + (bonus < ROWS / 2 ? 1 : -1)
  const type =
    (twist?.kind === 'short-tray' && twist.part === 'drop') ||
    (bonus !== undefined && y < bonus)
      ? 'lift'
      : 'drop'
  const row = y + PARTS[type].dy + draftOffset(twist, 0, COLS)
  const puzzle: Puzzle = {
    date,
    entry: {row: y, speed: twist?.kind === 'slick-rails' ? 2 : 1},
    exit: {row},
    tray,
    blocks: [],
  }
  if (twist) puzzle.twist = twist
  const route = new Set<number>()
  function reserve(part: PartType) {
    const run = simulate(puzzle, [{x: 0, y, type: part}])
    for (const step of run.trace) route.add(cellKey(step.x, step.y))
  }
  reserve(type)
  if (bonus !== undefined) reserve(type === 'lift' ? 'drop' : 'lift')
  fillPosts(puzzle, posts, roll, (x, y) => {
    if (!route.has(cellKey(x, y))) puzzle.blocks.push({x, y})
  })
  return puzzle
}
