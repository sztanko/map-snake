import type { Map as MapLibre } from 'maplibre-gl'
import { heading, wrap180, type Projection, type Pt } from './geo.ts'
import type { Game } from './game.ts'
import { pxPerMetre } from './mapstyle.ts'

export type View = 'chase' | 'north' | 'whole'
/** Pixels covered by a panel. */
export interface Pad {
  left: number
  bottom: number
}
export const VIEWS: View[] = ['chase', 'north', 'whole']

/** Smoothly follows the snake in one of three views. */
export class Camera {
  view: View = 'chase'
  /** Extra zoom chosen by the player. */
  zoomBy = 0
  private x = 0
  private y = 0
  private bearing = 0
  private pitch = 0
  private zoom = 15

  /** Jumps straight to where the current view wants to be. */
  snap(map: MapLibre, game: Game, proj: Projection, pad: Pad) {
    this.step(map, game, proj, 1e6, pad)
  }

  step(map: MapLibre, game: Game, proj: Projection, dt: number, pad: Pad) {
    const el = map.getContainer()
    const w = el.clientWidth
    const h = el.clientHeight
    const small = Math.min(w, h) < 520
    const k0 = pxPerMetre(proj.lat)
    const zoomFor = (mpp: number) => Math.log2(1 / (mpp * k0))
    const size = game.g.city.size

    let target = { x: 0, y: 0, bearing: 0, pitch: 0, zoom: zoomFor((size + 130) / Math.min(w - pad.left, h - pad.bottom)) }
    if (this.view !== 'whole') {
      const head = game.head
      const chase = this.view === 'chase'
      const dir = aim(game, chase ? 26 : 60)
      const mpp = (chase ? (small ? 0.62 : 0.46) : small ? 0.85 : 0.62) * (1 + Math.min(game.speed - 40, 60) / 260)
      const ahead = (chase ? h * 0.24 : Math.min(w, h) * 0.12) * mpp
      const rad = (dir * Math.PI) / 180
      target = {
        x: head[0] + Math.sin(rad) * ahead,
        y: head[1] + Math.cos(rad) * ahead,
        bearing: chase ? dir : 0,
        pitch: chase ? 42 : 0,
        zoom: zoomFor(mpp) + this.zoomBy,
      }
    }
    const ease = (t: number) => 1 - Math.exp(-dt / t)
    const turn = wrap180(target.bearing - this.bearing)
    this.bearing = wrap180(this.bearing + turn * ease(0.55))
    // Aim along the camera's own bearing so that the head stays put while the view swings round.
    this.x += (target.x - this.x) * ease(0.32)
    this.y += (target.y - this.y) * ease(0.32)
    this.pitch += (target.pitch - this.pitch) * ease(0.5)
    this.zoom += (target.zoom - this.zoom) * ease(0.5)
    map.jumpTo({
      center: proj.toLngLat(this.x, this.y),
      bearing: this.bearing,
      pitch: this.pitch,
      zoom: this.zoom,
      padding: { left: pad.left, top: 0, right: 0, bottom: pad.bottom },
    })
  }
}

/** Direction from the head to a point a little further along the planned route. */
function aim(game: Game, ahead: number): number {
  const pts = game.plan().pts
  const from: Pt = game.bodyAt(Math.min(8, game.length)).p
  let left = ahead
  let to = pts[0]
  for (let i = 1; i < pts.length && left > 0; i++) {
    const [ax, ay] = pts[i - 1]
    const [bx, by] = pts[i]
    const l = Math.hypot(bx - ax, by - ay)
    const t = l ? Math.min(1, left / l) : 1
    to = [ax + (bx - ax) * t, ay + (by - ay) * t]
    left -= l
  }
  return heading(from, to)
}
