import { encode, type CityData, type Road } from '../src/citydata.ts'
import type { Pt } from '../src/geo.ts'

export const road = (pts: Pt[], extra: Partial<Road> = {}): Road => ({ p: encode(pts), k: 'residential', w: 7, ...extra })

export function town(roads: Road[], size = 1000): CityData {
  return { v: 1, lat: 51.5, lon: 0, size, osm: '', roads, areas: [], buildings: [], rails: [], streams: [], trees: [], pois: [] }
}

export function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
