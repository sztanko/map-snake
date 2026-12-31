/**
 * Keeps downloads small. A tiny first request measures the area; then the richest level of detail
 * that fits the budget is asked for, without the node ids and unused tags that make up most of a
 * normal Overpass answer.
 */
import { AREA_TAGS, type Element, type LL, type OverpassJson, type Tags } from './osm.ts'
import { Projection } from './geo.ts'

/** Bytes over the network for one map. The game itself is about 0.52 MB, so a first visit stays below 1 MB. */
export const MAP_BUDGET = 440_000

export interface Detail {
  /** Smallest outline length in metres that is still drawn. */
  building: number
  area: number
  foot: boolean
  trees: boolean
  /** 2 all named places, 1 without food and hotels, 0 stations and districts only. */
  places: 0 | 1 | 2
}

const NONE = Infinity
/** From richest to plainest: small things nobody misses go first, ordinary buildings last. */
export const LEVELS: Detail[] = [
  { building: 0, area: 0, foot: true, trees: true, places: 2 },
  { building: 30, area: 40, foot: true, trees: true, places: 2 },
  { building: 30, area: 80, foot: true, trees: true, places: 1 },
  { building: 40, area: 80, foot: true, trees: true, places: 1 },
  ...[30, 40, 50, 60].map((building) => ({ building, area: 80, foot: false, trees: true, places: 1 as const })),
  ...[60, 75, 90].map((building) => ({ building, area: 120, foot: false, trees: false, places: 1 as const })),
  ...[110, 140, 180, 220].map((building) => ({ building, area: 200, foot: false, trees: false, places: 1 as const })),
  { building: 220, area: 400, foot: false, trees: false, places: 0 },
  { building: NONE, area: 400, foot: false, trees: false, places: 0 },
]
const steps = (k: 'building' | 'area') => [...new Set(LEVELS.map((l) => l[k]))].filter(Number.isFinite)

/** [points, objects] for each group; `drive` is the length of ordinary streets in metres. */
export interface Plan {
  groups: Record<string, [number, number]>
  drive: number
}

function box(lat: number, lon: number, size: number): string {
  const p = new Projection(lat, lon)
  const h = size / 2 + 5
  const [w, s] = p.toLngLat(-h, -h)
  const [e, n] = p.toLngLat(h, h)
  return `(${[s, w, n, e].map((v) => v.toFixed(6)).join()})`
}
const FOOT = '^(footway|path|steps|cycleway|bridleway)$'
const areaFilters = AREA_TAGS.map(([k, v]) => `[${k}~"^(${v})$"]`)
const ROADS = `[highway][highway!~"${FOOT}"][highway!~"^(corridor|proposed|construction|platform|elevator)$"][access!=private][indoor!=yes]`
/** Closed roads, except those open to somebody, such as buses. */
const SHUT = `[access=no]${['bus', 'psv', 'taxi', 'bicycle', 'foot', 'motor_vehicle', 'vehicle'].map((k) => `[${k}!~"."]`).join('')}`
const FEET = `[highway~"${FOOT}"][access!=private][indoor!=yes]`
const LINES = [
  '[natural=coastline]', '[waterway~"^(river|stream|canal)$"][tunnel!~"."]',
  '[railway~"^(rail|light_rail|tram|subway|narrow_gauge|monorail)$"]',
]
const PLACES = [
  ['[railway~"^(station|halt|tram_stop)$"]', '[amenity=ferry_terminal]', '[place~"^(neighbourhood|quarter|suburb|square|island|locality)$"]'],
  ['[tourism~"^(museum|gallery|attraction|viewpoint|zoo|aquarium)$"]', '[historic~"^(monument|memorial|castle|ruins)$"]',
    '[amenity~"^(theatre|cinema|library|townhall|university|hospital|place_of_worship|embassy|arts_centre|marketplace)$"]'],
  ['[tourism=hotel]', '[amenity~"^(pub|bar|cafe|restaurant|fast_food|ice_cream)$"]'],
]

/** Names the sets `.road .foot .line .areaway .arearel .bway .brel .here` for both requests. */
function sets(lat: number, lon: number, size: number): string {
  const b = box(lat, lon, size)
  const [x, y] = new Projection(lat, lon).toLngLat(-size / 2, size / 2)
  const all = (kind: string, where: string) => areaFilters.map((f) => `${kind}${where}${f}`)
  return `(way${b}${ROADS}; - way${b}[highway]${SHUT};)->.road;
way${b}${FEET}->.foot;
(${LINES.map((f) => `way${b}${f};`).join('')})->.line;
is_in(${y.toFixed(6)},${x.toFixed(6)})->.corner;
(${all('relation(pivot.corner)', '[type=multipolygon][!building]').join(';')};)->.here;
(${all('way(pivot.corner)', '[!building]').join(';')};${all('way', `${b}[!building]`).join(';')};)->.areaway;
(.here;${all('relation', `${b}[type=multipolygon][!building]`).join(';')};)->.arearel;
way${b}[building][building!=no][location!=underground]->.bway;
relation${b}[building][type=multipolygon]->.brel;
`
}

