import type {Cell, Placement} from '../shared/machine.ts'

export type BenchCell = Cell & {fixed: boolean}

export function partAt(layout: readonly Placement[], cell: Cell) {
  return layout.find(({x, y}) => cell.x === x && cell.y === y)
}

export function isEmptyCell<T extends BenchCell>(
  layout: readonly Placement[],
  cell: T | null,
): cell is T {
  return Boolean(cell && !cell.fixed && !partAt(layout, cell))
}

export function movePart(
  layout: readonly Placement[],
  part: Placement,
  cell: BenchCell | null,
) {
  if (!layout.includes(part) || !isEmptyCell(layout, cell)) return false
  part.x = cell.x
  part.y = cell.y
  return true
}
