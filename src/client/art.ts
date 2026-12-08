import type {ReplayMachine} from '../shared/api.ts'
import {
  type Cell,
  COLS,
  nearestExitRow,
  type PartType,
  type Placement,
  type Puzzle,
  ROWS,
  simulate,
  type TraceStep,
  type Twist,
} from '../shared/machine.ts'

type Ink = string | CanvasGradient | null
type Point = [number, number]
type Frame = Cell & {index: number; hit?: TraceStep['hit']; cell?: TraceStep}
export type BoardRun = ReturnType<typeof simulate>
export type Snap = {part: Placement; progress: number}
type BoardPreview = {attempt: BoardRun; marbleAt: number | null}
export type Replay = ReplayMachine & {traces: TraceStep[][]; frames: Frame[]}
export type ReplayDrawOptions = {finishAge?: number; viewIndex?: number}

const cream = '#fbecce'
const ink = '#263c32'
const brass = '#e5a84f'
const metal = {
  lift: ['#f4c564', '#a26629', '#79491f'],
  drop: ['#f3a283', '#b55042', '#70322d'],
  spring: ['#afd1a4', '#4f876e', '#2e5444'],
  fan: ['#a9cfd8', '#548299', '#304d65'],
  peg: ['#d8b1cc', '#956481', '#604054'],
} as const

function setup(canvas: HTMLCanvasElement, width: number, height: number) {
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas is unavailable.')
  ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0)
  ctx.clearRect(0, 0, width, height)
  return ctx
}

function fitCanvas(canvas: HTMLCanvasElement, width: number) {
  const w = Math.max(canvas.clientWidth, 1)
  const h = Math.max(canvas.clientHeight, 1)
  const density = Math.min(devicePixelRatio, 2)
  if (
    canvas.width !== Math.round(w * density) ||
    canvas.height !== Math.round(h * density)
  ) {
    canvas.width = Math.round(w * density)
    canvas.height = Math.round(h * density)
  }
  const height = (width * h) / w
  return {ctx: setup(canvas, width, height), height}
}

function rect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
  fill: Ink,
  stroke?: string,
  lineWidth = 1,
) {
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, radius)
  if (fill) {
    ctx.fillStyle = fill
    ctx.fill()
  }
  if (stroke) {
    ctx.strokeStyle = stroke
    ctx.lineWidth = lineWidth
    ctx.stroke()
  }
}

function path(
  ctx: CanvasRenderingContext2D,
  points: Point[],
  color: Ink,
  width = 1,
  fill?: Ink,
) {
  ctx.beginPath()
  const [first, ...rest] = points
  if (!first) return
  ctx.moveTo(...first)
  for (const point of rest) ctx.lineTo(...point)
  if (fill) {
    ctx.closePath()
    ctx.fillStyle = fill
    ctx.fill()
  }
  if (color) {
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = color
    ctx.lineWidth = width
    ctx.stroke()
  }
}

function circle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  fill: string | CanvasGradient,
  line?: string,
) {
  ctx.beginPath()
  ctx.arc(x, y, radius, 0, Math.PI * 2)
  ctx.fillStyle = fill
  ctx.fill()
  if (line) {
    ctx.strokeStyle = line
    ctx.lineWidth = 1
    ctx.stroke()
  }
}

function gradient(
  ctx: CanvasRenderingContext2D,
  y: number,
  depth: number,
  top: string,
  bottom: string,
) {
  const fill = ctx.createLinearGradient(0, y, 0, y + depth)
  fill.addColorStop(0, top)
  fill.addColorStop(1, bottom)
  return fill
}

function rivet(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size = 2.6,
) {
  circle(ctx, x, y + 1, size, '#3d3024')
  circle(ctx, x, y, size, '#c5955e')
  path(
    ctx,
    [
      [x - size * 0.55, y + size * 0.38],
      [x + size * 0.55, y - size * 0.38],
    ],
    '#674a32',
    0.9,
  )
}

function grain(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
) {
  ctx.save()
  ctx.beginPath()
  ctx.rect(x, y, w, h)
  ctx.clip()
  for (let i = 0; i < 36; i++) {
    const sx = x + ((i * 47) % (w + 45)) - 38
    const sy = y + ((i * 29) % h)
    const length = 18 + ((i * 13) % 43)
    ctx.beginPath()
    ctx.moveTo(sx, sy)
    ctx.bezierCurveTo(
      sx + length / 3,
      sy - 3,
      sx + length / 2,
      sy + 2,
      sx + length,
      sy - 1,
    )
    ctx.strokeStyle = i % 3 ? '#76452627' : '#ffe8a23c'
    ctx.lineWidth = i % 3 ? 0.75 : 1.2
    ctx.stroke()
  }
  ctx.restore()
}

