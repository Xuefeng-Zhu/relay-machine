import {
  Endpoint,
  type ErrorResponse,
  type JoinResponse,
  type NextPost,
  type Preview,
  type ReplayResponse,
  type ResultResponse,
  type ShareResponse,
  type Today,
} from '../shared/api.ts'
import type {Placement} from '../shared/machine.ts'

export class RequestError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, options)
  if (!response.ok) {
    const problem = (await response
      .json()
      .catch(() => null)) as ErrorResponse | null
    throw new RequestError(
      response.status,
      problem?.error ?? 'Try again in a moment.',
    )
  }
  return response.json() as Promise<T>
}

export const getPreview = () => request<Preview>(Endpoint.Preview)
export const getToday = () => request<Today>(Endpoint.Today)
export const getReplay = () => request<ReplayResponse>(Endpoint.Replay)
export const getNextPost = () => request<NextPost>(Endpoint.Next)
export const postResultComment = () =>
  request<ShareResponse>(Endpoint.Share, {method: 'POST'})
export const joinSubreddit = () =>
  request<JoinResponse>(Endpoint.Join, {method: 'POST'})
export const submitResult = (layout: Placement[]) =>
  request<ResultResponse>(Endpoint.Result, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({layout}),
  })
