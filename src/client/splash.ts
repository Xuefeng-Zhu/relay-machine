import {requestExpandedMode} from '@devvit/web/client'
import {dayStart} from '../shared/api.ts'
import {drawCover} from './art.ts'
import {element, showDifficulty, showTwist} from './dom.ts'
import {getPreview} from './fetch.ts'

const canvas = element<HTMLCanvasElement>('feed-canvas')
const formatter = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
})

async function refresh() {
  const stats = element('feed-stats')
  try {
    const {date, community, open, signedIn, played, twist} = await getPreview()
    const formatted = `${formatter.format(dayStart(date))} UTC`
    const time = element<HTMLTimeElement>('feed-date')
    time.dateTime = date
    time.textContent = formatted
    showDifficulty('feed-difficulty', date)
    showTwist('feed-twist', twist)

    const {attempts, passing} = community
    const benchCount = `${passing} ${passing === 1 ? 'bench' : 'benches'} linked`
    const builderCount = `${attempts} ${attempts === 1 ? 'builder' : 'builders'}`
    stats.textContent = attempts
      ? `${benchCount} · ${builderCount}`
      : 'The marble is waiting.'
    const note = element('feed-note')
    note.textContent = !open
      ? 'This edition has closed for building.'
      : attempts < 3
        ? 'Be one of the first builders today.'
        : ''
    note.hidden = !note.textContent

    element('feed-action').textContent = played
      ? 'See your bench card'
      : open && signedIn
        ? 'Build your bench'
        : 'Watch the relay'
  } catch {
    stats.textContent = 'Live workshop stats are unavailable.'
  }
}

element<HTMLButtonElement>('feed-open').addEventListener('click', event => {
  requestExpandedMode(event, 'game', {title: 'Relay Machine'})
})
new ResizeObserver(() => drawCover(canvas)).observe(canvas)
window.addEventListener('focus', () => void refresh())
void refresh()
