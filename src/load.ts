import { DATA_VERSION, type CityData } from './citydata.ts'
import type { Preset } from './cities.ts'
import { buildCity, overpassQuery, type OverpassJson } from './osm.ts'

/** Public Overpass servers that allow browser requests, in order of preference. */
const SERVERS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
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

  const query = overpassQuery(p.lat, p.lon, p.size)
  let problem = ''
  for (const [i, server] of SERVERS.entries()) {
    progress(i ? 'That server is busy, trying another…' : 'Asking OpenStreetMap for the streets…')
    try {
      const timeout = AbortSignal.timeout(i ? 45000 : 60000)
      const res = await fetch(server, { method: 'POST', body: new URLSearchParams({ data: query }), signal: AbortSignal.any([signal, timeout]) })
      if (!res.ok) {
        problem = `HTTP ${res.status}`
        continue
      }
      const json = await readJson(res, progress)
      if (json.remark && !json.elements.length) {
        problem = json.remark
        continue
      }
      progress('Drawing the map…')
      await new Promise((r) => setTimeout(r, 30))
      const city = buildCity(json, p.lat, p.lon, p.size)
      if (cache) {
        const keys = await cache.keys()
        for (const old of keys.slice(0, Math.max(0, keys.length - KEEP + 1))) await cache.delete(old)
        await cache.put(key, new Response(JSON.stringify(city))).catch(() => {})
      }
      return city
    } catch (e) {
      if (signal.aborted) throw e
      problem = String(e)
    }
  }
  console.warn('Overpass failed:', problem)
  throw new Error('The OpenStreetMap servers are busy right now. Try again in a minute, pick a smaller area, or play one of the ready-made cities.')
}

async function readJson(res: Response, progress: Progress): Promise<OverpassJson> {
  if (!res.body) return res.json()
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  const parts: string[] = []
  let n = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    parts.push(value)
    n += value.length
    progress(`Downloading streets and buildings… ${(n / 1e6).toFixed(1)} MB`)
  }
  return JSON.parse(parts.join(''))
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
