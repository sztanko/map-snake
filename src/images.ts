import type { Map as MapLibre } from 'maplibre-gl'
import type { Theme } from './theme.ts'

const svgs = import.meta.glob<string>(
  '/node_modules/@mapbox/maki/icons/{rail-metro,rail,rail-light,ferry,museum,art-gallery,zoo,aquarium,viewpoint,castle,monument,historic,attraction,theatre,cinema,library,town-hall,college,school,hospital,embassy,shop,religious-christian,religious-muslim,religious-jewish,religious-buddhist,religious-shinto,place-of-worship,beer,cafe,restaurant,fast-food,ice-cream,lodging}.svg',
  { query: '?raw', import: 'default', eager: true },
)
const SCALE = 3

function canvas(size: number) {
  const c = document.createElement('canvas')
  c.width = c.height = size * SCALE
  const x = c.getContext('2d')!
  x.scale(SCALE, SCALE)
  return { x, done: () => x.getImageData(0, 0, c.width, c.height) }
}

async function badge(icon: string, colour: string, ring: string): Promise<ImageData | null> {
  const svg = svgs[`/node_modules/@mapbox/maki/icons/${icon}.svg`]
  if (!svg) return null
  const img = new Image()
  img.src = `data:image/svg+xml,${encodeURIComponent(svg.replace('<svg', `<svg fill="${ring}"`))}`
  await img.decode()
  const { x, done } = canvas(22)
  x.beginPath()
  x.arc(11, 11, 10, 0, 7)
  x.fillStyle = colour
  x.fill()
  x.lineWidth = 1.4
  x.strokeStyle = ring
  x.stroke()
  x.drawImage(img, 5, 5, 12, 12)
  return done()
}

function draw(id: string, t: Theme): ImageData | null {
  if (id === 'oneway') {
    const { x, done } = canvas(20)
    x.strokeStyle = x.fillStyle = t.arrow
    x.lineWidth = 2
    x.beginPath()
    x.moveTo(2, 10)
    x.lineTo(13, 10)
    x.stroke()
    x.beginPath()
    x.moveTo(18.5, 10)
    x.lineTo(11, 5.6)
    x.lineTo(11, 14.4)
    x.fill()
    return done()
  }
  if (id === 'pattern-water') {
    const { x, done } = canvas(64)
    x.strokeStyle = t.shore
    x.lineWidth = 1
    x.lineCap = 'round'
    for (const [px, py] of [[8, 14], [40, 30], [16, 50]]) {
      x.beginPath()
      x.moveTo(px, py)
      x.quadraticCurveTo(px + 3.5, py - 3.5, px + 7, py)
      x.quadraticCurveTo(px + 10.5, py + 3.5, px + 14, py)
      x.stroke()
    }
    return done()
  }
  if (id === 'pattern-wood') {
    const { x, done } = canvas(36)
    x.fillStyle = t.tree[0]
    for (const [px, py, r] of [[8, 9, 3.4], [26, 16, 4], [13, 27, 3]]) {
      x.beginPath()
      x.arc(px, py, r, 0, 7)
      x.fill()
    }
    return done()
  }
  return null
}

/** Draws style images the first time the map asks for them. */
export function supplyImages(map: MapLibre, theme: () => Theme) {
  map.setMissingStyleImageResolver(async (id) => {
    const t = theme()
    const [icon, group] = id.split('|')
    const img = group ? await badge(icon, t.poi[group], t.id === 'day' ? '#ffffff' : '#101820') : draw(id, t)
    if (img && !map.hasImage(id)) map.addImage(id, img, { pixelRatio: SCALE })
  })
}
