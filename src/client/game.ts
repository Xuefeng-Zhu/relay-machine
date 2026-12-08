import {navigateTo, showLoginPrompt} from '@devvit/web/client'
import {
  dayCount,
  dayStart,
  shareText,
  type Today,
  utcDate,
} from '../shared/api.ts'
import {
  type Cell,
  COLS,
  nearestExitRow,
  PART_LIMIT,
  PARTS,
  type PartType,
  type Placement,
  ROWS,
  shiftDate,
  simulate,
} from '../shared/machine.ts'
import {
  type BoardRun,
  drawBoard,
  drawCover,
  drawPart,
  drawReceiptMark,
  drawReplay,
  makeReplay,
  type Replay,
  type ReplayDrawOptions,
  type Snap,
} from './art.ts'
import {type BenchCell, isEmptyCell, movePart, partAt} from './bench.ts'
import {element as $, showDifficulty, showTwist} from './dom.ts'
import {
  getNextPost,
  getReplay,
  getToday,
  joinSubreddit,
  postResultComment,
  RequestError,
  submitResult,
} from './fetch.ts'

type BoardCell = BenchCell & {button: HTMLButtonElement}
type DragSource =
  | {kind: 'tray'; type: PartType}
  | {kind: 'board'; part: Placement}
type Drag = Cell & {
  id: number
  button: HTMLButtonElement
  source: DragSource
  active: boolean
}

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
const formatter = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
})
const screens = document.querySelectorAll<HTMLElement>('.screen')
const tokens = new Map<PartType, HTMLButtonElement>()
const cells: BoardCell[] = []
const soundKey = 'relay:sound'
const fittedKey = 'relay:first-part'
const moveHint = 'Tap a square or drag to move it.'

let today: Today
let machines: Promise<{opening: Replay; alternate: Replay | null}> | undefined
let replay: Replay
let screen = 'loading'
let animation = 0
let replayTimer = 0
let panFrame = 0
let countdownInterval = 0
let replayView: {time: number; options: ReplayDrawOptions} | undefined
let layout: Placement[] = []
let selected: PartType | null
let activeCell = 0
let guide: BoardCell | null
let preview: BoardCell | null
let editing: Placement | null
let drag: Drag | null
let draggedButton: HTMLButtonElement | null
let snap: Snap | null
let run: BoardRun | null
let busy = false
let sound = true
let audio: AudioContext | undefined
let nextUrl: string | null = null
let checkNextAt = 0
let joined = false
let joining = false

function hasFlag(key: string) {
  try {
    return localStorage.getItem(key) === '1'
  } catch {
    return false
  }
}

function setFlag(key: string) {
  try {
    localStorage.setItem(key, '1')
  } catch {
    // The current session can still play.
  }
}

const seenReplayKey = () => `relay:replay-seen:${today.date}`
let firstFit = !hasFlag(fittedKey)

try {
  sound = localStorage.getItem(soundKey) !== 'off'
} catch {
  // Keep the setting for this session if storage is unavailable.
}

function show(id: string, focus = true) {
  cancelAnimationFrame(animation)
  clearInterval(countdownInterval)
  clearTimeout(replayTimer)
  $<HTMLDetailsElement>('more').open = false
  screen = id
  for (const section of screens) section.hidden = section.id !== id
  $('workshop-main').scrollTop = 0
  if (focus)
    document.getElementById(`${id}-title`)?.focus({preventScroll: true})
}

function canBuild() {
  return today.open && today.signedIn && today.date === utcDate()
}

function openBench(focus = true) {
  show('play', focus)
  message(
    guide
      ? 'Tap the outlined square to fit a part.'
      : 'Guide the marble to the bell.',
  )
  updateBench()
}

function activateSound() {
  if (!sound) return
  const Audio =
    window.AudioContext ||
    (window as Window & {webkitAudioContext?: typeof AudioContext})
      .webkitAudioContext
  if (!Audio) return
  try {
    audio ??= new Audio()
    if (audio.state !== 'running') void audio.resume().catch(() => {})
  } catch {
    // The game remains playable in browsers with no audio output.
  }
}

function tone(kind: 'wood' | 'bell' | 'thud' = 'wood', volume = 1) {
  if (!sound || audio?.state !== 'running') return
  const notes =
    kind === 'bell' ? [784, 1174, 1568] : kind === 'thud' ? [115] : [235, 488]
  for (const [index, frequency] of notes.entries()) {
    const at = audio.currentTime + index * 0.009
    const oscillator = audio.createOscillator()
    const envelope = audio.createGain()
    oscillator.type = kind === 'wood' && index === 0 ? 'triangle' : 'sine'
    oscillator.frequency.setValueAtTime(frequency, at)
    oscillator.frequency.exponentialRampToValueAtTime(
      frequency * (kind === 'bell' ? 0.99 : 0.58),
      at + 0.08,
    )
    envelope.gain.setValueAtTime(0.0001, at)
    envelope.gain.exponentialRampToValueAtTime(
      (0.085 * volume) / (index + 1),
      at + 0.004,
    )
    envelope.gain.exponentialRampToValueAtTime(
      0.0001,
      at + (kind === 'bell' ? 0.68 : 0.1),
    )
    oscillator.connect(envelope).connect(audio.destination)
    oscillator.start(at)
    oscillator.stop(at + 0.7)
  }
}