export function planQuery(lat: number, lon: number, size: number): string {
  const b = box(lat, lon, size)
  const sums = (set: string, k: 'building' | 'area') =>
    `make stat g="${set}",${steps(k).map((m) => `v${m}=${set}.sum(length()>=${m}?count_members():0),n${m}=${set}.sum(length()>=${m}?1:0)`).join()};out;`
  const rels = (set: string, k: 'building' | 'area') =>
    steps(k).map((m) => `relation.${set}(if:length()>=${m})->.s;way(r.s)${b}->.w;make stat g="${set}",v${m}=w.sum(count_members()),n${m}=w.count(ways);out;`).join('\n')
  return `[out:json][timeout:30];
${sets(lat, lon, size)}
make stat g="road",v0=road.sum(count_members()),n0=road.count(ways);out;
make stat g="foot",v0=foot.sum(count_members()),n0=foot.count(ways);out;
make stat g="line",v0=line.sum(count_members()),n0=line.count(ways);out;
way.road[highway!~"^(service|pedestrian|track|busway)$"];make stat g="drive",v0=sum(length());out;
${sums('areaway', 'area')}
${sums('bway', 'building')}
${rels('arearel', 'area')}
${rels('brel', 'building')}
node${b}[natural=tree];make stat g="tree",n0=count(nodes);out;
${PLACES.map((f, i) => `(${f.map((x) => `node${b}${x}[name];`).join('')});make stat g="place${i}",n0=count(nodes);out;`).join('\n')}`
}

export function readPlan(json: OverpassJson): Plan {
  const plan: Plan = { groups: {}, drive: 0 }
  for (const { tags } of json.elements) {
    if (!tags?.g) continue
    if (tags.g === 'drive') plan.drive = +tags.v0
    for (const k of Object.keys(tags)) {
      const m = /^n(\d+)$/.exec(k)
      if (m) plan.groups[tags.g + m[1]] = [+(tags['v' + m[1]] ?? 0), +tags[k]]
    }
  }
  return plan
}

/** Bytes per point and per object, measured on the wire and rounded up. */
export interface Cost { point: number; object: number }
export const PACKED: Cost = { point: 8.2, object: 16 }
/** Servers that do not compress their answers. */
export const PLAIN: Cost = { point: 34, object: 330 }

export function estimate(p: Plan, d: Detail, c: Cost): number {
  const g = (k: string) => {
    const [v, n] = p.groups[k] ?? [0, 0]
    return v * c.point + n * c.object
  }
  let sum = 2000 + g('road0') + g('line0') + g(`areaway${d.area}`) + g(`arearel${d.area}`)
  if (Number.isFinite(d.building)) sum += g(`bway${d.building}`) + g(`brel${d.building}`)
  if (d.foot) sum += g('foot0')
  if (d.trees) sum += g('tree0')
  for (let i = 0; i <= d.places; i++) sum += g(`place${i}`) * 2.5
  return sum
}

/** The richest level that fits, or null when even the plainest one does not. */
export function chooseDetail(p: Plan, size: number, c: Cost, budget = MAP_BUDGET): Detail | null {
  // Where there are hardly any streets, as in Venice, the snake needs the footpaths.
  const walk = p.drive < 4 * size
  for (const l of LEVELS) {
    const d = walk ? { ...l, foot: true } : l
    if (estimate(p, d, c) <= budget) return d
  }
  return null
}

const NAMES = ['name', 'name:en']
const ROAD_KEYS = ['highway', 'oneway', 'lanes', 'name']
/** Most roads have none of these, and even an empty tag costs bytes. */
const ROAD_EXTRAS = ['junction', 'layer', 'tunnel', 'bridge', 'width', 'area', 'name:en']
const KIND_KEYS = [...AREA_TAGS.map(([k]) => k), 'religion', 'wikidata', 'parking', 'location']
const HIGH = ['height', 'building:levels']
const copy = (keys: string[], from = '') => keys.map((k) => `"${k}"=${from ? `${from}.u(t["${k}"])` : `t["${k}"]`}`).join()

