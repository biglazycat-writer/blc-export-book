import {
  clampElement, createSlide, type CardDeck, type CardElement, type CardSlide,
} from './slide-types'

export interface FlowBounds {
  /** Top of the content area, percent of page height. */
  top: number
  /** Bottom of the content area, percent of page height. */
  bottom: number
}

/** Vertical gap between flowed blocks, percent of page height (matches importer). */
export const FLOW_GAP = 2

function detach(
  deck: CardDeck,
  slideIndex: number,
  elementId: string,
  top: number,
): { removed: CardElement; rest: CardElement[] } | null {
  const slide = deck.slides[slideIndex]
  if (!slide) return null
  const removed = slide.elements.find(element => element.id === elementId)
  if (!removed) return null
  const rest = slide.elements.filter(element => element.id !== elementId)
  // Close the gap the removed block leaves: the block that followed it takes
  // its place, and everything below shifts up by the block height + that gap.
  const following = rest.filter(element => element.y > removed.y + 0.001)
  let gap = FLOW_GAP
  if (following.length) {
    const nextTop = Math.min(...following.map(element => element.y))
    gap = Math.max(0, Math.min(10, nextTop - (removed.y + removed.height)))
  }
  const shift = removed.height + gap
  const lifted = rest.map(element => (element.y > removed.y + 0.001
    ? clampElement({ ...element, y: Math.max(top, element.y - shift) })
    : element))
  return { removed, rest: lifted }
}

/**
 * Inserts `incoming` at the top of the flow on `startIndex`, pushing existing
 * blocks down and cascading anything that no longer fits onto following
 * slides. Slides are appended when the overflow runs past the last page.
 */
function insertFlow(
  slides: CardSlide[],
  startIndex: number,
  incoming: CardElement[],
  bounds: FlowBounds,
): void {
  let pending = incoming
  let index = startIndex
  let guard = 0
  while (pending.length && guard++ < 64) {
    while (index >= slides.length) {
      slides.push(createSlide({ name: `第 ${slides.length + 1} 页` }))
    }
    const slide = slides[index]!
    const blockHeight = pending.reduce((sum, element) => sum + element.height, 0) + FLOW_GAP * pending.length
    const shifted = slide.elements.map(element => ({ ...element, y: element.y + blockHeight }))
    let cursor = bounds.top
    const inserted = pending.map(element => {
      const placed = clampElement({ ...element, y: cursor })
      cursor += element.height + FLOW_GAP
      return placed
    })
    const combined = [...inserted, ...shifted]
    const overflow = combined.filter(element => element.y + element.height > bounds.bottom + 0.05)
    if (!overflow.length) {
      slides[index] = { ...slide, elements: combined }
      return
    }
    const overflowIds = new Set(overflow.map(element => element.id))
    const remaining = combined.filter(element => !overflowIds.has(element.id))
    if (!remaining.length) {
      // A single block taller than the content area cannot move any further.
      slides[index] = { ...slide, elements: combined }
      return
    }
    slides[index] = { ...slide, elements: remaining }
    pending = [...overflow].sort((a, b) => a.y - b.y)
    index += 1
  }
}

/**
 * Moves one element to the next slide, closing its gap on the current slide
 * and reflowing the target slide (cascading overflow further down).
 */
export function moveElementToNextSlide(deck: CardDeck, elementId: string, bounds: FlowBounds): CardDeck {
  const index = deck.activeSlide
  const detached = detach(deck, index, elementId, bounds.top)
  if (!detached) return deck
  const slides = deck.slides.map(slide => ({ ...slide, elements: [...slide.elements] }))
  slides[index] = { ...slides[index]!, elements: detached.rest }
  if (index + 1 >= slides.length) {
    slides.push(createSlide({ name: `第 ${slides.length + 1} 页` }))
  }
  insertFlow(slides, index + 1, [{ ...detached.removed }], bounds)
  return { ...deck, slides }
}

/**
 * Moves one element to the previous slide: appends it after the last block
 * when it fits, otherwise inserts it at the top and cascades overflow back.
 */
export function moveElementToPrevSlide(deck: CardDeck, elementId: string, bounds: FlowBounds): CardDeck {
  const index = deck.activeSlide
  if (index <= 0) return deck
  const detached = detach(deck, index, elementId, bounds.top)
  if (!detached) return deck
  const slides = deck.slides.map(slide => ({ ...slide, elements: [...slide.elements] }))
  slides[index] = { ...slides[index]!, elements: detached.rest }
  const prev = slides[index - 1]!
  const endY = prev.elements.length
    ? Math.max(...prev.elements.map(element => element.y + element.height)) + FLOW_GAP
    : bounds.top
  if (endY + detached.removed.height <= bounds.bottom + 0.05) {
    slides[index - 1] = {
      ...prev,
      elements: [...prev.elements, clampElement({ ...detached.removed, y: endY })],
    }
  } else {
    insertFlow(slides, index - 1, [{ ...detached.removed }], bounds)
  }
  return { ...deck, slides }
}
