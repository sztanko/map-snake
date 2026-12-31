import {
  centroid, clipLine, clipRing, evenOddPolygons, inside, joinLines, pointInRing, Projection, seaPolygons, signedArea, simplifyRing,
  type Pt, type Rect,
} from './geo.ts'
import { DATA_VERSION, encode, type AreaKind, type CityData, type Poi, type Road } from './citydata.ts'

export type Tags = Record<string, string>
export interface LL { lat: number; lon: number }
export interface Element {
  type: 'node' | 'way' | 'relation'
  id: number
  lat?: number
  lon?: number
  tags?: Tags
  geometry?: (LL | null)[]
  members?: { type: string; role: string; geometry?: (LL | null)[] }[]
  /** Only the parts of a multipolygon's outline that touch the map, plus whether it covers the north-west corner. */
  pieces?: { lines: LL[][]; corner: boolean }
}
export interface OverpassJson {
  osm3s?: { timestamp_osm_base?: string }
  remark?: string
  elements: Element[]
}

export function squareRect(size: number): Rect {
  const h = size / 2
  return { minX: -h, minY: -h, maxX: h, maxY: h }
}

/** Tag filters for everything drawn as a coloured surface. */
export const AREA_TAGS: [string, string][] = [
  ['natural', 'water|wood|scrub|beach|sand|grassland|heath|wetland|shingle'],
  ['waterway', 'riverbank|dock'],
  ['landuse', 'grass|forest|meadow|recreation_ground|village_green|flowerbed|cemetery|commercial|retail|industrial|railway|basin|reservoir'],
  ['leisure', 'park|garden|pitch|playground|golf_course|nature_reserve|common|stadium|marina'],
  ['amenity', 'parking|school|university|college|hospital|place_of_worship|theatre|cinema|library|townhall|marketplace|embassy|arts_centre|courthouse'],
  ['tourism', 'museum|gallery|attraction|zoo|aquarium|hotel|viewpoint'],
  ['historic', 'castle|monument|palace|fort|ruins|archaeological_site'],
  ['place', 'square'],
  ['man_made', 'pier'],
]

/** Everything at full detail. Large; only `npm run bake` uses it. The browser sends `cityQuery` instead. */
export function overpassQuery(lat: number, lon: number, size: number): string {
  const p = new Projection(lat, lon)
  const h = size / 2 + 5
  const [w, s] = p.toLngLat(-h, -h)
  const [e, n] = p.toLngLat(h, h)
  return `[out:json][timeout:90][bbox:${[s, w, n, e].map((v) => v.toFixed(6)).join()}];
(
way[highway];
way[building];relation[building][type=multipolygon];
${AREA_TAGS.map(([k, v]) => `way[${k}~"^(${v})$"];relation[${k}~"^(${v})$"][type=multipolygon];`).join('\n')}
way[natural=coastline];
way[waterway~"^(river|stream|canal)$"];
way[railway~"^(rail|light_rail|tram|subway|narrow_gauge|monorail)$"];
node[natural=tree];
node[railway~"^(station|halt|tram_stop)$"][name];
node[amenity=ferry_terminal][name];
node[place~"^(neighbourhood|quarter|suburb|square|island|locality)$"][name];
node[tourism~"^(museum|gallery|attraction|viewpoint|hotel|zoo|aquarium)$"][name];
node[historic~"^(monument|memorial|castle|ruins)$"][name];
node[amenity~"^(theatre|cinema|library|townhall|university|hospital|place_of_worship|embassy|arts_centre|marketplace|pub|bar|cafe|restaurant|fast_food|ice_cream)$"][name];
);
out geom qt;`
}

/** Default carriageway widths in metres, used when neither `width` nor `lanes` is mapped. */
const WIDTH: Record<string, number> = {
  motorway: 14, trunk: 13, primary: 12, secondary: 11, tertiary: 9.5, unclassified: 7.5,
  residential: 7, living_street: 6, road: 7, service: 4, pedestrian: 6, busway: 6.5,
  footway: 2.2, path: 1.8, steps: 2.4, cycleway: 2.2, track: 3, bridleway: 2,
}

const num = (s: string | undefined) => {
  const v = parseFloat((s ?? '').replace(',', '.'))
  if (!Number.isFinite(v)) return NaN
  return /ft|'/.test(s!) ? v * 0.3048 : v
}

