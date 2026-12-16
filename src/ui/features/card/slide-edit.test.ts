import { describe, expect, it } from 'vitest'
import { createCardSettings } from './card-settings'
import { createDeck, createSlide, createTextElement, type CardDeck } from './slide-types'
import { moveElementToNextSlide, moveElementToPrevSlide } from './slide-edit'

const bounds = { top: 8, bottom: 92 }

function block(id: string, y: number, height: number) {
  return createTextElement({ id, y, height, x: 10, width: 80 })
}

function deckWith(slides: ReturnType<typeof createSlide>[], activeSlide = 0): CardDeck {
  return { ...createDeck('测试', createCardSettings()), slides, activeSlide }
}

describe('moveElementToNextSlide', () => {
  it('moves the block and lifts the following content', () => {
    const deck = deckWith([createSlide({ elements: [block('a', 8, 10), block('b', 20, 20), block('c', 42, 10)] })])
    const next = moveElementToNextSlide(deck, 'b', bounds)
    expect(next.slides).toHaveLength(2)
    expect(next.slides[0]!.elements.map(element => element.id)).toEqual(['a', 'c'])
    expect(next.slides[0]!.elements[1]!.y).toBeCloseTo(20, 5)
    expect(next.slides[1]!.elements[0]!.id).toBe('b')
    expect(next.slides[1]!.elements[0]!.y).toBeCloseTo(8, 5)
  })

  it('pushes existing blocks down on the target slide', () => {
    const deck = deckWith([
      createSlide({ elements: [block('a', 8, 10), block('b', 20, 20)] }),
      createSlide({ elements: [block('x', 8, 10)] }),
    ])
    const next = moveElementToNextSlide(deck, 'b', bounds)
    expect(next.slides).toHaveLength(2)
    expect(next.slides[1]!.elements.map(element => element.id)).toEqual(['b', 'x'])
    expect(next.slides[1]!.elements[0]!.y).toBeCloseTo(8, 5)
    expect(next.slides[1]!.elements[1]!.y).toBeCloseTo(30, 5)
  })

  it('cascades overflow onto another new slide', () => {
    const deck = deckWith([
      createSlide({ elements: [block('a', 8, 10), block('b', 20, 20)] }),
      createSlide({ elements: [block('x', 8, 80)] }),
    ])
    const next = moveElementToNextSlide(deck, 'b', bounds)
    expect(next.slides).toHaveLength(3)
    expect(next.slides[1]!.elements.map(element => element.id)).toEqual(['b'])
    expect(next.slides[1]!.elements[0]!.y).toBeCloseTo(8, 5)
    expect(next.slides[2]!.elements.map(element => element.id)).toEqual(['x'])
    expect(next.slides[2]!.elements[0]!.y).toBeCloseTo(8, 5)
  })

  it('is a no-op for an unknown element', () => {
    const deck = deckWith([createSlide({ elements: [block('a', 8, 10)] })])
    expect(moveElementToNextSlide(deck, 'missing', bounds)).toBe(deck)
  })
})

describe('moveElementToPrevSlide', () => {
  it('appends to the previous slide when it fits', () => {
    const deck = deckWith([
      createSlide({ elements: [block('a', 8, 20)] }),
      createSlide({ elements: [block('b', 8, 10), block('c', 20, 10)] }),
    ], 1)
    const next = moveElementToPrevSlide(deck, 'c', bounds)
    expect(next.slides[1]!.elements.map(element => element.id)).toEqual(['b'])
    expect(next.slides[0]!.elements.map(element => element.id)).toEqual(['a', 'c'])
    expect(next.slides[0]!.elements[1]!.y).toBeCloseTo(30, 5)
    expect(next.activeSlide).toBe(1)
  })

  it('inserts at the top and cascades when the previous slide is full', () => {
    const deck = deckWith([
      createSlide({ elements: [block('a', 8, 80)] }),
      createSlide({ elements: [block('b', 8, 10)] }),
    ], 1)
    const next = moveElementToPrevSlide(deck, 'b', bounds)
    expect(next.slides[0]!.elements.map(element => element.id)).toEqual(['b'])
    expect(next.slides[0]!.elements[0]!.y).toBeCloseTo(8, 5)
    expect(next.slides[1]!.elements.map(element => element.id)).toEqual(['a'])
    expect(next.slides[1]!.elements[0]!.y).toBeCloseTo(8, 5)
  })

  it('is a no-op on the first slide', () => {
    const deck = deckWith([createSlide({ elements: [block('a', 8, 10)] })], 0)
    expect(moveElementToPrevSlide(deck, 'a', bounds)).toBe(deck)
  })
})