function partShape(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  type: PartType | 'post',
  tilt = 0,
) {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(tilt)
  ctx.scale(size / 32, size / 32)

  if (type === 'post') {
    rect(ctx, -8, -7, 18, 17, 3, '#5c422c63')
    rect(
      ctx,
      -9,
      -10,
      18,
      18,
      3,
      gradient(ctx, -10, 19, '#866044', '#503d30'),
      '#493527',
    )
    path(
      ctx,
      [
        [-6, -2],
        [-2, -6],
        [3, -6],
        [-5, 2],
      ],
      null,
      1,
      '#bc90658c',
    )
    path(
      ctx,
      [
        [0, 5],
        [6, -1],
        [6, 3],
        [4, 5],
      ],
      null,
      1,
      '#bc90658c',
    )
    rivet(ctx, 0, 0, 2)
  } else {
    const [light, medium, dark] = metal[type]
    if (type === 'lift' || type === 'drop') {
      if (type === 'drop') ctx.scale(-1, 1)
      const wedge: Point[] = [
        [-13, 8],
        [12, -10],
        [12, 8],
      ]
      path(
        ctx,
        [
          [-13, 11],
          [13, -7],
          [13, 11],
        ],
        null,
        1,
        '#3e2c244a',
      )
      path(ctx, wedge, dark, 1.2, gradient(ctx, -10, 18, light, medium))
      path(
        ctx,
        [
          [-12, 6],
          [11, -10],
        ],
        light,
        2.2,
      )
      path(
        ctx,
        [
          [-8, 6],
          [10, 6],
        ],
        dark,
        0.9,
      )
      circle(ctx, 7, 2, 1.25, dark)
    } else if (type === 'spring') {
      rect(ctx, -11, 6, 22, 6, 2, dark)
      rect(ctx, -11, -11, 22, 5, 2, light, dark, 1.2)
      path(
        ctx,
        [
          [6, -6],
          [-6, -4],
          [6, 0],
          [-6, 3],
          [6, 7],
        ],
        dark,
        3.3,
      )
      path(
        ctx,
        [
          [6, -6],
          [-6, -4],
          [6, 0],
          [-6, 3],
          [6, 7],
        ],
        medium,
        2,
      )
      path(
        ctx,
        [
          [-7, 7],
          [7, 7],
        ],
        light,
        1,
      )
    } else if (type === 'fan') {
      rect(ctx, -11, -9, 24, 24, 5, '#3e2c244a')
      rect(
        ctx,
        -12,
        -12,
        24,
        24,
        5,
        gradient(ctx, -12, 24, light, medium),
        dark,
        1.1,
      )
      circle(ctx, 0, 0, 8.7, dark)
      for (let blade = 0; blade < 3; blade++) {
        ctx.save()
        ctx.rotate((blade * Math.PI * 2) / 3)
        path(
          ctx,
          [
            [0, 0],
            [-2, -7],
            [2, -7],
            [5, -3],
          ],
          null,
          1,
          light,
        )
        ctx.restore()
      }
      circle(ctx, 0, 0, 2, '#f4e6c6')
    } else {
      circle(ctx, 1, 2, 12, '#3e2c244a')
      circle(ctx, 0, 0, 12, dark)
      circle(ctx, 0, -1, 9, gradient(ctx, -9, 18, light, medium))
      path(
        ctx,
        [
          [-5, 1],
          [4, -3],
        ],
        dark,
        2,
      )
      path(
        ctx,
        [
          [-4, 2],
          [5, -2],
        ],
        light,
        0.9,
      )
    }
  }
  ctx.restore()
}

export function drawPart(canvas: HTMLCanvasElement, type: PartType) {
  partShape(setup(canvas, 44, 36), 22, 17, 35, type)
}

function marble(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
) {
  ctx.beginPath()
  ctx.ellipse(x + 1, y + r * 0.8, r, r * 0.55, 0, 0, Math.PI * 2)
  ctx.fillStyle = '#35403d52'
  ctx.fill()
  const fill = ctx.createRadialGradient(
    x - r * 0.35,
    y - r * 0.4,
    r * 0.04,
    x,
    y,
    r,
  )
  fill.addColorStop(0, '#fffde6')
  fill.addColorStop(0.27, '#edf4bd')
  fill.addColorStop(0.55, '#b2d18a')
  fill.addColorStop(0.78, '#61a98a')
  fill.addColorStop(1, '#2c5849')
  circle(ctx, x, y, r, fill, '#2e5545')
  circle(ctx, x - r * 0.31, y - r * 0.39, Math.max(0.65, r * 0.15), '#fffde9')
}

