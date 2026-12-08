import type {ReplayMachine} from './api.ts'
import {
  findSolutions,
  generatePuzzle,
  type Placement,
  type Puzzle,
  seededRandom,
  simulate,
  TWIST_START,
} from './machine.ts'

// A small route with three handmade variations. The date rotates their order.
const layouts: Placement[][] = [
  [
    {x: 1, y: 4, type: 'lift'},
    {x: 5, y: 3, type: 'spring'},
  ],
  [
    {x: 2, y: 4, type: 'spring'},
    {x: 6, y: 2, type: 'lift'},
  ],
  [
    {x: 1, y: 4, type: 'spring'},
    {x: 4, y: 2, type: 'peg'},
    {x: 7, y: 2, type: 'lift'},
  ],
]

export function workshopDemo(date: string): ReplayMachine {
  if (date >= TWIST_START) {
    const daily = generatePuzzle(date)
    return {
      date,
      demo: true,
      puzzle: daily,
      passing: findSolutions(daily, {limit: 3}).map(layout => ({
        builder: 'Workshop bench',
        layout,
        golden: simulate(daily, layout, false).golden ? true : undefined,
      })),
      gaps: [],
      ownIndex: -1,
    }
  }

  const puzzle: Puzzle = {
    date,
    entry: {row: 4, speed: 2},
    exit: {row: 1},
    tray: ['lift', 'drop', 'spring', 'fan', 'peg'],
    blocks: [
      {x: 3, y: 4},
      {x: 8, y: 3},
      {x: 9, y: 2},
      {x: 5, y: 0},
      {x: 2, y: 6},
    ],
  }
  const start = seededRandom(`relay-demo-v1:${date}`)(layouts.length)
  const rotated = [...layouts.slice(start), ...layouts.slice(0, start)]
  return {
    date,
    demo: true,
    puzzle,
    passing: rotated.map(layout => ({builder: 'Workshop bench', layout})),
    gaps: [],
    ownIndex: -1,
  }
}
