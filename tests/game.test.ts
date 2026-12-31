import { describe, expect, test } from 'vitest'
import type { Pt } from '../src/geo.ts'
import { Game, PACES } from '../src/game.ts'
import { Graph } from '../src/graph.ts'
import type { Road } from '../src/citydata.ts'
import { road, seeded, town } from './helpers.ts'

const E = 500 // far end of the test roads, well inside the map

/** Puts a fresh snake on the road from `a` towards `b`. */
function drive(roads: Road[], a: Pt, b: Pt) {
  const g = new Graph(town(roads))
  g.core.fill(true)
  g.foodEdges = g.edges.map((e) => e.id)
  const game = new Game(g, PACES.normal, seeded(1))
  const d = g.alive.findIndex((_, i) => g.alive[i] && same(g.at(i, 0), a) && same(g.at(i, 1e9), b))
  expect(d).toBeGreaterThanOrEqual(0)
  game.cur = d
  game.pos = 1
  game.trail = [{ d, from: 1, to: 1, s: 0 }]
  game.foods = [{ ...game.food, at: [9999, 9999] }]
  return { g, game }
}
const same = (p: Pt, q: Pt) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.2
function until(game: Game, stop: () => boolean) {
  for (let i = 0; i < 20000 && !game.dead && !stop(); i++) game.update(0.01)
}
/** Coordinates of the far end of the road taken after the first junction. */
function exitOf(game: Game) {
  const first = game.cur
  until(game, () => game.cur !== first)
  return game.g.at(game.cur, 1e9).map(Math.round)
}

// Five-way junction at the origin; the snake arrives from the south.
const star = [
  road([[0, -E], [0, 0]]),
  road([[0, 0], [0, E]]), // straight on
  road([[0, 0], [300, E]]), // slight right
  road([[0, 0], [E, 0]]), // right
  road([[0, 0], [-E, 0]]), // left
]

describe('steering', () => {
  const go = (...dirs: (-1 | 1)[]) => {
    const { game } = drive(star, [0, -E], [0, 0])
    dirs.forEach((d) => game.steer(d))
    return exitOf(game)
  }
  test('goes straight by default', () => expect(go()).toEqual([0, E]))
  test('one press takes the first road on that side', () => {
    expect(go(1)).toEqual([300, E])
    expect(go(-1)).toEqual([-E, 0])
  })
  test('two presses take the next one round, more are clamped', () => {
    expect(go(1, 1)).toEqual([E, 0])
    expect(go(1, 1, 1, 1)).toEqual([E, 0])
  })
  test('the opposite key cancels', () => expect(go(1, -1)).toEqual([0, E]))

  test('a turn waits for a junction that offers it', () => {
    const { game } = drive(
      [
        road([[0, -E], [0, -200]]), road([[0, -200], [0, 0]]), road([[0, 0], [0, E]]),
        road([[0, -200], [-E, -200]]), road([[0, 0], [E, 0]]),
      ],
      [0, -E], [0, -200],
    )
    game.steer(1)
    until(game, () => game.head[1] > -100)
    expect(game.turn).toBe(1)
    until(game, () => game.head[0] > 50)
    expect(game.dead).toBeNull()
    expect(game.turn).toBe(0)
  })

  test('at a T-junction both sides are reachable', () => {
    const t = [road([[0, -E], [0, 0]]), road([[0, 0], [E, 0]]), road([[0, 0], [-E, 0]])]
    for (const dir of [-1, 1] as const) {
      const { game } = drive(t, [0, -E], [0, 0])
      game.steer(dir)
      expect(exitOf(game)).toEqual([dir * E, 0])
      expect(game.turn).toBe(0)
    }
  })

  test('the guide line shows the road that is then taken', () => {
    for (const n of [-1, 0, 1, 2]) {
      const { game } = drive(star, [0, -E], [0, 0])
      for (let i = 0; i < Math.abs(n); i++) game.steer(n < 0 ? -1 : 1)
      const plan = game.plan()
      const tip = plan.pts[plan.pts.length - 1]
      expect(plan.turnAt).toBeCloseTo(499, 0)
      const [x, y] = exitOf(game)
      expect(Math.atan2(tip[1], tip[0])).toBeCloseTo(Math.atan2(y, x), 1)
    }
  })
})