function bell(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  scale: number,
  ringing = 0,
) {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(scale, scale)
  ctx.rotate(ringing)
  circle(ctx, 0, 10, 3, '#82552e')
  ctx.beginPath()
  ctx.moveTo(-13, 8)
  ctx.quadraticCurveTo(-7, 4, -7, -3)
  ctx.quadraticCurveTo(-7, -12, 0, -12)
  ctx.quadraticCurveTo(7, -12, 7, -3)
  ctx.quadraticCurveTo(7, 4, 13, 8)
  ctx.closePath()
  ctx.fillStyle = gradient(ctx, -12, 21, '#fff0ad', '#c38330')
  ctx.fill()
  ctx.strokeStyle = '#81562e'
  ctx.lineWidth = 1.4
  ctx.stroke()
  path(
    ctx,
    [
      [-10, 6],
      [10, 6],
    ],
    '#fff0ae',
    1,
  )
  circle(ctx, 0, -12, 2.8, brass, '#81562e')
  ctx.restore()
}

export function tracePoint(trace: TraceStep[], time: number) {
  const index = Math.max(0, Math.min(Math.floor(time), trace.length - 1))
  const step = trace[index]
  const next = trace[index + 1] ?? step
  if (!step || !next) throw new Error('Marble trace is empty.')
  const amount = Math.max(0, Math.min(1, time - index))
  const x = step.x + step.progress / 2
  const y = step.y + (step.dy * step.progress) / 2
  return {
    x: x + (next.x + next.progress / 2 - x) * amount,
    y: y + (next.y + (next.dy * next.progress) / 2 - y) * amount,
  }
}

function trail(ctx: CanvasRenderingContext2D, points: Cell[], size: number) {
  points.forEach(({x, y}, index) => {
    ctx.globalAlpha = (index + 1) / (points.length + 4)
    circle(ctx, x, y, size * (0.2 + index * 0.075), '#8dd4a3')
  })
  ctx.globalAlpha = 1
}

function sparks(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  age: number,
  count: number,
  scale = 1,
) {
  if (age <= 0 || age >= 1.15) return
  ctx.save()
  ctx.globalAlpha = 1 - age / 1.15
  for (let i = 0; i < count; i++) {
    const angle = i * 2.39996
    const distance = scale * (9 + age * (38 + (i % 4) * 16))
    const px = x + Math.cos(angle) * distance
    const py = y + Math.sin(angle) * distance + age * age * 25
    ctx.save()
    ctx.translate(px, py)
    ctx.rotate(angle + age * 3)
    rect(
      ctx,
      -1.4,
      -2.4,
      2.8,
      4.8,
      0.65,
      ['#ffdf88', '#e9f0b5', '#e9a474'][i % 3] ?? brass,
    )
    ctx.restore()
  }
  ctx.restore()
}

function drawTwistRails(
  ctx: CanvasRenderingContext2D,
  twist: Twist | undefined,
  left: number,
  top: number,
  size: number,
) {
  if (twist?.kind === 'updraft' || twist?.kind === 'downdraft') {
    const x = left + twist.column * size
    const rise = twist.kind === 'updraft' ? -1 : 1
    const air = ctx.createLinearGradient(x, 0, x + size, 0)
    air.addColorStop(0, '#519e9500')
    air.addColorStop(0.5, '#519e9560')
    air.addColorStop(1, '#519e9500')
    rect(ctx, x, top, size, ROWS * size, 0, air)
    for (let row = 0; row < ROWS; row++) {
      const y = top + (row + 0.5) * size
      path(
        ctx,
        [
          [x + 0.25 * size, y - rise * size * 0.08],
          [x + 0.5 * size, y + rise * size * 0.13],
          [x + 0.75 * size, y - rise * size * 0.08],
        ],
        '#2f6f65a0',
        size * 0.055,
      )
    }
  } else if (twist?.kind === 'slick-rails') {
    for (let row = 0; row < ROWS; row++) {
      const y = top + (row + 0.6) * size
      const shine = ctx.createLinearGradient(left, 0, left + COLS * size, 0)
      shine.addColorStop(0, '#fdf5da00')
      shine.addColorStop(0.4, '#fff9e8')
      shine.addColorStop(1, '#fff9e800')
      rect(ctx, left, y, COLS * size, size * 0.16, 0, shine)
    }
  }
}

