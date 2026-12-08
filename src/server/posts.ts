import {context, reddit, redis} from '@devvit/web/server'
import type {T3} from '@devvit/web/shared'
import {DAY_MS, dayStart, utcDate} from '../shared/api.ts'
import {generatePuzzle, shiftDate} from '../shared/machine.ts'
import {initialEdition, sealEdition} from './db.ts'

type DailyPost = {id: T3; url: string}
type Publication = DailyPost | {pending: true}

const firstDateKey = 'relay:first-date'
const publicationKey = (date: string) => `relay:day:${date}:post`

const titleFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC',
  weekday: 'short',
  month: 'short',
  day: 'numeric',
})

function readPublication(raw: string | undefined): Publication | null {
  return raw ? JSON.parse(raw) : null
}

export async function getDailyPost(date: string): Promise<DailyPost | null> {
  const publication = readPublication(await redis.get(publicationKey(date)))
  return publication && 'id' in publication ? publication : null
}

export async function createDailyPost(
  date = utcDate(),
): Promise<DailyPost | null> {
  const existing = await getDailyPost(date)
  if (existing) return existing

  // Keep the lease after a timeout so a retry can reconcile a completed Reddit submission.
  const acquired = await redis.set(`relay:day:${date}:publish-lock`, '1', {
    nx: true,
    expiration: new Date(Date.now() + 45_000),
  })
  if (!acquired) return getDailyPost(date)

  const key = publicationKey(date)
  const pending = readPublication(await redis.get(key))
  if (pending && 'id' in pending) return pending
  await redis.set(firstDateKey, date, {nx: true})
  const firstDate = await redis.get(firstDateKey)
  if (!firstDate) throw new Error('Relay Machine first date is missing.')
  const edition =
    Math.round((dayStart(date) - dayStart(firstDate)) / DAY_MS) + 1
  const title = `Relay Machine #${edition} — ${titleFormat.format(dayStart(date)).replace(',', '')}`
  const {appSlug, subredditName} = context

  const previous = await getDailyPost(shiftDate(date, -1))
  if (previous) await sealEdition(previous.id)

  let post: DailyPost | undefined
  if (pending) {
    const recent = await reddit.getNewPosts({subredditName, limit: 100}).all()
    for (const candidate of recent) {
      if (
        candidate.title !== title ||
        candidate.authorName.toLowerCase() !== appSlug.toLowerCase()
      )
        continue
      const data = await candidate.getPostData()
      if (data?.relayDate !== date) continue
      post = {id: candidate.id, url: candidate.url}
      break
    }
  }
  if (!post) {
    await redis.set(key, JSON.stringify({pending: true} satisfies Publication))
    const created = await reddit.submitCustomPost({
      subredditName,
      runAs: 'APP',
      entry: 'default',
      title,
      postData: {relayDate: date},
      textFallback: {
        text: 'Fit up to three parts to guide the marble to the bell. Passing benches join tomorrow’s machine.',
      },
    })
    post = {id: created.id, url: created.url}
  }
  await redis.mSet({
    ...initialEdition(post.id, {
      date,
      puzzle: generatePuzzle(date),
      previousPost: previous?.id ?? null,
    }),
    [key]: JSON.stringify(post),
  })
  return post
}
