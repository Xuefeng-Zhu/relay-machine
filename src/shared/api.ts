import {
  difficultyText,
  type Outcome,
  PART_LIMIT,
  type Placement,
  type Puzzle,
  type Twist,
  twistText,
} from './machine.ts'

export const Endpoint = {
  Preview: '/api/preview',
  Today: '/api/today',
  Replay: '/api/replay',
  Result: '/api/result',
  Share: '/api/share',
  Join: '/api/join',
  Next: '/api/next',
  NewPost: '/internal/on/menu/new-post',
  Install: '/internal/on/app/install',
  Daily: '/internal/scheduler/daily-post',
} as const

export const DAY_MS = 86_400_000
export const utcDate = (now = Date.now()) =>
  new Date(now).toISOString().slice(0, 10)
export const dayStart = (date: string) => Date.parse(`${date}T00:00:00Z`)

export type Community = {
  attempts: number
  passing: number
  gaps: number
  lastBuilder: string | null
}

export type Result = {
  slot: number
  position: number
  layout: Placement[]
  status: Outcome
  ticks: number
  distinctTouches: number
  style: number
  streak: number
  golden?: true
}

export type Preview = {
  date: string
  community: Community
  open: boolean
  signedIn: boolean
  played: boolean
  twist?: Twist
}

export type Today = Preview & {
  puzzle: Puzzle
  result: Result | null
  streak: number
  shared: boolean
  subredditName: string
}

export type ReplaySegment = {
  builder: string
  layout: Placement[]
  golden?: true
}
export type ReplayMachine = {
  date: string
  demo: boolean
  puzzle: Puzzle
  passing: ReplaySegment[]
  gaps: ReplaySegment[]
  ownIndex: number
}

export type ReplayResponse = {
  opening: ReplayMachine
  alternate: ReplayMachine | null
}
export type ResultResponse = {result: Result; community: Community}
export type NextPost = {url: string | null}
export type ShareResponse = {status: 'posted' | 'copy'}
export type JoinResponse = {joined: boolean}
export type ErrorResponse = {error: string}

export function dayCount(days: number) {
  return `${days} ${days === 1 ? 'day' : 'days'}`
}

export function shareText(date: string, result: Result, twist?: Twist) {
  const count = result.layout.length
  const pieces = '🟫'.repeat(count) + '▫️'.repeat(PART_LIMIT - count)
  const difficulty = difficultyText(date)
  return [
    `Relay Machine · ${date}${difficulty ? ` · ${difficulty}` : ''}`,
    `🟢 ${pieces} ${result.status === 'passed' ? '🔔' : '🕳️'} · ${count}/${PART_LIMIT} parts${result.golden ? ' · ★ Golden' : ''}`,
    ...(twist ? [twistText(twist)] : []),
    `Style ${result.style.toFixed(1)} · Streak ${dayCount(result.streak)}`,
    `Workshop bench #${result.slot}`,
  ].join('\n')
}
