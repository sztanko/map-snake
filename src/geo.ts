/** Planar geometry in metres. x points east, y points north, origin at the map centre. */
export type Pt = [number, number]

export interface Rect {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

const M_PER_DEG = 111319.4908

/** Local equirectangular projection. Error is far below a metre at the sizes we play on. */
export class Projection {
  readonly lat: number
  readonly lon: number
  private readonly kx: number
  constructor(lat: number, lon: number) {
    this.lat = lat
    this.lon = lon
    this.kx = M_PER_DEG * Math.cos((lat * Math.PI) / 180)
  }
  toXY(lat: number, lon: number): Pt {
    return [(lon - this.lon) * this.kx, (lat - this.lat) * M_PER_DEG]
  }
  toLngLat(x: number, y: number): [number, number] {
    return [this.lon + x / this.kx, this.lat + y / M_PER_DEG]
  }
}

export const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1])

/** Compass-style heading in degrees: 0 = north, 90 = east. */
export const heading = (a: Pt, b: Pt) => (Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI

/** Wraps an angle to (-180, 180]. Positive means "to the right". */
export function wrap180(a: number): number {
  a = ((a % 360) + 360) % 360
  return a > 180 ? a - 360 : a
}

export const inside = (p: Pt, r: Rect) =>
  p[0] >= r.minX && p[0] <= r.maxX && p[1] >= r.minY && p[1] <= r.maxY

export function onBorder(p: Pt, r: Rect, eps = 0.06): boolean {
  return (
    Math.abs(p[0] - r.minX) < eps ||
    Math.abs(p[0] - r.maxX) < eps ||
    Math.abs(p[1] - r.minY) < eps ||
    Math.abs(p[1] - r.maxY) < eps
  )
}

/** Liang–Barsky. Returns the parameter interval of a→b inside the rectangle. */
function clipSegment(a: Pt, b: Pt, r: Rect): [number, number] | null {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  let t0 = 0
  let t1 = 1
  const edges: [number, number][] = [
    [-dx, a[0] - r.minX],
    [dx, r.maxX - a[0]],
    [-dy, a[1] - r.minY],
    [dy, r.maxY - a[1]],
  ]
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return null
    } else {
      const t = q / p
      if (p < 0) t0 = Math.max(t0, t)
      else t1 = Math.min(t1, t)
      if (t0 > t1) return null
    }
  }
  return [t0, t1]
}

/** Clips a polyline to the rectangle; the result may have several pieces. */
export function clipLine(pts: Pt[], r: Rect): Pt[][] {
  const out: Pt[][] = []
  let cur: Pt[] = []
  const flush = () => {
    if (cur.length > 1) out.push(cur)
    cur = []
  }
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i]
    const b = pts[i + 1]
    const t = clipSegment(a, b, r)
    if (!t || t[1] - t[0] <= 0) {
      if (!t || t[0] > 0) flush()
      continue
    }
    const lerp = (k: number): Pt => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]
    if (t[0] > 0) flush()
    if (!cur.length) cur.push(t[0] > 0 ? lerp(t[0]) : a)
    cur.push(t[1] < 1 ? lerp(t[1]) : b)
    if (t[1] < 1) flush()
  }
  flush()
  return out
}

/** Sutherland–Hodgman against the rectangle. Takes and returns an unclosed ring. */
export function clipRing(ring: Pt[], r: Rect): Pt[] {
  const sides: [(p: Pt) => number][] = [
    [(p) => p[0] - r.minX],
    [(p) => r.maxX - p[0]],
    [(p) => p[1] - r.minY],
    [(p) => r.maxY - p[1]],
  ]
  let pts = ring
  for (const [f] of sides) {
    if (!pts.length) break
    const next: Pt[] = []
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]
      const b = pts[(i + 1) % pts.length]
      const fa = f(a)
      const fb = f(b)
      if (fa >= 0) next.push(a)
      if (fa >= 0 !== fb >= 0) {
        const k = fa / (fa - fb)
        next.push([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k])
      }
    }
    pts = next
  }
  return pts
}

export function signedArea(ring: Pt[]): number {
  let s = 0
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    s += a[0] * b[1] - b[0] * a[1]
  }
  return s / 2
}

export function pointInRing(p: Pt, ring: Pt[]): boolean {
  let c = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]
    const b = ring[j]
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0])
      c = !c
  }
  return c
}

