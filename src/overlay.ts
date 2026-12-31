import type { Map as MapLibre } from 'maplibre-gl'
import type { Projection, Pt } from './geo.ts'
import { dist } from './geo.ts'
import type { Food, Game } from './game.ts'
import type { Theme } from './theme.ts'

type XY = [number, number]

/** Draws the snake, its food and the guide line on a canvas above the map. */
export class Overlay {
  readonly canvas: HTMLCanvasElement
  private readonly c: CanvasRenderingContext2D
  private readonly map: MapLibre
  private proj: Projection
  private w = 0
  private h = 0
  private scaleA = 1
  private scaleB = 0
  /** Where the camera looks from: see `inFront`. */
  private eye = { at: [0, 0] as Pt, up: [0, 1] as Pt, fall: 0 }
  /** Meals travelling down the body, as distance travelled when eaten. */
  private lumps: number[] = []

  constructor(map: MapLibre, canvas: HTMLCanvasElement, proj: Projection) {
    this.map = map
    this.canvas = canvas
    this.c = canvas.getContext('2d')!
    this.proj = proj
    this.resize()
  }

  setProjection(p: Projection) {
    this.proj = p
    this.lumps = []
  }
  ate(s: number) {
    this.lumps.push(s)
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    this.w = this.canvas.clientWidth
    this.h = this.canvas.clientHeight
    this.canvas.width = Math.round(this.w * dpr)
    this.canvas.height = Math.round(this.h * dpr)
    this.c.setTransform(dpr, 0, 0, dpr, 0, 0)
  }

  screen(p: Pt): XY {
    const q = this.map.project(this.proj.toLngLat(p[0], p[1]))
    return [q.x, q.y]
  }
  /** Pixels per metre at a height on screen. Linear in y for a tilted plane. */
  private scale = (y: number) => Math.max(this.scaleA + this.scaleB * y, 0.05)

  private calibrate(at: Pt) {
    const b = (this.map.getBearing() * Math.PI) / 180
    const right: Pt = [Math.cos(b), -Math.sin(b)]
    const up: Pt = [Math.sin(b), Math.cos(b)]
    const probe = (o: Pt) => {
      const l = this.screen([o[0] - right[0] * 5, o[1] - right[1] * 5])
      const r = this.screen([o[0] + right[0] * 5, o[1] + right[1] * 5])
      return { y: (l[1] + r[1]) / 2, k: Math.hypot(r[0] - l[0], r[1] - l[1]) / 10 }
    }
    const p = probe(at)
    const q = probe([at[0] - up[0] * 30, at[1] - up[1] * 30])
    this.scaleB = Math.abs(q.y - p.y) > 1 ? (q.k - p.k) / (q.y - p.y) : 0
    this.scaleA = p.k - this.scaleB * p.y
    // Distance from a tilted camera changes evenly along the ground, and size is one over it.
    this.eye = { at, up, fall: (1 - p.k / q.k) / 30 }
  }

  /**
   * Is this place clearly in front of the camera? Behind it, projecting turns everything upside down
   * and enormous. Distances are relative to that of the snake's head, which is 1.
   */
  private inFront(p: Pt): boolean {
    const { at, up, fall } = this.eye
    return 1 + ((p[0] - at[0]) * up[0] + (p[1] - at[1]) * up[1]) * fall > 0.3
  }

  draw(game: Game, theme: Theme, time: number, opts: { menu: string[]; guide: boolean; pointer: boolean; inset: Inset }) {
    const c = this.c
    c.clearRect(0, 0, this.w, this.h)
    this.calibrate(game.head)
    if (opts.guide && !game.dead && !game.won) this.drawGuide(game, theme, time)
    const icon = (f: Food) => opts.menu[f.kind % opts.menu.length]
    // Far to near, so that closer ones overlap those behind them.
    game.foods
      .filter((f) => this.inFront(f.at))
      .map((f) => ({ f, p: this.screen(f.at) }))
      .sort((a, b) => a.p[1] - b.p[1])
      .forEach(({ f, p }) => this.drawFood(p, icon(f), time + (f.kind % 97) / 13, f === game.food))
    this.drawSnake(game, theme, time)
    if (opts.pointer && !game.won) this.drawPointer(game, icon(game.food), opts.inset)
  }

