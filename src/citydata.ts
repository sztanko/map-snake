import type { Pt } from './geo.ts'

/**
 * A clipped, compact city square. All coordinates are integers in decimetres from the centre;
 * `Flat` is delta-encoded: [x0, y0, dx1, dy1, ...].
 */
export type Flat = number[]

export type AreaKind =
  | 'water' | 'park' | 'grass' | 'wood' | 'sand' | 'pitch' | 'cemetery' | 'campus'
  | 'commercial' | 'industrial' | 'railway' | 'plaza' | 'pier' | 'parking'

export interface Road {
  p: Flat
  /** Highway class without `_link`. */
  k: string
  /** Carriageway width in metres. */
  w: number
  /** Name, and the English name when it differs. */
  n?: string
  e?: string
  /** 1 when one-way; geometry always runs in the direction of travel. */
  o?: 1
  /** Roundabout. */
  r?: 1
  link?: 1
  tunnel?: 1
  bridge?: 1
  layer?: number
}

export interface Area {
  k: AreaKind
  /** Polygon rings: outer first, then holes. */
  g: Flat[]
  n?: string
}

export interface Building {
  g: Flat[]
  /** Height in metres. */
  h: number
}

export interface Poi {
  x: number
  y: number
  /** Maki icon name, or '' for a plain text label. */
  i: string
  c: 'transit' | 'culture' | 'civic' | 'food' | 'stay' | 'faith' | 'place' | 'green' | 'water'
  n: string
  e?: string
  /** 0 is most important. */
  r: number
}

export interface CityData {
  v: number
  lat: number
  lon: number
  /** Side of the square in metres. */
  size: number
  /** OSM database timestamp. */
  osm: string
  roads: Road[]
  areas: Area[]
  buildings: Building[]
  rails: { p: Flat; k: string; tunnel?: 1 }[]
  streams: { p: Flat; w: number; n?: string }[]
  trees: Flat
  pois: Poi[]
}

export const DATA_VERSION = 1

export function encode(pts: Pt[]): Flat {
  const out: Flat = []
  let px = 0
  let py = 0
  for (const [fx, fy] of pts) {
    const x = Math.round(fx * 10)
    const y = Math.round(fy * 10)
    if (out.length && x === px && y === py) continue
    out.push(x - px, y - py)
    px = x
    py = y
  }
  return out
}

export function decode(f: Flat): Pt[] {
  const out: Pt[] = []
  let x = 0
  let y = 0
  for (let i = 0; i < f.length; i += 2) {
    x += f[i]
    y += f[i + 1]
    out.push([x / 10, y / 10])
  }
  return out
}
