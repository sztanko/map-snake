import type { Road } from './citydata.ts'
import { isSmall, type Graph, type Option } from './graph.ts'
import { dist, type Pt } from './geo.ts'

export interface Food {
  edge: number
  /** Position along the edge geometry in metres. */
  t: number
  at: Pt
  kind: number
  street: string
}

/** The snake bit itself, on this street. */
export type Death = { street: string }

export interface Plan {
  /** Points from the head to just past the next decision. */
  pts: Pt[]
  /** Distance along `pts` at which the decision happens, or -1. */
  turnAt: number
  /** Which way the plan leaves that junction; 0 is straight on. */
  side: number
}

interface TrailPiece {
  d: number
  /** Range travelled along the directed edge. */
  from: number
  to: number
  /** Distance the head had travelled when it was at `from`. */
  s: number
}

export interface Pace {
  start: number
  perFood: number
  max: number
}
export const PACES: Record<'calm' | 'normal' | 'rush', Pace> = {
  calm: { start: 30, perFood: 0.25, max: 50 },
  normal: { start: 42, perFood: 0.45, max: 80 },
  rush: { start: 62, perFood: 0.7, max: 120 },
}

/** A name people can read out: the English one where the local script is not Latin. */
const spoken = (r: Road) => r.e ?? r.n ?? ''

const START_LENGTH = 60
/** Length gained per bite, and by all of them together: much more and clearing a big city is hopeless. */
const GROWTH = 25
const GROWTH_TOTAL = 1200
const EAT_RADIUS = 11
/** One bite per this many metres of street, and preferably `FOOD_GAP` apart, never closer than `MIN_GAP`. */
const FOOD_SPACING = 450
const FOOD_GAP = 70
const MIN_GAP = 30
/** How far back, in metres, the snake remembers where it has been. */
const MEMORY = 800
/** How far a requested turn is kept waiting for a junction that offers it. */
const HOLD_LIMIT = 700

/** The whole game without any rendering. All distances are in metres. */
export class Game {
  readonly g: Graph
  readonly pace: Pace
  private readonly rnd: () => number
  cur: number
  pos: number
  /** Distance travelled so far. */
  s = 0
  length = 0
  target = START_LENGTH
  trail: TrailPiece[] = []
  eaten = 0
  /** Metres gained with every bite. */
  growth = GROWTH
  /** Seconds played. */
  time = 0
  /** Pending instruction: negative is left, positive is right, magnitude is "how far" round. */
  turn = 0
  boost = 1
  /** Everything that is left to eat. Nothing grows back: when it is all gone, the game is won. */
  foods: Food[] = []
  /** The bite that the pointer and the signs talk about: usually the nearest one ahead. */
  food!: Food
  dead: Death | null = null
  streets = new Map<string, number>()
  autopilot = false
  onEat?: (f: Food) => void
  private queue: number[] = []
  private circle: { opts: Option[]; sel: number; done: number } | null = null

  constructor(g: Graph, pace: Pace, rnd: () => number = Math.random) {
    this.g = g
    this.pace = pace
    this.rnd = rnd
    this.cur = this.pickStart()
    this.pos = Math.min(4, this.g.edge(this.cur).len * 0.25)
    this.trail.push({ d: this.cur, from: this.pos, to: this.pos, s: 0 })
    const length = g.foodEdges.reduce((t, id) => t + g.edges[id].len, 0)
    const n = Math.min(Math.max(Math.round(length / FOOD_SPACING), 6), 200)
    for (let i = 0; i < n; i++) this.placeFood(80, i ? Infinity : 260)
    // In a tangle of lanes there may be too few such places. The snake stays short then anyway.
    for (let i = this.foods.length; i < 6; i++) this.placeFood(80, Infinity, true)
    this.growth = Math.min(GROWTH, GROWTH_TOTAL / this.foods.length)
    this.aim()
  }

  get won(): boolean {
    return !this.foods.length
  }
  /** How much there was to eat at the start. */
  get total(): number {
    return this.eaten + this.foods.length
  }
  get speed() {
    return Math.min(this.pace.start + this.eaten * this.pace.perFood, this.pace.max) * this.boost
  }
  get head(): Pt {
    return this.g.at(this.cur, this.pos)
  }
  get street(): string {
    return spoken(this.g.edge(this.cur).road)
  }

