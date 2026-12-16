import { describe, expect, it } from 'vitest'
import { CARD_THEMES, cardTheme } from './card-themes'
import { drawThemeThumbnail } from './card-thumbnail'

interface Call { method: string; args: unknown[]; fillStyle?: string; strokeStyle?: string }

function fakeContext() {
  const calls: Call[] = []
  const ctx = {
    font: '', fillStyle: '', strokeStyle: '', lineWidth: 1, globalAlpha: 1,
  } as Record<string, unknown>
  const record = (method: string) => (...args: unknown[]) => {
    calls.push({ method, args, fillStyle: String(ctx.fillStyle), strokeStyle: String(ctx.strokeStyle) })
  }
  Object.assign(ctx, {
    save: record('save'), restore: record('restore'),
    beginPath: record('beginPath'), closePath: record('closePath'),
    roundRect: record('roundRect'),
    moveTo: record('moveTo'), lineTo: record('lineTo'),
    fill: record('fill'), stroke: record('stroke'),
    fillRect: record('fillRect'), strokeRect: record('strokeRect'),
    arc: record('arc'),
    createLinearGradient: () => ({ addColorStop: () => {} }),
  })
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls }
}

describe('theme thumbnails', () => {
  it('draws every theme without throwing', () => {
    for (const theme of CARD_THEMES) {
      const { ctx } = fakeContext()
      expect(() => drawThemeThumbnail(ctx, theme, 52, 68)).not.toThrow()
    }
  })

  it('paints the background and a title/body mock for every theme', () => {
    for (const theme of CARD_THEMES) {
      const { ctx, calls } = fakeContext()
      drawThemeThumbnail(ctx, theme, 52, 68)
      expect(calls.some(call => call.method === 'fillRect')).toBe(true)
    }
  })

  it('uses the theme ink and accent for the mock text', () => {
    const { ctx, calls } = fakeContext()
    drawThemeThumbnail(ctx, cardTheme('bookpage'), 52, 68)
    expect(calls.some(call => call.method === 'fillRect' && call.fillStyle === cardTheme('bookpage').ink)).toBe(true)
    expect(calls.some(call => call.method === 'fillRect' && call.fillStyle === cardTheme('bookpage').accent)).toBe(true)
  })

  it('draws a raised panel, window dots, corner marks and grid per layout', () => {
    const panel = fakeContext()
    drawThemeThumbnail(panel.ctx, cardTheme('aurora-dawn'), 52, 68)
    expect(panel.calls.some(call => call.method === 'roundRect')).toBe(true)

    const acid = fakeContext()
    drawThemeThumbnail(acid.ctx, cardTheme('acid-zine'), 52, 68)
    expect(acid.calls.filter(call => call.method === 'strokeRect').length).toBeGreaterThanOrEqual(1)

    const swiss = fakeContext()
    drawThemeThumbnail(swiss.ctx, cardTheme('swiss'), 52, 68)
    expect(swiss.calls.filter(call => call.method === 'stroke').length).toBeGreaterThanOrEqual(1)

    const grid = fakeContext()
    drawThemeThumbnail(grid.ctx, cardTheme('notebook'), 52, 68)
    expect(grid.calls.filter(call => call.method === 'arc').length).toBeGreaterThan(3)
  })

  it('renders a cinema letterbox and a single gold frame', () => {
    const cinema = fakeContext()
    drawThemeThumbnail(cinema.ctx, cardTheme('cinema'), 52, 68)
    expect(cinema.calls.some(call => call.fillStyle === 'rgba(0,0,0,0.85)')).toBe(true)

    const framed = fakeContext()
    drawThemeThumbnail(framed.ctx, cardTheme('vermilion'), 52, 68)
    expect(framed.calls.filter(call => call.method === 'strokeRect').length).toBeGreaterThanOrEqual(1)
  })
})
