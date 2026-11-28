// The two pieces of UI both coffee-cup pages share: the airport label that sits under each cup, and
// the airport picker it opens. Styles: stage.css (.cup-label, .picker).
import { searchAirports, shortName, type Airport } from './airports.ts'

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

export interface CupLabel {
  el: HTMLDivElement
  setAirport(a: Airport): void
  setMeta(text: string): void
  focus(): void
}

// A label: big IATA code, short name, a line of status (aircraft count), and a remove button.
// Clicking the code opens the picker and calls onChange with the chosen airport.
export function cupLabel(airport: Airport, on: { change: (a: Airport) => void; remove: () => void }): CupLabel {
  const el = document.createElement('div')
  el.className = 'cup-label'
  el.innerHTML = `<button class="cup-airport" type="button"><span class="code"></span><span class="name"></span><span class="meta"></span></button>` +
    `<button class="cup-remove" type="button"><svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7"/></svg></button>`
  const btn = el.querySelector<HTMLButtonElement>('.cup-airport')!
  const meta = el.querySelector<HTMLSpanElement>('.meta')!
  let current = airport
  btn.addEventListener('click', async () => {
    const a = await pickAirport(btn)
    if (a && a !== current) on.change(a)
    btn.focus()
  })
  el.querySelector('.cup-remove')!.addEventListener('click', on.remove)
  const label: CupLabel = {
    el,
    setAirport(a) {
      current = a
      el.querySelector('.code')!.textContent = a.iata
      el.querySelector('.name')!.textContent = shortName(a)
      btn.setAttribute('aria-label', `${a.iata}, ${a.name}. Change airport`)
      el.querySelector('.cup-remove')!.setAttribute('aria-label', `Remove the ${a.iata} cup`)
      el.title = `${a.name}${a.city ? `, ${a.city}` : ''}`
    },
    setMeta(text) {
      if (meta.textContent !== text) meta.textContent = text
    },
    focus: () => btn.focus(),
  }
  label.setAirport(airport)
  return label
}

// ---------------------------------------------------------------- picker (one per page, made on first use)
let picker: { root: HTMLDivElement; q: HTMLInputElement; list: HTMLUListElement } | null = null
let items: Airport[] = []
let sel = 0
let resolve: ((a: Airport | null) => void) | null = null

function ensurePicker() {
  if (picker) return picker
  const root = document.createElement('div')
  root.className = 'picker'
  root.popover = 'auto'
  root.innerHTML = `<input type="text" placeholder="Airport, city or code" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="true" aria-controls="picker-list" aria-label="Search airports" />` +
    `<ul id="picker-list" role="listbox" aria-label="Airports"></ul>`
  document.body.append(root)
  const q = root.querySelector('input')!
  const list = root.querySelector('ul')!
  q.addEventListener('input', render)
  q.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); move(1) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1) }
    else if (e.key === 'Enter') { e.preventDefault(); finish(items[sel] ?? null) }
  })
  list.addEventListener('click', (e) => {
    const li = (e.target as HTMLElement).closest('li[role="option"]')
    if (li) finish(items[[...list.children].indexOf(li)] ?? null)
  })
  root.addEventListener('toggle', (e) => { if ((e as ToggleEvent).newState === 'closed') finish(null) })
  picker = { root, q, list }
  return picker
}

function render() {
  const p = picker!
  items = searchAirports(p.q.value, 30)
  sel = 0
  p.list.innerHTML = items.length
    ? items.map((a, i) => `<li role="option" id="ap-${i}" aria-selected="${i === 0}"><b>${a.iata}</b><span>${esc(shortName(a))}</span><small>${esc([a.city, a.country].filter(Boolean).join(', '))}</small></li>`).join('')
    : '<li class="empty" role="presentation">No airport matches. Try a city or a three-letter code.</li>'
  p.q.setAttribute('aria-activedescendant', items.length ? 'ap-0' : '')
}

function move(d: number) {
  const p = picker!
  if (!items.length) return
  sel = (sel + d + items.length) % items.length
  p.list.querySelectorAll('li').forEach((li, i) => li.setAttribute('aria-selected', String(i === sel)))
  p.list.children[sel]?.scrollIntoView({ block: 'nearest' })
  p.q.setAttribute('aria-activedescendant', `ap-${sel}`)
}

function finish(a: Airport | null) {
  const r = resolve
  resolve = null
  if (picker?.root.matches(':popover-open')) picker.root.hidePopover()
  r?.(a)
}

export const pickerOpen = () => !!picker?.root.matches(':popover-open')

// Opens the picker next to `anchor`; resolves with the chosen airport, or null if dismissed.
export function pickAirport(anchor: HTMLElement): Promise<Airport | null> {
  const p = ensurePicker()
  finish(null)
  p.q.value = ''
  render()
  p.root.showPopover()
  // Open below the label when there is room, else above it, growing away from the label so the
  // list can shrink while typing without the box jumping.
  const r = anchor.getBoundingClientRect()
  const below = innerHeight - r.bottom - 14, above = r.top - 14
  const down = below >= 220 || below >= above
  p.list.style.maxHeight = `${Math.max(120, Math.min(300, (down ? below : above) - 60))}px`
  p.root.style.left = `${Math.min(innerWidth - p.root.offsetWidth - 8, Math.max(8, r.left))}px`
  p.root.style.top = down ? `${r.bottom + 6}px` : 'auto'
  p.root.style.bottom = down ? 'auto' : `${innerHeight - r.top + 6}px`
  p.q.focus()
  return new Promise((res) => { resolve = res })
}