function haptic(pattern: VibratePattern) {
  if (!reducedMotion.matches) navigator.vibrate?.(pattern)
}

function syncSound() {
  $('sound').setAttribute('aria-pressed', String(sound))
  $('sound-label').textContent = sound ? 'Sound on' : 'Sound off'
}

function setDate(id: string, value: string) {
  const time = $<HTMLTimeElement>(id)
  time.dateTime = value
  time.textContent = `${formatter.format(new Date(value))} UTC`
  time.title = value
}

function startScreen(focus: boolean) {
  show('start', focus)
  const {community, signedIn} = today
  const open = today.open && today.date === utcDate()
  $('start-streak').textContent = signedIn
    ? `Streak · ${dayCount(today.streak)}`
    : ''
  $('start-community').textContent =
    open && community.attempts < 3
      ? 'Be one of the first builders today.'
      : `${community.passing} ${community.passing === 1 ? 'bench' : 'benches'} linked${open ? ' today' : ''}`
  $('start-label').textContent = !open
    ? 'Open today’s puzzle'
    : signedIn
      ? 'Build your bench'
      : 'Log in to play'
  $('start-note').textContent = !open
    ? 'This edition has closed for building.'
    : 'A passing bench joins tomorrow’s community machine.'
  drawCover($<HTMLCanvasElement>('cover-canvas'))
}

function leaveReplay(focus = true) {
  setFlag(seenReplayKey())
  if (today.result) showResult(focus)
  else if (canBuild()) openBench(focus)
  else startScreen(focus)
}

function setReplayFlag(label: string, state: string) {
  $('replay-state').textContent = label
  $('replay-flag').dataset.state = state
}

function labelReplayBench(index: number, animate = true) {
  const entry =
    replay.passing[index] ?? replay.gaps[index - replay.passing.length]
  const own = index === replay.ownIndex
  const nameplate = $('replay-builder')
  nameplate.dataset.own = String(own)
  $('replay-you').hidden = !own
  $('replay-golden').hidden = !entry?.golden
  $('replay-count').textContent = entry
    ? `Bench ${index + 1} of ${replay.passing.length + replay.gaps.length}`
    : 'Yesterday'
  $('replay-name').textContent = own
    ? 'Your bench'
    : entry
      ? replay.demo
        ? entry.builder
        : `u/${entry.builder}`
      : 'The workshop was empty'
  if (animate && !reducedMotion.matches) {
    $('replay-name')
      .getAnimations()
      .forEach(effect => {
        effect.cancel()
      })
    $('replay-name').animate(
      [
        {opacity: 0.55, transform: 'translateY(4px)'},
        {opacity: 1, transform: 'translateY(0)'},
      ],
      {duration: 200, easing: 'cubic-bezier(.18,.78,.36,1)'},
    )
  }
}

function renderReplay(time: number, options: ReplayDrawOptions = {}) {
  replayView = {time, options}
  return drawReplay(
    $<HTMLCanvasElement>('replay-canvas'),
    replay,
    time,
    options,
  )
}

function stillReplay(index: number) {
  const tick = replay.frames.findIndex(frame => frame.index === index)
  renderReplay(Math.max(0, tick), {viewIndex: index})
  labelReplayBench(index, false)
  $('replay-progress').hidden = true
}