describe('rules of the road', () => {
  test('never enters a one-way street from the wrong end', () => {
    const { game } = drive(
      [road([[0, -E], [0, 0]]), road([[E, 0], [0, 0]], { o: 1 }), road([[0, 0], [-E, 0]])],
      [0, -E], [0, 0],
    )
    game.steer(1)
    expect(exitOf(game)).toEqual([-E, 0])
  })
  const lane = (len: number, k = 'residential') => [road([[0, -E], [0, 0]]), road([[0, 0], [0, E]]), road([[0, 0], [len, 0]], { k })]
  test('the snake turns round at a dead end, however long it is', () => {
    const { game } = drive(lane(100), [0, -E], [0, 0])
    game.target = 400
    until(game, () => game.head[1] > -50)
    game.steer(1)
    until(game, () => game.head[0] > 99)
    until(game, () => game.head[0] < 1)
    expect(game.dead).toBeNull()
    // Its own body still lies to the left (south), so with no instruction it takes the free side.
    until(game, () => Math.abs(game.head[1]) > 50)
    expect(game.dead).toBeNull()
    expect(game.head[1]).toBeGreaterThan(50)
  })
  test('small roads are open, except for stubs and one-way roads to nowhere', () => {
    const open = (roads: Road[]) => {
      const g = new Graph(town(roads))
      return !!(g.alive[4] || g.alive[5])
    }
    expect(open(lane(100, 'service'))).toBe(true)
    expect(open(lane(100, 'track'))).toBe(true)
    expect(open(lane(15, 'service'))).toBe(false)
    expect(open([...lane(100).slice(0, 2), road([[0, 0], [100, 0]], { o: 1 })])).toBe(false)
    expect(open(lane(100, 'footway'))).toBe(false)
  })
  test('roads that cross without a shared node do not meet', () => {
    const { game } = drive([road([[0, -E], [0, E]]), road([[-E, 0.5], [E, 0.5]], { bridge: 1 })], [0, -E], [0, E])
    until(game, () => game.head[1] > E - 1)
    expect(game.dead).toBeNull()
    expect(game.head[0]).toBeCloseTo(0)
  })
})

describe('roundabout', () => {
  const ring = (cw: boolean) => {
    const c: Pt[] = [[0, -30], [30, 0], [0, 30], [-30, 0]]
    const order = cw ? [0, 3, 2, 1, 0] : [0, 1, 2, 3, 0]
    return [
      road(order.map((i) => c[i]), { r: 1, o: 1 }),
      road([[0, -E], [0, -30]]), road([[30, 0], [E, 0]]), road([[0, 30], [0, E]]), road([[-30, 0], [-E, 0]]),
    ]
  }
  for (const cw of [false, true])
    for (const [dir, want] of [[0, [0, E]], [1, [E, 0]], [-1, [-E, 0]]] as const)
      test(`${cw ? 'clockwise' : 'anticlockwise'}: ${dir}`, () => {
        const { game, g } = drive(ring(cw), [0, -E], [0, -30])
        if (dir) game.steer(dir)
        until(game, () => game.s > 480 && !g.edge(game.cur).road.r)
        expect(g.at(game.cur, 1e9).map(Math.round)).toEqual(want)
      })
  test('the exit can still be changed while circling', () => {
    const { game, g } = drive(ring(false), [0, -E], [0, -30])
    until(game, () => !!g.edge(game.cur).road.r)
    game.steer(-1)
    until(game, () => !g.edge(game.cur).road.r)
    expect(g.at(game.cur, 1e9).map(Math.round)).toEqual([-E, 0])
  })
})