  /** The name as written on the street sign. */
  get sign(): string {
    return this.g.edge(this.cur).road.n ?? ''
  }

  /** A good starting street is near the centre, wide, and has some room ahead. */
  private pickStart(): number {
    let best = -1
    let score = -Infinity
    const half = this.g.city.size / 2
    for (let d = 0; d < this.g.core.length; d++) {
      if (!this.g.core[d]) continue
      const e = this.g.edge(d)
      if (e.road.r || e.road.tunnel || e.road.link) continue
      const [x, y] = this.g.at(d, 0)
      const s = -Math.hypot(x, y) / half + Math.min(e.len, 120) / 200 + Math.min(e.road.w, 14) / 40 + (e.road.n ? 0.2 : 0) - (this.g.lone[e.id] ? 0.5 : 0) - (isSmall(e.road) ? 0.4 : 0) + this.rnd() * 0.3
      if (s > score) {
        score = s
        best = d
      }
    }
    if (best < 0) throw new Error('No playable roads here')
    return best
  }

  /**
   * Adds a bite between `near` and `far` metres from the head, away from the others and the snake.
   * Everything has to be eaten, so none may lie where a long snake could not get out again.
   */
  private placeFood(near: number, far: number, anywhere = false) {
    const h = this.head
    let best: Food | null = null
    let score = -Infinity
    for (let i = 0; i < 60; i++) {
      const id = this.g.foodEdges[Math.floor(this.rnd() * this.g.foodEdges.length)]
      const e = this.g.edges[id]
      // Most of it belongs on proper streets, or yards and alleys would get nearly everything.
      if (isSmall(e.road) && this.rnd() < 0.6) continue
      const t = e.len * (0.2 + this.rnd() * 0.6)
      if (this.occupied(id, t - 12, t + 12)) continue
      const at = this.g.at(id * 2, t)
      const away = dist(at, h)
      let gap = Infinity
      for (const f of this.foods) gap = Math.min(gap, dist(f.at, at))
      const s = Math.min(gap, FOOD_GAP) - Math.max(near - away, away - far, 0)
      if (s <= score || !(anywhere || this.g.safe(id))) continue
      score = s
      best = { edge: id, t, at, kind: Math.floor(this.rnd() * 1e6), street: spoken(e.road) }
      if (s >= FOOD_GAP) break
    }
    if (best && (score > MIN_GAP || !this.foods.length)) this.foods.push(best)
  }

  /** Picks the bite to point at. Sticks with the current one unless another is clearly better. */
  private aim() {
    const h = this.head
    const a = this.g.at(this.cur, Math.max(this.pos - 1, 0))
    const b = this.g.at(this.cur, Math.max(this.pos - 1, 0) + 2)
    const l = dist(a, b) || 1
    const cost = (f: Food) => {
      const d = dist(h, f.at)
      const ahead = ((f.at[0] - h[0]) * (b[0] - a[0]) + (f.at[1] - h[1]) * (b[1] - a[1])) / (l * (d || 1))
      // The snake cannot turn round, so what lies behind is much further than it looks.
      return d * (1.6 - 0.6 * ahead) * (f === this.food ? 0.7 : 1)
    }
    let best = this.foods[0]
    for (const f of this.foods) if (cost(f) < cost(best)) best = f
    if (best) this.food = best
  }

  /** Left is -1, right is +1. Repeated presses pick roads further round. */
  steer(dir: -1 | 1) {
    const c = this.circle
    if (c && c.done < c.opts[c.sel].path.length) {
      // Already circling: move between the exits that are still ahead of us.
      const open = this.openExits()
      const i = open.indexOf(c.sel)
      const n = open[Math.min(Math.max(i + dir, 0), open.length - 1)]
      c.sel = n
      this.queue = c.opts[n].path.slice(c.done)
      return
    }
    this.turn = Math.min(Math.max(this.turn + dir, -6), 6)
  }

  straightOn() {
    this.turn = 0
  }

  private openExits(): number[] {
    const c = this.circle!
    return [...c.opts.keys()].filter(
      (i) => c.opts[i].roundabout && c.opts[i].path.length > c.done && c.opts[i].path[c.done - 1] === this.cur,
    )
  }

