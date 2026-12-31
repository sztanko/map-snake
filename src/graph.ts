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
  new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'road', 'busway',
    'service', 'pedestrian', 'track']),
  new Set(['footway', 'path', 'steps', 'cycleway', 'bridleway']),
]
/** Yards, alleys and farm tracks: open to the snake, but not where a game should start. */
export const isSmall = (r: Road) => r.k === 'service' || r.k === 'track'
/** Below this many metres of connected road we open up footpaths too (think Venice). */
const MIN_NETWORK = 4000
/** A loop shorter than this at the end of a road is still a cul-de-sac. */
const SMALL_LOOP = 400

/**
 * Directed road graph. A directed edge is `edge.id * 2` along the geometry and `+ 1` against it.
 * The snake turns round only at dead ends. Every road from which it could not come back is closed:
 * those that only lead off the map, and one-way streets to nowhere.
 */
export class Graph {
  edges: Edge[] = []
  nodes: Pt[] = []
  /** Nodes on the map's edge, and those from where the road only goes on to it. Nothing turns round there. */
  private offMap: boolean[] = []
  out: number[][] = []
  alive: boolean[] = []
  /** Edges that are the only way in and out of somewhere. The snake may pass itself there. */
  lone: boolean[] = []
  /** Undirected edges where food may appear: those the snake can reach, but not in cul-de-sacs. */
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
    this.findLone()
    this.prune()
    this.findCore()
    this.alive = this.core.slice()
    // Closed roads no longer count as a second way in.
    this.findLone()
    this.succ = this.alive.map((on, d) => (on ? this.follow(d) : []))
    this.seen = new Int32Array(this.alive.length)
    this.prev = new Int32Array(this.alive.length)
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
        this.offMap.push(onBorder(p, rect, 0.11))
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

  /** Directed edges that can follow `d`. Turning round is the only choice at a dead end, and no choice elsewhere. */
  next(d: number): number[] {
    return this.succ ? this.succ[d] : this.follow(d)
  }
  /** Filled in once it is settled which roads are open. */
  private succ: number[][] | null = null

