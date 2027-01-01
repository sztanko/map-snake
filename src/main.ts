import { Map as MapLibre, setWorkerUrl } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import './style.css'
import { audio, sounds, unlockAudio } from './audio.ts'
import { Camera, VIEWS, type Pad, type View } from './camera.ts'
import { PRESETS, WORLD_FOOD } from './cities.ts'
import type { CityData } from './citydata.ts'
import { Game, PACES } from './game.ts'
import { dist, Projection } from './geo.ts'
import { Graph } from './graph.ts'
import { supplyImages } from './images.ts'
import { loadPlace, loadPreset, searchPlaces, type Place } from './load.ts'
import { cityStyle } from './mapstyle.ts'
import { Minimap } from './minimap.ts'
import { Overlay } from './overlay.ts'
import { pickPlace } from './picker.ts'
import { DAY, NIGHT, type Theme } from './theme.ts'

setWorkerUrl(new URL(workerUrl, document.baseURI).href)

type State = 'loading' | 'menu' | 'ready' | 'playing' | 'paused' | 'over'
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const store = {
  get: (k: string) => {
    try { return localStorage.getItem(`map-snake:${k}`) } catch { return null }
  },
  set: (k: string, v: string) => {
    try { localStorage.setItem(`map-snake:${k}`, v) } catch { /* private mode */ }
  },
}
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches

let state: State = 'loading'
let theme: Theme = (store.get('theme') ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'night' : 'day')) === 'night' ? NIGHT : DAY
let pace = (store.get('pace') ?? 'normal') as keyof typeof PACES
if (!(pace in PACES)) pace = 'normal'
let graph: Graph | null = null
let proj = new Projection(0, 0)
let game: Game | null = null
/** `id` is a preset id or a custom place in the form used by the URL. */
let place: { id: string; name: string; food: string[] } = { id: '', name: '', food: WORLD_FOOD }
let startWhenLoaded = false
let loading: AbortController | null = null
let rolling = 0
let held = { fast: false, slow: false }

const map = new MapLibre({
  container: 'map',
  style: { version: 8, sources: {}, layers: [{ id: 'void', type: 'background', paint: { 'background-color': theme.void } }] },
  interactive: false,
  attributionControl: false,
  fadeDuration: 200,
  maxPitch: 60,
  maxZoom: 20,
  canvasContextAttributes: { antialias: true },
})
supplyImages(map, () => theme)
map.on('error', (e) => console.warn(e.error?.message ?? e))
const overlay = new Overlay(map, $<HTMLCanvasElement>('overlay'), proj)
const minimap = new Minimap($<HTMLCanvasElement>('minimap'))
const camera = new Camera()
let playView: View = (store.get('view') as View) ?? (calm ? 'north' : 'chase')
if (!VIEWS.includes(playView)) playView = 'chase'

// ---------- State ----------

function setState(s: State) {
  state = s
  document.body.dataset.state = s
  camera.view = s === 'menu' ? 'north' : s === 'over' ? 'whole' : playView
  document.body.dataset.view = camera.view
}
function busy(message: string | null) {
  if (message === null) delete document.body.dataset.busy
  else {
    document.body.dataset.busy = ''
    $('loading-text').textContent = message
  }
}
let toastTimer = 0
function toast(message: string) {
  const t = $('toast')
  t.textContent = message
  t.classList.add('on')
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => t.classList.remove('on'), Math.max(3500, message.length * 60))
}

function applyTheme() {
  document.body.dataset.theme = theme.id
  document.documentElement.style.background = theme.void
  document.querySelector('meta[name=theme-color]')!.setAttribute('content', theme.void)
  if (!graph) return
  map.setStyle(cityStyle(graph.city, graph, theme), { diff: false })
  minimap.prepare(graph, theme)
}

// ---------- Loading places ----------

async function open(id: string, name: string, food: string[], get: (signal: AbortSignal) => Promise<CityData>) {
  loading?.abort()
  const mine = (loading = new AbortController())
  const custom = id.startsWith('@')
  $('b-cancel').hidden = !custom
  busy(`Unfolding ${name || 'the map'}…`)
  try {
    const city = await get(mine.signal)
    if (mine.signal.aborted) return
    const g = Graph.forCity(city)
    if (g.coreLength < 1500 || !g.foodEdges.length)
      throw new Error(`There are not enough connected streets around ${name || 'here'}. Try a larger area or somewhere more built up.`)
    graph = g
    place = { id, name, food }
    proj = new Projection(city.lat, city.lon)
    overlay.setProjection(proj)
    applyTheme()
    history.replaceState(null, '', `#${id}`)
    store.set('last', id)
    markCity()
    newGame(true)
    camera.view = state === 'menu' || state === 'loading' ? 'north' : camera.view
    camera.snap(map, game!, proj, pad())
    await Promise.race([map.once('idle'), new Promise((r) => setTimeout(r, 6000))])
    if (mine.signal.aborted) return
    busy(null)
    if (startWhenLoaded) getReady()
    else setState('menu')
  } catch (e) {
    if (mine.signal.aborted) return
    busy(null)
    startWhenLoaded = false
    toast(e instanceof Error ? e.message : String(e))
    if (state === 'loading') setState('menu')
    if (!graph) void openPreset('london')
  }
}

