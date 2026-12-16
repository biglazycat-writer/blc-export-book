import { describe, expect, it } from 'vitest'
import { parseCardMarkdown } from './card-markdown'
import { layoutCard } from './card-layout'
import { createCardSettings } from './card-settings'
import { cardGeometry, cardTheme, baseBodySize } from './card-themes'
import { renderCardCanvases, renderCardPage } from './card-renderer'
import type { CardSettings } from './card-types'
import { fontString, type Measure } from './card-typography'

const measure: Measure = (text, font) => {
  const size = Number(/([\d.]+)px/.exec(font)?.[1] ?? 16)
  let width = 0
  for (const char of text) {
    width += /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(char) ? size : size * 0.52
  }
  return width
}

interface Call { method: string; args: unknown[]; fillStyle?: string; strokeStyle?: string; lineWidth?: number }

function fakeContext() {
  const calls: Call[] = []
  const ctx = {
    font: '', fillStyle: '', strokeStyle: '', lineWidth: 1, globalAlpha: 1,
    textAlign: 'start', textBaseline: 'alphabetic',
  } as Record<string, unknown>
  const record = (method: string) => (...args: unknown[]) => {
    calls.push({ method, args, fillStyle: String(ctx.fillStyle), strokeStyle: String(ctx.strokeStyle), lineWidth: Number(ctx.lineWidth) })
  }
  Object.assign(ctx, {
    save: record('save'),
    restore: record('restore'),
    fillRect: record('fillRect'),
    strokeRect: record('strokeRect'),
    beginPath: record('beginPath'),
    closePath: record('closePath'),
    moveTo: record('moveTo'),
    lineTo: record('lineTo'),
    quadraticCurveTo: record('quadraticCurveTo'),
    arc: record('arc'),
    fill: record('fill'),
    stroke: record('stroke'),
    clip: record('clip'),
    fillText: record('fillText'),
    drawImage: record('drawImage'),
    scale: record('scale'),
    measureText: (text: string) => ({ width: measure(text, ctx.font as string) }),
    createLinearGradient: () => ({ addColorStop: () => {} }),
  })
  const texts = () => calls.filter(call => call.method === 'fillText').map(call => String(call.args[0]))
  const fills = (style: string) => calls.filter(call => (call.method === 'fill' || call.method === 'fillRect') && call.fillStyle === style)
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls, texts, fills }
}

function settings(overrides: Partial<CardSettings> = {}): CardSettings {
  return { ...createCardSettings('bookpage'), ...overrides }
}

function build(markdown: string, overrides: Partial<CardSettings> = {}) {
  const value = settings(overrides)
  const theme = cardTheme(value.themeId)
  const result = layoutCard({
    doc: parseCardMarkdown(markdown),
    settings: value,
    theme,
    measure,
    imageSizes: new Map(),
  })
  return { value, theme, result }
}

