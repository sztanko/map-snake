/** Downloads and prepares the preset cities: `npm run bake [-- london paris]`. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { PRESETS } from '../src/cities.ts'
import { Graph } from '../src/graph.ts'
import { buildCity, overpassQuery } from '../src/osm.ts'
import { MAP_BUDGET } from '../src/request.ts'
import { decode } from '../src/citydata.ts'
import { signedArea } from '../src/geo.ts'

const ids = process.argv.slice(2)
mkdirSync('.cache', { recursive: true })
mkdirSync('public/cities', { recursive: true })
for (const c of PRESETS) {
  if (ids.length && !ids.includes(c.id)) continue
  const q = overpassQuery(c.lat, c.lon, c.size)
  const raw = `.cache/${c.id}.json`
  const stamp = `.cache/${c.id}.query`
  if (!existsSync(raw) || !existsSync(stamp) || readFileSync(stamp, 'utf8') !== q) {
    let text = ''
    for (let i = 0; i < 6 && !text; i++) {
      if (i) await new Promise((r) => setTimeout(r, 15000 * i))
      const res = await fetch('https://overpass-api.de/api/interpreter', {
        method: 'POST',
        headers: { 'User-Agent': 'map-snake-bake/1.0' },
        body: new URLSearchParams({ data: q }),
      })
      if (res.ok) text = await res.text()
      else console.log(`${c.id}: HTTP ${res.status}, retrying`)
    }
    if (!text) throw new Error(`Could not fetch ${c.id}`)
    writeFileSync(raw, text)
    writeFileSync(stamp, q)
    await new Promise((r) => setTimeout(r, 4000))
  }
  const json = JSON.parse(readFileSync(raw, 'utf8'))
  if (json.remark) throw new Error(`${c.id}: ${json.remark}`)
  const city = buildCity(json, c.lat, c.lon, c.size)
  let out = JSON.stringify(city)
  // Drop what is hardest to see until the file fits: cafés and hotels, then the smallest sheds and extensions.
  const fits = () => gzipSync((out = JSON.stringify(city)), { level: 6 }).length <= MAP_BUDGET
  if (!fits()) city.pois = city.pois.filter((p) => p.r < 5)
  let dropped = 0
  for (let min = 10; !fits(); min += 5) {
    const n = city.buildings.length
    city.buildings = city.buildings.filter((b) => Math.abs(signedArea(decode(b.g[0]))) >= min)
    dropped += n - city.buildings.length
  }
  if (dropped) console.log(`${c.id}: dropped ${dropped} small buildings`)
  writeFileSync(`public/cities/${c.id}.json`, out)
  const g = Graph.forCity(city)
  const mb = (n: number) => (n / 1e6).toFixed(2) + ' MB'
  console.log(
    `${c.id.padEnd(14)} ${mb(out.length)} (${mb(gzipSync(out).length)} gz)  roads ${city.roads.length}  buildings ${city.buildings.length}  trees ${city.trees.length / 2}  pois ${city.pois.length}  tier ${g.tier}  core ${(g.coreLength / 1000).toFixed(1)} km  food edges ${g.foodEdges.length}`,
  )
}
