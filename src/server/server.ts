import type {IncomingMessage, ServerResponse} from 'node:http'
import {context, reddit} from '@devvit/web/server'
import type {TriggerResponse, UiResponse} from '@devvit/web/shared'
import {
  Endpoint,
  type ErrorResponse,
  type JoinResponse,
  type NextPost,
  type Today,
  utcDate,
} from '../shared/api.ts'
import {getPreview, getReplay, getToday, PlayError, submitBench} from './db.ts'
import {createDailyPost, getDailyPost} from './posts.ts'
import {postReceipt} from './share.ts'

export async function onReq(
  req: IncomingMessage,
  rsp: ServerResponse,
): Promise<void> {
  try {
    await route(req, rsp)
  } catch (error) {
    if (error instanceof PlayError)
      return fail(rsp, error.status, error.message)
    console.error('Relay Machine request failed', {
      method: req.method,
      url: req.url,
      error,
    })
    if (!rsp.headersSent)
      fail(rsp, 500, 'The workshop is temporarily unavailable.')
  }
}

async function route(req: IncomingMessage, rsp: ServerResponse): Promise<void> {
  const path = req.url?.split('?', 1)[0]
  const {postId, userId, username, subredditName} = context
  switch (`${req.method} ${path}`) {
    case `GET ${Endpoint.Preview}`: {
      const preview = postId && (await getPreview(postId, userId))
      return preview
        ? writeJson(rsp, preview)
        : fail(rsp, 404, 'Workshop post not found.')
    }
    case `GET ${Endpoint.Today}`: {
      const today = postId && (await getToday(postId, userId))
      return today
        ? writeJson<Today>(rsp, {...today, subredditName})
        : fail(rsp, 404, 'Workshop post not found.')
    }
    case `GET ${Endpoint.Replay}`: {
      const replay = postId && (await getReplay(postId, userId))
      return replay
        ? writeJson(rsp, replay)
        : fail(rsp, 404, 'Workshop post not found.')
    }
    case `POST ${Endpoint.Result}`: {
      if (!postId) return fail(rsp, 404, 'Workshop post not found.')
      if (!userId) return fail(rsp, 401, 'Log in to play.')
      const name = username || (await reddit.getCurrentUsername())
      if (!name)
        return fail(
          rsp,
          401,
          'Couldn’t confirm your Reddit username. Log in again.',
        )
      return writeJson(
        rsp,
        await submitBench(postId, {id: userId, name}, await readLayout(req)),
      )
    }
    case `POST ${Endpoint.Share}`:
      if (!postId) return fail(rsp, 404, 'Workshop post not found.')
      if (!userId) return fail(rsp, 401, 'Log in to post your bench card.')
      return writeJson(rsp, await postReceipt(postId, userId))
    case `POST ${Endpoint.Join}`: {
      if (!postId) return fail(rsp, 404, 'Workshop post not found.')
      if (!userId) return fail(rsp, 401, 'Log in to join.')
      const joined = await reddit.subscribeToCurrentSubreddit().then(
        () => true,
        () => false,
      )
      return writeJson<JoinResponse>(rsp, {joined})
    }
    case `GET ${Endpoint.Next}`: {
      const current = await getDailyPost(utcDate())
      return writeJson<NextPost>(rsp, {
        url: current && current.id !== postId ? current.url : null,
      })
    }
    case `POST ${Endpoint.NewPost}`: {
      const post = await createDailyPost()
      return writeJson<UiResponse>(
        rsp,
        post
          ? {
              showToast: {
                text: 'Today’s workshop is open.',
                appearance: 'success',
              },
              navigateTo: post.url,
            }
          : {
              showToast: {
                text: 'Today’s workshop is opening. Try again in a moment.',
              },
            },
      )
    }
    case `POST ${Endpoint.Install}`:
    case `POST ${Endpoint.Daily}`:
      await createDailyPost()
      return writeJson<TriggerResponse>(rsp, {})
    default:
      return fail(rsp, 404, 'Not found.')
  }
}

async function readLayout(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of req) {
    bytes += chunk.length
    if (bytes <= 1024) chunks.push(chunk)
  }
  if (bytes > 1024) throw new PlayError('Bench layout is too large.', 413)
  try {
    const body: unknown = JSON.parse(Buffer.concat(chunks).toString())
    if (body && typeof body === 'object' && 'layout' in body) return body.layout
  } catch {
    // The same error covers malformed JSON and a missing layout.
  }
  throw new PlayError('Send a bench layout.', 400)
}

function fail(rsp: ServerResponse, status: number, error: string) {
  writeJson<ErrorResponse>(rsp, {error}, status)
}

function writeJson<T>(rsp: ServerResponse, json: T, status = 200): void {
  const body = JSON.stringify(json)
  rsp.writeHead(status, {
    'Content-Length': Buffer.byteLength(body),
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
  })
  rsp.end(body)
}