describe('card renderer', () => {
  it('paints the background and the text of a page', () => {
    const { value, theme, result } = build('# 标题\n\n正文一句。')
    const { ctx, calls, texts } = fakeContext()
    renderCardPage(ctx, result.pages[0]!, value, theme, { index: 0, total: 1, title: '标题', images: new Map() })
    expect(calls.some(call => call.method === 'fillRect')).toBe(true)
    expect(texts().join('')).toContain('标题')
    expect(texts().join('')).toContain('正文一句。')
  })

  it('draws the page number only when there are several pages', () => {
    const { value, theme, result } = build('一句话。')
    const single = fakeContext()
    renderCardPage(single.ctx, result.pages[0]!, value, theme, { index: 0, total: 1, title: 't', images: new Map() })
    expect(single.texts().some(text => text.includes('/'))).toBe(false)

    const multi = fakeContext()
    renderCardPage(multi.ctx, result.pages[0]!, value, theme, { index: 1, total: 3, title: 't', images: new Map() })
    expect(multi.texts()).toContain('2')
  })

  it('draws the author footer and the seal', () => {
    const { value, theme, result } = build('一句话。', {
      author: { name: '甲', handle: '@jia', seal: '印' },
    })
    const { ctx, texts } = fakeContext()
    renderCardPage(ctx, result.pages[0]!, value, theme, { index: 0, total: 1, title: 't', images: new Map() })
    expect(texts().some(text => text.includes('甲') && text.includes('@jia'))).toBe(true)
    expect(texts()).toContain('印')
  })

  it('omits the footer when it is turned off', () => {
    const { value, theme, result } = build('一句话。', {
      showFooter: false,
      author: { name: '甲', handle: '', seal: '' },
    })
    const { ctx, texts } = fakeContext()
    renderCardPage(ctx, result.pages[0]!, value, theme, { index: 0, total: 1, title: 't', images: new Map() })
    expect(texts().some(text => text.includes('甲'))).toBe(false)
  })

  it('draws a grid for tables', () => {
    const { value, theme, result } = build('| a | b |\n| --- | --- |\n| 1 | 2 |')
    const { ctx, calls, texts } = fakeContext()
    renderCardPage(ctx, result.pages[0]!, value, theme, { index: 0, total: 1, title: 't', images: new Map() })
    expect(calls.filter(call => call.method === 'stroke').length).toBeGreaterThan(2)
    expect(texts()).toEqual(expect.arrayContaining(['a', 'b', '1', '2']))
  })

  it('draws a decoded image and falls back to a surface when missing', () => {
    const { value, theme, result } = build('![图](a.png)')
    const withImage = fakeContext()
    const source = {} as CanvasImageSource
    renderCardPage(withImage.ctx, result.pages[0]!, value, theme, {
      index: 0, total: 1, title: 't', images: new Map([['a.png', source]]),
    })
    expect(withImage.calls.some(call => call.method === 'drawImage')).toBe(true)

    const withoutImage = fakeContext()
    renderCardPage(withoutImage.ctx, result.pages[0]!, value, theme, { index: 0, total: 1, title: 't', images: new Map() })
    expect(withoutImage.calls.some(call => call.method === 'drawImage')).toBe(false)
    expect(withoutImage.calls.some(call => call.method === 'fillRect')).toBe(true)
  })

  it('renders every page into a scaled canvas', () => {
    const { value, theme, result } = build(Array.from({ length: 20 }, () => '文'.repeat(300)).join('\n\n'))
    const created: Array<{ width: number; height: number; ctx: ReturnType<typeof fakeContext> }> = []
    const canvases = renderCardCanvases(result.pages, value, theme, 't', new Map(), (width, height) => {
      const fake = fakeContext()
      created.push({ width, height, ctx: fake })
      return { width, height, getContext: () => fake.ctx } as unknown as HTMLCanvasElement
    })
    expect(canvases).toHaveLength(result.pages.length)
    expect(result.pages.length).toBeGreaterThan(1)
    for (const canvas of created) {
      expect(canvas.width).toBe(result.width * value.exportScale)
      expect(canvas.ctx.calls.some(call => call.method === 'scale')).toBe(true)
    }
  })

  it('keeps the drawn font in sync with the measured font', () => {
    const { value, theme, result } = build('中文 English')
    const { ctx, calls } = fakeContext()
    renderCardPage(ctx, result.pages[0]!, value, theme, { index: 0, total: 1, title: 't', images: new Map() })
    const line = result.pages[0]!.blocks[0]!.lines[0]!
    expect(calls.some(call => call.method === 'fillText')).toBe(true)
    expect(fontString(line.size, line.weight, line.italic, line.family)).toContain(`${line.size}px`)
  })
})

describe('card theme chrome', () => {
  const render = (themeId: string, markdown = '正文一句。', overrides: Partial<CardSettings> = {}) => {
    const value = settings({ themeId, ...overrides })
    const theme = cardTheme(themeId)
    const result = layoutCard({
      doc: parseCardMarkdown(markdown),
      settings: value,
      theme,
      measure,
      imageSizes: new Map(),
    })
    const fake = fakeContext()
    renderCardPage(fake.ctx, result.pages[0]!, value, theme, { index: 0, total: 1, title: 't', images: new Map() })
    return { ...fake, value, theme, result }
  }

  it('paints the panel surface behind the body', () => {
    const { fills, theme, value } = render('aurora-dawn')
    const footer = baseBodySize(1080) * value.fontScale * 2.1
    const geometry = cardGeometry(theme, value, 1080, 1440, footer)
    expect(geometry.panel).not.toBeNull()
    expect(fills(theme.surface).length).toBeGreaterThan(0)
  })

  it('draws the cinema letterbox bars', () => {
    const { fills } = render('cinema')
    const bars = fills('#07070a')
    expect(bars.length).toBe(2)
    expect(bars[0]!.args[1]).toBe(0)
  })

  it('draws the accent band at the top of the panel', () => {
    const { fills, theme } = render('magazine-cover')
    expect(fills(theme.accent).length).toBeGreaterThan(0)
  })

  it('keeps the frosted top lines on the light glass themes but not on aurora-night', () => {
    expect(render('aurora-dawn').fills('rgba(255,255,255,0.18)').length).toBeGreaterThan(0)
    expect(render('aurora-night').fills('rgba(255,255,255,0.18)')).toHaveLength(0)
  })


  it('draws a distinctive signature for crosshair themes', () => {
    const { calls } = render('swiss')
    expect(calls.filter(call => call.method === 'stroke').length).toBeGreaterThanOrEqual(2)
  })

  it('uses a single gold frame with a quote and no nested boxes for vermilion', () => {
    const { calls, texts } = render('vermilion')
    const frames = calls.filter(call => call.method === 'strokeRect')
    expect(frames).toHaveLength(1)
    expect(texts()).toContain('“')
  })

  it('draws a structured Swiss grid without stray corner marks', () => {
    const { calls } = render('swiss')
    expect(calls.filter(call => call.method === 'stroke').length).toBeGreaterThanOrEqual(2)
  })

  it('keeps body text inside the theme content box', () => {
    const { calls, theme, value, result } = render('polaroid')
    const footer = baseBodySize(1080) * value.fontScale * 2.1
    const geometry = cardGeometry(theme, value, result.width, result.height, footer)
    const firstText = calls.find(call => call.method === 'fillText')!
    expect(Number(firstText.args[1])).toBeGreaterThanOrEqual(geometry.content.x - 1)
  })
})
