import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import type {AddressInfo} from 'node:net'
import {after, afterEach, before, beforeEach, mock, test} from 'node:test'
import {
  type Context,
  context,
  reddit,
  redis,
  runWithContext,
} from '@devvit/web/server'
import type {T2, T3} from '@devvit/web/shared'
import {
  Endpoint,
  type Preview,
  type ReplayResponse,
  type ResultResponse,
  shareText,
  type Today,
} from '../shared/api.ts'
import {
  findSolutions,
  generatePuzzle,
  shiftDate,
  twistText,
} from '../shared/machine.ts'
import {initialEdition} from './db.ts'
import {onReq} from './server.ts'

const date = '2026-12-07'
const yesterdayPost = 't3_post1'
const todayPost = 't3_post2'
const otherPost = 't3_other'
const puzzle = generatePuzzle(date)
const layout = findSolutions(puzzle)[0]
assert.ok(layout)
const values = new Map<string, {value: string; expiration?: number}>()
const revisions = new Map<string, number>()
const sets = new Map<string, {member: string; score: number}[]>()

function setValue(key: string, value: string, expiration?: number) {
  values.set(key, {value, expiration})
  revisions.set(key, (revisions.get(key) ?? 0) + 1)
}

function getValue(key: string) {
  const entry = values.get(key)
  if (!entry || (entry.expiration && entry.expiration <= Date.now()))
    return undefined
  return entry.value
}

function setValues(entries: Record<string, string>) {
  for (const [key, value] of Object.entries(entries)) setValue(key, value)
}

function postFixture(
  options: Parameters<typeof reddit.submitCustomPost>[0],
  number: number,
) {
  const id: T3 = `t3_post${number}`
  return {
    id,
    title: options.title,
    url: `https://www.reddit.com/r/workshop/comments/post${number}/`,
    authorName: 'relay-machine',
    getPostData: async () => options.postData,
  }
}

let posts: ReturnType<typeof postFixture>[]
let comments: Parameters<typeof reddit.submitComment>[0][]
let commentMode: 'user' | 'app'
let deleted: number
let sticky: boolean
let losePublishResponse: boolean
let subscriptions: number
let failSubscription: boolean
let conflicts: number
let overlap: boolean
let release: (() => void) | undefined
let origin: string

const server = createServer(async (req, rsp) => {
  const user = req.headers['x-test-user']
  const id = req.headers['x-test-post']
  const testContext: Context = {
    appName: 'relay-machine',
    appSlug: 'relay-machine',
    appVersion: '0.0.0',
    subredditId: 't5_workshop',
    subredditName: 'workshop',
    postId: typeof id === 'string' ? (id as T3) : undefined,
    userId: typeof user === 'string' ? (`t2_${user}` as T2) : undefined,
    username: typeof user === 'string' ? user : undefined,
    commentId: undefined,
    postData: undefined,
    loid: undefined,
    snoovatar: undefined,
    metadata: {},
  }
  await runWithContext(testContext, () => onReq(req, rsp))
})

