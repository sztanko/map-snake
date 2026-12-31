import type { ExpressionSpecification, LayerSpecification, LineLayerSpecification, StyleSpecification } from 'maplibre-gl'
import type { Feature, FeatureCollection } from 'geojson'
import { decode, type CityData, type Flat, type Road } from './citydata.ts'
import { Projection, type Pt } from './geo.ts'
import type { Graph } from './graph.ts'
import type { Theme } from './theme.ts'
import latin from '@fontsource/overpass/files/overpass-latin-600-normal.woff2?url'
import latinExt from '@fontsource/overpass/files/overpass-latin-ext-600-normal.woff2?url'
import cyrillic from '@fontsource/overpass/files/overpass-cyrillic-600-normal.woff2?url'
import vietnamese from '@fontsource/overpass/files/overpass-vietnamese-600-normal.woff2?url'
import latinBold from '@fontsource/overpass/files/overpass-latin-800-normal.woff2?url'
import latinExtBold from '@fontsource/overpass/files/overpass-latin-ext-800-normal.woff2?url'
import cyrillicBold from '@fontsource/overpass/files/overpass-cyrillic-800-normal.woff2?url'
import latinItalic from '@fontsource/overpass/files/overpass-latin-600-italic.woff2?url'
import latinExtItalic from '@fontsource/overpass/files/overpass-latin-ext-600-italic.woff2?url'

type Expr = ExpressionSpecification
type Props = Record<string, string | number | boolean | undefined>

const BASIC = ['U+0020-007E', 'U+00A0-00FF', 'U+0131', 'U+0152-0153', 'U+2013-2014', 'U+2018-201A', 'U+201C-201E', 'U+2026']
const EXT = ['U+0100-0130', 'U+0132-0151', 'U+0154-017F', 'U+0218-021B', 'U+1E9E', 'U+01CD-01DC']
const CYR = ['U+0400-045F', 'U+0490-0491']
const VIET = ['U+1EA0-1EF9', 'U+01A0-01A1', 'U+01AF-01B0']
/** Font URLs in a style must be absolute. */
const abs = (u: string) => new URL(u, document.baseURI).href
const face = (url: string, range: string[]) => ({ url: abs(url), 'unicode-range': range })

const RANK: Record<string, number> = {
  motorway: 9, trunk: 8, primary: 7, secondary: 6, tertiary: 5, unclassified: 4, residential: 4, road: 4,
  busway: 4, living_street: 3, pedestrian: 2, service: 1,
}
const FOOT = new Set(['footway', 'path', 'steps', 'cycleway', 'track', 'bridleway'])

/** Pixels per metre at zoom 0 for the given latitude. */
export const pxPerMetre = (lat: number) => 512 / (40075016.686 * Math.cos((lat * Math.PI) / 180))

