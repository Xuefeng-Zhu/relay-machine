import {difficultyText, type Twist, twistText} from '../shared/machine.ts'

const twistIcons: Record<Twist['kind'], string> = {
  updraft: '↑',
  downdraft: '↓',
  'slick-rails': '≋',
  'double-spring': '↟',
  'short-tray': '▤',
  'golden-bell': '★',
}

export function element<T extends HTMLElement = HTMLElement>(id: string): T {
  const node = document.getElementById(id)
  if (!node) throw new Error(`Missing workshop element: ${id}`)
  return node as T
}

export function showTwist(id: string, twist?: Twist, label = '') {
  const chip = element(id)
  chip.hidden = !twist
  if (!twist) return
  const icon = document.createElement('span')
  icon.className = 'twist-icon'
  icon.setAttribute('aria-hidden', 'true')
  icon.textContent = twistIcons[twist.kind]
  chip.replaceChildren(icon, document.createTextNode(label + twistText(twist)))
}

export function showDifficulty(id: string, date: string) {
  const chip = element(id)
  chip.textContent = difficultyText(date)
  chip.hidden = !chip.textContent
}