export function drawBoard(
  canvas: HTMLCanvasElement,
  puzzle: Puzzle,
  layout: Placement[],
  run: BoardRun | null,
  time = 0,
  hitAge = 1,
  {
    ghost,
    lifted,
    snap,
    preview,
    sparkAge = 1.2,
  }: {
    ghost?: Placement | null
    lifted?: Placement | null
    snap?: Snap | null
    preview?: BoardPreview | null
    sparkAge?: number
  } = {},
) {
  const ctx = setup(canvas, 354, 278)
  const left = 32
  const top = 22
  const size = 29
  const map = ({x, y}: Cell) => ({
    x: left + (x + 0.5) * size,
    y: top + (y + 0.5) * size,
  })
  const complete = run && time >= run.trace.length - 1
  const passed = complete && run.status === 'passed'

  rect(ctx, 2, 6, 350, 270, 12, '#402c27')
  rect(
    ctx,
    2,
    2,
    350,
    270,
    12,
    gradient(ctx, 2, 270, passed ? '#f4cc81' : '#e9b97e', '#ac683f'),
    '#65432f',
    1.2,
  )
  grain(ctx, 5, 6, 344, 262)
  rect(
    ctx,
    9,
    9,
    336,
    255,
    8,
    null,
    passed ? '#fff2b7' : '#f5cc92',
    passed ? 2 : 1,
  )
  rect(ctx, 30, 20, 294, 236, 4, '#845332')
  rect(
    ctx,
    left,
    top,
    290,
    232,
    3,
    gradient(ctx, top, 232, '#f9e7bf', '#edd4a5'),
  )
  drawTwistRails(ctx, puzzle.twist, left, top, size)

  for (let x = 0; x < COLS; x++) {
    const cx = left + (x + 0.5) * size
    if (x)
      path(
        ctx,
        [
          [cx - size / 2, top],
          [cx - size / 2, top + 232],
        ],
        '#9b76514f',
        0.8,
      )
    for (let y = 0; y < ROWS; y++) {
      const cy = top + (y + 0.5) * size
      if (x === 0 && y)
        path(
          ctx,
          [
            [left, cy - size / 2],
            [left + 290, cy - size / 2],
          ],
          '#9b76514f',
          0.8,
        )
      path(
        ctx,
        [
          [cx - 2, cy],
          [cx + 2, cy],
        ],
        '#a8845c63',
        0.75,
      )
      path(
        ctx,
        [
          [cx, cy - 2],
          [cx, cy + 2],
        ],
        '#a8845c63',
        0.75,
      )
    }
  }

  for (const x of [16, 338]) for (const y of [15, 258]) rivet(ctx, x, y)
  const entry = map({x: -1, y: puzzle.entry.row})
  const finish = run?.trace.at(-1)
  const exitRow = nearestExitRow(puzzle, finish?.y ?? puzzle.exit.row)
  const exit = map({x: COLS, y: exitRow})
  rect(ctx, 3, entry.y - 10, 31, 20, 5, '#3a5545', '#23372d', 1.2)
  path(
    ctx,
    [
      [23, entry.y - 4],
      [27, entry.y],
      [23, entry.y + 4],
    ],
    '#e8d997',
    1.7,
  )
  function drawExit(row: number, golden = false) {
    const port = map({x: COLS, y: row})
    const rung = passed && row === exitRow
    rect(
      ctx,
      320,
      port.y - 10,
      31,
      20,
      5,
      rung ? '#f8dd91' : golden ? '#ffe39a' : '#73502d',
      '#503d2b',
      1.2,
    )
    bell(
      ctx,
      port.x + (golden ? -3 : 1),
      port.y - 0.5,
      0.61,
      rung ? Math.sin(hitAge * 30) * 0.24 * Math.max(0, 1 - hitAge) : 0,
    )
    if (golden) {
      ctx.font = 'bold 10px sans-serif'
      ctx.fillStyle = '#68401c'
      ctx.textAlign = 'center'
      ctx.fillText('★', port.x + 9, port.y + 3)
    }
  }
  drawExit(puzzle.exit.row)
  if (puzzle.twist?.kind === 'golden-bell') drawExit(puzzle.twist.row, true)

  for (const block of puzzle.blocks) {
    const point = map(block)
    partShape(ctx, point.x, point.y, size * 0.95, 'post')
  }

  let hot
  if (run) {
    const index = Math.min(Math.floor(time), run.trace.length - 1)
    hot = run.trace
      .slice(Math.max(0, index - 2), index + 1)
      .reverse()
      .find(step => step.hit)
    const trace = run.trace
      .slice(0, index + 1)
      .map((_, tick) => map(tracePoint(run.trace, tick)))
    trace.push(map(tracePoint(run.trace, time)))
    const line = trace.map(({x, y}): Point => [x, y])
    path(ctx, line, '#fff1b7a6', 5)
    path(ctx, line, complete && !passed ? '#98513e' : '#427256', 2)
    if (!complete) trail(ctx, trace.slice(-5), 7)
  }

  if (complete && run.status === 'missed' && finish) {
    const end = map(finish)
    const bracket: Point[] = [
      [330, end.y],
      [326, end.y],
      [326, exit.y],
      [330, exit.y],
    ]
    ctx.setLineDash([3, 2])
    path(ctx, bracket, '#773b2c', 1.7)
    ctx.setLineDash([])
  }

  if (ghost) {
    const {x, y} = map(ghost)
    rect(ctx, x - 12, y - 12, 24, 24, 3, '#80af7940', '#4e8059', 1)
    ctx.save()
    ctx.globalAlpha = 0.55
    partShape(ctx, x, y, size, ghost.type)
    ctx.restore()
  }

  for (const part of layout) {
    const point = map(part)
    const hit = hot?.x === part.x && hot.y === part.y && hitAge < 0.45
    const wobble = hit ? Math.sin(hitAge * 35) * (0.45 - hitAge) : 0
    const landing = snap?.part === part ? 1 - snap.progress : 0
    const bounce = Math.sin((snap?.progress ?? 0) * Math.PI) * landing
    if (part === lifted) {
      ctx.save()
      ctx.globalAlpha = 0.35
    }
    partShape(
      ctx,
      point.x,
      point.y - 8 * landing,
      size * (1 + 0.23 * landing + 0.27 * bounce),
      part.type,
      wobble + 0.18 * landing,
    )
    if (part === lifted) ctx.restore()
  }

  if (preview) {
    const {attempt, marbleAt} = preview
    const points = attempt.trace.map((_, index): Point => {
      const {x, y} = map(tracePoint(attempt.trace, index))
      return [x, y]
    })
    const end = points.at(-1)
    const color = attempt.status === 'passed' ? '#285946' : '#793d2d'
    ctx.save()
    ctx.setLineDash([0.2, 4])
    path(ctx, points, '#fff2cc', 3.8)
    path(ctx, points, color, 1.8)
    ctx.restore()
    if (end) {
      const [x, y] = end
      circle(ctx, x, y, 4.3, '#fff2cc', color)
      if (attempt.status !== 'passed') {
        path(
          ctx,
          [
            [x - 2, y - 2],
            [x + 2, y + 2],
          ],
          color,
          1.2,
        )
        path(
          ctx,
          [
            [x + 2, y - 2],
            [x - 2, y + 2],
          ],
          color,
          1.2,
        )
      }
    }
    if (marbleAt !== null) {
      const point = map(tracePoint(attempt.trace, marbleAt))
      ctx.save()
      ctx.globalAlpha = 0.53
      marble(ctx, point.x, point.y, 7)
      ctx.restore()
      return
    }
  }

  const point = run
    ? map(tracePoint(run.trace, time))
    : {x: entry.x - 2, y: entry.y}
  marble(ctx, passed ? point.x - 7 : point.x, point.y, 7)
  if (passed) sparks(ctx, exit.x, exit.y, sparkAge, 18, 0.85)
}

