// The generator, editor, and replays all use these same integer rules.
export const COLS = 10
export const ROWS = 8
export const PART_LIMIT = 3
const CELL_TIME = 2

export type PartType = 'lift' | 'drop' | 'spring' | 'fan' | 'peg'
export type Cell = {x: number; y: number}
export type Placement = Cell & {type: PartType}
export type Puzzle = {
  date: string
  entry: {row: number; speed: number}
  exit: {row: number}
  tray: PartType[]
  blocks: Cell[]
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
  const available = new Set(puzzle.tray)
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
  const parts = Array<PartType | 'post' | undefined>(COLS * ROWS)
  for (const block of puzzle.blocks) parts[cellKey(block.x, block.y)] = 'post'
  for (const part of layout) parts[cellKey(part.x, part.y)] = part.type

  let x = -1
  let y = puzzle.entry.row
  let speed = puzzle.entry.speed
  let progress = 0
  let dy = 0
  let remaining = 0
  let wait = 0
  let ticks = 0
  let distinctTouches = 0
  let status: Outcome | 'rolling' = 'rolling'
  const trace: TraceStep[] = recordTrace
    ? [{tick: 0, x, y, progress, dy: 0}]
    : []
  const visited: Cell[] = []

  while (status === 'rolling') {
    ticks++
    let hit: TraceStep['hit']
    if (wait > 0) {
      wait--
    } else {
      progress += speed
      if (progress >= CELL_TIME) {
        progress -= CELL_TIME
        x++
        if (remaining > 0) {
          y += dy
          remaining--
        }
        if (y < 0 || y >= ROWS) {
          status = 'fell'
        } else if (x === COLS) {
          status = y === puzzle.exit.row ? 'passed' : 'missed'
        } else {
          const type = parts[cellKey(x, y)]
          if (type === 'post') {
            status = 'blocked'
            hit = type
          } else if (type) {
            const part = PARTS[type]
            dy = part.dy
            remaining = part.distance
            speed = part.speed ?? speed
            wait = part.wait ?? 0
            distinctTouches++
            hit = type
          } else {
            visited.push({x, y})
          }
        }
      }
    }
    if (recordTrace)
      trace.push({tick: ticks, x, y, progress, dy: remaining > 0 ? dy : 0, hit})
  }

  return {
    status,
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

  function search(layout: Placement[], remaining: number, lastColumn: number) {
    const run = simulate(puzzle, layout, false)
    if (remaining === 0) {
      if (run.status === 'passed') solutions.push(layout)
      return
    }

    for (const cell of run.visited) {
      if (cell.x <= lastColumn || COLS - cell.x < remaining) continue
      for (const type of puzzle.tray) {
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

export function generatePuzzle(date: string): Puzzle {
  if (!isDateKey(date)) throw new Error('Expected a UTC date (YYYY-MM-DD).')
  const roll = seededRandom(`relay-v1:${date}`)
  const target = roll(5) === 0 ? 3 : 2
  const tray: PartType[] = ['lift', 'drop', 'spring', 'fan']
  if (roll(4) !== 0) tray.push('peg')

  let fallback: {puzzle: Puzzle; parts: number} | undefined
  for (let attempt = 0; attempt < 65; attempt++) {
    const entry = {row: 2 + roll(4), speed: 1 + roll(2)}
    const layout: Placement[] = []
    const choices = new Set(tray.slice(0, 4))
    const columns = target === 2 ? [1 + roll(2), 5 + roll(2)] : [1, 4, 7]
    let row = entry.row

    for (const x of columns) {
      const legal = [...choices].filter(type => {
        const part = PARTS[type]
        const destination = row + part.dy * part.distance
        return destination >= 0 && destination < ROWS
      })
      if (!legal.length) break
      const type = legal[roll(legal.length)]
      if (!type) break
      layout.push({x, y: row, type})
      row += PARTS[type].dy * PARTS[type].distance
      choices.delete(type)
    }
    if (layout.length !== target) continue

    const puzzle: Puzzle = {date, entry, exit: {row}, tray, blocks: []}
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
    for (
      let i = 0;
      i < 34 && puzzle.blocks.length < 14 + (target - 2) * 3;
      i++
    ) {
      addPost(1 + roll(COLS - 2), roll(ROWS))
    }

    // Search for shortcuts. If the full retry budget is spent, the hardest
    // board found still has a verified solution within the tray limit.
    const solution = findSolutions(puzzle)[0]
    if (!solution) continue
    if (solution.length === target) return puzzle
    if (!fallback || solution.length > fallback.parts)
      fallback = {puzzle, parts: solution.length}
  }
  if (!fallback)
    throw new Error('Could not verify a playable bench for this date.')
  return fallback.puzzle
}
