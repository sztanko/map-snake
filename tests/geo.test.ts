import { expect, test } from 'vitest'
import { clipLine, clipRing, pointInRing, seaPolygons, signedArea, type Pt } from '../src/geo.ts'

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