function playReplay(focus = true) {
  showTwist('replay-twist', replay.puzzle.twist, 'Replay twist: ')
  $('replay-kind').textContent = replay.demo
    ? 'Workshop demo'
    : 'Community replay'
  $('replay-title-label').textContent = replay.demo
    ? 'Workshop demo machine'
    : 'Yesterday’s machine'
  $<HTMLCanvasElement>('replay-canvas').setAttribute(
    'aria-label',
    replay.demo
      ? 'A marble rolling through the workshop’s demo machine'
      : 'A marble rolling through yesterday’s community machine',
  )
  $('replay-date').hidden = replay.demo
  $('replay-date-separator').hidden = replay.demo
  setDate('replay-date', replay.date)
  show('replay', focus)
  const total = replay.passing.length + replay.gaps.length
  const gap = replay.gaps[0]
  const last = replay.frames.length - 1
  $('replay-total').textContent =
    `${total} ${replay.demo ? 'demo benches' : total === 1 ? 'builder' : 'builders'}, 1 marble`
  $('replay-find').hidden = replay.ownIndex < 0
  $('replay-progress').hidden = false
  $('replay-meter').style.transform = 'scaleX(0)'
  $('replay-next').textContent = today.result
    ? 'Back to result'
    : today.open
      ? 'Skip to build'
      : 'Today’s puzzle'
  $('replay-caption').textContent = replay.demo
    ? 'See how the workshop’s benches pass the marble.'
    : 'Watch the handoff, then build a bench for tomorrow.'

  if (reducedMotion.matches || !total) {
    stillReplay(Math.max(0, replay.ownIndex))
    $('replay-find').hidden = true
    setReplayFlag('Overview', 'still')
    $('replay-caption').textContent = !total
      ? 'Today’s bench starts a new relay.'
      : gap
        ? `${replay.passing.length} benches linked before the first gap.`
        : 'The marble made it all the way to the bell.'
    replayTimer = window.setTimeout(finishReplay, 2200)
    return
  }

  const rollDuration = replay.demo ? 4800 : 11700
  const totalDuration = rollDuration + (replay.demo ? 1300 : 2100)
  const ownTick = replay.frames.findIndex(
    step => step.index === replay.ownIndex,
  )
  const hold = ownTick >= 0 ? 690 : 0
  const travelTime = rollDuration - hold
  const holdAt =
    ownTick >= 0
      ? ((ownTick + Math.min(4, last - ownTick)) / Math.max(1, last)) *
        travelTime
      : Infinity
  setReplayFlag('Rolling', 'rolling')
  let started: number | undefined
  let previousTick = 0
  let previousSegment = 0
  let finished = false
  renderReplay(0)
  labelReplayBench(0, false)

  function frame(now: number) {
    started ??= now
    const elapsed = now - started
    const progress = elapsed - Math.min(hold, Math.max(0, elapsed - holdAt))
    const time = Math.min(last, (progress / travelTime) * last)
    const finishAge = Math.max(0, (elapsed - rollDuration) / 1000)
    const segment = renderReplay(time, {finishAge})
    const tick = Math.floor(time)
    if (segment !== previousSegment) {
      labelReplayBench(segment)
      previousSegment = segment
    }
    if (tick !== previousTick) {
      if (
        replay.frames.slice(previousTick + 1, tick + 1).some(step => step.hit)
      )
        tone('wood', 0.25)
      previousTick = tick
    }
    $('replay-meter').style.transform = `scaleX(${time / Math.max(1, last)})`
    if (finishAge > 0 && !finished) {
      finished = true
      setReplayFlag(gap ? 'Open gap' : 'Bell rung', gap ? 'gap' : 'bell')
      $('replay-caption').textContent = gap
        ? `The marble stopped at ${replay.ownIndex === replay.passing.length ? 'your open gap' : `u/${gap.builder}’s open gap`}.`
        : 'The marble made it all the way to the bell.'
      tone(gap ? 'thud' : 'bell', 0.55)
    }
    if (elapsed < totalDuration) animation = requestAnimationFrame(frame)
    else finishReplay()
  }
  animation = requestAnimationFrame(frame)
}

function finishReplay() {
  const focus = document.activeElement
  leaveReplay(focus === document.body || $('replay').contains(focus))
}

function cellAt(x: number, y: number): BoardCell {
  const cell = cells[y * COLS + x]
  if (!cell) throw new Error('Missing bench cell.')
  return cell
}

function setCellFocus(cell: BoardCell) {
  const previous = cells[activeCell]
  if (previous) previous.button.tabIndex = -1
  activeCell = cell.y * COLS + cell.x
  cell.button.tabIndex = 0
}

function message(value: string, tone = 'neutral') {
  $('run-report').textContent = value
  $('run-report').dataset.tone = tone
  $('bench').dataset.tone = tone
}

function canPlace(cell: BoardCell | null): cell is BoardCell {
  return layout.length < PART_LIMIT && isEmptyCell(layout, cell)
}

function drawIdleBench() {
  if (busy || screen !== 'play') return
  const lifted =
    drag?.active && drag.source.kind === 'board' && drag.source.part === editing
      ? editing
      : null
  const target = drag?.active ? preview : (preview ?? guide)
  const type = lifted?.type ?? selected
  const ghost =
    type &&
    (lifted || layout.length < PART_LIMIT) &&
    isEmptyCell(layout, target)
      ? {x: target.x, y: target.y, type}
      : null
  drawBoard(
    $<HTMLCanvasElement>('board-canvas'),
    today.puzzle,
    layout,
    run,
    run ? run.trace.length - 1 : 0,
    1,
    {ghost, lifted, snap},
  )
}

function flipType(part: Placement | null) {
  if (!part) return
  const opposite =
    part.type === 'lift' ? 'drop' : part.type === 'drop' ? 'lift' : null
  if (
    opposite &&
    tokens.has(opposite) &&
    !layout.some(({type}) => type === opposite)
  )
    return opposite
}

function updateBench() {
  const used = new Set(layout.map(part => part.type))
  $('part-count').textContent = `Parts fitted  ${layout.length}/${PART_LIMIT}`
  for (const [type, token] of tokens) {
    token.disabled = busy || used.has(type)
    token.setAttribute('aria-pressed', String(selected === type))
  }
  for (const cell of cells) {
    const {x, y, fixed, button} = cell
    const part = partAt(layout, cell)
    const label = fixed
      ? 'Fixed post'
      : part
        ? `${PARTS[part.type].name}. Activate to ${part === editing ? 'deselect' : 'edit'}`
        : 'Empty'
    button.setAttribute('aria-label', `Row ${y + 1}, column ${x + 1}. ${label}`)
    button.setAttribute('aria-disabled', String(fixed || busy))
    button.toggleAttribute('data-guide', !busy && !!selected && cell === guide)
    button.toggleAttribute('data-edit', !!editing && part === editing)
    button.toggleAttribute('data-fitted', !busy && !!part)
  }
  const opposite = flipType(editing)
  $('tray').hidden = !!editing
  $('part-editor').hidden = !editing
  if (editing) {
    $('editor-name').textContent = PARTS[editing.type].name
    $('flip-part').hidden = !opposite
    if (opposite)
      $('flip-part').setAttribute(
        'aria-label',
        `Flip to ${PARTS[opposite].name.toLowerCase()}`,
      )
  }
  $<HTMLButtonElement>('clear').disabled = busy || layout.length === 0
  $('run').setAttribute('aria-disabled', String(busy))
  $<HTMLButtonElement>('commit').disabled = busy || !run
  $('commit-label').textContent =
    run && run.status !== 'passed' ? 'Save open gap' : 'Lock in bench'
  $('play').dataset.passed = String(run?.status === 'passed')
  drawIdleBench()
}

