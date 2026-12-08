import {context, reddit, redis} from '@devvit/web/server'
import type {T1, T3} from '@devvit/web/shared'
import {type ShareResponse, shareText} from '../shared/api.ts'
import {getReceipt, shareKey} from './db.ts'

const threadText =
  'Share your spoiler-free Relay Machine bench cards in this thread.'

async function getScoreThread(postId: T3): Promise<T1 | null> {
  const key = `relay:${postId}:score-thread`
  const existing = await redis.get(key)
  if (existing) return existing as T1
  const lock = `${key}:lock`
  if (
    !(await redis.set(lock, '1', {
      nx: true,
      expiration: new Date(Date.now() + 45_000),
    }))
  ) {
    return ((await redis.get(key)) as T1 | undefined) ?? null
  }

  // Recover a thread from an earlier attempt that stopped before saving its ID.
  const comments = await reddit
    .getComments({postId, limit: 100, depth: 1})
    .all()
  const thread =
    comments.find(
      comment =>
        comment.parentId === postId &&
        comment.authorName.toLowerCase() === context.appSlug.toLowerCase() &&
        comment.body === threadText,
    ) ??
    (await reddit.submitComment({id: postId, text: threadText, runAs: 'APP'}))
  if (!thread.stickied) await thread.distinguish(true)
  await redis.set(key, thread.id)
  return thread.id
}

export async function postReceipt(
  postId: T3,
  userId: string,
): Promise<ShareResponse> {
  const receipt = await getReceipt(postId, userId)
  if (!receipt) return {status: 'copy'}
  const key = shareKey(postId, userId)
  const claimed = await redis.set(key, 'posting', {
    nx: true,
    expiration: new Date(Date.now() + 45_000),
  })
  if (!claimed)
    return {status: (await redis.get(key)) === 'posted' ? 'posted' : 'copy'}

  let posted = false
  try {
    const thread = await getScoreThread(postId)
    if (!thread) return {status: 'copy'}
    const text = shareText(receipt.date, receipt.result, receipt.twist)
    const comment = await reddit.submitComment({
      id: thread,
      text,
      runAs: 'USER',
    })
    const matches = comment.authorId
      ? comment.authorId === userId
      : Boolean(
          context.username &&
            comment.authorName.toLowerCase() === context.username.toLowerCase(),
        )
    if (!matches) {
      // During playtest, Reddit can fall back to the app account for non-owners.
      await comment.delete()
      return {status: 'copy'}
    }
    posted = true
    await redis.set(key, 'posted')
    return {status: 'posted'}
  } catch (error) {
    console.error('Could not post a Relay Machine bench card', {postId, error})
    return {status: posted ? 'posted' : 'copy'}
  } finally {
    if (!posted) await redis.del(key).catch(() => {})
  }
}