export function roadWidth(t: Tags, kind: string, link: boolean, oneway: boolean): number {
  const base = WIDTH[kind]
  const foot = base < 3
  const w = num(t.width ?? t['width:carriageway'] ?? t.est_width)
  if (w >= 1 && w <= 45) return Math.max(w, foot ? 1.2 : 3)
  const lanes = num(t.lanes)
  if (!foot && lanes >= 1 && lanes <= 12) {
    // Kerbside parking and margins make urban single-lane streets wider than the lane itself.
    const margin = kind === 'motorway' || kind === 'trunk' ? 1.5 : lanes === 1 ? 2 : 1
    return Math.min(lanes * 3.1 + margin, 40)
  }
  if (link) return 5
  if (oneway && !foot && kind !== 'service') return Math.max(5, base * 0.72)
  return base
}

/** 1 forward only, -1 against the way direction, 0 both ways. */
export function onewayOf(t: Tags): -1 | 0 | 1 {
  const o = t.oneway
  if (o === 'yes' || o === 'true' || o === '1') return 1
  if (o === '-1' || o === 'reverse') return -1
  if (o === 'no' || o === 'false' || o === '0') return 0
  if (t.junction === 'roundabout' || t.junction === 'circular') return 1
  if (t.highway === 'motorway' || t.highway === 'motorway_link') return 1
  return 0
}

function areaKind(t: Tags): AreaKind | null {
  const { natural, landuse, leisure, amenity } = t
  if (natural === 'water' || t.waterway || landuse === 'basin' || landuse === 'reservoir') return 'water'
  if (t.man_made === 'pier') return 'pier'
  if (natural === 'wood' || natural === 'scrub' || landuse === 'forest') return 'wood'
  if (natural === 'beach' || natural === 'sand' || natural === 'shingle') return 'sand'
  if (leisure === 'pitch' || leisure === 'playground') return 'pitch'
  if (leisure && leisure !== 'stadium' && leisure !== 'marina') return 'park'
  if (landuse === 'recreation_ground' || landuse === 'village_green') return 'park'
  if (landuse === 'cemetery') return 'cemetery'
  if (natural || landuse === 'grass' || landuse === 'meadow' || landuse === 'flowerbed') return 'grass'
  if (landuse === 'railway') return 'railway'
  if (landuse === 'industrial') return 'industrial'
  if (landuse) return 'commercial'
  if (t.building) return null
  if (amenity === 'parking') return t.parking === 'underground' || t.parking === 'multi-storey' ? null : 'parking'
  if (amenity === 'school' || amenity === 'university' || amenity === 'college' || amenity === 'hospital') return 'campus'
  if (t.place === 'square' || amenity === 'marketplace') return 'plaza'
  return null
}

const FAITH: Record<string, string> = {
  christian: 'religious-christian', muslim: 'religious-muslim', jewish: 'religious-jewish',
  buddhist: 'religious-buddhist', shinto: 'religious-shinto',
}

/** [icon, colour group, rank] */
function poiKind(t: Tags, area: number): [string, Poi['c'], number] | null {
  if (t.railway === 'station' || t.railway === 'halt')
    return [t.station === 'subway' || t.subway === 'yes' ? 'rail-metro' : 'rail', 'transit', 0]
  if (t.railway === 'tram_stop') return ['rail-light', 'transit', 3]
  if (t.amenity === 'ferry_terminal') return ['ferry', 'transit', 1]
  const wiki = !!(t.wikidata || t.wikipedia)
  const bump = wiki ? 0 : 1
  switch (t.tourism) {
    case 'museum': return ['museum', 'culture', 1 + bump]
    case 'gallery': return ['art-gallery', 'culture', 2 + bump]
    case 'zoo': return ['zoo', 'culture', 1]
    case 'aquarium': return ['aquarium', 'culture', 1]
    case 'viewpoint': return ['viewpoint', 'culture', 2 + bump]
  }
  if (t.historic === 'castle' || t.historic === 'palace' || t.historic === 'fort') return ['castle', 'culture', 1 + bump]
  if (t.historic === 'monument') return ['monument', 'culture', 1 + bump]
  if (t.historic === 'ruins' || t.historic === 'archaeological_site') return ['historic', 'culture', 1 + bump]
  if (t.tourism === 'attraction') return ['attraction', 'culture', 1 + bump]
  switch (t.amenity) {
    case 'theatre': return ['theatre', 'culture', 2]
    case 'cinema': return ['cinema', 'culture', 3]
    case 'arts_centre': return ['theatre', 'culture', 3]
    case 'library': return ['library', 'civic', 2 + bump]
    case 'townhall': return ['town-hall', 'civic', 1 + bump]
    case 'courthouse': return ['town-hall', 'civic', 2 + bump]
    case 'university': case 'college': return ['college', 'civic', 2 + bump]
    case 'school': return ['school', 'civic', 4]
    case 'hospital': return ['hospital', 'civic', 2]
    case 'embassy': return ['embassy', 'civic', 4]
    case 'marketplace': return ['shop', 'food', 2]
    case 'place_of_worship': return [FAITH[t.religion] ?? 'place-of-worship', 'faith', wiki ? 2 : 4]
    case 'pub': case 'bar': return ['beer', 'food', 5]
    case 'cafe': return ['cafe', 'food', 5]
    case 'restaurant': return ['restaurant', 'food', 5]
    case 'fast_food': return ['fast-food', 'food', 5]
    case 'ice_cream': return ['ice-cream', 'food', 5]
  }
  if (t.historic === 'memorial') return ['monument', 'culture', 3 + bump]
  if (t.tourism === 'hotel') return ['lodging', 'stay', 4 + bump]
  if (t.place === 'square') return ['', 'place', 1]
  if (t.place) return ['', 'place', t.place === 'neighbourhood' || t.place === 'locality' ? 1 : 0]
  if (area > 1500 && areaKind(t) === 'park') return ['', 'green', area > 20000 ? 0 : 2]
  if (area > 3000 && areaKind(t) === 'water') return ['', 'water', 0]
  if (area > 3000 && areaKind(t) === 'cemetery') return ['', 'green', 2]
  return null
}