describe('endings', () => {
  test('roads that only lead off the map are closed', () => {
    const B = 600 // map border
    const g = new Graph(town([
      road([[0, 0], [0, 100]]), road([[0, 100], [100, 100]]), road([[100, 100], [100, 0]]), road([[100, 0], [0, 0]]), // a block
      road([[0, 0], [-200, 0]]), road([[-200, 0], [-B, 0]]), // on to the border in two steps
      road([[100, 0], [300, 0]]), road([[300, 0], [B, 0]]), road([[300, 0], [300, 200]]), // same, but with a cul-de-sac on the way
      road([[0, B], [0, 100]], { o: 1 }), // one-way in from outside
    ]))
    const open = g.edges.map((e) => !!(g.alive[e.id * 2] || g.alive[e.id * 2 + 1]))
    expect(open).toEqual([true, true, true, true, false, false, true, false, true, false])
    const game = new Game(g, PACES.rush, seeded(5))
    const rnd = seeded(6)
    until(game, () => {
      if (rnd() < 0.01) game.steer(rnd() < 0.5 ? -1 : 1)
      expect(Math.max(...game.head.map(Math.abs))).toBeLessThan(301)
      return false
    })
  })
  const block = [
    road([[0, 0], [0, 50]]), road([[0, 50], [50, 50]]), road([[50, 50], [50, 0]]), road([[50, 0], [0, 0]]),
    road([[0, 50], [0, E]]), road([[0, -E], [0, 0]]),
  ]
  const lap = (length: number) => {
    const { game } = drive(block, [0, 0], [0, 50])
    game.target = length
    for (let i = 0; i < 4000 && !game.dead && game.s < 520; i++) {
      if (game.turn === 0) game.steer(1)
      game.update(0.01)
    }
    return game
  }
  test('biting yourself is fatal, but only if you are long enough', () => {
    expect(lap(150).dead).toBeNull()
    const g = lap(230)
    expect(g.dead).not.toBeNull()
  })
})

test('food is everywhere and spaced out; eating all of it wins', () => {
  const lines: Road[] = []
  for (let i = -4; i <= 4; i++) lines.push(road([[i * 100, -400], [i * 100, 400]]), road([[-400, i * 100], [400, i * 100]]))
  const g = new Graph(town(lines))
  const game = new Game(g, PACES.normal, seeded(3))
  const n = game.foods.length
  expect(n).toBeGreaterThanOrEqual(6)
  expect(game.foods).toContain(game.food)
  game.foods.forEach((f, i) => game.foods.slice(i + 1).forEach((o) => expect(Math.hypot(f.at[0] - o.at[0], f.at[1] - o.at[1])).toBeGreaterThan(40)))
  game.autopilot = true
  until(game, () => game.eaten >= 5)
  expect(game.eaten).toBe(5)
  expect(game.foods).toHaveLength(n - 5)
  expect(game.total).toBe(n)
  expect(game.won).toBe(false)
  game.target = 60
  game.foods.length = 1
  game.food = game.foods[0]
  until(game, () => game.won)
  expect(game.won).toBe(true)
  const s = game.s
  game.update(1)
  expect(game.s).toBe(s)
})

test('no food in cul-de-sacs, with or without a turning circle', () => {
  const block = (x: number) => [road([[x, 0], [x, 200]]), road([[x, 200], [x + 200, 200]]), road([[x + 200, 200], [x + 200, 0]]), road([[x + 200, 0], [x, 0]])]
  const g = new Graph(town([
    ...block(-300), ...block(200), // 0-7: two blocks
    road([[-100, 0], [200, 0]]), // 8: the only road between them
    road([[400, 0], [400, -200]]), // 9: plain dead end
    road([[-300, 0], [-300, -100]]), road([[-300, -100], [-300, -200]]), road([[-300, -100], [-400, -100]]), // 10-12: branching dead end
    road([[-100, 200], [-100, 300]]), road([[-100, 300], [-80, 330], [-120, 330], [-100, 300]]), // 13-14: turning circle
  ]))
  expect(g.edges.every((e) => g.alive[e.id * 2])).toBe(true)
  expect([...g.foodEdges].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8])
})