function showPreview(cell: BoardCell | null) {
  if (preview === cell) return
  preview = cell
  if (selected || drag?.active) drawIdleBench()
}

function landPart(part: Placement, keepEditing = false) {
  const showRunHint = firstFit
  if (firstFit) setFlag(fittedKey)
  firstFit = false
  run = null
  guide = null
  preview = null
  selected = null
  editing = keepEditing ? part : null
  message(
    editing
      ? moveHint
      : showRunHint
        ? 'Run the marble.'
        : 'Part fitted. Tap it to move or edit.',
  )
  tone('wood', 0.64)
  haptic(14)
  if (reducedMotion.matches) {
    snap = null
    updateBench()
    return
  }
  const effect = {part, progress: 0}
  const started = performance.now()
  snap = effect
  updateBench()
  function frame(now: number) {
    if (snap !== effect || busy || screen !== 'play') return
    const elapsed = Math.min(1, (now - started) / 200)
    effect.progress = 1 - (1 - elapsed) ** 2
    if (elapsed < 1) requestAnimationFrame(frame)
    else snap = null
    drawIdleBench()
  }
  requestAnimationFrame(frame)
}

function editPart(part: Placement | null) {
  editing = part
  selected = null
  guide = null
  preview = null
  if (part) message(moveHint)
  else if (run)
    message(runMessage(run), run.status === 'passed' ? 'pass' : 'fail')
  else message('Fit a part or run the marble.')
  updateBench()
}

function moveTo(cell: BoardCell | null) {
  if (busy || !editing || !cell || !movePart(layout, editing, cell))
    return false
  activateSound()
  setCellFocus(cell)
  landPart(editing, true)
  if ($('board-cells').contains(document.activeElement))
    cell.button.focus({preventScroll: true})
  return true
}

function place(cell: BoardCell, focusEditor = false) {
  if (busy) return
  activateSound()
  setCellFocus(cell)
  if (cell.fixed) {
    message('That post is fixed. Pick an empty square.')
    return
  }
  const part = partAt(layout, cell)
  if (part) {
    editPart(editing === part ? null : part)
    if (focusEditor && editing)
      $(flipType(part) ? 'flip-part' : 'remove-part').focus()
  } else if (editing) {
    moveTo(cell)
  } else if (layout.length >= PART_LIMIT) {
    message('Tap a fitted part to make room.')
  } else if (!selected) {
    message('Choose a part from the tray first.')
  } else {
    const fitted = {x: cell.x, y: cell.y, type: selected}
    layout.push(fitted)
    landPart(fitted)
  }
}

function selectPart(type: PartType) {
  activateSound()
  selected = type
  editing = null
  updateBench()
  message(`${partHint(type)}.${guide ? ' Try the outline.' : ''}`)
}

function partHint(type: PartType) {
  const twist = today.puzzle.twist?.kind
  if (type === 'spring' && twist === 'double-spring') return 'Up three rows'
  if (type === 'fan' && twist === 'slick-rails')
    return 'Down two rows, then extra fast'
  return PARTS[type].hint
}

function dragCell(x: number, y: number) {
  const button = document.elementFromPoint(x, y)?.closest<HTMLElement>('.cell')
  return cells[Number(button?.dataset.index)] ?? null
}

function panBoard(x: number, y: number) {
  cancelAnimationFrame(panFrame)
  const board = $('board-scroll')
  const box = board.getBoundingClientRect()
  if (y < box.top || y > box.bottom || x < box.left || x > box.right) return
  const edge = 26
  const step = x < box.left + edge ? -6 : x > box.right - edge ? 6 : 0
  if (!step) return
  function frame() {
    if (!drag?.active) return
    const before = board.scrollLeft
    board.scrollLeft += step
    if (board.scrollLeft === before) return
    showPreview(dragCell(x, y))
    panFrame = requestAnimationFrame(frame)
  }
  panFrame = requestAnimationFrame(frame)
}

function startDrag(
  event: PointerEvent,
  button: HTMLButtonElement,
  source: DragSource,
) {
  if (busy || drag || !event.isPrimary || event.button !== 0) return
  activateSound()
  drag = {
    id: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    button,
    source,
    active: false,
  }
}