const STRIDE = 170
const STEP = 11
const REPLAY_LEFT = 18
const REPLAY_TOP = 105

export function makeReplay(machine: ReplayMachine): Replay {
  const traces: TraceStep[][] = []
  const frames: Frame[] = []
  for (const [index, segment] of machine.passing.entries()) {
    const {trace} = simulate(machine.puzzle, segment.layout)
    const base = index * STRIDE
    traces.push(trace)
    for (const tick of trace) {
      frames.push({
        x: base + REPLAY_LEFT + (tick.x + tick.progress / 2) * STEP,
        y: REPLAY_TOP + (tick.y + (tick.dy * tick.progress) / 2) * STEP,
        index,
        hit: tick.hit,
        cell: tick,
      })
    }
    const tail = frames.at(-1)
    if (!tail) continue
    const hasNext =
      index + 1 < machine.passing.length || machine.gaps.length > 0
    const toX = hasNext ? base + STRIDE + REPLAY_LEFT - STEP : tail.x + 28
    const toY = hasNext ? REPLAY_TOP + machine.puzzle.entry.row * STEP : tail.y
    for (let i = 1; i <= 5; i++) {
      frames.push({
        x: tail.x + ((toX - tail.x) * i) / 5,
        y: tail.y + ((toY - tail.y) * i) / 5,
        index,
      })
    }
  }

  if (machine.gaps.length > 0) {
    const index = machine.passing.length
    const x = index * STRIDE + REPLAY_LEFT - STEP
    const y = REPLAY_TOP + machine.puzzle.entry.row * STEP
    for (let i = 1; i <= 7; i++)
      frames.push({x: x + 2 * i, y: y + i * i * 0.7, index})
  }
  if (!frames.length) frames.push({x: REPLAY_LEFT, y: REPLAY_TOP, index: 0})
  return {...machine, traces, frames}
}

function replayAt(replay: Replay, time: number) {
  const t = Math.max(0, Math.min(time, replay.frames.length - 1))
  const i = Math.floor(t)
  const frame = replay.frames[i]
  const next = replay.frames[i + 1] ?? frame
  if (!frame || !next) throw new Error('Replay trace is empty.')
  return {
    ...frame,
    x: frame.x + (next.x - frame.x) * (t - i),
    y: frame.y + (next.y - frame.y) * (t - i),
  }
}