export function cityStyle(city: CityData, graph: Graph, theme: Theme): StyleSpecification {
  const proj = new Projection(city.lat, city.lon)
  const ll = (p: Pt) => proj.toLngLat(p[0], p[1])
  const line = (pts: Pt[], properties: Props): Feature => ({
    type: 'Feature', properties, geometry: { type: 'LineString', coordinates: pts.map(ll) },
  })
  const ring = (f: Flat) => {
    const c = decode(f).map(ll)
    c.push(c[0])
    return c
  }
  const poly = (g: Flat[], properties: Props): Feature => ({
    type: 'Feature', properties, geometry: { type: 'Polygon', coordinates: g.map(ring) },
  })
  const point = (p: Pt, properties: Props): Feature => ({
    type: 'Feature', properties, geometry: { type: 'Point', coordinates: ll(p) },
  })
  const fc = (features: Feature[]): FeatureCollection => ({ type: 'FeatureCollection', features })
  // Few, large tiles: the whole city is ready early and nothing pops in while driving.
  const source = (features: Feature[], extra = {}) =>
    ({ type: 'geojson', data: fc(features), maxzoom: 14, tolerance: 0.05, ...extra }) as StyleSpecification['sources'][string]

  const h = city.size / 2
  const corners: Pt[] = [[-h, h], [h, h], [h, -h], [-h, -h], [-h, h]]

  // Metre-accurate sizes: pixels double with every zoom level, so an exponential ramp is exact.
  const k = pxPerMetre(city.lat)
  const metres = (v: number | Expr, minPx = 0): Expr => {
    const at = (z: number): number | Expr => (typeof v === 'number' ? Math.max(v * k * 2 ** z, minPx) : ['*', v, k * 2 ** z])
    return ['interpolate', ['exponential', 2], ['zoom'], 10, at(10), 22, at(22)] as unknown as Expr
  }

  const roads = roadFeatures(city.roads, graph, line)
  const open: Expr = ['==', ['get', 'open'], 1]
  const level = (l: string): Expr => ['==', ['get', 'lv'], l]
  const w: Expr = ['get', 'w']
  const byClass: Expr = [
    'match', ['get', 'k'],
    'motorway', theme.road.motorway, 'trunk', theme.road.trunk, 'primary', theme.road.primary,
    'secondary', theme.road.secondary, 'tertiary', theme.road.tertiary, theme.road.other,
  ]
  const round: LineLayerSpecification['layout'] = { 'line-cap': 'round', 'line-join': 'round', 'line-sort-key': ['get', 'rank'] }

  const roadLayers = (lv: 'tunnel' | 'ground' | 'bridge'): LayerSpecification[] => {
    const base = { source: 'roads', type: 'line' } as const
    const fade = lv === 'tunnel' ? 0.45 : 1
    const paved: Expr = ['all', level(lv), ['==', ['get', 'foot'], 0]]
    // Flat ends where a bridge meets the ground, so that the road surface looks continuous.
    const kerb = lv === 'bridge' ? { ...round, 'line-cap': 'butt' as const } : round
    const out: LayerSpecification[] = []
    if (lv !== 'tunnel')
      out.push({
        ...base, id: `${lv}-pavement`, filter: ['all', paved, open], layout: kerb,
        paint: { 'line-color': lv === 'bridge' ? theme.casing : theme.pavement, 'line-width': metres(['+', w, lv === 'bridge' ? 2.6 : 5]) },
      })
    out.push(
      {
        ...base, id: `${lv}-foot`, filter: ['all', level(lv), ['==', ['get', 'foot'], 1]], minzoom: 14.5, layout: round,
        paint: { 'line-color': theme.minor, 'line-width': metres(w), 'line-opacity': 0.85 * fade },
      },
      {
        ...base, id: `${lv}-closed`, filter: ['all', paved, ['!', open]], layout: round,
        paint: { 'line-color': theme.closed, 'line-width': metres(w), 'line-opacity': fade },
      },
      {
        ...base, id: `${lv}-casing`, filter: ['all', level(lv), open], layout: kerb,
        paint: {
          'line-color': theme.casing, 'line-width': metres(['+', w, 0.9]), 'line-opacity': fade,
          ...(lv === 'tunnel' && { 'line-dasharray': [1.2, 1.4] }),
        },
      },
      {
        ...base, id: `${lv}-road`, filter: ['all', level(lv), open], layout: round,
        paint: { 'line-color': byClass, 'line-width': metres(w), 'line-opacity': fade },
      },
      {
        ...base, id: `${lv}-centre`, minzoom: 15.6,
        filter: ['all', paved, open, ['==', ['get', 'o'], 0], ['>=', w, 7]],
        paint: { 'line-color': theme.centre, 'line-width': metres(0.35, 0.7), 'line-dasharray': [9, 9] },
      },
    )
    return out
  }

  const areaColour: Expr = ['match', ['get', 'k'], ...Object.entries(theme.areas).flat(), theme.land] as unknown as Expr
  const isWater: Expr = ['==', ['get', 'k'], 'water']

  const style: StyleSpecification = {
    version: 8,
    name: 'Map Snake',
    'font-faces': {
      Street: [face(latin, BASIC), face(latinExt, EXT), face(cyrillic, CYR), face(vietnamese, VIET)],
      StreetBold: [face(latinBold, BASIC), face(latinExtBold, EXT), face(cyrillicBold, CYR)],
      StreetItalic: [face(latinItalic, BASIC), face(latinExtItalic, EXT)],
    },
    light: { anchor: 'map', position: [1.3, 315, 35], intensity: theme.id === 'day' ? 0.16 : 0.2 },
    sources: {
      sheet: source([
        { type: 'Feature', properties: { t: 'land' }, geometry: { type: 'Polygon', coordinates: [corners.map(ll)] } },
        line(corners, { t: 'edge' }),
        ...grid(city.size, point),
      ], { maxzoom: 12 }),
      areas: source(city.areas.map((a) => poly(a.g, { k: a.k }))),
      buildings: source(city.buildings.map((b) => poly(b.g, { h: b.h }))),
      lines: source([
        ...city.streams.map((s) => line(decode(s.p), { t: 'stream', w: s.w, n: s.n })),
        ...city.rails.map((r) => line(decode(r.p), { t: 'rail', k: r.k, tunnel: r.tunnel ?? 0 })),
      ]),
      roads: source(roads),
      trees: source(decode(city.trees).map((p) => point(p, {}))),
      pois: source(
        city.pois.map((p) =>
          point([p.x / 10, p.y / 10], { n: p.e ? `${p.n}\n${p.e}` : p.n, r: p.r, c: p.c, i: p.i ? `${p.i}|${p.c}` : '' }),
        ),
      ),
    },
    layers: [
      { id: 'void', type: 'background', paint: { 'background-color': theme.void } },
      { id: 'land', type: 'fill', source: 'sheet', filter: ['==', ['get', 't'], 'land'], paint: { 'fill-color': theme.land } },
      { id: 'areas', type: 'fill', source: 'areas', filter: ['!', isWater], paint: { 'fill-color': areaColour } },
      {
        id: 'woods', type: 'fill', source: 'areas', filter: ['==', ['get', 'k'], 'wood'],
        paint: { 'fill-pattern': 'pattern-wood', 'fill-opacity': 0.55 },
      },
      { id: 'stream', type: 'line', source: 'lines', filter: ['==', ['get', 't'], 'stream'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': theme.areas.water, 'line-width': metres(w) } },
      { id: 'water', type: 'fill', source: 'areas', filter: isWater, paint: { 'fill-color': theme.areas.water } },
      { id: 'waves', type: 'fill', source: 'areas', filter: isWater, paint: { 'fill-pattern': 'pattern-water', 'fill-opacity': 0.5 } },
      { id: 'shore', type: 'line', source: 'areas', filter: isWater, layout: { 'line-join': 'round' }, paint: { 'line-color': theme.shore, 'line-width': metres(1.4, 0.6), 'line-opacity': 0.7 } },
      { id: 'pier', type: 'fill', source: 'areas', filter: ['==', ['get', 'k'], 'pier'], paint: { 'fill-color': theme.areas.pier } },
      ...roadLayers('tunnel'),
      {
        id: 'rail', type: 'line', source: 'lines', filter: ['all', ['==', ['get', 't'], 'rail'], ['==', ['get', 'tunnel'], 0], ['!=', ['get', 'k'], 'tram']],
        paint: { 'line-color': theme.rail, 'line-width': metres(1.5, 0.8) },
      },
      {
        id: 'sleepers', type: 'line', source: 'lines', minzoom: 15, filter: ['all', ['==', ['get', 't'], 'rail'], ['==', ['get', 'tunnel'], 0], ['!=', ['get', 'k'], 'tram']],
        paint: { 'line-color': theme.rail, 'line-width': metres(3.2), 'line-dasharray': [0.25, 0.7] },
      },
      ...roadLayers('ground'),
      ...roadLayers('bridge'),
      {
        id: 'tram', type: 'line', source: 'lines', minzoom: 15.2, filter: ['all', ['==', ['get', 't'], 'rail'], ['==', ['get', 'k'], 'tram']],
        paint: { 'line-color': theme.rail, 'line-width': metres(0.3, 0.6), 'line-gap-width': metres(1.1), 'line-opacity': 0.55 },
      },
      {
        id: 'edge', type: 'line', source: 'sheet', filter: ['==', ['get', 't'], 'edge'], layout: { 'line-join': 'miter' },
        paint: { 'line-color': '#ffffff', 'line-width': metres(9, 3) },
      },
      {
        id: 'edge-tape', type: 'line', source: 'sheet', filter: ['==', ['get', 't'], 'edge'],
        paint: { 'line-color': '#d4281f', 'line-width': metres(9, 3), 'line-dasharray': [1.4, 1.4] },
      },
      {
        id: 'arrows', type: 'symbol', source: 'roads', minzoom: 15.4,
        filter: ['all', open, ['==', ['get', 'o'], 1], ['!=', ['get', 'lv'], 'tunnel']],
        layout: {
          'symbol-placement': 'line', 'symbol-spacing': 120, 'icon-image': 'oneway', 'icon-rotation-alignment': 'map',
          'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-padding': 0,
          'icon-size': ['interpolate', ['exponential', 2], ['zoom'], 15.4, 0.35, 17.2, 0.85, 19, 1.9],
        },
        paint: { 'icon-opacity': 0.75 },
      },
      {
        id: 'tree-shade', type: 'circle', source: 'trees', minzoom: 15,
        paint: { 'circle-color': theme.tree[0], 'circle-radius': metres(2.9), 'circle-pitch-alignment': 'map', 'circle-opacity': 0.85 },
      },
      {
        id: 'tree-top', type: 'circle', source: 'trees', minzoom: 15,
        paint: { 'circle-color': theme.tree[1], 'circle-radius': metres(1.8), 'circle-translate': [-1, -1], 'circle-pitch-alignment': 'map', 'circle-opacity': 0.9 },
      },
      {
        id: 'footprint', type: 'line', source: 'buildings', minzoom: 14.5,
        paint: { 'line-color': theme.buildingEdge, 'line-width': metres(0.9, 0.4) },
      },
      {
        id: 'buildings', type: 'fill-extrusion', source: 'buildings',
        paint: {
          'fill-extrusion-color': ['interpolate', ['linear'], ['get', 'h'], 4, theme.building[0], 90, theme.building[1]],
          // Shortened so that towers do not hide the streets behind them.
          'fill-extrusion-height': ['interpolate', ['linear'], ['get', 'h'], 0, 1, 20, 9, 60, 20, 300, 46],
          'fill-extrusion-vertical-gradient': true,
        },
      },
      {
        id: 'grid-labels', type: 'symbol', source: 'sheet', filter: ['==', ['get', 't'], 'ref'],
        layout: { 'text-field': ['get', 'n'], 'text-font': ['StreetBold'], 'text-size': 20, 'text-allow-overlap': true, 'text-rotation-alignment': 'viewport' },
        paint: { 'text-color': '#ffffff', 'text-opacity': 0.55 },
      },
      {
        id: 'water-lines', type: 'symbol', source: 'lines', filter: ['==', ['get', 't'], 'stream'],
        layout: { 'symbol-placement': 'line', 'text-field': ['coalesce', ['get', 'n'], ''], 'text-font': ['StreetItalic'], 'text-size': 13, 'symbol-spacing': 400 },
        paint: { 'text-color': theme.poi.water, 'text-halo-color': theme.halo, 'text-halo-width': 1 },
      },
      {
        id: 'poi-dots', type: 'symbol', source: 'pois', minzoom: 16.4, filter: ['all', ['!=', ['get', 'i'], ''], ['>=', ['get', 'r'], 4], ['<=', ['get', 'r'], ['step', ['zoom'], 4, 17.3, 5]]],
        layout: { 'icon-image': ['get', 'i'], 'icon-size': 0.62, 'symbol-sort-key': ['get', 'r'], 'icon-padding': 9 },
        paint: { 'icon-opacity': 0.85 },
      },
      {
        id: 'poi-labels', type: 'symbol', source: 'pois', filter: ['all', ['!=', ['get', 'i'], ''], ['<=', ['get', 'r'], ['step', ['zoom'], 0, 14.8, 1, 15.6, 2, 16.3, 3]]],
        layout: {
          'icon-image': ['get', 'i'], 'icon-size': ['match', ['get', 'r'], 0, 1, 1, 0.9, 0.78],
          'text-field': ['get', 'n'], 'text-font': ['Street'], 'text-size': ['match', ['get', 'r'], 0, 13.5, 1, 12.5, 11.5],
          'text-variable-anchor': ['top', 'bottom', 'left', 'right'], 'text-radial-offset': 1, 'text-justify': 'auto', 'text-max-width': 8,
          'text-optional': true, 'symbol-sort-key': ['get', 'r'], 'text-padding': 6,
        },
        paint: { 'text-color': poiColour(theme), 'text-halo-color': theme.halo, 'text-halo-width': 1.5 },
      },
      {
        id: 'street-names', type: 'symbol', source: 'roads', minzoom: 14.4,
        filter: ['all', ['has', 'n'], ['>=', ['get', 'rank'], ['step', ['zoom'], 6, 15.2, 4, 16, 2, 17.4, 0]]],
        layout: {
          'symbol-placement': 'line', 'text-field': ['get', 'n'], 'text-font': ['Street'],
          'text-size': [
            'interpolate', ['linear'], ['zoom'],
            14.5, ['match', ['get', 'k'], ['motorway', 'trunk', 'primary', 'secondary'], 11, 9.5],
            17, ['match', ['get', 'k'], ['motorway', 'trunk', 'primary', 'secondary'], 15, 12.5],
            18.5, ['match', ['get', 'k'], ['motorway', 'trunk', 'primary', 'secondary'], 20, 16],
          ],
          'text-letter-spacing': 0.03, 'symbol-spacing': 260, 'text-max-angle': 32, 'symbol-sort-key': ['-', 10, ['get', 'rank']],
          'text-padding': 4,
        },
        paint: {
          'text-color': ['case', open, theme.text, theme.poi.civic],
          'text-halo-color': theme.roadHalo, 'text-halo-width': 1.4,
        },
      },
      {
        id: 'place-names', type: 'symbol', source: 'pois', filter: ['==', ['get', 'i'], ''],
        layout: {
          'text-field': ['get', 'n'], 'text-font': ['match', ['get', 'c'], 'water', ['literal', ['StreetItalic']], ['literal', ['StreetBold']]],
          'text-size': ['match', ['get', 'r'], 0, 16, 1, 13.5, 12], 'text-max-width': 7, 'symbol-sort-key': ['get', 'r'],
          'text-letter-spacing': ['match', ['get', 'c'], 'place', 0.06, 0], 'text-padding': 8,
        },
        paint: { 'text-color': poiColour(theme), 'text-halo-color': theme.halo, 'text-halo-width': 1.6 },
      },
    ],
  }
  return style
}

const poiColour = (t: Theme): Expr => ['match', ['get', 'c'], ...Object.entries(t.poi).flat(), t.text] as unknown as Expr

/** Splits roads into stretches that can be driven and stretches that cannot. */
function roadFeatures(roads: Road[], g: Graph, line: (p: Pt[], props: Props) => Feature): Feature[] {
  const openAt = new Map<Road, { from: number; open: boolean }[]>()
  for (const e of g.edges) {
    const list = openAt.get(e.road) ?? []
    list.push({ from: e.pts.length - 1, open: g.alive[e.id * 2] || g.alive[e.id * 2 + 1] })
    openAt.set(e.road, list)
  }
  const out: Feature[] = []
  for (const r of roads) {
    const pts = decode(r.p)
    const lv = r.tunnel ? 'tunnel' : r.bridge ? 'bridge' : 'ground'
    const props = (open: boolean): Props => ({
      k: r.k, w: r.w, o: r.o ?? 0, lv, open: open ? 1 : 0, foot: FOOT.has(r.k) ? 1 : 0,
      rank: (RANK[r.k] ?? 0) + (r.layer ?? 0) * 10, ...(r.n && { n: r.e ? `${r.n} ${r.e}` : r.n }),
    })
    const parts = openAt.get(r)
    if (!parts) {
      out.push(line(pts, props(false)))
      continue
    }
    let start = 0
    let i = 0
    parts.forEach((p, j) => {
      i += p.from
      if (j + 1 < parts.length && parts[j + 1].open === p.open) return
      out.push(line(pts.slice(start, i + 1), props(p.open)))
      start = i
    })
  }
  return out
}

/** Atlas-style grid references in the margin. */
function grid(size: number, point: (p: Pt, props: Props) => Feature): Feature[] {
  const n = Math.max(3, Math.round(size / 450))
  const step = size / n
  const h = size / 2
  const out: Feature[] = []
  for (let i = 0; i < n; i++) {
    const c = -h + step * (i + 0.5)
    for (const y of [h + 28, -h - 28]) out.push(point([c, y], { t: 'ref', n: String.fromCharCode(65 + i) }))
    for (const x of [-h - 28, h + 28]) out.push(point([x, -c], { t: 'ref', n: String(i + 1) }))
  }
  return out
}
