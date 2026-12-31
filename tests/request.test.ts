import { expect, test } from 'vitest'
import { buildCity } from '../src/osm.ts'
import { chooseDetail, estimate, expand, LEVELS, MAP_BUDGET, PACKED, PLAIN, readPlan, type Plan } from '../src/request.ts'

const plan = (points: number, drive = 50000): Plan => ({
  drive,
  groups: Object.fromEntries(
    ['road0', 'foot0', 'line0', ...LEVELS.flatMap((l) => [`areaway${l.area}`, `arearel${l.area}`, `bway${l.building}`, `brel${l.building}`])]
      .map((k) => [k, [points / (1 + parseFloat(/\d+$/.exec(k)?.[0] ?? '0') / 60), points / 10]]),
  ),
})

test('detail shrinks as places get denser, and always fits', () => {
  let last = -1
  for (const n of [500, 5000, 8000, 11000, 14000]) {
    const d = chooseDetail(plan(n), 1800, PACKED)!
    expect(estimate(plan(n), d, PACKED)).toBeLessThanOrEqual(MAP_BUDGET)
    const i = LEVELS.indexOf(d)
    expect(i).toBeGreaterThanOrEqual(last)
    last = i
  }
  expect(last).toBeGreaterThan(0)
  expect(chooseDetail(plan(200000), 1800, PACKED)).toBeNull()
  expect(chooseDetail(plan(14000), 1800, PLAIN)).toBeNull()
})

test('footpaths stay where there are no streets', () => {
  expect(chooseDetail(plan(9000), 1800, PACKED)!.foot).toBe(false)
  expect(chooseDetail(plan(9000, 1000), 1800, PACKED)!.foot).toBe(true)
})

test('reads the plan answer', () => {
  const p = readPlan({ elements: [
    { type: 'stat', id: 1, tags: { g: 'road', v0: '120', n0: '10' } },
    { type: 'stat', id: 2, tags: { g: 'drive', v0: '900.5' } },
    { type: 'stat', id: 3, tags: { g: 'bway', v0: '50', n0: '5', v40: '20', n40: '2' } },
  ] as never })
  expect(p).toEqual({ drive: 900.5, groups: { road0: [120, 10], bway0: [50, 5], bway40: [20, 2] } })
})

test('a lake that covers the corner is rebuilt from the piece of shore in view', () => {
  const m = 1 / 111319.4908
  const json = expand({ elements: [
    { type: 'corner', id: 1, tags: { rel: '7', natural: 'water', name: 'Lake' } },
    { type: 'piece', id: 2, tags: { rel: '7', natural: 'water', name: 'Lake' }, geometry: { type: 'LineString', coordinates: [[0, -900 * m], [0, 900 * m]] } },
    { type: 'way', id: 3, tags: { highway: 'primary', oneway: '', name: 'Shore Road' }, geometry: { type: 'LineString', coordinates: [[100 * m, -900 * m], [100 * m, 900 * m]] } },
    { type: 'node', id: 4, tags: { natural: 'tree' }, geometry: { type: 'Point', coordinates: [50 * m, 0] } },
  ] })
  const city = buildCity(json, 0, 0, 1000)
  expect(city.areas).toHaveLength(1)
  expect(city.areas[0].k).toBe('water')
  expect(city.pois[0]).toMatchObject({ n: 'Lake', c: 'water' })
  expect(city.pois[0].x).toBeCloseTo(-2500, -2)
  expect(city.roads[0]).toMatchObject({ n: 'Shore Road', k: 'primary' })
  expect(city.roads[0].o).toBeUndefined()
  expect(city.trees).toHaveLength(2)
})