function drawBlueprint(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  offset = 0,
) {
  rect(
    ctx,
    0,
    0,
    width,
    height,
    0,
    gradient(ctx, 0, height, '#2b4839', '#1e362e'),
  )
  const line = '#a7bfa02c'
  for (let x = ((-offset % 18) + 18) % 18; x < width; x += 18)
    path(
      ctx,
      [
        [x, 0],
        [x, height],
      ],
      line,
      0.6,
    )
  for (let y = 9; y < height; y += 18)
    path(
      ctx,
      [
        [0, y],
        [width, y],
      ],
      line,
      0.6,
    )
}

function replaySegment(
  ctx: CanvasRenderingContext2D,
  replay: Replay,
  index: number,
  hot: Partial<Frame> & {ring: number},
  active: boolean,
) {
  const base = index * STRIDE
  const {puzzle} = replay
  const piece = replay.passing[index]
  const own = index === replay.ownIndex

  rect(ctx, base + 26, 229, 111, 6, 3, '#121f185a')
  if (!piece) {
    ctx.setLineDash([5, 5])
    rect(
      ctx,
      base + 9,
      86,
      127,
      113,
      7,
      '#324538',
      own ? '#ffdf92' : '#d5a879',
      own ? 2 : 1.1,
    )
    ctx.setLineDash([])
    ctx.font = 'bold 10px monospace'
    ctx.fillStyle = '#f0c798'
    ctx.textAlign = 'center'
    ctx.fillText('OPEN SLOT', base + 72, 134)
    path(
      ctx,
      [
        [base + 58, 151],
        [base + 67, 151],
        [base + 71, 145],
        [base + 76, 158],
        [base + 80, 151],
        [base + 87, 151],
      ],
      '#e2a380',
      1.9,
    )
  } else {
    for (const x of [base + 22, base + 114]) {
      rect(
        ctx,
        x,
        186,
        13,
        46,
        2,
        gradient(ctx, 187, 45, '#a76643', '#694730'),
        '#513d2c',
      )
      rect(ctx, x - 3, 228, 22, 5, 1, '#996845')
    }
    rect(ctx, base + 7, 89, 130, 111, 7, '#5c3d2b')
    rect(
      ctx,
      base + 7,
      85,
      130,
      111,
      7,
      gradient(ctx, 85, 111, '#e2ac71', '#b67750'),
      own ? '#ffe199' : '#61452f',
      own ? 2.5 : 1,
    )
    rect(
      ctx,
      base + 13,
      95,
      118,
      90,
      5,
      gradient(ctx, 95, 90, '#efd3a0', '#d7ab72'),
      '#875f3d',
    )
    grain(ctx, base + 8, 87, 128, 106)
    drawTwistRails(
      ctx,
      puzzle.twist,
      base + REPLAY_LEFT - STEP / 2,
      REPLAY_TOP - STEP / 2,
      STEP,
    )
    const trace = replay.traces[index] ?? []
    const cells = trace.filter((tick, i) => tick.x !== trace[i - 1]?.x)
    const channel = cells.map(
      (step): Point => [
        base + REPLAY_LEFT + step.x * STEP,
        REPLAY_TOP + step.y * STEP,
      ],
    )
    path(ctx, channel, '#7c563b', 7)
    path(ctx, channel, '#a8764e', 5.5)
    path(
      ctx,
      channel.map(([x, y]) => [x, y + 1]),
      '#e8c287',
      1.2,
    )
    for (const block of puzzle.blocks) {
      partShape(
        ctx,
        base + REPLAY_LEFT + block.x * STEP,
        REPLAY_TOP + block.y * STEP,
        13,
        'post',
      )
    }
    for (const part of piece.layout) {
      const tilt =
        hot?.index === index && hot.cell?.x === part.x && hot.cell?.y === part.y
          ? -0.18
          : 0
      partShape(
        ctx,
        base + REPLAY_LEFT + part.x * STEP,
        REPLAY_TOP + part.y * STEP,
        16,
        part.type,
        tilt,
      )
    }
    for (const x of [base + 13, base + 131]) {
      rivet(ctx, x, 91, 1.8)
      rivet(ctx, x, 190, 1.8)
    }

    const tail: Point = [
      base + REPLAY_LEFT + COLS * STEP,
      REPLAY_TOP + (trace.at(-1)?.y ?? puzzle.exit.row) * STEP,
    ]
    if (puzzle.twist?.kind === 'golden-bell') {
      const x = tail[0] - 3
      const y = REPLAY_TOP + puzzle.twist.row * STEP - (piece.golden ? 7 : 0)
      circle(ctx, x, y, 5, piece.golden ? '#ffe39a' : '#d9ae69', '#81562e')
      ctx.font = 'bold 9px sans-serif'
      ctx.textAlign = 'center'
      ctx.fillStyle = '#68401c'
      ctx.fillText('★', x, y + 3)
    }
    const next: Point = [
      base + STRIDE + REPLAY_LEFT - STEP,
      REPLAY_TOP + puzzle.entry.row * STEP,
    ]
    if (index + 1 === replay.passing.length && !replay.gaps.length) {
      const end: Point = [tail[0] + 28, tail[1]]
      path(ctx, [tail, end], '#7a552e', 10)
      path(ctx, [tail, end], '#dda558', 5)
      bell(ctx, end[0] + 2, end[1] - 9, 1.2, hot?.ring ?? 0)
    } else {
      path(ctx, [tail, next], '#76502f', 10)
      path(ctx, [tail, next], '#dda558', 5)
      path(ctx, [tail, next], '#f3ca82', 1.2)
    }
  }
  rect(
    ctx,
    base + 56,
    188,
    33,
    13,
    3,
    active ? '#f1cf85' : '#2a4236',
    active ? '#ffe7a9' : '#a99e6e',
  )
  ctx.font = 'bold 8px monospace'
  ctx.textAlign = 'center'
  ctx.fillStyle = active ? ink : cream
  ctx.fillText(`#${index + 1}`, base + 72.5, 197.5)
}

