import assert from 'node:assert/strict'
import {test} from 'node:test'
import {workshopDemo} from './demo.ts'
import {
  COLS,
  findSolutions,
  generatePuzzle,
  isDateKey,
  PART_LIMIT,
  shiftDate,
  simulate,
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
    assert.equal(run.trace.at(-1)?.y, puzzle.exit.row)
    assert.equal(run.trace.at(-1)?.x, COLS)
    assert.equal(run.trace.length, run.ticks + 1)
    assert.equal(run.distinctTouches, run.trace.filter(step => step.hit).length)
    assert.equal(run.style, run.ticks / Math.max(1, run.distinctTouches))
    boards.add(JSON.stringify([puzzle.entry, puzzle.exit, puzzle.blocks]))
  }
  assert.ok(boards.size >= dates.length - 3)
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