function moveDrag(event: PointerEvent) {
  if (event.pointerId !== drag?.id || busy || screen !== 'play') return
  if (
    !drag.active &&
    Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 7
  ) {
    if (drag.source.kind === 'board' && !layout.includes(drag.source.part)) {
      drag = null
      return
    }
    drag.active = true
    drag.button.setPointerCapture(event.pointerId)
    if (drag.source.kind === 'tray') selectPart(drag.source.type)
    else {
      const {part} = drag.source
      setCellFocus(cellAt(part.x, part.y))
      editPart(part)
    }
  }
  if (drag.active) {
    const {clientX, clientY} = event
    showPreview(dragCell(clientX, clientY))
    panBoard(clientX, clientY)
  }
}

function endDrag(event: PointerEvent) {
  if (event.pointerId !== drag?.id) return
  const {active, button, source} = drag
  drag = null
  cancelAnimationFrame(panFrame)
  if (!active) return
  draggedButton = button
  const cell =
    event.type === 'pointerup' ? dragCell(event.clientX, event.clientY) : null
  if (source.kind === 'board' && source.part === editing && moveTo(cell)) return
  if (source.kind === 'tray' && selected === source.type && canPlace(cell)) {
    place(cell)
    return
  }
  preview = null
  drawIdleBench()
}

function initBench() {
  const {puzzle} = today
  const {twist} = puzzle
  $('entry-label').textContent =
    `Inlet · row ${puzzle.entry.row + 1} · ${puzzle.entry.speed === 2 ? 'fast' : 'slow'}`
  $('exit-label').textContent =
    `Bell · row ${puzzle.exit.row + 1}${twist?.kind === 'golden-bell' ? ` · Gold · row ${twist.row + 1}` : ''}`

  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const button = document.createElement('button')
      const fixed = puzzle.blocks.some(block => block.x === x && block.y === y)
      button.type = 'button'
      button.className = fixed ? 'cell fixed' : 'cell'
      button.tabIndex = -1
      button.dataset.index = String(cells.length)
      const cell = {x, y, fixed, button}
      cells.push(cell)
      button.addEventListener('click', event => {
        if (event.detail && button === draggedButton) return
        place(cell, event.detail === 0)
      })
      button.addEventListener('pointerdown', event => {
        const part = partAt(layout, cell)
        if (part) startDrag(event, button, {kind: 'board', part})
      })
      button.addEventListener('pointerenter', event => {
        if (event.pointerType === 'mouse' && !drag?.active) showPreview(cell)
      })
      button.addEventListener('focus', () => {
        if (!drag?.active && button.matches(':focus-visible')) showPreview(cell)
      })
      $('board-cells').append(button)
    }
  }
  const first = simulate(puzzle, [], false).visited[0]
  const initialCell = first
    ? cellAt(first.x, first.y)
    : cells.find(cell => !cell.fixed)
  if (initialCell) {
    guide = firstFit ? initialCell : null
    setCellFocus(initialCell)
  }
  $('board-cells').addEventListener('pointerleave', () => {
    if (!drag?.active) showPreview(null)
  })
  $('board-cells').addEventListener('focusout', event => {
    if (
      !drag?.active &&
      (!(event.relatedTarget instanceof Node) ||
        !$('board-cells').contains(event.relatedTarget))
    )
      showPreview(null)
  })

  const tray =
    twist?.kind === 'short-tray' ? [...puzzle.tray, twist.part] : puzzle.tray
  for (const type of tray) {
    const {name} = PARTS[type]
    const outOfStock = twist?.kind === 'short-tray' && twist.part === type
    const hint = outOfStock ? 'Out of stock today' : partHint(type)
    const token = document.createElement('button')
    token.type = 'button'
    token.className = 'token'
    token.title = hint
    token.setAttribute('aria-label', `${name}, ${hint}`)
    const icon = document.createElement('canvas')
    icon.width = 88
    icon.height = 72
    icon.setAttribute('aria-hidden', 'true')
    token.append(icon, document.createTextNode(name))
    $('tray').append(token)
    drawPart(icon, type)
    if (outOfStock) {
      token.disabled = true
      token.classList.add('out-of-stock')
      const note = document.createElement('small')
      note.textContent = hint
      token.append(note)
      continue
    }
    tokens.set(type, token)
    token.addEventListener('click', event => {
      if (event.detail && token === draggedButton) return
      selectPart(type)
    })
    token.addEventListener('pointerdown', event =>
      startDrag(event, token, {kind: 'tray', type}),
    )
  }
  window.addEventListener(
    'pointerdown',
    () => {
      draggedButton = null
    },
    {capture: true},
  )
  window.addEventListener('pointermove', moveDrag)
  window.addEventListener('pointerup', endDrag)
  window.addEventListener('pointercancel', endDrag)
  window.addEventListener('lostpointercapture', event => {
    if (event.target === drag?.button) endDrag(event)
  })
  selected = puzzle.tray[0] ?? null
}

function closeEditor() {
  if (!editing) return
  const cell = cellAt(editing.x, editing.y)
  editPart(null)
  setCellFocus(cell)
  cell.button.focus({preventScroll: true})
}

