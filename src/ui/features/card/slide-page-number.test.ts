import { describe, expect, it } from 'vitest'
import { createCardSettings } from './card-settings'
import { cardTheme, CARD_THEMES } from './card-themes'
import type { CardSlide } from './slide-types'
import { createTextElement } from './slide-types'
import { renderSlide } from './slide-renderer'

interface Call { method: string; args: unknown[] }

function fakeContext() {
  const calls: Call[] = []
  const ctx = {
    font: '', fillStyle: '', strokeStyle: '', lineWidth: 1, globalAlpha: 1,
    textAlign: 'start', textBaseline: 'alphabetic',
  } as Record<string, unknown>
  const record = (method: string) => (...args: unknown[]) => { calls.push({ method, args }) }
  Object.assign(ctx, {
    save: record('save'), restore: record('restore'),
    beginPath: record('beginPath'), closePath: record('closePath'), rect: record('rect'),
    moveTo: record('moveTo'), lineTo: record('lineTo'), quadraticCurveTo: record('quadraticCurveTo'),
    fill: record('fill'), stroke: record('stroke'),
    fillRect: record('fillRect'), strokeRect: record('strokeRect'),
    arc: record('arc'), roundRect: record('roundRect'), clip: record('clip'),
    fillText: record('fillText'), drawImage: record('drawImage'), scale: record('scale'),
    measureText: (text: string) => ({ width: text.length * 8 }),
    createLinearGradient: () => ({ addColorStop: () => {} }),
    createRadialGradient: () => ({ addColorStop: () => {} }),
  })
  const texts = () => calls.filter(call => call.method === 'fillText').map(call => String(call.args[0]))
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls, texts }
}

function slide(): CardSlide {
  return { id: 's1', name: '页', elements: [createTextElement({ text: '正文' })] }
}

describe('slide page numbers', () => {
  const settings = createCardSettings('bookpage')
  const theme = cardTheme(settings.themeId)

  it('draws the current page numeral on a multi-page deck', () => {
    const { ctx, texts } = fakeContext()
    renderSlide(ctx, slide(), settings, { index: 1, total: 3 })
    expect(texts()).toContain('2')
  })

  it('numbers each page with its own index', () => {
    for (const [index, expected] of [[0, '1'], [1, '2'], [2, '3']] as const) {
      const { ctx, texts } = fakeContext()
      renderSlide(ctx, slide(), settings, { index, total: 3 })
      expect(texts()).toContain(expected)
    }
  })

  it('omits the number for a single-page deck', () => {
    const { ctx, texts } = fakeContext()
    renderSlide(ctx, slide(), settings, { index: 0, total: 1 })
    expect(texts().some(text => text.includes('/'))).toBe(false)
  })

  it('omits the number when page numbers are disabled', () => {
    const { ctx, texts } = fakeContext()
    renderSlide(ctx, slide(), { ...settings, showPageNumber: false }, { index: 1, total: 3 })
    expect(texts()).not.toContain('2')
  })

  it('still draws the author footer when page numbers are on', () => {
    const { ctx, texts } = fakeContext()
    renderSlide(ctx, slide(), { ...settings, author: { name: '甲', handle: '', seal: '' } }, { index: 0, total: 2 })
    const joined = texts().join('')
    expect(joined).toContain('甲')
    expect(texts()).toContain('1')
  })

  it('works for a dark theme too', () => {
    const dark = createCardSettings('monolith')
    const { ctx, texts } = fakeContext()
    renderSlide(ctx, slide(), dark, { index: 2, total: 4 })
    expect(texts()).toContain('3')
  })

  it('follows the actual page in the calendar top-right numeral and skips the bottom number', () => {
    const calendar = createCardSettings('calendar')
    for (const [index, expected] of [[0, '01'], [1, '02'], [2, '03']] as const) {
      const { ctx, texts } = fakeContext()
      renderSlide(ctx, slide(), calendar, { index, total: 3 })
      expect(texts()).toContain(expected)
      expect(texts().some(text => text.includes('/'))).toBe(false)
    }
  })

  it('prints the vermilion page number once at the top-right', () => {
    const vermilion = createCardSettings('vermilion')
    for (const [index, expected] of [[0, '01 / 05'], [3, '04 / 05']] as const) {
      const { ctx, calls, texts } = fakeContext()
      renderSlide(ctx, slide(), vermilion, { index, total: 5 })
      const numbers = calls.filter(call => call.method === 'fillText' && call.args[0] === expected)
      expect(numbers).toHaveLength(1)
      expect(Number(numbers[0]!.args[2])).toBeLessThan(300)
    }
  })

  it('omits the calendar numeral when page numbers are disabled', () => {
    const calendar = { ...createCardSettings('calendar'), showPageNumber: false }
    const { ctx, texts } = fakeContext()
    renderSlide(ctx, slide(), calendar, { index: 1, total: 3 })
    expect(texts()).not.toContain('02')
    expect(texts().some(text => text.includes('/'))).toBe(false)
  })

  it('draws a page indicator for every theme', () => {
    for (const theme of CARD_THEMES) {
      if (theme.id === 'calendar' || theme.id === 'tategaki') continue
      const single = fakeContext()
      renderSlide(single.ctx, slide(), createCardSettings(theme.id), { index: 0, total: 1 })
      const multi = fakeContext()
      renderSlide(multi.ctx, slide(), createCardSettings(theme.id), { index: 1, total: 3 })
      expect(multi.calls.length, theme.name).toBeGreaterThan(single.calls.length)
    }
  })

  it('keeps the tategaki theme to Markdown copy only, with no folio or footer', () => {
    const settings = {
      ...createCardSettings('tategaki'),
      author: { name: '甲', handle: '@jia', seal: '印' },
    }
    const { ctx, calls, texts } = fakeContext()
    renderSlide(ctx, slide(), settings, { index: 1, total: 3 })
    const joined = texts().join('')
    expect(joined).toContain('正文')
    expect(joined).not.toContain('甲')
    expect(joined).not.toContain('印')
    expect(texts().some(text => /^[一二三四五六七八九十0-9]+$/.test(text))).toBe(false)
    // No outer frame either: only the text and its column rules are painted.
    expect(calls.filter(call => call.method === 'strokeRect')).toHaveLength(0)
  })
})
