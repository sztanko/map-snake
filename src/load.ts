import { DATA_VERSION, type CityData } from './citydata.ts'
import type { Preset } from './cities.ts'
import { buildCity, type OverpassJson } from './osm.ts'
import { chooseDetail, cityQuery, expand, MAP_BUDGET, PACKED, PLAIN, planQuery, readPlan, type Cost, type Detail, type Plan } from './request.ts'

/**
 * Public Overpass servers that allow browser requests, in order of preference. overpass-api.de is
 * two machines of which only this first one compresses its answers; the browser cannot see which one
 * replied, so everything else is planned as if uncompressed.
 */
const SERVERS: { url: string; cost: Cost; wait?: number }[] = [
  { url: 'https://lambert.openstreetmap.de/api/interpreter', cost: PACKED },
  { url: 'https://lambert.openstreetmap.de/api/interpreter', cost: PACKED, wait: 8000 },
  { url: 'https://overpass-api.de/api/interpreter', cost: PLAIN },
  { url: 'https://overpass.private.coffee/api/interpreter', cost: PLAIN },
]
const CACHE = `map-snake-v${DATA_VERSION}`
const KEEP = 12

export interface Place {
  lat: number
  lon: number
  size: number
  name: string
}

export type Progress = (message: string) => void

export async function loadPreset(p: Preset, signal: AbortSignal): Promise<CityData> {
  const res = await fetch(`cities/${p.id}.json`, { signal })
  if (!res.ok) throw new Error(`${p.name} could not be loaded (${res.status}). Check your connection and try again.`)
  return res.json()
}

export async function loadPlace(p: Place, progress: Progress, signal: AbortSignal): Promise<CityData> {
  const key = `${location.origin}/__city/${p.lat.toFixed(5)},${p.lon.toFixed(5)},${p.size}`
  const cache = await globalThis.caches?.open(CACHE).catch(() => null)
  const hit = await cache?.match(key)
  if (hit) return hit.json()

  const ask = async (url: string, query: string, limit: number, seconds: number) => {
    const res = await fetch(url, {
      method: 'POST',
      body: new URLSearchParams({ data: query }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(seconds * 1000)]),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const json = await readJson(res, limit)
    if (json.remark) throw new Error(json.remark)
    return json
  }

  const plans = new Map<number, Plan>()
  let tooMuch = false
  for (const [i, { url, cost, wait }] of SERVERS.entries()) {
    progress(i ? 'That server is busy, trying another…' : 'Asking OpenStreetMap for the streets…')
    if (wait) await new Promise((r) => setTimeout(r, wait))
    if (signal.aborted) throw signal.reason
    try {
      // Without compression only a small square fits, so close in on the middle.
      const sizes = cost === PACKED ? [p.size] : [p.size, ...[1200, 900].filter((s) => s < p.size)]
      let size = p.size
      let detail: Detail | null = null
      for (size of sizes) {
        if (!plans.has(size)) plans.set(size, readPlan(await ask(url, planQuery(p.lat, p.lon, size), 100_000, 30)))
        detail = chooseDetail(plans.get(size)!, size, cost)
        // A bare street grid is not worth it while a smaller square can still have buildings.
        if (detail && (Number.isFinite(detail.building) || size === sizes[sizes.length - 1])) break
      }
      if (!detail) {
        tooMuch ||= cost === PACKED
        continue
      }
      progress('Downloading streets and buildings…')
      const json = await ask(url, cityQuery(p.lat, p.lon, size, detail), cost === PACKED ? MAP_BUDGET * 9 : MAP_BUDGET * 1.1, 60)
      progress('Drawing the map…')
      await new Promise((r) => setTimeout(r, 30))
      const city = buildCity(expand(json), p.lat, p.lon, size)
      if (cache && size === p.size) {
        const keys = await cache.keys()
        for (const old of keys.slice(0, Math.max(0, keys.length - KEEP + 1))) await cache.delete(old)
        await cache.put(key, new Response(JSON.stringify(city))).catch(() => {})
      }
      return city
    } catch (e) {
      if (signal.aborted) throw e
      console.warn('Overpass:', url, e)
    }
  }
  if (tooMuch) throw new Error('There is too much on the map here for a small download. Pick a smaller area.')
  throw new Error('The OpenStreetMap servers are busy right now. Try again in a minute, pick a smaller area, or play one of the ready-made cities.')
}

/** Reads an answer, giving up once it is far larger than planned. `limit` counts uncompressed bytes. */
async function readJson(res: Response, limit: number): Promise<OverpassJson> {
  if (!res.body) return res.json()
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let text = ''
  let n = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    n += value.length
    if (n > limit) {
      void reader.cancel()
      throw new Error('The answer is larger than planned')
    }
    text += decoder.decode(value, { stream: true })
  }
  return JSON.parse(text)
}

export interface Hit {
  name: string
  detail: string
  lat: number
  lon: number
}

/** Place search by Photon (Komoot), which is built for search-as-you-type. */
export async function searchPlaces(q: string, signal: AbortSignal): Promise<Hit[]> {
  const res = await fetch(`https://photon.komoot.io/api/?limit=8&q=${encodeURIComponent(q)}`, { signal })
  if (!res.ok) throw new Error('Search is not available right now.')
  const json: { features: { properties: Record<string, string>; geometry: { coordinates: [number, number] } }[] } = await res.json()
  return json.features
    .filter((f) => f.properties.name || f.properties.street)
    .map(({ properties: p, geometry }) => ({
      name: p.name ?? p.street,
      detail: [...new Set([p.city, p.state, p.country])].filter((v) => v && v !== p.name).join(', '),
      lat: geometry.coordinates[1],
      lon: geometry.coordinates[0],
    }))
    .filter((h, i, all) => all.findIndex((o) => o.name === h.name && o.detail === h.detail) === i)
}