function runMessage(attempt: BoardRun) {
  if (attempt.golden) return 'Golden bell rung. Your bench is ready to lock in.'
  if (attempt.status === 'passed')
    return 'Bell rung! Your bench is ready to lock in.'
  if (attempt.status === 'blocked')
    return 'A post stopped the marble. Turn it sooner.'
  if (attempt.status === 'fell')
    return 'The marble fell off. Turn it back toward the bell.'
  const row = attempt.trace.at(-1)?.y ?? today.puzzle.exit.row
  const difference = nearestExitRow(today.puzzle, row) - row
  const rows = Math.abs(difference)
  return `${rows} ${rows === 1 ? 'row' : 'rows'} ${difference > 0 ? 'above' : 'below'} the bell. Aim ${difference > 0 ? 'lower' : 'higher'}.`
}

function playTest() {
  if (busy) return
  activateSound()
  busy = true
  editing = null
  guide = null
  preview = null
  snap = null
  run = null
  message('Marble rolling…')
  updateBench()
  const attempt = simulate(today.puzzle, layout)
  const last = attempt.trace.length - 1
  const passed = attempt.status === 'passed'
  let started: number | undefined
  let lastTick = 0
  let lastHitAt = -Infinity
  let finishedAt: number | undefined

  function frame(now: number) {
    started ??= now
    const still = reducedMotion.matches
    const time = still
      ? last
      : Math.min(last, ((now - started) * last) / (84 * attempt.ticks))
    const index = Math.floor(time)
    if (
      !still &&
      attempt.trace.slice(lastTick + 1, index + 1).some(step => step.hit)
    ) {
      tone('wood', 0.56)
      lastHitAt = now
    }
    lastTick = index
    if (time >= last && finishedAt === undefined) {
      finishedAt = now
      lastHitAt = now
      tone(passed ? 'bell' : 'thud', 0.68)
      haptic(passed ? [19, 39, 28] : 28)
      message(runMessage(attempt), passed ? 'pass' : 'fail')
      if (!passed && !still) {
        $<HTMLCanvasElement>('board-canvas').animate(
          ['0', '-2px', '2px', '-1px', '0'].map(offset => ({
            transform: `translateX(${offset})`,
          })),
          {duration: 150, easing: 'ease-out'},
        )
      }
    }

    const sparkAge = (now - (finishedAt ?? now)) / 1000
    const hitAge = still ? 1 : (now - lastHitAt) / 1000
    drawBoard(
      $<HTMLCanvasElement>('board-canvas'),
      today.puzzle,
      layout,
      attempt,
      time,
      hitAge,
      {sparkAge: still ? 1.2 : sparkAge},
    )
    if (
      finishedAt === undefined ||
      (!still && sparkAge < (passed ? 0.66 : 0.22))
    ) {
      animation = requestAnimationFrame(frame)
    } else {
      run = attempt
      busy = false
      updateBench()
    }
  }
  animation = requestAnimationFrame(frame)
}

async function checkNextPost() {
  if (nextUrl || Date.now() < checkNextAt) return
  checkNextAt = Date.now() + 10_000
  try {
    const {url} = await getNextPost()
    nextUrl = url
    if (screen === 'result') renderNextPost()
  } catch {
    // The midnight job may still be publishing the next post.
  }
}

function renderNextPost() {
  $('countdown-label').textContent = nextUrl
    ? 'New puzzle is open'
    : 'Opening the next puzzle…'
  $('reset-time').hidden = true
  $('countdown').hidden = true
  const link = $<HTMLAnchorElement>('new-puzzle')
  link.hidden = !nextUrl
  if (nextUrl) link.href = nextUrl
}

function updateCountdown() {
  const seconds = Math.max(
    0,
    Math.ceil((dayStart(shiftDate(today.date, 1)) - Date.now()) / 1000),
  )
  if (!seconds) {
    renderNextPost()
    void checkNextPost()
    return
  }
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor(seconds / 60) % 60
  const remainder = seconds % 60
  const timer = $<HTMLTimeElement>('countdown')
  timer.dateTime = `PT${hours}H${minutes}M${remainder}S`
  timer.textContent = [hours, minutes, remainder]
    .map(value => String(value).padStart(2, '0'))
    .join(':')
}

