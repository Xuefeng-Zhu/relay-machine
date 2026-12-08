import {setTimeout as delay} from 'node:timers/promises'
import {redis} from '@devvit/web/server'
import type {T3} from '@devvit/web/shared'
import {
  type Community,
  type Preview,
  type ReplayMachine,
  type ReplayResponse,
  type Result,
  type ResultResponse,
  type Today,
  utcDate,
} from '../shared/api.ts'
import {workshopDemo} from '../shared/demo.ts'
import {
  type Puzzle,
  shiftDate,
  simulate,
  validateLayout,
} from '../shared/machine.ts'

type Edition = {date: string; puzzle: Puzzle; previousPost: T3 | null}
type Streak = {date: string; count: number; lockIns?: true}
type StoredResult = Result & {lockIns?: true}
type Bench = {userId: string; builder: string; result: Result}
export type Builder = {id: string; name: string}

const editionKey = (postId: T3) => `relay:${postId}:edition`
const communityKey = (postId: T3) => `relay:${postId}:community`
const benchesKey = (postId: T3) => `relay:${postId}:benches`
const slotKey = (postId: T3) => `relay:${postId}:slot`
const closedKey = (postId: T3) => `relay:${postId}:closed`
const receiptKey = (postId: T3, userId: string) =>
  `relay:${postId}:user:${userId}`
const streakKey = (userId: string) => `streak:${userId}`
export const shareKey = (postId: T3, userId: string) =>
  `relay:${postId}:shared:${userId}`

const emptyCommunity: Community = {
  attempts: 0,
  passing: 0,
  gaps: 0,
  lastBuilder: null,
}
const decode = <T>(raw: string): T => JSON.parse(raw)

export function initialEdition(postId: T3, edition: Edition) {
  return {
    [editionKey(postId)]: JSON.stringify(edition),
    [communityKey(postId)]: JSON.stringify(emptyCommunity),
  }
}

export async function sealEdition(postId: T3) {
  // Commits WATCH this key. The ordered benches are immutable after the seal.
  await redis.set(closedKey(postId), '1')
}

export async function getPreview(
  postId: T3,
  userId?: string,
): Promise<Preview | null> {
  const keys = [editionKey(postId), communityKey(postId)]
  if (userId) keys.push(receiptKey(postId, userId))
  const [rawEdition, rawCommunity, rawResult] = await redis.mGet(keys)
  if (!rawEdition || !rawCommunity) return null
  const {date, puzzle} = decode<Edition>(rawEdition)
  return {
    date,
    twist: puzzle.twist,
    community: decode<Community>(rawCommunity),
    open: date === utcDate(),
    signedIn: Boolean(userId),
    played: Boolean(rawResult),
  }
}

export async function getToday(
  postId: T3,
  userId?: string,
): Promise<Omit<Today, 'subredditName'> | null> {
  const keys = [editionKey(postId), communityKey(postId)]
  if (userId)
    keys.push(
      receiptKey(postId, userId),
      streakKey(userId),
      shareKey(postId, userId),
    )
  const [rawEdition, rawCommunity, rawResult, rawStreak, shared] =
    await redis.mGet(keys)
  if (!rawEdition || !rawCommunity) return null
  const edition = decode<Edition>(rawEdition)
  const {date, puzzle} = edition
  const result =
    rawResult && userId ? await readResult(rawResult, edition, userId) : null
  const prior = rawStreak ? decode<Streak>(rawStreak) : null
  return {
    date,
    twist: puzzle.twist,
    community: decode<Community>(rawCommunity),
    open: date === utcDate(),
    signedIn: Boolean(userId),
    played: Boolean(result),
    puzzle,
    result,
    streak:
      result?.streak ??
      (userId ? await priorLockIns(edition, userId, prior) : 0),
    shared: shared === 'posted',
  }
}

async function priorLockIns(
  edition: Edition,
  userId: string,
  prior: Streak | null,
) {
  if (prior?.date !== shiftDate(edition.date, -1)) return 0
  if (prior.lockIns) return prior.count
  return Math.max(await countPreviousLocks(edition, userId), prior.count, 1)
}

async function countPreviousLocks(edition: Edition, userId: string) {
  // Older streaks counted passes. The receipts also record locked-in gaps.
  let date = shiftDate(edition.date, -1)
  let post = edition.previousPost
  let count = 0
  while (post) {
    const [rawEdition, receipt] = await redis.mGet([
      editionKey(post),
      receiptKey(post, userId),
    ])
    if (!rawEdition || !receipt) break
    const previous = decode<Edition>(rawEdition)
    if (previous.date !== date) break
    const result = decode<StoredResult>(receipt)
    if (result.lockIns) return count + result.streak
    count++
    date = shiftDate(date, -1)
    post = previous.previousPost
  }
  return count
}

async function readResult(
  raw: string,
  edition: Edition,
  userId: string,
): Promise<Result> {
  const {lockIns, ...result} = decode<StoredResult>(raw)
  if (!lockIns) {
    result.streak = Math.max(
      result.streak,
      1 + (await countPreviousLocks(edition, userId)),
    )
  }
  return result
}