before(async () => {
  mock.method(redis, 'get', async (key: string) => getValue(key))
  mock.method(redis, 'mGet', async (keys: string[]) => keys.map(getValue))
  mock.method(redis, 'mSet', async (entries: Record<string, string>) =>
    setValues(entries),
  )
  mock.method(
    redis,
    'set',
    async (
      key: string,
      value: string,
      options?: {nx?: boolean; expiration?: Date},
    ) => {
      if (options?.nx && getValue(key) !== undefined) return undefined
      setValue(key, value, options?.expiration?.getTime())
      return 'OK'
    },
  )
  mock.method(redis, 'del', async (key: string) => values.delete(key))
  mock.method(
    redis,
    'zRange',
    async (key: string, start: number, stop: number) => {
      const entries = [...(sets.get(key) ?? [])].sort(
        (a, b) => a.score - b.score,
      )
      return entries.slice(start, stop + 1)
    },
  )
  mock.method(redis, 'watch', async (...keys: string[]) => {
    const expected = keys.map(key => revisions.get(key))
    const operations: (() => unknown)[] = []
    return {
      async multi() {},
      async incrBy(key: string, amount: number) {
        operations.push(() => {
          const next = Number(getValue(key) ?? 0) + amount
          setValue(key, String(next))
          return next
        })
      },
      async zAdd(key: string, member: {member: string; score: number}) {
        operations.push(() => sets.set(key, [...(sets.get(key) ?? []), member]))
      },
      async mSet(entries: Record<string, string>) {
        operations.push(() => setValues(entries))
      },
      async exec() {
        if (overlap) {
          if (release) {
            overlap = false
            release()
            release = undefined
          } else {
            await new Promise<void>(resolve => {
              release = resolve
            })
          }
        }
        if (
          !keys.every((key, index) => revisions.get(key) === expected[index])
        ) {
          conflicts++
          return [null]
        }
        return operations.map(operation => operation())
      },
      async unwatch() {},
      async discard() {},
    }
  })
  mock.method(
    reddit,
    'submitCustomPost',
    async (options: Parameters<typeof reddit.submitCustomPost>[0]) => {
      const post = postFixture(options, posts.length + 1)
      posts.push(post)
      if (losePublishResponse) throw new Error('Reddit submission timed out')
      return post
    },
  )
  mock.method(reddit, 'getNewPosts', () => ({all: async () => posts}))
  mock.method(reddit, 'getComments', () => ({all: async () => []}))
  mock.method(reddit, 'subscribeToCurrentSubreddit', async () => {
    assert.ok(context.userId)
    subscriptions++
    if (failSubscription) throw new Error('Subscription unavailable')
  })
  mock.method(
    reddit,
    'submitComment',
    async (options: Parameters<typeof reddit.submitComment>[0]) => {
      comments.push(options)
      if (options.runAs === 'APP')
        return {
          id: 't1_thread',
          stickied: false,
          distinguish: async (makeSticky: boolean) => {
            sticky = makeSticky
          },
        }
      return {
        authorId: commentMode === 'user' ? context.userId : 't2_app',
        delete: async () => {
          deleted++
        },
      }
    },
  )
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

after(async () => {
  mock.restoreAll()
  await new Promise<void>((resolve, reject) => {
    server.close(error => (error ? reject(error) : resolve()))
  })
})

beforeEach(() => {
  mock.timers.enable({apis: ['Date'], now: new Date(`${date}T10:00:00Z`)})
  values.clear()
  revisions.clear()
  sets.clear()
  posts = []
  comments = []
  sticky = false
  commentMode = 'user'
  deleted = 0
  conflicts = 0
  overlap = false
  release = undefined
  losePublishResponse = false
  subscriptions = 0
  failSubscription = false
})

afterEach(() => mock.timers.reset())

function request(
  path: string,
  options: {post?: T3; user?: string; method?: string; body?: unknown} = {},
) {
  const headers = new Headers()
  if (options.post) headers.set('x-test-post', options.post)
  if (options.user) headers.set('x-test-user', options.user)
  if (options.body !== undefined)
    headers.set('Content-Type', 'application/json')
  return fetch(`${origin}${path}`, {
    method: options.method,
    headers,
    body: JSON.stringify(options.body),
  })
}

const install = () => request(Endpoint.Install, {method: 'POST'})
const commit = (
  user: string,
  input: unknown = layout,
  post: T3 = yesterdayPost,
) =>
  request(Endpoint.Result, {
    post,
    user,
    method: 'POST',
    body: {layout: input, status: 'passed', userId: 'spoof'},
  })
const midnight = () =>
  mock.timers.setTime(new Date('2026-12-08T00:00:00Z').getTime())

test('install, moderator and cron publish one canonical edition per UTC date', async () => {
  assert.equal((await install()).status, 200)
  await Promise.all([
    request(Endpoint.NewPost, {method: 'POST'}),
    request(Endpoint.Daily, {method: 'POST'}),
  ])
  assert.deepEqual(
    posts.map(post => post.title),
    ['Relay Machine #1 — Mon Dec 7'],
  )
  midnight()
  const run = await request(Endpoint.Daily, {method: 'POST'})
  assert.equal(run.status, 200)
  const menu = await request(Endpoint.NewPost, {method: 'POST'})
  assert.equal((await menu.json()).navigateTo, posts[1]?.url)
  assert.deepEqual(
    posts.map(post => post.title),
    ['Relay Machine #1 — Mon Dec 7', 'Relay Machine #2 — Tue Dec 8'],
  )
  assert.deepEqual(
    await (await request(Endpoint.Next, {post: yesterdayPost})).json(),
    {url: posts[1]?.url},
  )
})

test('publication recovers a Reddit post after losing the response', async () => {
  losePublishResponse = true
  assert.equal((await install()).status, 500)
  assert.equal(posts.length, 1)
  losePublishResponse = false
  mock.timers.setTime(Date.now() + 46_000)
  assert.equal((await install()).status, 200)
  assert.equal(posts.length, 1)
  assert.equal(
    (await request(Endpoint.Today, {post: yesterdayPost})).status,
    200,
  )
})

test('guests see an empty workshop and a clearly identified demo', async () => {
  await install()
  const preview: Preview = await (
    await request(Endpoint.Preview, {post: yesterdayPost})
  ).json()
  assert.equal(preview.signedIn, false)
  assert.deepEqual(preview.community, {
    attempts: 0,
    passing: 0,
    gaps: 0,
    lastBuilder: null,
  })
  const replay: ReplayResponse = await (
    await request(Endpoint.Replay, {post: yesterdayPost})
  ).json()
  assert.equal(replay.opening.demo, true)
  assert.equal(replay.alternate, null)
  const guest = await request(Endpoint.Result, {
    method: 'POST',
    post: yesterdayPost,
    body: {layout},
  })
  assert.equal(guest.status, 401)
  assert.equal((await request(Endpoint.Today)).status, 404)
  assert.equal((await request(Endpoint.Result)).status, 404)
})

test('validates layouts, re-simulates outcomes and returns the original receipt on retry', async () => {
  await install()
  const invalid = [
    null,
    [{}],
    [{x: -1, y: 0, type: 'lift'}],
    [{x: 0, y: 0, type: 'unknown'}],
    [
      {x: 0, y: 0, type: 'lift'},
      {x: 0, y: 1, type: 'lift'},
    ],
    Array.from({length: 4}, (_, x) => ({x, y: 0, type: 'lift'})),
  ]
  for (const input of invalid)
    assert.equal((await commit('Alice', input)).status, 400)
  const failed: ResultResponse = await (await commit('Alice', [])).json()
  assert.notEqual(failed.result.status, 'passed')
  assert.equal(failed.result.slot, 1)
  assert.equal(failed.result.streak, 1)
  assert.deepEqual(await (await commit('Alice')).json(), failed)
  setValues(initialEdition(otherPost, {date, puzzle, previousPost: null}))
  assert.equal((await commit('Alice', layout, otherPost)).status, 409)
  const today: Today = await (
    await request(Endpoint.Today, {post: yesterdayPost, user: 'Alice'})
  ).json()
  assert.deepEqual(today.result, failed.result)
  assert.equal(today.community.attempts, 1)
})

test('simultaneous commits allocate contiguous slots and a concurrent retry uses one slot', async () => {
  await install()
  overlap = true
  const responses = await Promise.all([commit('Alice'), commit('Bob')])
  const results: ResultResponse[] = await Promise.all(
    responses.map(rsp => rsp.json()),
  )
  assert.deepEqual(results.map(({result}) => result.slot).sort(), [1, 2])
  assert.equal(conflicts, 1)
  overlap = true
  const retries = await Promise.all([commit('Sam'), commit('Sam')])
  const receipts: ResultResponse[] = await Promise.all(
    retries.map(rsp => rsp.json()),
  )
  assert.deepEqual(receipts[0], receipts[1])
  assert.equal(receipts[0]?.result.slot, 3)
  assert.equal(receipts[0]?.community.attempts, 3)
})

test('overnight replay keeps passing benches in order, then gaps, with personal markers', async () => {
  await install()
  await commit('Alice')
  await commit('Bob', [])
  await commit('Sam')
  midnight()
  await request(Endpoint.Daily, {method: 'POST'})
  const replay: ReplayResponse = await (
    await request(Endpoint.Replay, {post: todayPost, user: 'Bob'})
  ).json()
  assert.equal(replay.opening.demo, false)
  assert.equal(replay.opening.ownIndex, 2)
  assert.deepEqual(
    replay.opening.passing.map(bench => bench.builder),
    ['Alice', 'Sam'],
  )
  assert.deepEqual(
    replay.opening.gaps.map(bench => bench.builder),
    ['Bob'],
  )
  assert.equal((await commit('Late')).status, 409)
  assert.equal((await commit('Alice')).status, 200)
  const nextPuzzle = generatePuzzle('2026-12-08')
  const nextLayout = findSolutions(nextPuzzle)[0]
  assert.ok(nextLayout)
  const next: ResultResponse = await (
    await commit('Alice', nextLayout, todayPost)
  ).json()
  assert.equal(next.result.slot, 1)
  assert.equal(next.result.streak, 2)
})

test('a quiet day keeps its real replay available alongside the workshop demo', async () => {
  await install()
  await commit('Alice')
  midnight()
  await request(Endpoint.Daily, {method: 'POST'})
  const replay: ReplayResponse = await (
    await request(Endpoint.Replay, {post: todayPost, user: 'Alice'})
  ).json()
  assert.equal(replay.opening.demo, true)
  assert.equal(replay.alternate?.demo, false)
  assert.deepEqual(replay.alternate?.passing, [{builder: 'Alice', layout}])
  assert.equal(replay.alternate?.ownIndex, 0)
})

test('a gap counts toward consecutive UTC lock-ins and a skipped day resets the count', async () => {
  await install()
  const {result}: ResultResponse = await (await commit('Alice', [])).json()
  setValue('streak:t2_Alice', JSON.stringify({date, count: 0}))
  setValue(
    `relay:${yesterdayPost}:user:t2_Alice`,
    JSON.stringify({...result, streak: 0}),
  )
  const legacy: Today = await (
    await request(Endpoint.Today, {post: yesterdayPost, user: 'Alice'})
  ).json()
  assert.equal(legacy.result?.streak, 1)
  midnight()
  await request(Endpoint.Daily, {method: 'POST'})
  const before: Today = await (
    await request(Endpoint.Today, {post: todayPost, user: 'Alice'})
  ).json()
  assert.equal(before.streak, 1)
  const next: ResultResponse = await (
    await commit('Alice', [], todayPost)
  ).json()
  assert.equal(next.result.streak, 2)
  assert.deepEqual(JSON.parse(getValue('streak:t2_Alice') ?? ''), {
    date: '2026-12-08',
    count: 2,
    lockIns: true,
  })
  mock.timers.setTime(Date.parse('2026-12-10'))
  await request(Endpoint.Daily, {method: 'POST'})
  const reset: ResultResponse = await (
    await commit('Alice', [], 't3_post3')
  ).json()
  assert.equal(reset.result.streak, 1)
})

test('joining uses the current subreddit and lets the player retry a failed call', async () => {
  await install()
  const today: Today = await (
    await request(Endpoint.Today, {post: yesterdayPost})
  ).json()
  assert.equal(today.subredditName, 'workshop')
  const join = (user?: string) =>
    request(Endpoint.Join, {post: yesterdayPost, user, method: 'POST'})
  assert.equal((await join()).status, 401)
  assert.equal(subscriptions, 0)
  failSubscription = true
  assert.deepEqual(await (await join('Alice')).json(), {joined: false})
  failSubscription = false
  assert.deepEqual(await (await join('Alice')).json(), {joined: true})
  assert.equal(subscriptions, 2)
})

test('validates the golden exit and carries the badge and edition twist into sharing and replay', async () => {
  const goldenDate = '2026-12-11'
  mock.timers.setTime(Date.parse(goldenDate))
  await install()
  const {puzzle}: Today = await (
    await request(Endpoint.Today, {post: yesterdayPost})
  ).json()
  assert.equal(puzzle.twist?.kind, 'golden-bell')
  const twist = puzzle.twist
  const preview: Preview = await (
    await request(Endpoint.Preview, {post: yesterdayPost})
  ).json()
  assert.deepEqual(preview.twist, twist)
  const layout = findSolutions({
    ...puzzle,
    twist: undefined,
    exit: {row: twist.row},
  })[0]
  assert.ok(layout)
  const response: ResultResponse = await (await commit('Alice', layout)).json()
  assert.equal(response.result.status, 'passed')
  assert.equal(response.result.golden, true)
  assert.equal(response.result.streak, 1)
  const share = await request(Endpoint.Share, {
    post: yesterdayPost,
    user: 'Alice',
    method: 'POST',
  })
  assert.deepEqual(await share.json(), {status: 'posted'})
  const comment = comments[1]
  assert.ok(comment && 'text' in comment)
  assert.ok(comment.text.includes(twistText(twist)))
  assert.ok(comment.text.includes('Friday · Hard'))
  assert.ok(comment.text.includes('★ Golden'))

  const nextDate = shiftDate(goldenDate, 1)
  mock.timers.setTime(Date.parse(nextDate))
  await request(Endpoint.Daily, {method: 'POST'})
  const replay: ReplayResponse = await (
    await request(Endpoint.Replay, {post: todayPost, user: 'Alice'})
  ).json()
  assert.deepEqual(replay.alternate?.puzzle, puzzle)
  assert.deepEqual(replay.alternate?.passing, [
    {builder: 'Alice', layout, golden: true},
  ])
  assert.notEqual(generatePuzzle(nextDate).twist?.kind, twist.kind)
})

test('sharing replies to the stickied thread as the player and handles app fallback', async () => {
  await install()
  const response: ResultResponse = await (await commit('Alice')).json()
  await commit('Bob', [])
  const share = (user: string) =>
    request(Endpoint.Share, {post: yesterdayPost, user, method: 'POST'})
  assert.deepEqual(await (await share('Alice')).json(), {status: 'posted'})
  assert.equal(sticky, true)
  assert.deepEqual(comments[1], {
    id: 't1_thread',
    text: shareText(date, response.result),
    runAs: 'USER',
  })
  assert.deepEqual(await (await share('Alice')).json(), {status: 'posted'})
  assert.equal(comments.length, 2)
  commentMode = 'app'
  assert.deepEqual(await (await share('Bob')).json(), {status: 'copy'})
  assert.equal(deleted, 1)
  assert.deepEqual(await (await share('Unplayed')).json(), {status: 'copy'})
  assert.equal(comments.length, 3)
})