  /**
   * Without instructions the snake goes straight on. Only when it comes back from a place with a
   * single way in does it prefer a road it has not just used, where its own body may still lie.
   */
  private defaultWay(d: number, opts: Option[], walk: TrailPiece[]): number {
    const mid = this.g.straight(d, opts)
    if (opts.length < 2) return mid
    const last = walk[walk.length - 1] ?? this.trail[this.trail.length - 1]
    const since = last.s + last.to - last.from - MEMORY
    const recent = (e: number) => [...this.trail, ...walk].some((p) => p.d === e && p.s + p.to - p.from > since)
    const cameBy = (e: number) => this.g.lone[e >> 1] && recent(e ^ 1)
    if (!cameBy(d) && !opts.some((o) => cameBy(o.path[0]))) return mid
    const fresh = (o: Option) => !recent(o.path[0]) && !recent(o.path[0] ^ 1)
    // Out of a loop, the way back is the road it came by; otherwise anywhere new will do.
    const good = opts.map((o) => fresh(o) || (!cameBy(d) && cameBy(o.path[0])))
    if (good[mid]) return mid
    let best = mid
    opts.forEach((o, i) => {
      if (good[i] && (best === mid || Math.abs(o.angle) < Math.abs(opts[best].angle))) best = i
    })
    return best
  }

  /** Resolves an instruction at a junction reached by way of `walk`. `turn` is what stays pending afterwards. */
  private choose(d: number, opts: Option[], turn: number, walk: TrailPiece[] = []): { i: number; side: number; turn: number } {
    if (turn === 0) return { i: this.defaultWay(d, opts, walk), side: 0, turn: 0 }
    const mid = this.g.straight(d, opts)
    const dir = Math.sign(turn)
    const room = dir < 0 ? mid : opts.length - 1 - mid
    if (room > 0) return { i: mid + dir * Math.min(Math.abs(turn), room), side: turn, turn: 0 }
    // The road itself bends that way at this junction, which is what was asked for.
    if (opts.length > 1 && opts[mid].angle * dir > 40) return { i: mid, side: turn, turn: 0 }
    return { i: this.defaultWay(d, opts, walk), side: 0, turn }
  }

  /** What the snake is going to do next, for drawing the guide line. */
  plan(): Plan {
    const g = this.g
    const pts: Pt[] = [this.head]
    let total = 0
    let turnAt = -1
    let side = 0
    let after = 0
    let d = this.cur
    let t = this.pos
    let turn = this.turn
    const walk: TrailPiece[] = []
    const queue = this.queue.slice()
    const committed = queue.length > 0
    const push = (from: number, to: number) => {
      const e = g.edge(d)
      const marks = d & 1 ? e.cum.map((c) => e.len - c).reverse() : e.cum
      for (const m of marks) if (m > from && m < to) pts.push(g.at(d, m))
      pts.push(g.at(d, to))
      walk.push({ d, from, to, s: this.s + total })
      total += to - from
    }
    for (let hops = 0; hops < 60; hops++) {
      const len = g.edge(d).len
      const end = after ? Math.min(len, t + after) : len
      push(t, end)
      if (after) {
        after -= end - t
        if (after <= 0.01) break
      }
      let nextD: number
      if (queue.length) {
        nextD = queue.shift()!
        if (!queue.length && !after && (committed || turnAt >= 0)) {
          if (turnAt < 0) turnAt = total
          after = 38
        }
      } else {
        const opts = g.options(d)
        if (!opts.length) break
        const c = this.choose(d, opts, turn, walk)
        const held = turn
        turn = c.turn
        const path = opts[c.i].path
        queue.push(...path)
        nextD = queue.shift()!
        if (opts.length > 1 && !after && turnAt < 0 && (held === 0 || turn === 0 || total > HOLD_LIMIT)) {
          turnAt = total
          side = c.side
          if (!queue.length) after = 38
        }
      }
      if (total > 1200) break
      d = nextD
      t = 0
    }
    return { pts, turnAt, side }
  }

