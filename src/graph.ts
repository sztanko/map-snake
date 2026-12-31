import { decode, type CityData, type Road } from './citydata.ts'
import { dist, heading, onBorder, wrap180, type Pt } from './geo.ts'
import { squareRect } from './osm.ts'

export interface Edge {
  id: number
  a: number
  b: number
  pts: Pt[]
  /** Cumulative length at each point. */
  cum: number[]
  len: number
  road: Road
}

/** A choice at a junction: the directed edges to follow, ending with the exit. */
export interface Option {
  path: number[]
  /** Heading change in degrees; positive is to the right. */
  angle: number
  roundabout: boolean
}

const TIERS: Set<string>[] = [
  new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'road', 'busway']),
  new Set(['service', 'pedestrian']),
  new Set(['footway', 'path', 'steps', 'cycleway', 'track', 'bridleway']),
]
/** Below this many metres of connected road we open up smaller ways too (think Venice). */
const MIN_NETWORK = 4000

/**
 * Directed road graph. A directed edge is `edge.id * 2` along the geometry and `+ 1` against it.
 * U-turns are never allowed, so roads that force one (dead ends) are closed.
 */
export class Graph {
  edges: Edge[] = []
  nodes: Pt[] = []
  isExit: boolean[] = []
  out: number[][] = []
  alive: boolean[] = []
  /** Undirected edges where food may appear: well connected, with no way to get trapped. */
  foodEdges: number[] = []
  /** Directed edges in the largest strongly connected component. */
  core: boolean[] = []
  coreLength = 0
  readonly tier: number
  readonly city: CityData

  constructor(city: CityData, tier = 0) {
    this.city = city
    this.tier = tier
    this.build()
    this.prune()
    this.findCore()
    this.findFoodEdges()
  }

  static forCity(city: CityData): Graph {
    let best = new Graph(city, 0)
    for (let t = 1; t < TIERS.length && best.coreLength < MIN_NETWORK; t++) {
      const g = new Graph(city, t)
      if (g.coreLength > best.coreLength) best = g
    }
    return best
  }

  drivable(r: Road): boolean {
    for (let i = 0; i <= this.tier; i++) if (TIERS[i].has(r.k)) return true
    return false
  }

  private build() {
    const rect = squareRect(this.city.size)
    const key = (p: Pt) => `${Math.round(p[0] * 10)},${Math.round(p[1] * 10)}`
    const roads = this.city.roads.filter((r) => this.drivable(r)).map((road) => ({ road, pts: decode(road.p) }))
    const uses = new Map<string, number>()
    for (const { pts } of roads)
      pts.forEach((p, i) => uses.set(key(p), (uses.get(key(p)) ?? 0) + (i === 0 || i === pts.length - 1 ? 2 : 1)))
    const ids = new Map<string, number>()
    const node = (p: Pt) => {
      const k = key(p)
      let id = ids.get(k)
      if (id === undefined) {
        id = this.nodes.length
        ids.set(k, id)
        this.nodes.push(p)
        this.isExit.push(onBorder(p, rect, 0.11))
        this.out.push([])
      }
      return id
    }
    for (const { road, pts } of roads) {
      let start = 0
      for (let i = 1; i < pts.length; i++) {
        if (uses.get(key(pts[i]))! < 2) continue
        const seg = pts.slice(start, i + 1)
        start = i
        const cum = [0]
        for (let j = 1; j < seg.length; j++) cum.push(cum[j - 1] + dist(seg[j - 1], seg[j]))
        const e: Edge = { id: this.edges.length, a: node(seg[0]), b: node(seg[seg.length - 1]), pts: seg, cum, len: cum[cum.length - 1], road }
        this.edges.push(e)
        this.out[e.a].push(e.id * 2)
        if (!road.o) this.out[e.b].push(e.id * 2 + 1)
        this.alive.push(true, !road.o)
      }
    }
  }

  edge = (d: number) => this.edges[d >> 1]
  from = (d: number) => (d & 1 ? this.edge(d).b : this.edge(d).a)
  to = (d: number) => (d & 1 ? this.edge(d).a : this.edge(d).b)

  /** Directed edges that can follow `d`, without U-turns. */
  next(d: number): number[] {
    const n = this.to(d)
    if (this.isExit[n]) return []
    return this.out[n].filter((s) => s !== (d ^ 1) && this.alive[s])
  }