export function cityQuery(lat: number, lon: number, size: number, d: Detail): string {
  const b = box(lat, lon, size)
  const long = (m: number) => (m ? `(if:length()>=${m})` : '')
  const pieces = (set: string, m: number, keys: string[]) =>
    `relation.${set}${long(m)}->.s;foreach.s->.r(way(r.r)${b};convert piece ::geom=geom(),rel=r.u(id()),${copy(keys, 'r')};out geom;);`
  const parts = [
    `way.road${ROAD_EXTRAS.map((k) => `["${k}"!~"."]`).join('')}->.plain;.plain convert way ::geom=geom(),${copy(ROAD_KEYS)};out geom;`,
    `(.road; - .plain;);convert way ::geom=geom(),${copy([...ROAD_KEYS, ...ROAD_EXTRAS])};out geom;`,
    `.line convert way ::geom=geom(),${copy(['natural', 'waterway', 'railway', 'width', 'tunnel', 'bridge', 'layer', 'name'])};out geom;`,
    `.here convert corner rel=id(),${copy([...KIND_KEYS, ...NAMES])};out;`,
    `way.areaway${long(d.area)};convert way ::geom=geom(),${copy([...KIND_KEYS, ...NAMES])};out geom;`,
    pieces('arearel', d.area, [...KIND_KEYS, ...NAMES]),
    `(${PLACES.slice(0, d.places + 1).flat().map((f) => `node${b}${f}[name];`).join('')});convert node ::geom=geom(),${copy(['railway', 'station', 'subway', 'amenity', 'place', 'tourism', 'historic', 'religion', 'wikidata', ...NAMES])};out geom;`,
  ]
  if (d.trees) parts.push(`node${b}[natural=tree];convert node ::geom=geom(),natural="tree";out geom;`)
  if (Number.isFinite(d.building)) {
    const notable = `(${['amenity', 'tourism', 'historic', 'railway'].map((k) => `way.b[name][${k}];`).join('')})->.n;`
    parts.push(
      `way.bway${long(d.building)}->.b;${notable}`,
      `.n convert way ::geom=geom(),building="yes",${copy([...HIGH, ...KIND_KEYS, 'railway', 'station', 'subway', ...NAMES])};out geom;`,
      `(.b; - .n;)->.b;way.b[!height][!"building:levels"];convert way ::geom=geom(),building="yes";out geom;`,
      `(way.b[height];way.b["building:levels"];);convert way ::geom=geom(),building="yes",${copy(HIGH)};out geom;`,
      pieces('brel', d.building, ['building', ...HIGH]),
    )
  }
  if (d.foot) parts.push(`.foot convert way ::geom=geom(),${copy(['highway', 'layer', 'tunnel', 'bridge', 'area', 'width', 'name'])};out geom;`)
  return `[out:json][timeout:60];\n${sets(lat, lon, size)}${parts.join('\n')}`
}

type Coord = [number, number]
interface Slim {
  type: string
  id: number
  tags?: Tags
  geometry?: { type: string; coordinates: Coord | Coord[] | Coord[][] }
}

/** Turns the slim answer back into ordinary elements for `buildCity`. */
export function expand(json: { elements: unknown[]; osm3s?: OverpassJson['osm3s'] }): OverpassJson {
  const ll = ([lon, lat]: Coord): LL => ({ lat, lon })
  const elements: Element[] = []
  const rels = new Map<string, Element>()
  for (const e of json.elements as Slim[]) {
    const tags = Object.fromEntries(Object.entries(e.tags ?? {}).filter(([, v]) => v !== ''))
    if (e.type === 'piece' || e.type === 'corner') {
      const { rel, ...rest } = tags
      const key = (rest.building ? 'b' : 'a') + rel
      let r = rels.get(key)
      if (!r) {
        r = { type: 'relation', id: +rel, tags: rest, pieces: { lines: [], corner: false } }
        rels.set(key, r)
        elements.push(r)
      }
      if (e.type === 'corner') r.pieces!.corner = true
      else if (e.geometry) r.pieces!.lines.push((e.geometry.coordinates as Coord[]).map(ll))
    } else if (e.geometry?.type === 'Point') {
      elements.push({ type: 'node', id: e.id, tags, ...ll(e.geometry.coordinates as Coord) })
    } else if (e.geometry) {
      // Closed ways may come back as polygons.
      const c = e.geometry.type === 'Polygon' ? (e.geometry.coordinates as Coord[][])[0] : (e.geometry.coordinates as Coord[])
      elements.push({ type: 'way', id: e.id, tags, geometry: c.map(ll) })
    }
  }
  return { osm3s: json.osm3s, elements }
}
