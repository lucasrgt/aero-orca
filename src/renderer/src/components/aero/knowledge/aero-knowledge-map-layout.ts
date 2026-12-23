import type {
  AeroKnowledgeEdge,
  AeroKnowledgeRow
} from '../../../../../shared/aero/aero-knowledge-panel'

export type AeroMapPoint = { x: number; y: number }

const ROUNDS = 260
const REACH_SQUARED = 250_000
const LINK_LENGTH = 140

/** `lib/x` and `lib/y` are one constellation. */
export function aeroMapArea(cell: string): string {
  return cell.split('/')[0]
}

function hash(text: string): number {
  let value = 2_166_136_261
  for (let index = 0; index < text.length; index++) {
    value = Math.imul(value ^ text.charCodeAt(index), 16_777_619)
  }
  return value >>> 0
}

function onCircle(turn: number, radius: number): AeroMapPoint {
  return { x: Math.cos(turn * Math.PI * 2) * radius, y: Math.sin(turn * Math.PI * 2) * radius }
}

/** AF `cstLayout`: a force layout seeded by the note ids, so the map looks the same each time it opens. */
export function layoutAeroKnowledgeMap(
  rows: readonly AeroKnowledgeRow[],
  edges: readonly AeroKnowledgeEdge[]
): Map<string, AeroMapPoint> {
  const points = rows.map(({ id }) => {
    const seed = hash(id)
    return onCircle((seed % 3600) / 3600, 320 + (seed % 240))
  })
  const byId = new Map(rows.map(({ id }, index) => [id, points[index]]))
  const areas = [...new Set(rows.map(({ cell }) => aeroMapArea(cell)))].sort()
  const anchors = new Map(
    areas.map((area, index) => [area, onCircle(index / areas.length, areas.length > 1 ? 420 : 0)])
  )
  for (let round = 0; round < ROUNDS; round++) {
    const cooling = 1 - round / ROUNDS
    for (let i = 0; i < points.length; i++) {
      for (let j = i + 1; j < points.length; j++) {
        const dx = points[i].x - points[j].x
        const dy = points[i].y - points[j].y
        const squared = Math.max(1, dx * dx + dy * dy)
        if (squared > REACH_SQUARED) {
          continue
        }
        const push = (2600 / squared / Math.sqrt(squared)) * cooling
        points[i].x += dx * push
        points[i].y += dy * push
        points[j].x -= dx * push
        points[j].y -= dy * push
      }
    }
    for (const { from, to } of edges) {
      const a = byId.get(from)
      const b = byId.get(to)
      if (!a || !b || a === b) {
        continue
      }
      const dx = b.x - a.x
      const dy = b.y - a.y
      const length = Math.hypot(dx, dy) || 1
      const pull = ((length - LINK_LENGTH) / length) * 0.05 * cooling
      a.x += dx * pull
      a.y += dy * pull
      b.x -= dx * pull
      b.y -= dy * pull
    }
    rows.forEach(({ cell }, index) => {
      const anchor = anchors.get(aeroMapArea(cell)) ?? { x: 0, y: 0 }
      const point = points[index]
      point.x += ((anchor.x - point.x) * 0.012 - point.x * 0.002) * cooling
      point.y += ((anchor.y - point.y) * 0.012 - point.y * 0.002) * cooling
    })
  }
  return byId
}