function names(t: Tags): { n?: string; e?: string } {
  const n = t.name
  if (!n) return {}
  const e = t['name:en'] ?? t['name:latin'] ?? t.int_name ?? t['name:ja_rm'] ?? t['name:ja-Latn']
  return e && !n.includes(e) && /[^\u0000-\u024f\u1e00-\u1eff\u2000-\u206f]/.test(n) ? { n, e } : { n }
}

export function buildCity(json: OverpassJson, lat: number, lon: number, size: number): CityData {
  const proj = new Projection(lat, lon)
  const rect = squareRect(size)
  const xy = (g: (LL | null)[] | undefined): Pt[] =>
    (g ?? []).filter((p): p is LL => !!p).map((p) => proj.toXY(p.lat, p.lon))

  const city: CityData = {
    v: DATA_VERSION, lat, lon, size,
    osm: json.osm3s?.timestamp_osm_base?.slice(0, 10) ?? '',
    roads: [], areas: [], buildings: [], rails: [], streams: [], trees: [], pois: [],
  }
  const coast: Pt[][] = []
  const trees: Pt[] = []
  const areas: { k: AreaKind; g: Pt[][]; size: number }[] = []

  const polygons = (el: Element): Pt[][][] => {
    if (el.pieces) return evenOddPolygons(el.pieces.lines.map(xy), rect, el.pieces.corner)
    if (el.type === 'way') {
      const ring = xy(el.geometry)
      if (ring.length < 4) return []
      const a = ring[0]
      const b = ring[ring.length - 1]
      if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.05) return []
      return [[ring.slice(0, -1)]]
    }
    const pick = (inner: boolean) =>
      joinLines(
        (el.members ?? [])
          .filter((m) => m.type === 'way' && (m.role === 'inner') === inner)
          .map((m) => xy(m.geometry)),
      )
        .filter((r) => r.length > 3 && Math.hypot(r[0][0] - r[r.length - 1][0], r[0][1] - r[r.length - 1][1]) < 0.05)
        .map((r) => r.slice(0, -1))
    const inners = pick(true)
    return pick(false).map((o) => [o, ...inners.filter((i) => pointInRing(i[0], o))])
  }
  const clipPoly = (poly: Pt[][]) => {
    const rings = poly.map((r) => (r.every((p) => inside(p, rect)) ? r : clipRing(r, rect)))
    return rings[0].length < 3 ? null : rings.filter((r) => r.length >= 3).map((r) => simplifyRing(r, 0.25))
  }

  for (const el of json.elements) {
    const t = el.tags ?? {}
    if (el.type === 'node') {
      const p = proj.toXY(el.lat!, el.lon!)
      if (!inside(p, rect)) continue
      if (t.natural === 'tree') trees.push(p)
      const k = t.name && poiKind(t, 0)
      if (k) city.pois.push({ x: Math.round(p[0] * 10), y: Math.round(p[1] * 10), i: k[0], c: k[1], r: k[2], ...(names(t) as { n: string }) })
      continue
    }
    if (el.type === 'way' && t.highway) {
      addRoad(el, t)
      if (t.area !== 'yes') continue
    }
    if (el.type === 'way' && t.railway && !t.building && !t.landuse) {
      const tunnel = t.tunnel === 'yes' || +(t.layer ?? 0) < 0 || (t.railway === 'subway' && t.bridge !== 'yes' && t.tunnel !== 'no')
      for (const p of clipLine(xy(el.geometry), rect))
        city.rails.push({ p: encode(p), k: t.railway, ...(tunnel && { tunnel: 1 as const }) })
      continue
    }
    if (t.natural === 'coastline') {
      coast.push(xy(el.geometry))
      continue
    }
    if (el.type === 'way' && /^(river|stream|canal)$/.test(t.waterway ?? '')) {
      if (t.tunnel && t.tunnel !== 'no') continue
      const w = num(t.width) || (t.waterway === 'stream' ? 2 : t.waterway === 'canal' ? 8 : 10)
      for (const p of clipLine(xy(el.geometry), rect)) city.streams.push({ p: encode(p), w, ...(t.name && { n: t.name }) })
      continue
    }

    const polys = polygons(el)
    let biggest: Pt[] | null = null
    let bigArea = 0
    for (const poly of polys) {
      const g = clipPoly(poly)
      if (!g) continue
      const a = Math.abs(signedArea(g[0]))
      if (a > bigArea) {
        bigArea = a
        biggest = g[0]
      }
      if (t.building && t.building !== 'no') {
        if (t.location === 'underground' || a < 6) continue
        const levels = num(t['building:levels'])
        const guess = a < 40 ? 4 : a < 90 ? 8 : 12
        const h = num(t.height) || (levels ? levels * 3.3 + 1 : guess)
        city.buildings.push({ g: g.map(encode), h: Math.round(Math.min(Math.max(h, 2.5), 400)) })
      }
      const k = t.location === 'underground' ? null : t.highway === 'pedestrian' || t.highway === 'footway' ? 'plaza' : t.highway ? null : areaKind(t)
      if (k && a > 4) areas.push({ k, g, size: a })
    }
    if (t.name && biggest) {
      const k = poiKind(t, bigArea)
      let c = centroid(biggest)
      if (!inside(c, rect)) c = biggest[0]
      if (k) city.pois.push({ x: Math.round(c[0] * 10), y: Math.round(c[1] * 10), i: k[0], c: k[1], r: k[2], ...(names(t) as { n: string }) })
    }
  }

  function addRoad(el: Element, t: Tags) {
    const link = t.highway.endsWith('_link')
    const k = t.highway.replace(/_link$/, '')
    if (!(k in WIDTH) || t.indoor === 'yes' || t.area === 'yes') return
    // Private drives and similar would only be dead ends that look playable.
    const closed = t.access === 'private' || (t.access === 'no' && !Object.keys(t).some((a) => /^(bus|psv|taxi|bicycle|foot|motor_vehicle|vehicle)$/.test(a) && t[a] !== 'no'))
    if (closed) return
    if (k === 'footway' && +(t.layer ?? 0) < 0) return
    const dir = onewayOf(t)
    let pts = xy(el.geometry)
    if (dir < 0) pts = pts.reverse()
    const tunnel = !!t.tunnel && t.tunnel !== 'no'
    const bridge = !!t.bridge && t.bridge !== 'no'
    const w = Math.round(roadWidth(t, k, link, dir !== 0) * 10) / 10
    for (const p of clipLine(pts, rect)) {
      const enc = encode(p)
      if (enc.length < 4) continue
      const r: Road = { p: enc, k, w, ...names(t) }
      if (dir) r.o = 1
      if (t.junction === 'roundabout' || t.junction === 'circular') r.r = 1
      if (link) r.link = 1
      if (tunnel) r.tunnel = 1
      if (bridge) r.bridge = 1
      if (+t.layer) r.layer = +t.layer
      city.roads.push(r)
    }
  }

  for (const g of seaPolygons(coast, rect)) areas.push({ k: 'water', g, size: Infinity })
  // Big areas first, so that a pond in a park or a pitch in a meadow stays visible.
  areas.sort((a, b) => b.size - a.size)
  city.areas = areas.map(({ k, g }) => ({ k, g: g.map(encode) }))
  city.trees = encode(trees)
  city.pois = dedupePois(city.pois)
  return city
}

/** The same place is often mapped as both a node and a building outline; keep the better one. */
function dedupePois(pois: Poi[]): Poi[] {
  const kept: Poi[] = []
  const byName = new Map<string, Poi[]>()
  for (const p of pois.sort((a, b) => a.r - b.r)) {
    const same = byName.get(p.n) ?? []
    if (same.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 2500)) continue
    same.push(p)
    byName.set(p.n, same)
    kept.push(p)
  }
  return kept
}
