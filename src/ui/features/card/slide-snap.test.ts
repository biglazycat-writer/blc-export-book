import { describe, expect, it } from 'vitest'
import { createRectElement, createSlide } from './slide-types'
import { snapElementMove } from './slide-snap'

describe('snapElementMove', () => {
  it('snaps edges to the 2% guide grid', () => {
    const slide = createSlide()
    const result = snapElementMove({ x: 10.4, y: 20.3, width: 20, height: 10 }, slide, 'el')
    expect(result.x).toBeCloseTo(10, 5)
    expect(result.y).toBeCloseTo(20, 5)
    expect(result.guides).toEqual({ v: 10, h: 20 })
  })

  it('snaps the centre to the page centre', () => {
    const slide = createSlide()
    const result = snapElementMove({ x: 39.5, y: 30.2, width: 20, height: 10 }, slide, 'el')
    expect(result.x).toBeCloseTo(40, 5)
    expect(result.guides.v).toBe(50)
  })

  it('aligns edges with another element even off the grid', () => {
    const other = createRectElement({ id: 'other', x: 73, y: 40, width: 15, height: 10 })
    const slide = createSlide({ elements: [other] })
    const result = snapElementMove({ x: 33, y: 39.6, width: 40, height: 10 }, slide, 'el')
    expect(result.x).toBeCloseTo(33, 5)
    expect(result.guides.v).toBe(73)
    expect(result.y).toBeCloseTo(40, 5)
    expect(result.guides.h).toBe(40)
  })

  it('leaves the position alone when nothing is within the threshold', () => {
    const slide = createSlide()
    const result = snapElementMove({ x: 11, y: 11, width: 20, height: 20 }, slide, 'el')
    expect(result.x).toBe(11)
    expect(result.y).toBe(11)
    expect(result.guides).toEqual({ v: null, h: null })
  })

  it('snaps the trailing edge to the page edge', () => {
    const slide = createSlide()
    const result = snapElementMove({ x: 79.3, y: 20, width: 20, height: 10 }, slide, 'el')
    expect(result.x).toBeCloseTo(80, 5)
    expect(result.guides.v).toBe(100)
  })
})