function openPreset(id: string) {
  const p = PRESETS.find((c) => c.id === id) ?? PRESETS[0]
  return open(p.id, p.name, p.food, (s) => loadPreset(p, s))
}
function openPlace(p: Place) {
  const id = `@${p.lat.toFixed(5)},${p.lon.toFixed(5)},${p.size},${encodeURIComponent(p.name)}`
  return open(id, p.name, WORLD_FOOD, async (s) => {
    const city = await loadPlace(p, busy, s)
    if (city.size < p.size) toast('The main map server is busy, so this is a smaller map. Try again later for the full one.')
    return city
  })
}
/**
 * A link to a place this copy of the game does not know. Browsers keep the page for a while, so the place may
 * have been added since: fetch the page again and, if it is a newer build, restart with the same link.
 */
async function openUnknown(id: string) {
  busy('Looking for that place…')
  try {
    const res = await fetch(location.pathname, { cache: 'reload', signal: AbortSignal.timeout(6000) })
    const latest = /assets\/index-[\w-]+\.js/.exec(await res.text())?.[0]
    const mine = document.querySelector<HTMLScriptElement>('script[type=module]')?.src ?? ''
    // Restart at most once per build, whatever the caches in between do.
    if (latest && !mine.endsWith(latest) && store.get('updated') !== latest) {
      store.set('updated', latest)
      location.reload()
      return
    }
  } catch { /* offline or too slow: play what we have */ }
  toast('This link points to a place the game does not know, so here is London.')
  return openPreset('london')
}
/** Opens whatever a URL fragment or a stored id refers to. */
function openId(id: string): Promise<void> {
  const m = /^@(-?[\d.]+),(-?[\d.]+),(\d+)(?:,(.*))?$/.exec(id)
  if (!m) return !id || PRESETS.some((c) => c.id === id) ? openPreset(id) : openUnknown(id)
  const [lat, lon, size] = [+m[1], +m[2], +m[3]]
  if (!(Math.abs(lat) < 80) || !(Math.abs(lon) <= 180)) return openPreset('')
  let name = 'Your place'
  try { name = decodeURIComponent(m[4] || '') || name } catch { /* malformed link */ }
  return openPlace({ lat, lon, size: Math.min(Math.max(size, 800), 3500), name: name.slice(0, 60) })
}

// ---------- Game flow ----------

function newGame(demo: boolean) {
  const g = new Game(graph!, demo ? PACES.calm : PACES[pace])
  g.autopilot = true
  // Let the snake uncoil so that it starts with a body.
  while (g.s < 62 && !g.dead) g.update(0.02)
  g.time = 0
  g.autopilot = demo
  g.streets.clear()
  g.onEat = () => {
    overlay.ate(g.s)
    if (!g.autopilot) sounds.eat()
  }
  overlay.setProjection(proj)
  game = g
}

function getReady() {
  if (!graph || document.body.dataset.busy !== undefined) {
    startWhenLoaded = true
    return
  }
  startWhenLoaded = false
  newGame(false)
  $('ready-title').textContent = `Hungry in ${place.name}`
  setState('ready')
  camera.snap(map, game!, proj, pad())
  minimap.prepare(graph, theme)
  ;(document.activeElement as HTMLElement | null)?.blur()
}
function go() {
  if (state !== 'ready') return
  rolling = 0
  setState('playing')
}
function pause() {
  if (state !== 'playing') return
  setState('paused')
  $('b-resume').focus({ preventScroll: true })
}
function resume() {
  if (state === 'paused') setState('playing')
}
function toMenu() {
  if (!graph) return
  newGame(true)
  markCity()
  setState('menu')
}

