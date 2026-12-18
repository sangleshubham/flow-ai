import type { LayoutPoint } from '@illus/core'

/** Bend around ELK's orthogonal corners while keeping the same ports and straight runs. */
export function edgePath(points: LayoutPoint[]): string {
  const path = points.filter(
    (p, i) => i === 0 || p.x !== points[i - 1]!.x || p.y !== points[i - 1]!.y,
  )
  return path
    .map(({ x, y }, i) => {
      const prev = path[i - 1]
      const next = path[i + 1]
      if (!prev) return `M${x} ${y}`
      if (!next) return `L${x} ${y}`
      const before = Math.hypot(prev.x - x, prev.y - y)
      const after = Math.hypot(next.x - x, next.y - y)
      const r = Math.min(8, before / 2, after / 2)
      const towards = (other: LayoutPoint, distance: number) =>
        `${x + ((other.x - x) * r) / distance} ${
          y + ((other.y - y) * r) / distance
        }`
      return `L${towards(prev, before)} Q${x} ${y} ${towards(next, after)}`
    })
    .join(' ')
}