export function drawReplay(
  canvas: HTMLCanvasElement,
  replay: Replay,
  time: number,
  {finishAge = 0, viewIndex}: ReplayDrawOptions = {},
) {
  const width = Math.max(
    228,
    (canvas.clientWidth * 240) / Math.max(1, canvas.clientHeight),
  )
  const {ctx, height} = fitCanvas(canvas, width)
  const position =
    viewIndex === undefined
      ? replayAt(replay, time)
      : {x: viewIndex * STRIDE + 72, y: REPLAY_TOP, index: viewIndex}
  const camera = Math.max(-24, position.x - width * 0.49)
  const stage = height * 0.5 - 151
  drawBlueprint(ctx, width, height, camera * 0.28)
  const light = ctx.createRadialGradient(
    width * 0.52,
    height * 0.48,
    20,
    width * 0.52,
    height * 0.48,
    width * 0.6,
  )
  light.addColorStop(0, '#d2de9b24')
  light.addColorStop(1, '#1628206b')
  rect(ctx, 0, 0, width, height, 0, light)
  path(
    ctx,
    [
      [0, stage + 234],
      [width, stage + 234],
    ],
    '#85957694',
    1,
  )
  path(
    ctx,
    [
      [0, stage + 245],
      [width, stage + 245],
    ],
    '#b1b88933',
    1,
  )
  ctx.save()
  ctx.translate(-camera, stage)
  const count = replay.passing.length + replay.gaps.length
  const first = Math.max(0, Math.floor(camera / STRIDE))
  const last = Math.min(count, Math.ceil((camera + width) / STRIDE))
  const hot = replay.frames
    .slice(Math.max(0, Math.floor(time) - 2), Math.floor(time) + 1)
    .reverse()
    .find(frame => frame.hit)
  const ring = Math.sin(finishAge * 22) * 0.28 * Math.max(0, 1 - finishAge)
  for (let index = first; index < last; index++) {
    replaySegment(ctx, replay, index, {...hot, ring}, position.index === index)
  }

  if (viewIndex === undefined && count) {
    const points = Array.from({length: 15}, (_, i) =>
      replayAt(replay, time - (14 - i) * 0.19),
    )
    ctx.save()
    ctx.shadowColor = '#d6f27f'
    ctx.shadowBlur = 9
    path(
      ctx,
      points.map(({x, y}) => [x, y]),
      '#cceea997',
      2.8,
    )
    trail(ctx, points, 4.6)
    ctx.restore()
    const ringing = finishAge > 0 && !replay.gaps.length
    marble(ctx, position.x - (ringing ? 7 : 0), position.y, 5.9)
    if (ringing) {
      const glow = ctx.createRadialGradient(
        position.x,
        position.y - 9,
        0,
        position.x,
        position.y - 9,
        34,
      )
      glow.addColorStop(0, '#ffdc8b78')
      glow.addColorStop(1, '#ffdc8b00')
      ctx.globalCompositeOperation = 'screen'
      circle(ctx, position.x, position.y - 9, 34, glow)
      ctx.globalCompositeOperation = 'source-over'
      sparks(ctx, position.x, position.y - 8, finishAge, 35)
    }
  }
  ctx.restore()
  return position.index
}