const metres = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`)
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
const bestKey = (id: string) => `best:${id.split(',').slice(0, 3).join()}`

function finish() {
  const g = game!
  if (g.won) sounds.win()
  else sounds.die()
  navigator.vibrate?.(g.won ? [80, 60, 80, 60, 200] : 180)
  const old = Number(store.get(bestKey(place.id)) ?? 0)
  const best = Math.max(old, g.eaten)
  if (g.eaten > old) store.set(bestKey(place.id), String(g.eaten))
  const on = g.dead?.street ? ` on ${g.dead.street}` : ''
  $('over').classList.toggle('red', !g.won)
  $('over-title').textContent = g.won ? 'You won!' : 'You bit yourself'
  $('over-text').textContent = g.won
    ? `The snake ate everything in ${place.name} in ${clock(g.time)}.`
    : `The snake ran into its own body${on}, with ${g.foods.length} still to eat.`
  if (!g.won && g.eaten > old && old > 0) $('over-text').textContent += ' That is a new best!'
  $('o-eaten').textContent = `${g.eaten}/${g.total}`
  $('o-length').textContent = metres(g.target)
  $('o-streets').textContent = String(g.streets.size)
  $('o-best').textContent = String(best)
  setTimeout(() => {
    if (state !== 'playing' || game !== g) return
    setState('over')
    $('b-again').focus({ preventScroll: true })
  }, 900)
}

async function share() {
  const g = game!
  const did = g.won ? `I ate all ${g.total} ${place.food[0]} in ${clock(g.time)}` : `I ate ${g.eaten} of ${g.total} ${place.food[0]}`
  const text = `${did} and grew to ${metres(g.target)} on the streets of ${place.name}. Beat that in Map Snake!`
  const url = location.href
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ text, url })
    else {
      await navigator.clipboard.writeText(`${text} ${url}`)
      toast('Copied. Paste it anywhere to challenge someone.')
    }
  } catch (e) {
    if ((e as Error).name !== 'AbortError') toast(`Copy this link to share: ${url}`)
  }
}

function toggleTheme() {
  theme = theme === DAY ? NIGHT : DAY
  store.set('theme', theme.id)
  applyTheme()
}
function toggleSound(on = !audio.on) {
  audio.on = on
  store.set('sound', on ? 'on' : 'off')
  $('b-sound').setAttribute('aria-pressed', String(on))
  unlockAudio()
}
function nextView() {
  playView = VIEWS[(VIEWS.indexOf(playView) + 1) % VIEWS.length]
  store.set('view', playView)
  if (state !== 'menu' && state !== 'over') {
    camera.view = playView
    document.body.dataset.view = playView
  }
}

// ---------- Steering ----------

function steer(dir: -1 | 1) {
  unlockAudio()
  if (state === 'ready') go()
  if (state !== 'playing' || !game || game.dead) return
  game.steer(dir)
  sounds.turn(dir)
}
function straight() {
  unlockAudio()
  if (state === 'ready') go()
  game?.straightOn()
}

addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return
  if ((e.target as HTMLElement).closest('input[type=search], dialog')) return
  const inGame = state === 'playing' || state === 'ready' || state === 'paused'
  const onButton = (e.target as HTMLElement).closest('button, input, a')
  switch (e.code) {
    case 'ArrowLeft': case 'KeyA': if (inGame) { if (!e.repeat) steer(-1) } else return; break
    case 'ArrowRight': case 'KeyD': if (inGame) { if (!e.repeat) steer(1) } else return; break
    case 'ArrowUp': case 'KeyW': if (inGame) { if (!e.repeat) straight(); held.fast = true } else return; break
    case 'ArrowDown': case 'KeyS': if (inGame) held.slow = true; else return; break
    case 'Space': case 'KeyP': case 'Escape':
      if (onButton && e.code === 'Space') return
      if (state === 'playing') pause()
      else if (state === 'paused') resume()
      else if (state === 'ready' && e.code !== 'Escape') go()
      else if ((state === 'ready' || state === 'over') && e.code === 'Escape') toMenu()
      else return
      break
    case 'Enter':
      if (onButton) return
      if (state === 'ready') go()
      else if (state === 'menu' || state === 'over') getReady()
      else return
      break
    case 'KeyR': if (state === 'over' || state === 'paused') getReady(); break
    case 'KeyC': nextView(); break
    case 'KeyN': toggleTheme(); break
    case 'KeyM': toggleSound(); break
    case 'Equal': case 'NumpadAdd': camera.zoomBy = Math.min(camera.zoomBy + 0.25, 1.5); break
    case 'Minus': case 'NumpadSubtract': camera.zoomBy = Math.max(camera.zoomBy - 0.25, -1.5); break
    default: return
  }
  e.preventDefault()
})
addEventListener('keyup', (e) => {
  if (e.code === 'ArrowUp' || e.code === 'KeyW') held.fast = false
  if (e.code === 'ArrowDown' || e.code === 'KeyS') held.slow = false
})

const touchMode = () => document.body.classList.add('touch-input')
if (matchMedia('(pointer: coarse)').matches) touchMode()
addEventListener('pointerdown', (e) => e.pointerType === 'touch' && touchMode(), true)
{
  // A swipe counts as soon as it is long enough. It may start anywhere, even on a button:
  // browsers like to snap touches to the nearest one.
  let from: { id: number; x: number; y: number } | null = null
  addEventListener('pointerdown', (e) => {
    if (state !== 'playing' && state !== 'ready') return
    if ((e.target as HTMLElement).closest('#pads, .tools, a')) return
    unlockAudio()
    from = { id: e.pointerId, x: e.clientX, y: e.clientY }
  })
  addEventListener('pointermove', (e) => {
    if (from?.id !== e.pointerId) return
    const dx = e.clientX - from.x
    const dy = e.clientY - from.y
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 34) return
    if (Math.abs(dx) > Math.abs(dy)) steer(dx < 0 ? -1 : 1)
    else if (dy < 0) straight()
    from = null
  })
  const end = () => { from = null }
  addEventListener('pointerup', end)
  addEventListener('pointercancel', end)
  const el = overlay.canvas
  el.addEventListener('wheel', (e) => {
    if (state === 'playing' || state === 'ready') camera.zoomBy = Math.min(Math.max(camera.zoomBy - e.deltaY / 600, -1.5), 1.5)
  }, { passive: true })
}
for (const [id, dir] of [['b-left', -1], ['b-right', 1]] as const) {
  // pointerdown, not click: a thumb should not have to lift before the snake reacts.
  $(id).addEventListener('pointerdown', (e) => { e.preventDefault(); steer(dir) })
  $(id).addEventListener('click', (e) => { if (e.detail === 0) steer(dir) })
}

$('b-go').onclick = () => { unlockAudio(); go() }
$('b-play').onclick = () => { unlockAudio(); getReady() }
$('b-again').onclick = getReady
$('b-cities').onclick = toMenu
$('b-quit').onclick = toMenu
$('b-resume').onclick = resume
$('b-pause').onclick = () => (state === 'playing' ? pause() : state === 'ready' ? toMenu() : resume())
$('b-view').onclick = nextView
$('b-theme').onclick = toggleTheme
$('b-sound').onclick = () => toggleSound()
$('b-share').onclick = () => void share()
$('b-cancel').onclick = () => {
  loading?.abort()
  startWhenLoaded = false
  busy(null)
  if (graph) markCity()
  else void openPreset('london')
}
addEventListener('blur', () => { held = { fast: false, slow: false }; pause() })
document.addEventListener('visibilitychange', () => document.hidden && pause())

// ---------- Menu ----------

function markCity() {
  const list = $('cities')
  list.replaceChildren(
    ...PRESETS.map((p) => {
      const b = document.createElement('button')
      b.type = 'button'
      b.role = 'option'
      b.ariaSelected = String(p.id === place.id)
      const best = store.get(bestKey(p.id))
      if (best) {
        const i = document.createElement('i')
        i.textContent = best
        i.title = 'Your best here'
        b.append(i)
      }
      const name = document.createElement('b')
      name.textContent = p.name
      const area = document.createElement('small')
      area.textContent = p.area
      b.append(name, area)
      b.onclick = () => {
        if (p.id === place.id && document.body.dataset.busy === undefined) return
        list.querySelectorAll('button').forEach((o) => { o.ariaSelected = String(o === b) })
        void openPreset(p.id)
      }
      return b
    }),
  )
  if (place.id.startsWith('@')) $<HTMLInputElement>('q').value = place.name
}

document.querySelectorAll<HTMLInputElement>('input[name=pace]').forEach((i) => {
  i.checked = i.value === pace
  i.onchange = () => {
    pace = i.value as keyof typeof PACES
    store.set('pace', pace)
  }
})

const input = $<HTMLInputElement>('q')
const hits = $('hits')
let searchTimer = 0
let searching: AbortController | null = null
function showHits(nodes: Node[]) {
  hits.replaceChildren(...nodes)
  hits.hidden = !nodes.length
  if (nodes.length) hits.scrollIntoView({ block: 'nearest' })
}
const note = (text: string) => {
  const p = document.createElement('p')
  p.textContent = text
  return p
}
async function search() {
  const q = input.value.trim()
  searching?.abort()
  if (q.length < 3) return showHits([])
  const mine = (searching = new AbortController())
  try {
    const found = await searchPlaces(q, mine.signal)
    showHits(
      found.length
        ? found.map((h) => {
            const li = document.createElement('li')
            const b = document.createElement('button')
            b.type = 'button'
            const s = document.createElement('small')
            s.textContent = h.detail
            b.append(h.name, s)
            b.onclick = () => {
              showHits([])
              input.value = h.name
              void openPlace({ lat: h.lat, lon: h.lon, size: 2200, name: h.name })
            }
            li.append(b)
            return li
          })
        : [note('Nothing found. Check the spelling, or pick the place on the map.')],
    )
  } catch {
    if (!mine.signal.aborted) showHits([note('Search is not available right now. You can still pick a place on the map.')])
  }
}
input.oninput = () => {
  clearTimeout(searchTimer)
  searchTimer = window.setTimeout(search, 320)
}
$('search').onsubmit = (e) => {
  e.preventDefault()
  const first = hits.querySelector('button')
  if (first) first.click()
  else void search()
}
$('b-pick').onclick = async () => {
  const at = graph?.city ?? { lat: 48, lon: 8 }
  const p = await pickPlace(at, 14, toast)
  if (p) void openPlace({ ...p, name: 'Your place' })
}

// ---------- Frame loop ----------

function pad(): Pad {
  const narrow = innerWidth <= 760
  if (state === 'menu' || state === 'loading') return narrow ? { left: 0, bottom: innerHeight * 0.76 } : { left: 444, bottom: 0 }
  if (state === 'over') return narrow ? { left: 0, bottom: $('over').offsetHeight + 14 } : { left: 460, bottom: 0 }
  return { left: 0, bottom: 0 }
}
function text(id: string, value: string) {
  const el = $(id)
  if (el.textContent !== value) el.textContent = value
}
let last = performance.now()
let lastMini = 0
function frame(now: number) {
  requestAnimationFrame(frame)
  const passed = (now - last) / 1000
  const dt = Math.min(passed, 0.1)
  last = now
  if (!game || !graph) return
  const emoji = place.food[game.food.kind % place.food.length]
  if (state === 'playing' && !game.dead && !game.won) {
    rolling += dt
    game.boost = Math.min(1, 0.35 + rolling * 0.65) * (held.slow ? 0.6 : held.fast ? 1.6 : 1)
    game.update(dt)
    if (game.dead || game.won) finish()
  } else if (state === 'menu') {
    game.update(dt)
    if (game.dead || game.won) newGame(true)
  }
  camera.step(map, game, proj, Math.min(passed, 0.4), pad())
  map.redraw()
  const hudOn = state === 'playing' || state === 'ready' || state === 'paused'
  overlay.draw(game, theme, now / 1000, {
    menu: place.food,
    guide: state === 'playing' || state === 'ready',
    pointer: hudOn && camera.view !== 'whole',
    inset: { left: 0, right: 0, top: 110, bottom: innerWidth <= 760 ? 130 : 0 },
  })
  if (!hudOn) return
  text('street', game.sign || 'Unnamed road')
  text('district', game.street !== game.sign ? `${game.street}, ${place.name}` : place.name)
  text('eaten', `${game.eaten}/${game.total}`)
  text('length', metres(game.target))
  text('food-icon', emoji)
  text('food-street', game.food.street || 'Side street')
  text('food-dist', `${Math.round(dist(game.head, game.food.at) / 10) * 10} m`)
  for (const [id, dir] of [['b-left', -1], ['b-right', 1]] as const) {
    const n = Math.max(0, game.turn * dir)
    const badge = $(id).lastElementChild!
    const label = n ? String(n) : ''
    if (badge.textContent !== label) badge.textContent = label
  }
  if (now - lastMini > 90 && camera.view !== 'whole') {
    lastMini = now
    minimap.draw(game, theme)
  }
}

addEventListener('resize', () => {
  overlay.resize()
  if (graph) minimap.prepare(graph, theme)
})
addEventListener('hashchange', () => {
  const id = location.hash.slice(1)
  if (id && id !== place.id) {
    if (state !== 'menu' && graph) toMenu()
    void openId(id)
  }
})

if (store.get('sound') === 'off') toggleSound(false)
applyTheme()
markCity()
requestAnimationFrame(frame)
void openId(location.hash.slice(1) || store.get('last') || 'london')

if (import.meta.env.DEV || new URLSearchParams(location.search).has('debug'))
  Object.assign(window, { snake: { get game() { return game }, get graph() { return graph }, get state() { return state }, map, camera } })