  /** Point at `t` metres along directed edge `d`. */
  at(d: number, t: number): Pt {
    const e = this.edge(d)
    if (d & 1) t = e.len - t
    t = Math.min(Math.max(t, 0), e.len)
    const { cum, pts } = e
    let i = 1
    while (i < cum.length - 1 && cum[i] < t) i++
    const span = cum[i] - cum[i - 1]
    const k = span ? (t - cum[i - 1]) / span : 0
    const a = pts[i - 1]
    const b = pts[i]
    return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]
  }

  private headingOut(d: number) {
    return heading(this.at(d, 0), this.at(d, Math.min(14, this.edge(d).len)))
  }
  private headingIn(d: number) {
    const l = this.edge(d).len
    return heading(this.at(d, Math.max(0, l - 14)), this.at(d, l))
  }

  /** Choices at the end of `d`, sorted from leftmost to rightmost. */
  options(d: number): Option[] {
    const next = this.next(d)
    const inH = this.headingIn(d)
    const onCircle = !!this.edge(d).road.r
    const ring = onCircle ? undefined : next.find((s) => this.edge(s).road.r)
    let opts: Option[] = next
      .filter((s) => s !== ring)
      .map((s) => ({ path: [s], angle: wrap180(this.headingOut(s) - inH), roundabout: false }))
    if (opts.length > 1) {
      // Hairpins back along the other carriageway are not something anyone means by "right".
      const sane = opts.filter((o) => Math.abs(o.angle) <= 160)
      if (sane.length) opts = sane
    }
    opts.sort((a, b) => a.angle - b.angle)
    if (ring === undefined) return opts

    // Treat the whole roundabout as one junction whose exits are ordered as they are passed.
    const exits: Option[] = []
    const walked: number[] = []
    let turning = 0
    let cur: number | undefined = ring
    while (cur !== undefined && !walked.includes(cur) && walked.length < 80) {
      walked.push(cur)
      const here = this.next(cur)
      const inside: number | undefined = here.find((s) => this.edge(s).road.r)
      for (const s of here) {
        if (this.edge(s).road.r) continue
        exits.push({ path: [...walked, s], angle: wrap180(this.headingOut(s) - inH), roundabout: true })
      }
      const pts = this.edge(cur).pts
      for (let i = 2; i < pts.length; i++) turning += wrap180(heading(pts[i - 1], pts[i]) - heading(pts[i - 2], pts[i - 1]))
      if (inside !== undefined) turning += wrap180(this.headingOut(inside) - this.headingIn(cur))
      cur = inside
    }
    if (!exits.length) exits.push({ path: [ring], angle: wrap180(this.headingOut(ring) - inH), roundabout: false })
    // Anticlockwise traffic (left turning) meets the rightmost exit first.
    if (turning < 0) exits.reverse()
    if (!opts.length) return exits
    return [...opts.filter((o) => o.angle < 0), ...exits, ...opts.filter((o) => o.angle >= 0)]
  }

  /** Index of the option that counts as "straight on". */
  straight(d: number, opts: Option[]): number {
    const cur = this.edge(d).road
    let best = 0
    let cost = Infinity
    opts.forEach((o, i) => {
      const r = this.edge(o.path[o.path.length - 1]).road
      const c = Math.abs(o.angle) - (cur.n && r.n === cur.n ? 25 : 0) - (r.k === cur.k ? 4 : 0) + (r.link && !cur.link ? 12 : 0)
      if (c < cost) {
        cost = c
        best = i
      }
    })
    return best
  }

  private prune() {
    const incoming: number[][] = this.nodes.map(() => [])
    for (let d = 0; d < this.alive.length; d++) if (this.alive[d]) incoming[this.to(d)].push(d)
    const stack = [...this.alive.keys()].filter((d) => this.alive[d])
    while (stack.length) {
      const d = stack.pop()!
      if (!this.alive[d] || this.isExit[this.to(d)] || this.next(d).length) continue
      this.alive[d] = false
      for (const p of incoming[this.from(d)]) if (this.alive[p]) stack.push(p)
    }
    // The way out of a dead end can never be driven either.
    const back = [...this.alive.keys()].filter((d) => this.alive[d])
    while (back.length) {
      const d = back.pop()!
      const n = this.from(d)
      if (!this.alive[d] || this.isExit[n] || incoming[n].some((p) => p !== (d ^ 1) && this.alive[p])) continue
      this.alive[d] = false
      back.push(...this.out[this.to(d)].filter((s) => this.alive[s]))
    }
  }

  /** Tarjan's algorithm over directed edges, written iteratively. */
  private findCore() {
    const n = this.alive.length
    const index = new Int32Array(n).fill(-1)
    const low = new Int32Array(n)
    const onStack = new Uint8Array(n)
    const stack: number[] = []
    let count = 0
    let best: number[] = []
    for (let root = 0; root < n; root++) {
      if (!this.alive[root] || index[root] >= 0) continue
      const work: { d: number; succ: number[]; i: number }[] = []
      const enter = (d: number) => {
        index[d] = low[d] = count++
        stack.push(d)
        onStack[d] = 1
        work.push({ d, succ: this.next(d), i: 0 })
      }
      enter(root)
      while (work.length) {
        const f = work[work.length - 1]
        if (f.i < f.succ.length) {
          const s = f.succ[f.i++]
          if (index[s] < 0) enter(s)
          else if (onStack[s]) low[f.d] = Math.min(low[f.d], index[s])
          continue
        }
        work.pop()
        if (work.length) {
          const p = work[work.length - 1].d
          low[p] = Math.min(low[p], low[f.d])
        }
        if (low[f.d] !== index[f.d]) continue
        const comp: number[] = []
        for (let s = -1; s !== f.d; ) {
          s = stack.pop()!
          onStack[s] = 0
          comp.push(s)
        }
        const len = comp.reduce((t, d) => t + this.edge(d).len, 0)
        if (comp.length > 1 && len > this.coreLength) {
          this.coreLength = len
          best = comp
        }
      }
    }
    this.core = new Array(n).fill(false)
    for (const d of best) this.core[d] = true
    // Two-way streets were counted once per direction.
    this.coreLength = [...new Set(best.map((d) => d >> 1))].reduce((t, e) => t + this.edges[e].len, 0)
  }

  /** Skips roads behind a bottleneck: a long snake that enters could only bite itself on the way out. */
  private findFoodEdges() {
    const use = this.edges.map((_, i) => this.core[i * 2] || this.core[i * 2 + 1])
    const adj: [number, number][][] = this.nodes.map(() => [])
    let total = 0
    this.edges.forEach((e, i) => {
      if (!use[i]) return
      adj[e.a].push([e.b, i])
      adj[e.b].push([e.a, i])
      total += e.len
    })
    const depth = new Int32Array(this.nodes.length).fill(-1)
    const low = new Int32Array(this.nodes.length)
    const below = new Float64Array(this.nodes.length)
    const parent = new Int32Array(this.nodes.length).fill(-1)
    const cut: { child: number; edge: number }[] = []
    const root = this.nodes.findIndex((_, i) => adj[i].length > 0)
    if (root < 0) return
    const work = [{ n: root, via: -1, i: 0 }]
    depth[root] = low[root] = 0
    while (work.length) {
      const f = work[work.length - 1]
      if (f.i < adj[f.n].length) {
        const [m, e] = adj[f.n][f.i++]
        if (e === f.via) continue
        if (depth[m] < 0) {
          depth[m] = low[m] = depth[f.n] + 1
          parent[m] = f.n
          work.push({ n: m, via: e, i: 0 })
        } else low[f.n] = Math.min(low[f.n], depth[m])
        if (depth[m] < depth[f.n]) below[f.n] += this.edges[e].len
        continue
      }
      work.pop()
      if (f.via >= 0) {
        const p = parent[f.n]
        low[p] = Math.min(low[p], low[f.n])
        if (low[f.n] > depth[p]) cut.push({ child: f.n, edge: f.via })
        below[p] += below[f.n] + this.edges[f.via].len
      }
    }
    const banned = new Set<number>()
    for (const { child, edge } of cut) {
      const side = below[child]
      const small = Math.min(side, total - side)
      if (small > total * 0.2) continue
      banned.add(edge)
      // Flood the smaller side.
      const start = side <= total - side ? child : parent[child]
      const seen = new Set([start])
      const q = [start]
      while (q.length)
        for (const [m, e] of adj[q.pop()!]) {
          if (e === edge) continue
          banned.add(e)
          if (!seen.has(m)) {
            seen.add(m)
            q.push(m)
          }
        }
    }
    const ok = this.edges.filter((e) => use[e.id] && !banned.has(e.id) && e.len > 8 && !e.road.tunnel).map((e) => e.id)
    this.foodEdges = ok.length > 20 ? ok : this.edges.filter((e) => use[e.id]).map((e) => e.id)
  }

  /**
   * Shortest distances from the end of `d` to the start of every directed edge.
   * With `goal` the search stops as soon as either direction of that edge is reached.
   */
  route(d: number, blocked?: (d: number) => boolean, goal = -1): { cost: Float64Array; prev: Int32Array } {
    const cost = new Float64Array(this.alive.length).fill(Infinity)
    const prev = new Int32Array(this.alive.length).fill(-1)
    const heap: [number, number][] = []
    const push = (c: number, e: number) => {
      heap.push([c, e])
      for (let i = heap.length - 1; i > 0; ) {
        const p = (i - 1) >> 1
        if (heap[p][0] <= heap[i][0]) break
        ;[heap[p], heap[i]] = [heap[i], heap[p]]
        i = p
      }
    }
    const pop = () => {
      const top = heap[0]
      const last = heap.pop()!
      if (heap.length) {
        heap[0] = last
        for (let i = 0; ; ) {
          let m = i
          for (const c of [2 * i + 1, 2 * i + 2]) if (c < heap.length && heap[c][0] < heap[m][0]) m = c
          if (m === i) break
          ;[heap[m], heap[i]] = [heap[i], heap[m]]
          i = m
        }
      }
      return top
    }
    const relax = (from: number, base: number) => {
      for (const s of this.next(from)) {
        if (blocked?.(s) || base >= cost[s]) continue
        cost[s] = base
        prev[s] = from
        push(base, s)
      }
    }
    relax(d, 0)
    while (heap.length) {
      const [c, e] = pop()
      if (e >> 1 === goal) break
      if (c <= cost[e]) relax(e, c + this.edge(e).len)
    }
    return { cost, prev }
  }
}