export async function getReplay(
  postId: T3,
  userId?: string,
): Promise<ReplayResponse | null> {
  const rawEdition = await redis.get(editionKey(postId))
  if (!rawEdition) return null
  const {date, previousPost} = decode<Edition>(rawEdition)
  const previousDate = shiftDate(date, -1)
  const passing: Bench[] = []
  const gaps: Bench[] = []
  const previousEdition = previousPost
    ? await redis.get(editionKey(previousPost))
    : null
  if (previousPost && previousEdition) {
    const pageSize = 250
    for (let start = 0; ; start += pageSize) {
      const page = await redis.zRange(
        benchesKey(previousPost),
        start,
        start + pageSize - 1,
      )
      for (const {member} of page) {
        const bench = decode<Bench>(member)
        if (bench.result.status === 'passed') passing.push(bench)
        else gaps.push(bench)
      }
      if (page.length < pageSize) break
    }
  }
  const count = passing.length + gaps.length
  const summarize = ({builder, result}: Bench) => ({
    builder,
    layout: result.layout,
    golden: result.golden,
  })
  const community: ReplayMachine | null =
    count && previousEdition
      ? {
          date: previousDate,
          demo: false,
          puzzle: decode<Edition>(previousEdition).puzzle,
          passing: passing.map(summarize),
          gaps: gaps.map(summarize),
          ownIndex: [...passing, ...gaps].findIndex(
            bench => bench.userId === userId,
          ),
        }
      : null
  if (count >= 3 && community) return {opening: community, alternate: null}
  return {opening: workshopDemo(previousDate), alternate: community}
}

export async function getReceipt(postId: T3, userId: string) {
  const [rawEdition, rawResult] = await redis.mGet([
    editionKey(postId),
    receiptKey(postId, userId),
  ])
  if (!rawEdition || !rawResult) return null
  const edition = decode<Edition>(rawEdition)
  return {
    date: edition.date,
    twist: edition.puzzle.twist,
    result: await readResult(rawResult, edition, userId),
  }
}

export class PlayError extends Error {
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }

  readonly status: number
}

export async function submitBench(
  postId: T3,
  builder: Builder,
  input: unknown,
): Promise<ResultResponse> {
  const rawEdition = await redis.get(editionKey(postId))
  if (!rawEdition) throw new PlayError('Workshop post not found.', 404)
  const edition = decode<Edition>(rawEdition)
  const {date, puzzle} = edition
  const summary = communityKey(postId)
  const receipt = receiptKey(postId, builder.id)
  const streak = streakKey(builder.id)
  const slot = slotKey(postId)
  const closed = closedKey(postId)
  // Compute the run at most once. Only slot, counts and streak depend on concurrent plays.
  let verified: Omit<Result, 'slot' | 'position' | 'streak'> | undefined

  const retries = 12
  for (let attempt = 0; attempt < retries; attempt++) {
    const txn = await redis.watch(slot, receipt, streak, closed)
    let multi = false
    let finished = false
    try {
      const [rawSlot, rawResult, rawStreak, sealed, rawSummary] =
        await redis.mGet([slot, receipt, streak, closed, summary])
      if (!rawSummary) throw new PlayError('Workshop post not found.', 404)
      const community = decode<Community>(rawSummary)
      if (rawResult)
        return {
          result: await readResult(rawResult, edition, builder.id),
          community,
        }

      const previous = rawStreak ? decode<Streak>(rawStreak) : null
      if (sealed || date !== utcDate() || (previous && previous.date >= date)) {
        throw new PlayError(
          'This edition has closed. Open today’s puzzle to build.',
          409,
        )
      }

      if (!verified) {
        let layout: Result['layout']
        try {
          layout = validateLayout(puzzle, input)
        } catch (error) {
          throw new PlayError(
            error instanceof Error ? error.message : 'Invalid bench layout.',
            400,
          )
        }
        const {status, ticks, distinctTouches, style, golden} = simulate(
          puzzle,
          layout,
          false,
        )
        verified = {layout, status, ticks, distinctTouches, style}
        if (golden) verified.golden = true
      }
      const passed = verified.status === 'passed'
      const count = 1 + (await priorLockIns(edition, builder.id, previous))
      const result: Result = {
        ...verified,
        slot: Number(rawSlot ?? 0) + 1,
        position: (passed ? community.passing : community.gaps) + 1,
        streak: count,
      }
      const updated: Community = {
        attempts: community.attempts + 1,
        passing: community.passing + Number(passed),
        gaps: community.gaps + Number(!passed),
        lastBuilder: passed ? builder.name : community.lastBuilder,
      }
      const bench: Bench = {userId: builder.id, builder: builder.name, result}

      await txn.multi()
      multi = true
      await txn.incrBy(slot, 1)
      await txn.zAdd(benchesKey(postId), {
        member: JSON.stringify(bench),
        score: result.slot,
      })
      await txn.mSet({
        [summary]: JSON.stringify(updated),
        [receipt]: JSON.stringify({
          ...result,
          lockIns: true,
        } satisfies StoredResult),
        [streak]: JSON.stringify({date, count, lockIns: true} satisfies Streak),
      })
      if (date !== utcDate())
        throw new PlayError(
          'This edition has closed. Open today’s puzzle to build.',
          409,
        )
      const replies: unknown[] | null = await txn.exec()
      finished = true
      // The counter is watched, so the queued increment allocates the predicted slot.
      if (replies?.length && replies[0] != null)
        return {result, community: updated}
    } finally {
      if (!finished) {
        if (multi) await txn.discard().catch(() => {})
        else await txn.unwatch().catch(() => {})
      }
    }
    if (attempt + 1 < retries)
      await delay(12 * (attempt + 1) + Math.random() * 60)
  }
  throw new PlayError(
    'The workshop is busy. Try locking in your bench again.',
    503,
  )
}
