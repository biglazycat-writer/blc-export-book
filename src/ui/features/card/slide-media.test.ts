import { describe, expect, it } from 'vitest'
import { createCardSettings } from './card-settings'
import { splitInlineMath } from './card-media'
import type { CardSlide } from './slide-types'
import { createCodeElement, createDiagramElement, createFormulaElement, createImageElement, createListElement, createTableElement, createTextElement } from './slide-types'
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
    setLineDash: record('setLineDash'),
    measureText: (text: string) => ({ width: text.length * 8 }),
    createLinearGradient: () => ({ addColorStop: () => {} }),
    createRadialGradient: () => ({ addColorStop: () => {} }),
  })
  return {
    ctx: ctx as unknown as CanvasRenderingContext2D,
    calls,
    texts: () => calls.filter(call => call.method === 'fillText').map(call => String(call.args[0])),
    drawImages: () => calls.filter(call => call.method === 'drawImage'),
  }
}

function slideWith(elements: CardSlide['elements']): CardSlide {
  return { id: 's1', name: '页', elements }
}

describe('canvas media rendering', () => {
  it('letterboxes a contained image instead of stretching it', () => {
    const settings = createCardSettings()
    const element = createImageElement('a.png', { x: 10, y: 10, width: 40, height: 20, fit: 'contain' })
    const { ctx, drawImages } = fakeContext()
    const image = { naturalWidth: 100, naturalHeight: 100 } as unknown as CanvasImageSource
    renderSlide(ctx, slideWith([element]), settings, { images: new Map([['a.png', image]]) })
    expect(drawImages()).toHaveLength(1)
    const args = drawImages()[0]!.args
    // drawImage(image, x, y, width, height): a square source must stay square.
    expect(Number(args[3])).toBeCloseTo(Number(args[4]), 5)
  })

  it('draws a code block as syntax-highlighted text with its language label', () => {
    const settings = createCardSettings()
    const element = createCodeElement('const answer = 42', { x: 10, y: 10, width: 80, height: 20, lang: 'ts' })
    const { ctx, texts } = fakeContext()
    renderSlide(ctx, slideWith([element]), settings)
    const joined = texts().join('')
    expect(joined).toContain('TS')
    expect(joined).toContain('const')
    expect(joined).toContain('answer')
  })

  it('shows the LaTeX fallback for a formula before its bitmap is ready', () => {
    const settings = createCardSettings()
    const element = createFormulaElement('E = mc^2', { x: 10, y: 10, width: 80, height: 15 })
    const { ctx, texts } = fakeContext()
    renderSlide(ctx, slideWith([element]), settings)
    expect(texts().join('')).toContain('E = mc^2')
  })

  it('renders inline math inside a text element with its fallback', () => {
    const settings = createCardSettings()
    const element = createTextElement({ text: '质能方程 $E = mc^2$ 成立', x: 10, y: 10, width: 80, height: 20 })
    const { ctx, texts } = fakeContext()
    renderSlide(ctx, slideWith([element]), settings)
    const joined = texts().join('')
    expect(joined).toContain('质能方程')
    expect(joined).toContain('E = mc^2')
  })

  it('keeps the Mermaid source visible until the diagram bitmap is ready', () => {
    const settings = createCardSettings()
    const element = createDiagramElement('graph TD\n  A --> B', { x: 10, y: 10, width: 80, height: 25 })
    const { ctx, texts } = fakeContext()
    renderSlide(ctx, slideWith([element]), settings)
    expect(texts().join('')).toContain('graph TD')
  })

  it('draws a table grid with header and cell text', () => {
    const settings = createCardSettings()
    const element = createTableElement(
      [[{ text: '名称' }], [{ text: '数量' }]],
      [[[{ text: '苹果' }], [{ text: '3' }]], [[{ text: '梨' }], [{ text: '12' }]]],
      { x: 10, y: 10, width: 80, height: 20, align: ['left', 'right'] },
    )
    const { ctx, texts } = fakeContext()
    renderSlide(ctx, slideWith([element]), settings)
    const joined = texts().join('')
    expect(joined).toContain('名称')
    expect(joined).toContain('数量')
    expect(joined).toContain('苹果')
    expect(joined).toContain('12')
  })

  it('draws a list with hanging indent, compact line rhythm and a theme bullet', () => {
    const settings = createCardSettings('bookpage')
    const longText = 'Protocol: eating window compressed to 8 hours (12:00-20:00); water, black coffee, and tea only outside it, recorded every two weeks with the same scale and the same hour'
    const element = createListElement([
      { runs: [{ text: longText }], ordered: false, start: 1, depth: 0 },
    ], { x: 10, y: 10, width: 80, height: 20, fontSize: 34, lineHeight: 1.55 })
    const { ctx, calls, texts } = fakeContext()
    renderSlide(ctx, slideWith([element]), settings)
    const joined = texts().join('')
    expect(joined).toContain('Protocol:')
    expect(joined).not.toContain('•')
    // Bookpage uses a geometric dot rather than a glyph.
    expect(calls.some(call => call.method === 'arc')).toBe(true)
    // Wrapped lines share the same left edge, indented past the bullet gutter.
    const fills = calls.filter(call => call.method === 'fillText')
    const byBaseline = new Map<number, number>()
    for (const call of fills) {
      const x = Number(call.args[1])
      const y = Number(call.args[2])
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue
      // Only consider lines inside the list element's box.
      if (y < 144 || y > 432 || x < 108 || x > 972) continue
      const current = byBaseline.get(y)
      if (current === undefined || x < current) byBaseline.set(y, x)
    }
    const xs = [...byBaseline.values()].sort((a, b) => a - b)
    expect(xs.length).toBeGreaterThanOrEqual(2)
    // First two line starts belong to the wrapped item and must align.
    expect(xs[0]).toBeCloseTo(xs[1]!, 1)
    expect(xs[0]!).toBeGreaterThan(108 + 20)
  })

  it('paints ordered numbers and task checkboxes for list items', () => {
    const settings = createCardSettings()
    const element = createListElement([
      { runs: [{ text: '第一步' }], ordered: true, start: 2, depth: 0 },
      { runs: [{ text: '已完成' }], ordered: false, start: 1, depth: 0, checked: true },
      { runs: [{ text: '待办' }], ordered: false, start: 1, depth: 0, checked: false },
    ], { x: 10, y: 10, width: 80, height: 24, fontSize: 34, lineHeight: 1.55 })
    const { ctx, calls, texts } = fakeContext()
    renderSlide(ctx, slideWith([element]), settings)
    expect(texts().join(' ')).toContain('2.')
    expect(texts().join('')).toContain('第一步')
    expect(texts().join('')).toContain('已完成')
    // Checked task draws a check mark stroke.
    expect(calls.some(call => call.method === 'moveTo') && calls.some(call => call.method === 'lineTo')).toBe(true)
  })

  it('renders rich runs inside list items', () => {
    const settings = createCardSettings()
    const element = createListElement([
      { runs: [{ text: 'Protocol', bold: true }, { text: '：8 小时' }], ordered: false, start: 1, depth: 0 },
    ], { x: 10, y: 10, width: 80, height: 12, fontSize: 34, lineHeight: 1.55 })
    const { ctx, texts } = fakeContext()
    renderSlide(ctx, slideWith([element]), settings)
    const joined = texts().join('')
    expect(joined).toContain('Protocol')
    expect(joined).toContain('8')
  })
})

describe('inline math splitting', () => {
  it('splits text and math segments', () => {
    const parts = splitInlineMath('a $x^2$ b $y_1$')
    expect(parts.map(part => part.kind)).toEqual(['text', 'math', 'text', 'math'])
    expect(parts[1]!.latex).toBe('x^2')
    expect(parts[3]!.latex).toBe('y_1')
  })

  it('leaves currency amounts alone', () => {
    const parts = splitInlineMath('价格 $5 和 $10')
    expect(parts.every(part => part.kind === 'text')).toBe(true)
  })

  it('does not treat escaped dollars as math', () => {
    const parts = splitInlineMath('\\$x$')
    expect(parts.every(part => part.kind === 'text')).toBe(true)
  })
})
