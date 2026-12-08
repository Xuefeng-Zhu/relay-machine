import assert from 'node:assert/strict'
import {test} from 'node:test'
import {workshopDemo} from './demo.ts'
import {
  COLS,
  DIFFICULTY_START,
  difficultyText,
  findSolutions,
  generatePuzzle,
  isDateKey,
  PART_LIMIT,
  type Placement,
  type Puzzle,
  shiftDate,
  simulate,
  TWIST_START,
  validateLayout,
} from './machine.ts'

test('daily seeds produce deterministic, solvable benches and traces', () => {
  const dates = Array.from({length: 366}, (_, index) =>
    shiftDate('2026-01-01', index),
  )
  dates.push('2028-02-29', '2031-12-31')
  assert.equal(isDateKey('2026-02-29'), false)
  assert.equal(isDateKey('2028-02-29'), true)
  const boards = new Set<string>()
  for (const date of dates) {
    const puzzle = generatePuzzle(date)
    assert.deepEqual(generatePuzzle(date), puzzle)
    const solution = findSolutions(puzzle)[0]
    assert.ok(solution && solution.length <= PART_LIMIT, date)
    assert.deepEqual(validateLayout(puzzle, solution), solution)
    const run = simulate(puzzle, solution)
    assert.equal(run.status, 'passed')
    assert.deepEqual(simulate(puzzle, solution), run)
    assert.equal(run.trace[0]?.y, puzzle.entry.row)
    assert.equal(
      run.trace.at(-1)?.y,
      puzzle.twist?.kind === 'golden-bell' && run.golden
        ? puzzle.twist.row
        : puzzle.exit.row,
    )
    assert.equal(run.trace.at(-1)?.x, COLS)
    assert.equal(run.trace.at(-1)?.tick, run.ticks)
    assert.equal(run.distinctTouches, run.trace.filter(step => step.hit).length)
    assert.equal(run.style, run.ticks / Math.max(1, run.distinctTouches))
    boards.add(JSON.stringify([puzzle.entry, puzzle.exit, puzzle.blocks]))
  }
  assert.ok(boards.size >= dates.length - 3)
})

test('the December 7 and 8 editions stay byte-for-byte compatible', () => {
  assert.equal(
    JSON.stringify(generatePuzzle('2026-12-07')),
    '{"date":"2026-12-07","entry":{"row":4,"speed":2},"exit":{"row":3},"tray":["lift","drop","spring","fan","peg"],"blocks":[{"x":3,"y":4},{"x":4,"y":4},{"x":7,"y":5},{"x":8,"y":5},{"x":8,"y":0},{"x":8,"y":6},{"x":2,"y":2},{"x":8,"y":7},{"x":4,"y":2},{"x":4,"y":3},{"x":6,"y":2},{"x":6,"y":4},{"x":3,"y":7},{"x":4,"y":7}]}',
  )
  assert.equal(
    JSON.stringify(generatePuzzle('2026-12-08')),
    '{"date":"2026-12-08","entry":{"row":5,"speed":2},"exit":{"row":5},"tray":["lift","drop","spring","fan","peg"],"blocks":[{"x":2,"y":5},{"x":3,"y":5},{"x":7,"y":6},{"x":8,"y":6},{"x":1,"y":1},{"x":4,"y":7},{"x":2,"y":1},{"x":2,"y":4},{"x":6,"y":1},{"x":8,"y":1},{"x":4,"y":4},{"x":8,"y":0},{"x":3,"y":0},{"x":8,"y":3}],"twist":{"kind":"slick-rails"}}',
  )
  assert.equal(difficultyText('2026-12-08'), '')
})

test('90 daily boards get tighter through the week and stay solvable with their twist', () => {
  const postsByDay = Array.from({length: 7}, () => [] as number[])
  for (let offset = 0; offset < 90; offset++) {
    const date = shiftDate(DIFFICULTY_START, offset)
    const puzzle = generatePuzzle(date)
    const weekday = (new Date(date).getUTCDay() + 6) % 7
    const [solution] = findSolutions(puzzle)
    assert.ok(puzzle.twist, date)
    assert.ok(
      solution && solution.length >= 1 && solution.length <= PART_LIMIT,
      date,
    )
    if (weekday < 2) assert.ok(solution.length <= 2, date)
    if (weekday >= 4) assert.equal(solution.length, PART_LIMIT, date)
    assert.equal(
      simulate(puzzle, validateLayout(puzzle, solution)).status,
      'passed',
      date,
    )
    postsByDay[weekday]?.push(puzzle.blocks.length)
  }
  let previousAverage = 0
  for (const posts of postsByDay) {
    const average = posts.reduce((sum, count) => sum + count, 0) / posts.length
    assert.ok(average > previousAverage)
    previousAverage = average
  }
  assert.equal(difficultyText('2026-12-13'), 'Sunday · Hard')
  assert.equal(difficultyText('2026-12-15'), 'Tuesday · Easy')
})

test('60 days of twists stay distinct from the previous day and solvable', () => {
  const kinds = new Set<string>()
  let previous: string | undefined
  for (let day = 0; day < 60; day++) {
    const date = shiftDate(TWIST_START, day)
    const puzzle = generatePuzzle(date)
    const {twist} = puzzle
    assert.ok(twist, date)
    assert.notEqual(twist.kind, previous, date)
    kinds.add(twist.kind)
    previous = twist.kind
    const solution = findSolutions(puzzle)[0]
    assert.ok(solution && solution.length <= PART_LIMIT, date)
    assert.equal(
      simulate(puzzle, validateLayout(puzzle, solution)).status,
      'passed',
    )
    if (twist.kind === 'short-tray') {
      assert.equal(puzzle.tray.length, 4)
      assert.ok(!puzzle.tray.includes(twist.part))
    }
    if (twist.kind === 'golden-bell') {
      assert.notEqual(puzzle.exit.row, twist.row)
      const bonus = findSolutions({
        ...puzzle,
        exit: {row: twist.row},
        twist: undefined,
      })[0]
      assert.ok(bonus, date)
      assert.equal(simulate(puzzle, bonus).golden, true)
    }
  }
  assert.equal(kinds.size, 6)
})