export function drawCover(canvas: HTMLCanvasElement) {
  const width = 384
  const {ctx, height} = fitCanvas(canvas, width)
  drawBlueprint(ctx, width, height)
  const vignette = ctx.createRadialGradient(
    195,
    height * 0.45,
    22,
    195,
    height * 0.45,
    250,
  )
  vignette.addColorStop(0, '#b6d58d25')
  vignette.addColorStop(1, '#16282074')
  rect(ctx, 0, 0, width, height, 0, vignette)
  const scale = Math.min(1, height / 208)
  ctx.translate((width * (1 - scale)) / 2, 0)
  ctx.scale(scale, scale)
  const offset = (height / scale - 208) * 0.43
  ctx.translate(0, offset)
  const floor = height / scale - offset - 18
  ctx.strokeStyle = '#f4ca7d50'
  ctx.lineWidth = 1
  ctx.setLineDash([3, 5])
  ctx.beginPath()
  ctx.arc(191, 108, 77, 0, Math.PI * 2)
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(191, 108, 90, 0, Math.PI * 2)
  ctx.stroke()
  ctx.setLineDash([])
  path(
    ctx,
    [
      [12, floor],
      [372, floor],
    ],
    '#89a2837d',
    1,
  )
  for (const [x, y, angle, color] of [
    [85, 124, 0.2, '#bc8151'],
    [193, 105, -0.3, '#e1ad74'],
    [299, 82, 0.23, '#c48c59'],
  ] as const) {
    path(
      ctx,
      [
        [x - 19, y],
        [x - 19, floor],
        [x + 3, floor],
        [x + 3, y],
      ],
      '#543a2a',
      1,
      '#886249',
    )
    path(
      ctx,
      [
        [x - 14, y],
        [x - 14, floor - 1],
      ],
      '#bf956c',
      1.3,
    )
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(angle)
    rect(ctx, -52, -15, 103, 36, 5, '#523b30')
    rect(
      ctx,
      -52,
      -20,
      103,
      35,
      5,
      gradient(ctx, -20, 35, '#e9bb7f', color),
      '#785535',
      1.4,
    )
    grain(ctx, -50, -19, 99, 33)
    path(
      ctx,
      [
        [-51, -4],
        [51, -4],
      ],
      '#6c4b34',
      12,
    )
    path(
      ctx,
      [
        [-51, -6],
        [51, -6],
      ],
      '#a87348',
      8,
    )
    path(
      ctx,
      [
        [-49, -8],
        [49, -8],
      ],
      '#f1d093',
      1.3,
    )
    for (const sx of [-44, 43])
      for (const sy of [-15, 9]) rivet(ctx, sx, sy, 2.2)
    ctx.restore()
  }
  path(
    ctx,
    [
      [22, 93],
      [104, 109],
      [144, 74],
      [203, 55],
    ],
    '#f5cf827e',
    1.4,
  )
  for (const [x, y, r] of [
    [127, 93, 2],
    [143, 82, 3],
    [159, 73, 3],
    [177, 69, 4],
  ] as const) {
    circle(ctx, x, y, r, '#a1cd984d')
  }
  marble(ctx, 198, 67, 18)
  path(
    ctx,
    [
      [198, 40],
      [198, 30],
    ],
    '#f1d282',
    1.3,
  )
  path(
    ctx,
    [
      [220, 52],
      [229, 46],
    ],
    '#f1d282',
    1.3,
  )
  path(
    ctx,
    [
      [175, 48],
      [168, 41],
    ],
    '#f1d282',
    1.3,
  )
  bell(ctx, 344, 76, 1.4, 0.11)
}

export function drawReceiptMark(canvas: HTMLCanvasElement, passed: boolean) {
  const ctx = setup(canvas, 64, 64)
  circle(ctx, 32, 34, 26, '#172a22')
  circle(
    ctx,
    32,
    31,
    26,
    gradient(
      ctx,
      5,
      52,
      passed ? '#557657' : '#8b5d3e',
      passed ? '#253d32' : '#4d392d',
    ),
    '#e2bb72',
  )
  circle(ctx, 32, 31, 22.5, '#152b2255', '#e6bb724d')
  if (passed) {
    bell(ctx, 32, 32, 1.13, -0.17)
    path(
      ctx,
      [
        [46, 21],
        [50, 17],
      ],
      '#fae1a2',
      1.2,
    )
    path(
      ctx,
      [
        [49, 28],
        [53, 26],
      ],
      '#fae1a2',
      1.2,
    )
    path(
      ctx,
      [
        [19, 22],
        [15, 19],
      ],
      '#fae1a2',
      1.2,
    )
  } else {
    path(
      ctx,
      [
        [15, 29],
        [25, 29],
        [25, 42],
      ],
      '#efc68c',
      2,
    )
    path(
      ctx,
      [
        [39, 42],
        [39, 29],
        [49, 29],
      ],
      '#efc68c',
      2,
    )
    marble(ctx, 32, 31, 5.8)
    path(
      ctx,
      [
        [32, 40],
        [32, 46],
      ],
      '#efc68c',
      1,
    )
  }
}