  private advance() {
    const g = this.g
    let next: number | undefined
    if (this.autopilot && !this.queue.length) next = this.autoStep()
    if (next === undefined && this.queue.length) {
      next = this.queue.shift()!
      if (this.circle) this.circle.done++
    }
    if (next === undefined) {
      this.circle = null
      const opts = g.options(this.cur)
      const c = this.choose(this.cur, opts, this.turn)
      this.turn = c.turn
      const path = opts[c.i].path
      next = path[0]
      this.queue = path.slice(1)
      if (path.length > 1) this.circle = { opts, sel: c.i, done: 1 }
    }
    const node = g.from(next)
    const tail = this.s - this.length
    // Skip the newest piece: it ends at this node by definition.
    const passing = g.lone[this.cur >> 1] || g.lone[next >> 1]
    for (let i = this.trail.length - 1; i >= 1 && !passing; i--) {
      const p = this.trail[i]
      if (p.s <= tail) break
      if (g.from(p.d) === node) {
        this.dead = { street: this.street }
        return
      }
    }
    this.cur = next
    this.pos = 0
    this.trail.push({ d: next, from: 0, to: 0, s: this.s })
    const name = this.street
    if (name && !this.streets.has(name)) this.streets.set(name, this.s)
  }

  /** Follows the shortest route to the food; used for the demo behind the menu. */
  private autoStep(): number | undefined {
    const g = this.g
    const { cost, prev } = g.route(this.cur, (d) => !g.lone[d >> 1] && this.occupied(d >> 1, 0, g.edge(d).len), this.food.edge)
    const id = this.food.edge
    let d = cost[id * 2] <= cost[id * 2 + 1] ? id * 2 : id * 2 + 1
    if (!Number.isFinite(cost[d])) return g.next(this.cur).find((s) => g.core[s] && (g.lone[s >> 1] || !this.occupied(s >> 1, 0, g.edge(s).len)))
    while (prev[d] !== this.cur) d = prev[d]
    return d
  }

  /** Is any part of the body on this stretch of an edge? */
  occupied(edge: number, lo: number, hi: number, skipLast = false): boolean {
    const tail = this.s - this.length
    const last = this.trail.length - (skipLast ? 2 : 1)
    const len = this.g.edges[edge].len
    for (let i = last; i >= 0; i--) {
      const p = this.trail[i]
      if (p.s + p.to - p.from <= tail) break
      if (p.d >> 1 !== edge) continue
      const from = Math.max(p.from, p.from + tail - p.s)
      const a = p.d & 1 ? len - p.to : from
      const b = p.d & 1 ? len - from : p.to
      if (a < hi && b > lo) return true
    }
    return false
  }

  update(dt: number) {
    if (this.dead || this.won) return
    this.time += dt
    let move = this.speed * dt
    while (move > 0 && !this.dead && !this.won) {
      const e = this.g.edge(this.cur)
      // Short steps so that nothing is jumped over.
      const step = Math.min(move, 2, e.len - this.pos)
      const before = this.pos
      this.pos += step
      this.s += step
      this.trail[this.trail.length - 1].to = this.pos
      this.length = Math.min(this.target, this.length + step * (this.s < START_LENGTH ? 1 : 0.6))
      move -= step
      const a = this.cur & 1 ? e.len - this.pos : before
      const b = this.cur & 1 ? e.len - before : this.pos
      if (step > 0 && !this.g.lone[e.id] && this.occupied(e.id, a, b, true)) {
        this.dead = { street: this.street }
        break
      }
      const h = this.head
      const i = this.foods.findIndex((f) => dist(h, f.at) < EAT_RADIUS)
      if (i >= 0) {
        this.eaten++
        this.target += this.growth
        const [f] = this.foods.splice(i, 1)
        this.aim()
        this.onEat?.(f)
      }
      if (e.len - this.pos < 1e-6) this.advance()
      else if (step === 0) break
    }
    if (!this.autopilot) this.aim()
    const tail = Math.min(this.s - this.length - 5, this.s - MEMORY)
    while (this.trail.length > 1 && this.trail[1].s < tail) this.trail.shift()
  }

  /** Point on the body, `back` metres behind the head. */
  bodyAt(back: number): { p: Pt; tunnel: boolean } {
    const s = this.s - back
    let i = this.trail.length - 1
    while (i > 0 && this.trail[i].s > s) i--
    const p = this.trail[i]
    return { p: this.g.at(p.d, Math.max(p.from + s - p.s, p.from)), tunnel: !!this.g.edge(p.d).road.tunnel }
  }
}
