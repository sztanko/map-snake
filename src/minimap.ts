import { decode } from './citydata.ts'
import type { Game } from './game.ts'
import type { Pt } from './geo.ts'
import type { Graph } from './graph.ts'
import type { Theme } from './theme.ts'

export class Minimap {
  private readonly canvas: HTMLCanvasElement
  private base: HTMLCanvasElement | null = null
  private size = 1

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
  }

  /** Pre-renders the city once; only the moving parts are redrawn after that. */
  prepare(g: Graph, theme: Theme) {
    const px = Math.round(this.canvas.clientWidth * Math.min(devicePixelRatio || 1, 2)) || 280
    this.canvas.width = this.canvas.height = px
    this.size = g.city.size
    this.base = document.createElement('canvas')
    this.base.width = this.base.height = px
    const c = this.base.getContext('2d')!
    c.fillStyle = theme.land
    c.fillRect(0, 0, px, px)
    const trace = (pts: Pt[]) => pts.forEach((p, i) => (i ? c.lineTo(...this.xy(p, px)) : c.moveTo(...this.xy(p, px))))
    for (const a of g.city.areas) {
      if (a.k !== 'water' && a.k !== 'park' && a.k !== 'wood') continue
      c.beginPath()
      a.g.forEach((r) => {
        trace(decode(r))
        c.closePath()
      })
      c.fillStyle = theme.areas[a.k]
      c.fill('evenodd')
    }
    c.strokeStyle = theme.id === 'day' ? '#8c9398' : '#5b6b7c'
    c.lineCap = 'round'
    for (const e of g.edges) {
      if (!g.alive[e.id * 2] && !g.alive[e.id * 2 + 1]) continue
      c.lineWidth = Math.max((e.road.w / this.size) * px, 0.9)
      c.beginPath()
      trace(e.pts)
      c.stroke()
    }
  }

  private xy(p: Pt, px: number): [number, number] {
    return [(p[0] / this.size + 0.5) * px, (0.5 - p[1] / this.size) * px]
  }

  draw(game: Game, theme: Theme) {
    if (!this.base) return
    const c = this.canvas.getContext('2d')!
    const px = this.canvas.width
    c.drawImage(this.base, 0, 0)
    c.strokeStyle = theme.snake.body
    c.lineWidth = px * 0.022
    c.lineCap = c.lineJoin = 'round'
    c.beginPath()
    const n = Math.max(2, Math.ceil(game.length / 12))
    for (let i = 0; i <= n; i++) c.lineTo(...this.xy(game.bodyAt((game.length * i) / n).p, px))
    c.stroke()
    const dot = (p: Pt, r: number, fill: string) => {
      c.beginPath()
      c.arc(...this.xy(p, px), px * r, 0, 7)
      c.fillStyle = fill
      c.fill()
      c.lineWidth = px * 0.012
      c.strokeStyle = '#fff'
      c.stroke()
    }
    c.fillStyle = '#e0321f'
    for (const f of game.foods) {
      c.beginPath()
      c.arc(...this.xy(f.at, px), px * 0.009, 0, 7)
      c.fill()
    }
    if (!game.won) dot(game.food.at, 0.03, '#e0321f')
    dot(game.head, 0.032, theme.snake.edge)
  }
}