export function centroid(ring: Pt[]): Pt {
  let x = 0
  let y = 0
  let s = 0
  const o = ring[0]
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    const c = (a[0] - o[0]) * (b[1] - o[1]) - (b[0] - o[0]) * (a[1] - o[1])
    x += (a[0] + b[0] - 2 * o[0]) * c
    y += (a[1] + b[1] - 2 * o[1]) * c
    s += c
  }
  if (Math.abs(s) < 1e-6) return o
  return [o[0] + x / (3 * s), o[1] + y / (3 * s)]
}

/** Joins polylines that share end points into longer chains (closed when first equals last). */
export function joinLines(lines: Pt[][], directed = false): Pt[][] {
  const key = (p: Pt) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`
  const pool = lines.filter((l) => l.length > 1).map((l) => l.slice())
  const out: Pt[][] = []
  while (pool.length) {
    let cur = pool.pop()!
    for (let grew = true; grew && key(cur[0]) !== key(cur[cur.length - 1]); ) {
      grew = false
      for (let i = 0; i < pool.length; i++) {
        const l = pool[i]
        const head = key(cur[0])
        const tail = key(cur[cur.length - 1])
        if (key(l[0]) === tail) cur = cur.concat(l.slice(1))
        else if (key(l[l.length - 1]) === head) cur = l.concat(cur.slice(1))
        else if (!directed && key(l[l.length - 1]) === tail) cur = cur.concat(l.reverse().slice(1))
        else if (!directed && key(l[0]) === head) cur = l.reverse().concat(cur.slice(1))
        else continue
        pool.splice(i, 1)
        grew = true
        break
      }
    }
    out.push(cur)
  }
  return out
}

/** Clockwise distance along the rectangle border, starting at the north-west corner. */
function borderParam(p: Pt, r: Rect): number {
  const w = r.maxX - r.minX
  const h = r.maxY - r.minY
  const d = [r.maxY - p[1], r.maxX - p[0], p[1] - r.minY, p[0] - r.minX].map(Math.abs)
  const side = d.indexOf(Math.min(...d))
  if (side === 0) return p[0] - r.minX
  if (side === 1) return w + (r.maxY - p[1])
  if (side === 2) return w + h + (r.maxX - p[0])
  return 2 * w + h + (p[1] - r.minY)
}

/**
 * Turns OSM coastlines (land on the left, water on the right) into sea polygons for the rectangle.
 * Returns polygons as [outer, ...holes].
 */
export function seaPolygons(coast: Pt[][], r: Rect): Pt[][][] {
  const chains = joinLines(coast, true)
  const open: Pt[][] = []
  const islands: Pt[][] = []
  const outers: Pt[][] = []
  for (const c of chains) {
    const closed = dist(c[0], c[c.length - 1]) < 0.02
    if (closed && c.every((p) => inside(p, r))) {
      const ring = c.slice(0, -1)
      if (signedArea(ring) > 0) islands.push(ring)
      else outers.push(ring)
      continue
    }
    let pieces = clipLine(c, r)
    // A closed ring that starts inside the map is cut at its arbitrary start point; heal it.
    if (closed && pieces.length > 1) pieces = joinLines(pieces, true)
    for (const p of pieces) if (onBorder(p[0], r) && onBorder(p[p.length - 1], r)) open.push(p)
  }
  if (!open.length && !outers.length && !islands.length) return []

  const w = r.maxX - r.minX
  const h = r.maxY - r.minY
  const per = 2 * (w + h)
  const corners: [number, Pt][] = [
    [0, [r.minX, r.maxY]],
    [w, [r.maxX, r.maxY]],
    [w + h, [r.maxX, r.minY]],
    [2 * w + h, [r.minX, r.minY]],
  ]
  const left = open.map((l) => ({ l, s: borderParam(l[0], r), e: borderParam(l[l.length - 1], r) }))
  while (left.length) {
    const first = left.pop()!
    const ring = first.l.slice()
    let at = first.e
    for (;;) {
      // Water is on the right, so the sea ring runs clockwise along the border to the next chain.
      const gap = (s: number) => (((s - at) % per) + per) % per
      let next = -1
      let best = gap(first.s)
      left.forEach((c, i) => {
        if (gap(c.s) < best) {
          best = gap(c.s)
          next = i
        }
      })
      corners
        .map(([s, p]) => [gap(s), p] as [number, Pt])
        .filter(([g]) => g > 0 && g < best)
        .sort((a, b) => a[0] - b[0])
        .forEach(([, p]) => ring.push(p))
      if (next < 0) break
      const [c] = left.splice(next, 1)
      ring.push(...c.l)
      at = c.e
    }
    outers.push(ring)
  }
  if (!outers.length) outers.push(corners.map((c) => c[1]))
  return outers.map((o) => [o, ...islands.filter((i) => pointInRing(i[0], o))])
}

/**
 * Builds polygons from the bare outlines of a multipolygon, whatever their direction or role: every
 * outline is a change between inside and outside. `corner` says which of the two holds at the
 * north-west corner. Outlines that never touch the rectangle may be missing.
 */
export function evenOddPolygons(lines: Pt[][], r: Rect, corner: boolean): Pt[][][] {
  const rings: Pt[][] = []
  const open: Pt[][] = []
  for (const c of joinLines(lines)) {
    const closed = c.length > 3 && dist(c[0], c[c.length - 1]) < 0.02
    if (closed && c.every((p) => inside(p, r))) {
      rings.push(c.slice(0, -1))
      continue
    }
    let cut = clipLine(c, r)
    if (closed && cut.length > 1) cut = joinLines(cut)
    open.push(...cut)
  }
  const w = r.maxX - r.minX
  const h = r.maxY - r.minY
  const corners: [number, Pt][] = [
    [0, [r.minX, r.maxY]], [w, [r.maxX, r.maxY]], [w + h, [r.maxX, r.minY]], [2 * w + h, [r.minX, r.minY]],
  ]
  // A line that stops in the middle of the map belongs to a broken outline.
  const sound = open.every((l) => onBorder(l[0], r) && onBorder(l[l.length - 1], r))
  if (sound && open.length) {
    const ends = open
      .flatMap((l, i) => [l[0], l[l.length - 1]].map((p, k) => ({ i, k, s: borderParam(p, r) })))
      .sort((a, b) => a.s - b.s)
    // Between neighbouring ends the border is alternately inside and outside.
    const n = ends.length
    const opens = (at: number) => (at % 2 === 1) === corner
    const done = new Set<number>()
    for (let start = 0; start < n; start++) {
      if (done.has(start)) continue
      const ring: Pt[] = []
      for (let at = start; !done.has(at); ) {
        const { i, k } = ends[at]
        const other = ends.findIndex((e) => e.i === i && e.k !== k)
        done.add(at).add(other)
        ring.push(...(k ? open[i].slice().reverse() : open[i]))
        const forward = opens(other)
        const next = (forward ? other + 1 : other - 1 + n) % n
        const per = 2 * (w + h)
        const gap = (s: number) => ((forward ? s - ends[other].s : ends[other].s - s) % per + per) % per
        const end = gap(ends[next].s)
        ring.push(...corners
          .map(([s, p]) => [gap(s), p] as [number, Pt])
          .filter(([g]) => g > 0 && g < end)
          .sort((a, b) => a[0] - b[0])
          .map(([, p]) => p))
        at = next
      }
      if (ring.length > 2) rings.push(ring)
    }
  } else if (corner) rings.push(corners.map((c) => c[1]))

  const sorted = rings.map((ring) => ({ ring, a: Math.abs(signedArea(ring)) })).sort((a, b) => b.a - a.a)
  const out: Pt[][][] = []
  sorted.forEach(({ ring }, i) => {
    const around = sorted.slice(0, i).filter((o) => pointInRing(ring[0], o.ring))
    if (around.length % 2 === 0) out.push([ring])
    else out.find((o) => o[0] === around[around.length - 1].ring)?.push(ring)
  })
  return out
}

/** Douglas–Peucker on an unclosed ring; `tol` in metres. */
export function simplifyRing(ring: Pt[], tol: number): Pt[] {
  if (ring.length < 5) return ring
  const keep = new Uint8Array(ring.length + 1)
  const at = (i: number) => ring[i % ring.length]
  let far = 0
  ring.forEach((p, i) => { if (dist(p, ring[0]) > dist(ring[far], ring[0])) far = i })
  if (!far) return ring
  keep[0] = keep[far] = 1
  const stack: [number, number][] = [[0, far], [far, ring.length]]
  while (stack.length) {
    const [a, b] = stack.pop()!
    const [ax, ay] = at(a)
    const dx = at(b)[0] - ax
    const dy = at(b)[1] - ay
    const len = Math.hypot(dx, dy) || 1e-9
    let worst = tol
    let split = -1
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((at(i)[0] - ax) * dy - (at(i)[1] - ay) * dx) / len
      if (d > worst) {
        worst = d
        split = i
      }
    }
    if (split > 0) {
      keep[split] = 1
      stack.push([a, split], [split, b])
    }
  }
  const out = ring.filter((_, i) => keep[i])
  return out.length < 3 ? ring : out
}
