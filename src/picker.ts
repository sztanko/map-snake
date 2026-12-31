import { AttributionControl, Map as MapLibre, type StyleSpecification } from 'maplibre-gl'
import { pxPerMetre } from './mapstyle.ts'

export interface Picked {
  lat: number
  lon: number
  size: number
}

/** The style with detail capped: street-level tiles of a big city are close to 1 MB each. */
async function pickStyle(): Promise<StyleSpecification> {
  const get = async (url: string) => {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return res.json()
  }
  const [style, tiles] = await Promise.all([
    get('https://tiles.openfreemap.org/styles/bright') as Promise<StyleSpecification>,
    get('https://tiles.openfreemap.org/planet') as Promise<{ tiles: string[]; attribution?: string }>,
  ])
  style.sources = { openmaptiles: { type: 'vector', tiles: tiles.tiles, maxzoom: 12, attribution: tiles.attribution } }
  style.layers = style.layers.filter((l) => !('source' in l) || l.source === 'openmaptiles')
  return style
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
let map: MapLibre | null = null

/** Full-screen world map with a fixed square. Resolves to null when dismissed. */
export function pickPlace(start: { lat: number; lon: number }, zoom: number, say: (m: string) => void): Promise<Picked | null> {
  const dialog = $<HTMLDialogElement>('picker')
  const frame = $('pick-frame')
  const size = () => Number(document.querySelector<HTMLInputElement>('input[name=size]:checked')!.value)
  dialog.showModal()
  const fresh = !map
  map ??= new MapLibre({
    container: 'pick-map',
    center: [start.lon, start.lat],
    zoom,
    minZoom: 2,
    maxZoom: 17,
    pitchWithRotate: false,
    dragRotate: false,
    attributionControl: false,
  })
  const m = map
  if (fresh) {
    m.addControl(new AttributionControl({ compact: false }), 'top-right')
    pickStyle().then((s) => m.setStyle(s), () => {
      map = null
      say('The map for picking a place could not be loaded. Search for a place instead.')
    })
  }
  m.touchZoomRotate.disableRotation()
  m.resize()

  const layout = () => {
    const h = $('pick-map').clientHeight - document.querySelector('.pick-bar')!.clientHeight - 26
    m.setPadding({ bottom: $('pick-map').clientHeight - h, top: 0, left: 0, right: 0 })
    const px = size() * pxPerMetre(m.getCenter().lat) * 2 ** m.getZoom()
    const s = Math.max(px, 10)
    frame.style.width = frame.style.height = `${s}px`
    frame.style.left = `calc(50% - ${s / 2}px)`
    frame.style.top = `${h / 2 - s / 2}px`
    const small = m.getZoom() < 9.5
    $<HTMLButtonElement>('b-use').textContent = small ? 'Zoom in' : 'Use this area'
  }
  const fitZoom = () => {
    const room = Math.min($('pick-map').clientWidth, $('pick-map').clientHeight - document.querySelector('.pick-bar')!.clientHeight - 26) * 0.8
    return Math.log2(room / (size() * pxPerMetre(m.getCenter().lat)))
  }
  m.jumpTo({ center: [start.lon, start.lat], zoom: zoom > 11 ? fitZoom() : zoom })
  layout()
  m.on('move', layout)
  m.on('resize', layout)

  return new Promise((resolve) => {
    const bag = new AbortController()
    const { signal } = bag
    const done = (v: Picked | null) => {
      bag.abort()
      m.off('move', layout)
      m.off('resize', layout)
      dialog.close()
      resolve(v)
    }
    $('b-use').addEventListener('click', () => {
      if (m.getZoom() < 9.5) {
        m.flyTo({ zoom: Math.max(m.getZoom() + 3, 10) })
        return
      }
      const c = m.getCenter()
      done({ lat: +c.lat.toFixed(5), lon: +c.lng.toFixed(5), size: size() })
    }, { signal })
    $('b-close').addEventListener('click', () => done(null), { signal })
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); done(null) }, { signal })
    document.querySelectorAll('input[name=size]').forEach((i) => i.addEventListener('change', () => {
      layout()
      if (m.getZoom() > 11) m.easeTo({ zoom: fitZoom() })
    }, { signal }))
    $('b-here').addEventListener('click', () => {
      navigator.geolocation?.getCurrentPosition(
        (p) => m.jumpTo({ center: [p.coords.longitude, p.coords.latitude], zoom: fitZoom() }),
        () => say('Your location is not available. Allow it in the browser, or move the map by hand.'),
        { timeout: 12000 },
      )
    }, { signal })
  })
}
