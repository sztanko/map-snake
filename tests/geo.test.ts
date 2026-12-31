import { describe, expect, test } from 'vitest'
import { clipLine, clipRing, evenOddPolygons, pointInRing, seaPolygons, signedArea, simplifyRing, type Pt } from '../src/geo.ts'

const r = { minX: -10, minY: -10, maxX: 10, maxY: 10 }

test('clipLine splits a line that leaves and re-enters', () => {
  const out = clipLine([[0, 0], [20, 0], [20, 5], [0, 5]], r)
  expect(out).toEqual([[[0, 0], [10, 0]], [[10, 5], [0, 5]]])
  expect(clipLine([[-20, 0], [20, 0]], r)).toEqual([[[-10, 0], [10, 0]]])
  expect(clipLine([[-20, 30], [20, 30]], r)).toEqual([])
})

test('clipRing cuts a polygon at the border', () => {
  const sq: Pt[] = [[0, 0], [20, 0], [20, 20], [0, 20]]
  expect(Math.abs(signedArea(clipRing(sq, r)))).toBeCloseTo(100)
})

const wet = (polys: Pt[][][], p: Pt) => polys.some(([o, ...h]) => pointInRing(p, o) && !h.some((x) => pointInRing(p, x)))

test('coastline has water on its right', () => {
  // Heading north: land to the west, sea to the east.
  const sea = seaPolygons([[[2, -20], [2, 0]], [[2, 0], [2, 20]]], r)
  expect(wet(sea, [8, 0])).toBe(true)
  expect(wet(sea, [-8, 0])).toBe(false)
  const flipped = seaPolygons([[[2, 20], [2, -20]]], r)
  expect(wet(flipped, [8, 0])).toBe(false)
  expect(wet(flipped, [-8, 0])).toBe(true)
})

test('a strait between two shores, with an island', () => {
  const island: Pt[] = [[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]]
  const sea = seaPolygons([[[-5, -20], [-5, 20]], [[5, 20], [5, -20]], island], r)
  expect(wet(sea, [3, 0])).toBe(true)
  expect(wet(sea, [0, 0])).toBe(false)
  expect(wet(sea, [-8, 0])).toBe(false)
  expect(wet(sea, [8, 0])).toBe(false)
})

test('an island on its own is surrounded by sea', () => {
  const sea = seaPolygons([[[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]]], r)
  expect(wet(sea, [8, 8])).toBe(true)
  expect(wet(sea, [0, 0])).toBe(false)
})

describe('evenOddPolygons', () => {
  const box = (s: number): Pt[] => [[-s, -s], [s, -s], [s, s], [-s, s], [-s, -s]]
  test('a shore cut off by the map edge, whichever way it runs', () => {
    for (const line of [[[2, -20], [2, 20]], [[2, 20], [2, -20]]] as Pt[][]) {
      const west = evenOddPolygons([line], r, true)
      expect(wet(west, [-8, 0])).toBe(true)
      expect(wet(west, [8, 0])).toBe(false)
      const east = evenOddPolygons([line], r, false)
      expect(wet(east, [-8, 0])).toBe(false)
      expect(wet(east, [8, 0])).toBe(true)
      expect(Math.abs(signedArea(west[0][0])) + Math.abs(signedArea(east[0][0]))).toBeCloseTo(400)
    }
  })
  test('a river with an island, and its opposite', () => {
    const banks: Pt[][] = [[[-5, -20], [-5, 20]], [[5, 20], [5, -20]], box(1)]
    const river = evenOddPolygons(banks, r, false)
    const land = evenOddPolygons(banks, r, true)
    for (const [p, w] of [[[3, 0], true], [[0, 0], false], [[-8, 0], false], [[8, 0], false]] as [Pt, boolean][]) {
      expect(wet(river, p)).toBe(w)
      expect(wet(land, p)).toBe(!w)
    }
  })
  test('covering everything, nothing, and a broken outline', () => {
    expect(Math.abs(signedArea(evenOddPolygons([], r, true)[0][0]))).toBeCloseTo(400)
    expect(evenOddPolygons([], r, false)).toEqual([])
    expect(evenOddPolygons([[[0, 0], [3, 3]]], r, false)).toEqual([])
    expect(wet(evenOddPolygons([box(5), box(3), box(1)], r, false), [0, 0])).toBe(true)
  })
})

test('simplifyRing drops only what cannot be seen', () => {
  expect(simplifyRing([[0, 0], [5, 0.1], [10, 0], [10, 10], [5, 14], [0, 10]], 0.25)).toEqual([[0, 0], [10, 0], [10, 10], [5, 14], [0, 10]])
})