const openBench: Puzzle = {
  date: TWIST_START,
  entry: {row: 4, speed: 1},
  exit: {row: 4},
  tray: ['lift', 'drop', 'spring', 'fan', 'peg'],
  blocks: [],
}

for (const kind of ['updraft', 'downdraft'] as const) {
  test(`${kind} moves one row on entry before contacting posts or parts`, () => {
    const delta = kind === 'updraft' ? -1 : 1
    const y = openBench.entry.row + delta
    const puzzle: Puzzle = {...openBench, twist: {kind, column: 3}}
    const attempt = simulate(puzzle, [])
    assert.equal(attempt.status, 'missed')
    assert.equal(attempt.trace.find(cell => cell.x === 3)?.y, y)
    assert.equal(attempt.trace.at(-1)?.y, y)
    assert.equal(
      simulate({...puzzle, blocks: [{x: 3, y}]}, []).status,
      'blocked',
    )
    assert.equal(
      simulate(puzzle, [{x: 3, y, type: kind === 'updraft' ? 'drop' : 'lift'}])
        .status,
      'passed',
    )
    assert.equal(
      simulate({...puzzle, entry: {row: delta < 0 ? 0 : 7, speed: 1}}, [])
        .status,
      'fell',
    )
  })
}

test('slick rails start at speed two, fans boost to three and brakes slow to one', () => {
  const puzzle: Puzzle = {...openBench, twist: {kind: 'slick-rails'}}
  assert.equal(simulate(openBench, []).ticks, 22)
  assert.equal(simulate(puzzle, []).ticks, 11)
  const boosted = simulate(puzzle, [{x: 0, y: 4, type: 'fan'}])
  assert.equal(boosted.ticks, 23 / 3)
  assert.equal(boosted.trace.find(step => step.x === 1)?.tick, 5 / 3)
  assert.equal(
    simulate(puzzle, [
      {x: 0, y: 4, type: 'fan'},
      {x: 1, y: 5, type: 'lift'},
    ]).status,
    'passed',
  )
  const braked = simulate(puzzle, [
    {x: 0, y: 4, type: 'fan'},
    {x: 2, y: 6, type: 'peg'},
  ])
  assert.equal(braked.trace.find(step => step.x === 3)?.tick, 22 / 3)
  assert.equal(braked.ticks, 64 / 3)
})

test('double spring lifts three rows', () => {
  const puzzle = {...openBench, exit: {row: 1}}
  const layout = [{x: 2, y: 4, type: 'spring'}] satisfies Placement[]
  assert.equal(simulate(puzzle, layout).trace.at(-1)?.y, 2)
  const twisted: Puzzle = {...puzzle, twist: {kind: 'double-spring'}}
  assert.equal(simulate(twisted, layout).status, 'passed')
  assert.equal(findSolutions(twisted)[0]?.[0]?.type, 'spring')
})

test('short tray removes the selected part from validation, simulation and search', () => {
  const puzzle: Puzzle = {...openBench, exit: {row: 3}, tray: ['lift', 'peg']}
  const layout = findSolutions(puzzle)[0]
  assert.ok(layout)
  const twisted: Puzzle = {...puzzle, twist: {kind: 'short-tray', part: 'lift'}}
  assert.throws(() => validateLayout(twisted, layout), /available part/)
  assert.equal(simulate(twisted, layout).status, 'missed')
  assert.deepEqual(findSolutions(twisted), [])
})

test('both exits pass but only the bonus bell is golden', () => {
  const puzzle: Puzzle = {...openBench, twist: {kind: 'golden-bell', row: 3}}
  const layout = [{x: 2, y: 4, type: 'lift'}] satisfies Placement[]
  assert.equal(simulate(openBench, layout).status, 'missed')
  assert.equal(simulate(puzzle, layout).status, 'passed')
  assert.equal(simulate(puzzle, layout, false).golden, true)
  const normal = simulate(puzzle, [])
  assert.equal(normal.status, 'passed')
  assert.equal(normal.golden, false)
})

test('the three workshop demo benches are replayable and have no user identities', () => {
  const date = '2026-12-06'
  const demo = workshopDemo(date)
  assert.deepEqual(workshopDemo(date), demo)
  assert.equal(demo.demo, true)
  assert.equal(demo.ownIndex, -1)
  assert.equal(demo.passing.length, 3)
  for (const bench of demo.passing) {
    assert.equal(bench.builder, 'Workshop bench')
    assert.deepEqual(validateLayout(demo.puzzle, bench.layout), bench.layout)
    assert.equal(simulate(demo.puzzle, bench.layout).status, 'passed')
  }
})

test('the new workshop demo uses the replay date’s twist', () => {
  const date = '2026-12-10'
  const demo = workshopDemo(date)
  assert.deepEqual(demo.puzzle, generatePuzzle(date))
  assert.ok(demo.passing.length > 0)
  for (const bench of demo.passing) {
    assert.equal(simulate(demo.puzzle, bench.layout).status, 'passed')
  }
})
