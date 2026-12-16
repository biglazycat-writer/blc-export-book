import type { CardSlide } from './slide-types'

/** Grid spacing in percent of the page. Shared by the guide overlay and snapping. */
export const SNAP_GRID_STEP = 2
/** Maximum distance (percent) at which an edge/centre is pulled onto a target. */
export const SNAP_THRESHOLD = 0.9

export interface SnapGuides {
  /** Vertical guide position in percent, or null when no vertical snap is active. */
  v: number | null
  /** Horizontal guide position in percent, or null when no horizontal snap is active. */
  h: number | null
}

export const NO_SNAP_GUIDES: SnapGuides = { v: null, h: null }

export interface SnapMoveInput {
  x: number
  y: number
  width: number
  height: number
}

export interface SnapMoveResult {
  x: number
  y: number
  guides: SnapGuides
}

interface SnapTarget {
  value: number
  /** Lower wins ties: other elements (0) > page centre/edges (1) > grid (2). */
  priority: number
}

function gridTargets(): SnapTarget[] {
  const targets: SnapTarget[] = []
  for (let value = 0; value <= 100 + 1e-9; value += SNAP_GRID_STEP) {
    targets.push({ value: Math.round(value * 100) / 100, priority: 2 })
  }
  // Page centre and edges are stronger cues than an arbitrary grid line.
  for (const value of [0, 50, 100]) targets.push({ value, priority: 1 })
  return targets
}

/**
 * Snaps the element's start, centre or end onto a target when within
 * `threshold`. Returns the adjusted start and the guide position to show.
 */
function snapAxis(
  base: number,
  size: number,
  targets: SnapTarget[],
  threshold: number,
): { value: number; guide: number } | null {
  let best: { value: number; guide: number; distance: number; priority: number } | null = null
  for (const offset of [0, size / 2, size]) {
    const anchor = base + offset
    for (const target of targets) {
      const distance = Math.abs(target.value - anchor)
      if (distance > threshold) continue
      const value = target.value - offset
      if (value < -0.001 || value + size > 100.001) continue
      const better = !best
        || distance < best.distance - 1e-9
        || (Math.abs(distance - best.distance) <= 1e-9 && target.priority < best.priority)
      if (better) best = { value, guide: target.value, distance, priority: target.priority }
    }
  }
  if (!best) return null
  return {
    value: Math.max(0, Math.min(100 - size, best.value)),
    guide: best.guide,
  }
}

/**
 * Computes a snapped position while dragging an element. Targets are the 2%
 * guide grid, the page centre/edges, and the edges and centres of the other
 * elements on the slide.
 */
export function snapElementMove(
  element: SnapMoveInput,
  slide: CardSlide,
  excludeId: string,
  threshold = SNAP_THRESHOLD,
): SnapMoveResult {
  const xTargets = gridTargets()
  const yTargets = gridTargets()
  for (const other of slide.elements) {
    if (other.id === excludeId) continue
    for (const value of [other.x, other.x + other.width / 2, other.x + other.width]) {
      xTargets.push({ value, priority: 0 })
    }
    for (const value of [other.y, other.y + other.height / 2, other.y + other.height]) {
      yTargets.push({ value, priority: 0 })
    }
  }

  const snappedX = snapAxis(element.x, element.width, xTargets, threshold)
  const snappedY = snapAxis(element.y, element.height, yTargets, threshold)
  return {
    x: snappedX ? snappedX.value : Math.max(0, Math.min(100 - element.width, element.x)),
    y: snappedY ? snappedY.value : Math.max(0, Math.min(100 - element.height, element.y)),
    guides: {
      v: snappedX ? snappedX.guide : null,
      h: snappedY ? snappedY.guide : null,
    },
  }
}