  private drawGuide(game: Game, theme: Theme, time: number) {
    const c = this.c
    const plan = game.plan()
    if (plan.turnAt < 0) return
    const pts = plan.pts.filter((p) => this.inFront(p)).map((p) => this.screen(p))
    if (pts.length < 2) return
    const k = this.scale(pts[pts.length - 1][1])
    const width = Math.max(3.2 * k, 5)
    const path = () => {
      c.beginPath()
      pts.forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])))
    }
    const active = plan.side !== 0
    c.save()
    c.lineJoin = 'round'
    c.globalAlpha = active ? 0.95 : 0.66
    c.strokeStyle = theme.id === 'day' ? '#fff' : '#0b1118'
    c.lineWidth = width + 3
    path()
    c.stroke()
    c.strokeStyle = theme.guide
    c.lineWidth = width
    path()
    c.stroke()
    c.setLineDash([width * 0.9, width * 1.6])
    c.lineDashOffset = -(time * 40) % (width * 2.5)
    c.strokeStyle = 'rgba(255,255,255,.55)'
    c.lineWidth = width * 0.34
    path()
    c.stroke()
    c.setLineDash([])
    // Arrow head
    const end = pts[pts.length - 1]
    let j = pts.length - 2
    while (j > 0 && Math.hypot(end[0] - pts[j][0], end[1] - pts[j][1]) < 6) j--
    const a = Math.atan2(end[1] - pts[j][1], end[0] - pts[j][0])
    const s = Math.max(width * 1.7, 11)
    c.translate(end[0], end[1])
    c.rotate(a)
    c.beginPath()
    c.moveTo(s * 1.05, 0)
    c.lineTo(-s * 0.35, s * 0.85)
    c.lineTo(-s * 0.35, -s * 0.85)
    c.closePath()
    c.lineWidth = 3
    c.strokeStyle = theme.id === 'day' ? '#fff' : '#0b1118'
    c.stroke()
    c.fillStyle = theme.guide
    c.fill()
    c.restore()
  }

  private drawFood([x, y]: Pt, emoji: string, time: number, aimed: boolean) {
    const c = this.c
    if (x < -80 || y < -80 || x > this.w + 80 || y > this.h + 80) return
    const k = this.scale(y)
    const r = Math.max(9 * k, aimed ? 13 : 9)
    const flat = Math.cos((this.map.getPitch() * Math.PI) / 180)
    const pulse = (time * 0.8) % 1
    c.save()
    c.strokeStyle = '#e0321f'
    c.lineWidth = 3
    if (aimed) {
      c.globalAlpha = 1 - pulse
      c.beginPath()
      c.ellipse(x, y, r * (0.8 + pulse * 1.6), r * (0.8 + pulse * 1.6) * flat, 0, 0, 7)
      c.stroke()
    }
    c.globalAlpha = 0.28
    c.fillStyle = '#000'
    c.beginPath()
    c.ellipse(x, y, r * 0.8, r * 0.8 * flat, 0, 0, 7)
    c.fill()
    c.globalAlpha = 1
    const lift = r * (0.55 + 0.16 * Math.sin(time * 4))
    c.beginPath()
    c.arc(x, y - lift, r, 0, 7)
    c.fillStyle = '#fff'
    c.fill()
    c.lineWidth = Math.max(2, r * 0.13)
    c.strokeStyle = '#e0321f'
    c.stroke()
    this.emoji(emoji, x, y - lift, r * 1.15)
    c.restore()
  }

  private emoji(e: string, x: number, y: number, size: number) {
    const c = this.c
    c.font = `${size}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.fillStyle = '#000'
    c.fillText(e, x, y + size * 0.06)
  }

  private drawPointer(game: Game, emoji: string, inset: Inset) {
    const [x, y] = this.screen(game.food.at)
    const m = 34
    const box = { l: inset.left + m, t: inset.top + m, r: this.w - inset.right - m, b: this.h - inset.bottom - m }
    // Clearly on screen already. The corners are covered by signs, so only the middle counts at the top.
    const covered = y < inset.top && (x < this.w * 0.35 || x > this.w * 0.75)
    if (x > 22 && x < this.w - 22 && y > 22 && y < this.h - inset.bottom - 12 && !covered) return
    const c = this.c
    // Projecting is unreliable behind a tilted camera, so aim using the compass instead.
    const h = game.head
    const [hx, hy] = this.screen(h)
    const b = (this.map.getBearing() * Math.PI) / 180
    const dx = game.food.at[0] - h[0]
    const dy = game.food.at[1] - h[1]
    const a = Math.atan2(-(dx * Math.sin(b) + dy * Math.cos(b)), dx * Math.cos(b) - dy * Math.sin(b))
    const ux = Math.cos(a)
    const uy = Math.sin(a)
    const t = Math.min(
      ux > 0 ? (box.r - hx) / ux : ux < 0 ? (box.l - hx) / ux : Infinity,
      uy > 0 ? (box.b - hy) / uy : uy < 0 ? (box.t - hy) / uy : Infinity,
    )
    const px = hx + ux * Math.max(t, 60)
    const py = hy + uy * Math.max(t, 60)
    c.save()
    c.translate(px, py)
    c.save()
    c.rotate(a)
    c.beginPath()
    c.moveTo(32, 0)
    c.lineTo(17, 12)
    c.lineTo(17, -12)
    c.closePath()
    c.fillStyle = '#e0321f'
    c.fill()
    c.restore()
    c.beginPath()
    c.arc(0, 0, 19, 0, 7)
    c.fillStyle = '#fff'
    c.fill()
    c.lineWidth = 3
    c.strokeStyle = '#e0321f'
    c.stroke()
    this.emoji(emoji, 0, 0, 22)
    c.restore()
  }

  private drawSnake(game: Game, theme: Theme, time: number) {
    const c = this.c
    const L = Math.max(game.length, 1)
    const headK = this.scale(this.screen(game.head)[1])
    const step = Math.max(2.5, 3.5 / headK)
    // Sample at fixed stations along the route so the pattern does not swim.
    const raw: { p: Pt; tunnel: boolean; back: number }[] = [{ ...game.bodyAt(0), back: 0 }]
    for (let s = Math.floor(game.s / step) * step; s > game.s - L; s -= step) {
      if (game.s - s > 0.3) raw.push({ ...game.bodyAt(game.s - s), back: game.s - s })
    }
    raw.push({ ...game.bodyAt(L), back: L })
    // Round off junction corners.
    const pts = raw.map((r, i) => {
      if (i === 0 || i === raw.length - 1) return r
      const n = Math.min(2, i, raw.length - 1 - i)
      let x = 0
      let y = 0
      for (let j = -n; j <= n; j++) {
        x += raw[i + j].p[0]
        y += raw[i + j].p[1]
      }
      return { ...r, p: [x / (2 * n + 1), y / (2 * n + 1)] as Pt }
    })
    this.lumps = this.lumps.filter((l) => (game.s - l) * 2.2 < L + 20)
    const body = pts.map((q) => {
      const [x, y] = this.screen(q.p)
      const taper = Math.min(1, 0.18 + (L - q.back) / Math.min(38, L * 0.6 + 1))
      let fat = 1
      for (const l of this.lumps) fat += 0.45 * Math.exp(-(((q.back - (game.s - l) * 2.2) / 6) ** 2))
      const r = Math.max(3.3 * this.scale(y), 4.6) * taper * fat
      const m = r * 2 + 20
      const seen = this.inFront(q.p) && x > -m && y > -m && x < this.w + m && y < this.h + m
      return { x, y, r, tunnel: q.tunnel, back: q.back, seen }
    })

    const { snake } = theme
    c.save()
    c.lineCap = 'round'
    c.lineJoin = 'round'
    const pass = (colour: string, grow: number, dx = 0, dy = 0) => {
      c.strokeStyle = colour
      for (let i = body.length - 1; i > 0; i--) {
        const a = body[i]
        const b = body[i - 1]
        if (!a.seen || !b.seen || (a.tunnel && b.tunnel)) continue
        c.lineWidth = Math.max((a.r + b.r) * 1 + grow * 2, 1)
        c.beginPath()
        c.moveTo(a.x + dx, a.y + dy)
        c.lineTo(b.x + dx, b.y + dy)
        c.stroke()
      }
    }
    // Inside a tunnel only a faint, dashed trace shows.
    c.strokeStyle = snake.body
    c.setLineDash([7, 9])
    c.globalAlpha = 0.6
    c.lineWidth = body[0].r * 1.1
    c.beginPath()
    for (let i = 1; i < body.length; i++) {
      if (!body[i].seen || !body[i - 1].seen || !body[i].tunnel || !body[i - 1].tunnel) continue
      c.moveTo(body[i - 1].x, body[i - 1].y)
      c.lineTo(body[i].x, body[i].y)
    }
    c.stroke()
    c.setLineDash([])
    c.globalAlpha = 1

    const e = Math.max(1.4, body[0].r * 0.2)
    if (snake.glow) {
      c.globalAlpha = 0.5
      pass(snake.glow, e + 5)
      c.globalAlpha = 1
    } else {
      c.globalAlpha = 0.18
      pass('#000', e * 0.6, e * 1.6, e * 2)
      c.globalAlpha = 1
    }
    pass(snake.edge, e)
    pass(snake.body, 0)
    c.globalAlpha = 0.85
    c.strokeStyle = snake.back
    for (let i = body.length - 1; i > 0; i--) {
      if (!body[i].seen || !body[i - 1].seen || (body[i].tunnel && body[i - 1].tunnel)) continue
      c.lineWidth = Math.max((body[i].r + body[i - 1].r) * 0.45, 0.5)
      c.beginPath()
      c.moveTo(body[i].x, body[i].y)
      c.lineTo(body[i - 1].x, body[i - 1].y)
      c.stroke()
    }
    c.globalAlpha = 1
    // Diamonds down the back.
    c.fillStyle = snake.mark
    const gap = Math.max(9, 13 / headK)
    let prev = -1
    for (let i = body.length - 2; i > 1; i--) {
      const station = Math.floor((game.s - body[i].back) / gap)
      if (station === prev) continue
      prev = station
      const b = body[i]
      if (!b.seen || b.tunnel || b.back < 7 || b.r < 3) continue
      const a = Math.atan2(body[i - 1].y - body[i + 1].y, body[i - 1].x - body[i + 1].x)
      const s = b.r * 0.72
      c.save()
      c.translate(b.x, b.y)
      c.rotate(a)
      c.beginPath()
      c.moveTo(s * 1.25, 0)
      c.lineTo(0, s * 0.72)
      c.lineTo(-s * 1.25, 0)
      c.lineTo(0, -s * 0.72)
      c.closePath()
      c.fill()
      c.restore()
    }
    this.drawHead(game, theme, time, body)
    c.restore()
  }

  private drawHead(game: Game, theme: Theme, time: number, body: { x: number; y: number; r: number; tunnel: boolean }[]) {
    const c = this.c
    const { snake } = theme
    const hd = body[0]
    let j = 1
    while (j < body.length - 1 && Math.hypot(hd.x - body[j].x, hd.y - body[j].y) < hd.r * 1.4) j++
    const nk = body[Math.min(j, body.length - 1)]
    const a = Math.atan2(hd.y - nk.y, hd.x - nk.x)
    const r = hd.r * 1.28
    c.save()
    c.globalAlpha = hd.tunnel ? 0.6 : 1
    c.translate(hd.x, hd.y)
    c.rotate(a)
    // Tongue
    const flick = Math.max(0, Math.sin(time * 5)) * (Math.sin(time * 1.7) > -0.2 ? 1 : 0)
    if (flick > 0.05 && !game.dead) {
      c.strokeStyle = '#e0243c'
      c.lineWidth = Math.max(1.2, r * 0.16)
      const t = r * (1.2 + flick * 1.1)
      c.beginPath()
      c.moveTo(r, 0)
      c.lineTo(t, 0)
      c.lineTo(t + r * 0.4, r * 0.3)
      c.moveTo(t, 0)
      c.lineTo(t + r * 0.4, -r * 0.3)
      c.stroke()
    }
    const near = !game.dead && !game.won && dist(game.head, game.food.at) < 45
    c.beginPath()
    c.moveTo(-r * 0.9, -r * 0.72)
    c.bezierCurveTo(-r * 0.2, -r * 1.25, r * 0.7, -r * 1.05, r * 1.35, -r * 0.42)
    c.quadraticCurveTo(r * 1.62, 0, r * 1.35, r * 0.42)
    c.bezierCurveTo(r * 0.7, r * 1.05, -r * 0.2, r * 1.25, -r * 0.9, r * 0.72)
    c.closePath()
    c.lineWidth = Math.max(2.4, r * 0.3)
    c.strokeStyle = snake.edge
    c.stroke()
    c.fillStyle = snake.back
    c.fill()
    if (near) {
      c.beginPath()
      c.ellipse(r * 1.15, 0, r * 0.3, r * 0.5, 0, 0, 7)
      c.fillStyle = '#8d1424'
      c.fill()
    }
    for (const side of [-1, 1]) {
      c.beginPath()
      c.arc(r * 0.42, side * r * 0.56, r * 0.33, 0, 7)
      c.fillStyle = '#fff'
      c.fill()
      if (game.dead) {
        c.strokeStyle = '#111'
        c.lineWidth = r * 0.12
        const q = r * 0.18
        c.beginPath()
        c.moveTo(r * 0.42 - q, side * r * 0.56 - q)
        c.lineTo(r * 0.42 + q, side * r * 0.56 + q)
        c.moveTo(r * 0.42 + q, side * r * 0.56 - q)
        c.lineTo(r * 0.42 - q, side * r * 0.56 + q)
        c.stroke()
      } else {
        c.beginPath()
        c.arc(r * 0.5, side * r * 0.56, r * 0.18, 0, 7)
        c.fillStyle = '#101010'
        c.fill()
      }
    }
    c.restore()
  }
}

export interface Inset {
  left: number
  top: number
  right: number
  bottom: number
}