  private follow(d: number): number[] {
    const n = this.to(d)
    const on = this.out[n].filter((s) => s !== (d ^ 1) && this.alive[s])
    if (on.length || this.offMap[n] || !this.alive[d ^ 1] || !this.lone[d >> 1]) return on
    // Stubs such as garage entrances would only add turnings nobody wants.
    const e = this.edge(d)
    return e.len >= (isSmall(e.road) ? 25 : 10) ? [d ^ 1] : on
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

  /** Bridges of the undirected graph, found with an iterative depth-first search. */
  private findLone() {
    this.lone = this.edges.map(() => false)
    const adj: [number, number][][] = this.nodes.map(() => [])
    for (const e of this.edges) {
      if (!this.alive[e.id * 2] && !this.alive[e.id * 2 + 1]) continue
      adj[e.a].push([e.b, e.id])
      adj[e.b].push([e.a, e.id])
    }
    const depth = new Int32Array(this.nodes.length).fill(-1)
    const low = new Int32Array(this.nodes.length)
    for (let root = 0; root < this.nodes.length; root++) {
      if (depth[root] >= 0) continue
      depth[root] = low[root] = 0
      const work = [{ n: root, via: -1, i: 0 }]
      while (work.length) {
        const f = work[work.length - 1]
        if (f.i < adj[f.n].length) {
          const [m, e] = adj[f.n][f.i++]
          if (e === f.via) continue
          if (depth[m] < 0) {
            depth[m] = low[m] = depth[f.n] + 1
            work.push({ n: m, via: e, i: 0 })
          } else low[f.n] = Math.min(low[f.n], depth[m])
          continue
        }
        work.pop()
        if (!work.length) continue
        const p = work[work.length - 1].n
        low[p] = Math.min(low[p], low[f.n])
        if (low[f.n] > depth[p]) this.lone[f.via] = true
      }
    }
  }

  private prune() {
    const edge = this.offMap.slice()
    for (const e of this.edges) {
      if (!edge[e.a] && !edge[e.b]) continue
      this.offMap[e.a] = this.offMap[e.b] = true
      this.alive[e.id * 2] = this.alive[e.id * 2 + 1] = false
    }
    const incoming: number[][] = this.nodes.map(() => [])
    for (let d = 0; d < this.alive.length; d++) if (this.alive[d]) incoming[this.to(d)].push(d)
    const stack = [...this.alive.keys()].filter((d) => this.alive[d])
    while (stack.length) {
      const d = stack.pop()!
      if (!this.alive[d] || this.next(d).length) continue
      this.alive[d] = false
      if (this.offMap[this.to(d)]) this.offMap[this.from(d)] = true
      for (const p of incoming[this.from(d)]) if (this.alive[p]) stack.push(p)
    }
    // Neither can a road that nothing leads into.
    const back = [...this.alive.keys()].filter((d) => this.alive[d])
    while (back.length) {
      const d = back.pop()!
      const n = this.from(d)
      if (!this.alive[d] || incoming[n].some((p) => this.alive[p] && this.next(p).includes(d))) continue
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

  private findFoodEdges() {
    const dead = this.culDeSacs()
    const use = this.edges.filter((e) => this.core[e.id * 2] || this.core[e.id * 2 + 1])
    const ok = use.filter((e) => !dead.has(e.id))
    const good = ok.filter((e) => e.len > 8 && !e.road.tunnel)
    this.foodEdges = (good.length > 5 ? good : ok.length ? ok : use).map((e) => e.id)
  }

  /**
   * Edges in dead ends, including those that finish in a little loop such as a turning circle.
   * Blocks joined by `lone` roads form a tree; its small leaves are taken off until none is left.
   */
  private culDeSacs(): Set<number> {
    const open = this.edges.filter((e) => this.alive[e.id * 2] || this.alive[e.id * 2 + 1])
    const at: Edge[][] = this.nodes.map(() => [])
    for (const e of open) {
      at[e.a].push(e)
      at[e.b].push(e)
    }
    // Blocks: everything connected without using a lone road.
    const block = new Int32Array(this.nodes.length).fill(-1)
    const edges: Edge[][] = []
    for (const { a: first } of open) {
      if (block[first] >= 0) continue
      const inside = new Set<Edge>()
      block[first] = edges.length
      const q = [first]
      while (q.length)
        for (const e of at[q.pop()!]) {
          if (this.lone[e.id]) continue
          inside.add(e)
          for (const n of [e.a, e.b]) if (block[n] < 0) q.push(n), (block[n] = edges.length)
        }
      edges.push([...inside])
    }
    // The other end of a lone road starts a block of its own, so every node has one by now, or is an end.
    for (const e of open) for (const n of [e.a, e.b]) if (block[n] < 0) block[n] = edges.push([]) - 1
    const links: Set<Edge>[] = edges.map(() => new Set())
    for (const e of open)
      if (this.lone[e.id]) {
        links[block[e.a]].add(e)
        links[block[e.b]].add(e)
      }
    const dead = new Set<number>()
    const small = (b: number) => links[b].size === 1 && edges[b].reduce((t, e) => t + e.len, 0) < SMALL_LOOP
    const todo = edges.map((_, b) => b).filter(small)
    while (todo.length) {
      const b = todo.pop()!
      if (!small(b)) continue
      const [road] = links[b]
      const next = block[road.a] === b ? block[road.b] : block[road.a]
      for (const e of [road, ...edges[b]]) dead.add(e.id)
      links[b].clear()
      links[next].delete(road)
      todo.push(next)
    }
    return dead
  }

  private hubEdge = -1
  private safety = new Map<number, boolean>()

  /** A directed edge in the well-connected part of town: the one from which most others can be visited. */
  get hub(): number {
    if (this.hubEdge >= 0) return this.hubEdge
    const middle = (id: number) => Math.hypot(...this.at(id * 2, this.edges[id].len / 2))
    const near = this.foodEdges.slice().sort((a, b) => middle(a) - middle(b))
    const pick = (list: number[], n: number) => Array.from({ length: n }, (_, i) => list[Math.floor(((i + 0.5) * list.length) / n)])
    const sample = pick(near, 20)
    let most = -1
    for (const id of pick(near.slice(0, Math.ceil(near.length / 2)), 16)) {
      const d = this.alive[id * 2] ? id * 2 : id * 2 + 1
      const n = sample.filter((e) => this.tour(e, d)).length
      if (n <= most) continue
      most = n
      this.hubEdge = d
      if (n >= 18) break
    }
    return this.hubEdge
  }

  /** Can a long snake visit this edge and get out again? */
  safe(edge: number): boolean {
    let ok = this.safety.get(edge)
    if (ok === undefined) this.safety.set(edge, (ok = !!this.tour(edge, this.hub)))
    return ok
  }

  /**
   * A round trip from `hub` along this edge and back that a snake of any length survives, or null.
   * There is none, for example, in a loop that is entered and left by the same crossing.
   */
  tour(edge: number, hub: number): number[] | null {
    for (const d of [edge * 2, edge * 2 + 1]) {
      if (!this.alive[d]) continue
      const there = this.path(hub, d)
      const out = there && this.path(d, hub, there)
      if (out && this.clean([...there, ...out.slice(1)])) return [...there, ...out.slice(1)]
      const back = this.path(d, hub)
      const into = back && this.path(hub, d, back)
      if (into && this.clean([...into, ...back.slice(1)])) return [...into, ...back.slice(1)]
    }
    return null
  }

  /** Would a snake that never ends get to the last edge of this trip without biting itself? */
  private clean(trip: number[]): boolean {
    const nodes = new Set<number>()
    const roads = new Set([trip[0] >> 1])
    for (let i = 1; i < trip.length - 1; i++) {
      const d = trip[i]
      const n = this.from(d)
      if (nodes.has(n) && !this.lone[trip[i - 1] >> 1] && !this.lone[d >> 1]) return false
      if (roads.has(d >> 1) && !this.lone[d >> 1]) return false
      nodes.add(n)
      roads.add(d >> 1)
    }
    return true
  }

  private seen = new Int32Array(0)
  private prev = new Int32Array(0)
  private round = 0

  /** Fewest-crossings path between two directed edges, both included, that keeps clear of another path. */
  private path(from: number, to: number, clear: number[] = []): number[] | null {
    if (from === to) return [from]
    const { seen, prev } = this
    const round = ++this.round
    const roads = new Set(clear.map((d) => d >> 1))
    const nodes = new Set(clear.slice(1).map((d) => this.from(d)))
    const q = [from]
    seen[from] = round
    for (let i = 0; i < q.length; i++) {
      const d = q[i]
      const met = nodes.size > 0 && nodes.has(this.to(d))
      for (const s of this.next(d)) {
        if (seen[s] === round) continue
        if ((met || (s !== to && roads.has(s >> 1))) && !this.lone[d >> 1] && !this.lone[s >> 1]) continue
        seen[s] = round
        prev[s] = d
        if (s === to) {
          const out = [s]
          while (out[out.length - 1] !== from) out.push(prev[out[out.length - 1]])
          return out.reverse()
        }
        q.push(s)
      }
    }
    return null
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
