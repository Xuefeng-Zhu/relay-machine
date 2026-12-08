import assert from 'node:assert/strict'
import {test} from 'node:test'
import {PART_LIMIT, type Placement} from '../shared/machine.ts'
import {movePart, partAt} from './bench.ts'

test('a fitted part can keep moving at the part limit', () => {
  const ramp: Placement = {x: 0, y: 0, type: 'drop'}
  const layout: Placement[] = [
    ramp,
    {x: 1, y: 0, type: 'spring'},
    {x: 2, y: 0, type: 'peg'},
  ]
  const types = layout.map(({type}) => type)
  const first = {x: 0, y: 1, fixed: false}
  const second = {x: 0, y: 2, fixed: false}

  assert.equal(layout.length, PART_LIMIT)
  assert.equal(movePart(layout, ramp, first), true)
  assert.equal(partAt(layout, {x: 0, y: 0}), undefined)
  assert.equal(partAt(layout, first), ramp)
  assert.equal(movePart(layout, ramp, second), true)
  assert.equal(partAt(layout, first), undefined)
  assert.equal(partAt(layout, second), ramp)
  assert.deepEqual(
    layout.map(({type}) => type),
    types,
  )
})

test('invalid destinations leave the fitted part in place', () => {
  const ramp: Placement = {x: 0, y: 0, type: 'lift'}
  const brake: Placement = {x: 1, y: 0, type: 'peg'}
  const layout = [ramp, brake]
  const before = layout.map(part => ({...part}))

  assert.equal(movePart(layout, ramp, null), false)
  assert.equal(movePart(layout, ramp, {...ramp, fixed: false}), false)
  assert.equal(movePart(layout, ramp, {...brake, fixed: false}), false)
  assert.equal(movePart(layout, ramp, {x: 2, y: 0, fixed: true}), false)
  assert.deepEqual(layout, before)
})
