import type { AeroMapPoint } from './aero-knowledge-map-layout'

export type AeroMapName = { key: string; text: string; x: number; y: number; area: boolean }

const CHAR_PX = 6
const LINE_PX = 13

/** Keeps the names that have room, in the order given. A name's box is estimated, not measured. */
export function roomForAeroMapNames(
  names: readonly AeroMapName[],
  stars: readonly (AeroMapPoint & { radius: number })[],
  width: number
): AeroMapName[] {
  const kept: { left: number; right: number; y: number }[] = []
  return names.filter(({ text, x, y }) => {
    const half = (text.length * CHAR_PX) / 2
    const box = { left: x - half, right: x + half, y }
    const free =
      box.left >= 0 &&
      box.right <= width &&
      !kept.some(
        (other) =>
          Math.abs(other.y - y) < LINE_PX && other.left < box.right && box.left < other.right
      ) &&
      !stars.some(
        (star) =>
          star.x + star.radius > box.left &&
          star.x - star.radius < box.right &&
          Math.abs(star.y - (y - LINE_PX / 3)) < star.radius + LINE_PX / 3
      )
    if (free) {
      kept.push(box)
    }
    return free
  })
}