function showResult(focus = true) {
  const entry = today.result
  if (!entry) return
  const {community} = today
  const passed = entry.status === 'passed'
  $('result-golden').hidden = !entry.golden
  showDifficulty('result-difficulty', today.date)
  showTwist('result-twist', today.puzzle.twist)
  $('receipt').dataset.status = passed ? 'pass' : 'fail'
  $('result-title').replaceChildren(
    document.createTextNode(passed ? 'Bell rung' : 'Gap left open'),
  )
  const period = document.createElement('span')
  period.className = 'period'
  period.textContent = '.'
  $('result-title').append(period)
  $('result-parts').textContent = `${entry.layout.length} / ${PART_LIMIT}`
  $('result-style').textContent = entry.style.toFixed(1)
  $('result-style').title =
    `${Number(entry.ticks.toFixed(1))} ticks ÷ ${Math.max(1, entry.distinctTouches)} touched parts`
  $('result-streak').textContent = dayCount(today.streak)
  $('community-stat').textContent =
    `Bell rung by ${community.passing} of ${community.attempts} ${community.attempts === 1 ? 'builder' : 'builders'} ${today.date === utcDate() ? 'today' : 'that day'}.`
  $('tomorrow-slot').textContent =
    today.date === utcDate()
      ? passed
        ? `Your bench is #${entry.position} in tomorrow’s machine.`
        : `Your bench leaves gap #${entry.position} in tomorrow’s machine.`
      : passed
        ? `Your bench was #${entry.position} in the next machine.`
        : `Your bench left gap #${entry.position} in the next machine.`
  updateShare()
  updateJoin()
  $('share-fallback').hidden = true
  show('result', focus)
  const attempt = simulate(today.puzzle, entry.layout)
  drawReceiptMark($<HTMLCanvasElement>('receipt-mark'), passed)
  drawBoard(
    $<HTMLCanvasElement>('receipt-canvas'),
    today.puzzle,
    entry.layout,
    attempt,
    attempt.trace.length - 1,
  )
  updateCountdown()
  countdownInterval = setInterval(updateCountdown, 1000)
}

async function commit() {
  if (busy || !run) return
  activateSound()
  busy = true
  message('Locking in your bench…')
  updateBench()
  try {
    const {result, community} = await submitResult(layout)
    today = {...today, result, community, played: true, streak: result.streak}
    tone('wood', 0.54)
    showResult()
  } catch (error) {
    if (error instanceof RequestError && error.status === 409) {
      today.open = false
      startScreen(true)
    } else {
      message(
        `Couldn’t save your bench. ${error instanceof Error ? error.message : 'Try again.'}`,
        'fail',
      )
    }
  } finally {
    busy = false
    if (screen === 'play') updateBench()
  }
}

function updateShare() {
  $<HTMLButtonElement>('share').disabled = today.shared
  $('share-label').textContent = today.shared
    ? 'Posted to comments'
    : 'Share to comments'
  $('share-note').textContent = today.shared
    ? 'Your bench card is in the comments.'
    : 'Shares a spoiler-free bench card.'
}

function updateJoin() {
  const button = $<HTMLButtonElement>('join')
  button.hidden = !today.signedIn || !today.subredditName
  button.disabled = joining || joined
  button.textContent = joined
    ? 'Joined'
    : `Join r/${today.subredditName} for tomorrow’s machine`
}

async function join() {
  if (joining || joined) return
  joining = true
  updateJoin()
  try {
    joined = (await joinSubreddit()).joined
  } catch {
    // The player can retry from the same card.
  } finally {
    joining = false
    updateJoin()
  }
}

async function share() {
  const entry = today.result
  const button = $<HTMLButtonElement>('share')
  if (!entry || button.disabled) return
  button.disabled = true
  $('share-note').textContent = 'Posting your bench card…'
  try {
    const response = await postResultComment()
    if (response.status === 'posted') {
      today.shared = true
      updateShare()
      return
    }
  } catch {
    // A bench card is still available when Reddit cannot post it.
  }
  const value = shareText(today.date, entry, today.puzzle.twist)
  let copied = false
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value)
      copied = true
    }
  } catch {
    // Embedded browsers can deny the Clipboard API even on secure origins.
  }
  const field = $<HTMLTextAreaElement>('share-fallback')
  if (!copied) {
    field.value = value
    field.hidden = false
    field.focus()
    field.select()
    field.setSelectionRange(0, value.length)
    try {
      copied = document.execCommand('copy')
    } catch {
      // Leave the bench card selected so the player can copy it directly.
    }
  }
  field.hidden = copied
  button.disabled = false
  if (copied) button.focus({preventScroll: true})
  $('share-note').textContent = copied
    ? 'Copied. Paste your bench card into the comments.'
    : 'Copy the selected bench card.'
}

syncSound()
$('sound').addEventListener('click', () => {
  sound = !sound
  syncSound()
  try {
    localStorage.setItem(soundKey, sound ? 'on' : 'off')
  } catch {
    // The toggle still works within this session.
  }
  if (sound) activateSound()
  else void audio?.suspend().catch(() => {})
})
$('replay-frame').addEventListener('pointerdown', activateSound)
$('replay-find').addEventListener('click', () => {
  cancelAnimationFrame(animation)
  clearTimeout(replayTimer)
  stillReplay(replay.ownIndex)
  setReplayFlag('Your handoff', 'still')
  $('replay-find').hidden = true
  $('skip').focus({preventScroll: true})
  $('replay-caption').textContent =
    replay.ownIndex < replay.passing.length
      ? 'Your bench carried the community’s marble.'
      : 'Your open gap is marked in yesterday’s machine.'
})
new ResizeObserver(() => {
  if (screen === 'replay' && replayView)
    renderReplay(replayView.time, replayView.options)
}).observe($('replay-frame'))
new ResizeObserver(() => {
  if (screen === 'start') drawCover($<HTMLCanvasElement>('cover-canvas'))
}).observe($<HTMLCanvasElement>('cover-canvas'))
const boardScroll = $('board-scroll')
new ResizeObserver(() => {
  $('board-scroll-hint').hidden =
    boardScroll.scrollWidth <= boardScroll.clientWidth
}).observe(boardScroll)
reducedMotion.addEventListener('change', () => {
  if (screen === 'replay' && reducedMotion.matches) playReplay(false)
})
$('skip').addEventListener('click', () => {
  activateSound()
  leaveReplay()
})
for (const id of ['replay-again', 'result-replay'])
  $<HTMLButtonElement>(id).addEventListener('click', async event => {
    const button = $<HTMLButtonElement>(id)
    activateSound()
    button.disabled = true
    try {
      await openReplay(true, true)
    } catch {
      const label = button.querySelector('.replay-link-label')
      if (label) label.textContent = 'Retry replay'
    } finally {
      button.disabled = false
      if (event.detail === 0 && screen !== 'replay') button.focus()
    }
  })
