import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { describe, expect, test } from 'vitest'
import { PRESETS } from '../src/cities.ts'
import type { CityData } from '../src/citydata.ts'
import { Game, PACES } from '../src/game.ts'
import { Graph } from '../src/graph.ts'
import { dist } from '../src/geo.ts'
import { MAP_BUDGET } from '../src/request.ts'
import { seeded } from './helpers.ts'

export const citySuite = (part: number) => describe.each(PRESETS.filter((_, i) => i % 4 === part))('$name', (preset) => {
  const city: CityData = JSON.parse(readFileSync(`public/cities/${preset.id}.json`, 'utf8'))
  const g = Graph.forCity(city)

  test('is a small download', () => {
    expect(gzipSync(JSON.stringify(city), { level: 6 }).length).toBeLessThanOrEqual(MAP_BUDGET)
  })

  test('has a playable network', () => {
    expect(city).toMatchObject({ lat: preset.lat, lon: preset.lon, size: preset.size })
    expect(g.coreLength).toBeGreaterThan(25000)
    expect(g.foodEdges.length).toBeGreaterThan(200)
  })

  test('every open road can be left again, and none touches the edge of the map', () => {
    const edge = preset.size / 2 - 0.2
    g.alive.forEach((on, d) => {
      if (!on) return
      expect(g.next(d).length).toBeGreaterThan(0)
      for (const p of [g.at(d, 0), g.at(d, 1e9)]) expect(Math.max(Math.abs(p[0]), Math.abs(p[1]))).toBeLessThan(edge)
    })
  })

  test('the autopilot reaches food and obeys one-way streets', () => {
    let eaten = 0
    for (let seed = 0; seed < 3; seed++) {
      const game = new Game(g, PACES.normal, seeded(seed))
      game.autopilot = true
      for (let i = 0; i < 9000 && !game.dead; i++) {
        game.update(1 / 30)
        const e = g.edge(game.cur)
        if (e.road.o) expect(game.cur & 1).toBe(0)
      }
      eaten += game.eaten
    }
    expect(eaten).toBeGreaterThan(10)
  })

  test('random steering never gets stuck, and the guide line tells the truth', () => {
    for (let seed = 0; seed < 30; seed++) {
      const rnd = seeded(seed + 100)
      const game = new Game(g, PACES.rush, rnd)
      let mark: { at: [number, number]; s: number } | null = null
      for (let i = 0; i < 4000 && !game.dead; i++) {
        if (!mark && rnd() < 0.05) game.steer(rnd() < 0.5 ? -1 : 1)
        if (!mark && rnd() < 0.05) {
          const p = game.plan()
          if (p.turnAt >= 0) {
            let len = 0
            for (let j = 1; j < p.pts.length; j++) len += dist(p.pts[j - 1], p.pts[j])
            mark = { at: p.pts[p.pts.length - 1], s: game.s + len }
          }
        }
        const before = game.s
        game.update(1 / 60)
        if (!game.dead) expect(game.s).toBeGreaterThan(before)
        if (mark && game.s >= mark.s) {
          expect(dist(game.bodyAt(game.s - mark.s).p, mark.at)).toBeLessThan(1)
          mark = null
        }
      }
    }
  })
})