$('start-button').addEventListener('click', () => {
  if (!today.open || today.date !== utcDate()) {
    void openNextEdition()
    return
  }
  if (!today.signedIn) {
    showLoginPrompt()
    return
  }
  activateSound()
  openBench()
})
$('clear').addEventListener('click', () => {
  activateSound()
  layout = []
  editing = null
  preview = null
  run = null
  selected = today.puzzle.tray[0] ?? null
  message('Bench cleared. Fit a part or run the marble.')
  updateBench()
})
$('flip-part').addEventListener('click', event => {
  if (!editing || busy) return
  activateSound()
  const opposite = flipType(editing)
  if (!opposite) return
  const cell = cellAt(editing.x, editing.y)
  editing.type = opposite
  landPart(editing)
  if (event.detail === 0) cell.button.focus({preventScroll: true})
})
$('remove-part').addEventListener('click', event => {
  if (!editing || busy) return
  activateSound()
  const cell = cellAt(editing.x, editing.y)
  selected = editing.type
  layout = layout.filter(part => part !== editing)
  editing = null
  run = null
  tone('wood', 0.35)
  haptic(9)
  message('Part lifted. Tap an empty square to fit it.')
  updateBench()
  if (event.detail === 0) cell.button.focus({preventScroll: true})
})
$('close-editor').addEventListener('click', closeEditor)
$('play').addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    closeEditor()
    return
  }
  const directions: Record<string, [number, number]> = {
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
  }
  const direction = directions[event.key]
  if (!direction || !(event.target instanceof Node)) return

  const moving = event.shiftKey ? editing : null
  const onBoard = $('board-cells').contains(event.target)
  if (!onBoard && !(moving && $('part-editor').contains(event.target))) return
  event.preventDefault()
  const current = moving ?? cells[activeCell]
  if (!current) return
  const {x, y} = current
  const nextX = Math.max(0, Math.min(COLS - 1, x + direction[0]))
  const nextY = Math.max(0, Math.min(ROWS - 1, y + direction[1]))
  const next = cellAt(nextX, nextY)
  if (moving) moveTo(next)
  else {
    setCellFocus(next)
    next.button.focus()
  }
})
$('run').addEventListener('click', playTest)
$('commit').addEventListener('click', () => void commit())
$('share').addEventListener('click', () => void share())
$('join').addEventListener('click', () => void join())

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && screen === 'result') updateCountdown()
})

async function openNextEdition() {
  await checkNextPost()
  if (nextUrl) navigateTo(nextUrl)
  else
    $('start-note').textContent =
      'Today’s workshop is opening. Try again in a moment.'
}

$('new-puzzle').addEventListener('click', event => {
  event.preventDefault()
  if (nextUrl) navigateTo(nextUrl)
})

async function openReplay(focus: boolean, preferCommunity = false) {
  machines ??= getReplay()
    .then(({opening, alternate}) => ({
      opening: makeReplay(opening),
      alternate: alternate ? makeReplay(alternate) : null,
    }))
    .catch(error => {
      machines = undefined
      throw error
    })
  const {opening, alternate} = await machines
  replay = (preferCommunity && alternate) || opening
  for (const label of document.querySelectorAll('.replay-link-label')) {
    label.textContent =
      opening.demo && !alternate
        ? 'Watch the workshop demo'
        : 'Watch yesterday’s relay'
  }
  playReplay(focus)
}

async function openWorkshop() {
  try {
    $('loading-message').textContent = 'Opening the workshop…'
    $('retry-workshop').hidden = true
    today = await getToday()
    firstFit = firstFit && today.streak === 0
    for (const id of ['start', 'play']) {
      showDifficulty(`${id}-difficulty`, today.date)
      showTwist(`${id}-twist`, today.puzzle.twist)
    }
    for (const id of ['start-date', 'play-date', 'result-date'])
      setDate(id, today.date)
    if (today.result) {
      showResult(false)
      return
    }
    if (canBuild()) initBench()
    if (hasFlag(seenReplayKey())) leaveReplay(false)
    else
      await openReplay(false).catch(() => {
        if (canBuild()) openBench(false)
        else startScreen(false)
      })
  } catch (error) {
    $('loading-message').textContent =
      `The workshop couldn’t open. ${error instanceof Error ? error.message : 'Try again.'}`
    $('retry-workshop').hidden = false
  }
}

$('retry-workshop').addEventListener('click', () => void openWorkshop())
void openWorkshop()
