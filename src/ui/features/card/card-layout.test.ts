import { describe, expect, it } from 'vitest'
import { parseCardMarkdown } from './card-markdown'
import { gapBetween, layoutCard } from './card-layout'
import { createCardSettings } from './card-settings'
import { CARD_THEMES, baseBodySize, cardGeometry, cardRatio, cardTheme } from './card-themes'
import type { CardSettings, LaidLine, LaidBlock } from './card-types'
import { fontString, type Measure } from './card-typography'

const measure: Measure = (text, font) => {
  const size = Number(/([\d.]+)px/.exec(font)?.[1] ?? 16)
  let width = 0
  for (const char of text) {
    width += /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(char) ? size : size * 0.52
  }
  return width
}

function settings(overrides: Partial<CardSettings> = {}): CardSettings {
  return { ...createCardSettings('bookpage'), ...overrides }
}

function layout(markdown: string, overrides: Partial<CardSettings> = {}) {
  const value = settings(overrides)
  return layoutCard({
    doc: parseCardMarkdown(markdown),
    settings: value,
    theme: cardTheme(value.themeId),
    measure,
    imageSizes: new Map(),
  })
}

/** Content consumed by a page, using the same collapsed-gap model as the layout. */
function usedHeight(blocks: LaidBlock[]): number {
  let used = 0
  let previous: LaidBlock | null = null
  for (const block of blocks) {
    used += (previous ? Math.max(previous.gapAfter, block.gapBefore) : 0) + block.height
    previous = block
  }
  return used
}

function contentBox(value: CardSettings, pageWidth: number, pageHeight: number) {
  const bodySize = baseBodySize(pageWidth) * value.fontScale
  const footer = value.showFooter ? bodySize * 2.1 : 0
  const geometry = cardGeometry(cardTheme(value.themeId), value, pageWidth, pageHeight, footer)
  return { contentHeight: geometry.content.height, contentWidth: geometry.content.width }
}


/** Mirrors exactly how the renderer places text: block origin + line.y. */
function screenLines(page: { blocks: LaidBlock[] }): Array<{ text: string; top: number; bottom: number }> {
  const out: Array<{ text: string; top: number; bottom: number }> = []
  let y = 0
  let previous: LaidBlock | null = null
  for (const block of page.blocks) {
    y += gapBetween(previous, block)
    for (const line of block.lines) {
      const text = line.tokens.map(token => token.text).join('')
      if (!text.trim()) continue
      out.push({ text, top: y + line.y, bottom: y + line.y + line.height })
    }
    y += block.height
    previous = block
  }
  return out
}

function assertNoOverlap(pages: Array<{ blocks: LaidBlock[] }>, context: string): void {
  for (const [index, page] of pages.entries()) {
    const lines = screenLines(page).sort((a, b) => a.top - b.top)
    for (let i = 1; i < lines.length; i++) {
      const prev = lines[i - 1]!
      const curr = lines[i]!
      // A line box may butt against the next one, but must never cover it.
      expect(curr.top, `${context} page ${index + 1}: "${prev.text}" overlaps "${curr.text}"`).toBeGreaterThanOrEqual(prev.bottom - (prev.bottom - prev.top) * 0.15)
    }
  }
}

const paragraph = (count: number, char = '文') => char.repeat(count)

describe('card layout', () => {
  it('uses the ratio canvas size', () => {
    const result = layout('# 标题\n\n一小段。')
    const ratio = cardRatio('3:4')
    expect(result.pages).toHaveLength(1)
    expect(result.width).toBe(ratio.width)
    expect(result.height).toBe(ratio.height)
  })

  it('keeps a short article on one page', () => {
    const result = layout('# 标题\n\n只有一句话。')
    expect(result.pages).toHaveLength(1)
    expect(result.overflow).toBe(false)
    expect(result.pages[0]!.blocks.map(block => block.kind)).toEqual(['heading', 'paragraph'])
  })

  it('paginates long content and never exceeds the content box', () => {
    const value = settings()
    const result = layout(paragraph(2400), {})
    expect(result.pages.length).toBeGreaterThan(1)
    const { contentHeight } = contentBox(value, result.width, result.height)
    for (const page of result.pages) {
      expect(usedHeight(page.blocks)).toBeLessThanOrEqual(contentHeight + 1)
    }
  })

  it('keeps every source block across pages', () => {
    const markdown = Array.from({ length: 24 }, (_, index) => `## 第 ${index + 1} 节\n\n${paragraph(160)}`).join('\n\n')
    const result = layout(markdown)
    const blocks = result.pages.reduce((sum, page) => sum + page.blocks.length, 0)
    expect(blocks).toBe(48)
  })

  it('honours explicit page breaks in auto mode', () => {
    const result = layout('第一页\n\n===\n\n第二页')
    expect(result.pages).toHaveLength(2)
    expect(result.pages[0]!.blocks).toHaveLength(1)
    expect(result.pages[1]!.blocks).toHaveLength(1)
  })

  it('does not split on height in manual mode but reports the overflow', () => {
    const result = layout(paragraph(3000), { pagination: 'manual' })
    expect(result.pages).toHaveLength(1)
    expect(result.overflow).toBe(true)
  })

  it('still splits on === in manual mode', () => {
    const result = layout('甲\n\n===\n\n乙', { pagination: 'manual' })
    expect(result.pages).toHaveLength(2)
    expect(result.overflow).toBe(false)
  })

  it('grows the canvas for the long-image ratio', () => {
    const short = layout('一句话。', { ratio: 'auto' })
    const long = layout(paragraph(600), { ratio: 'auto' })
    expect(short.height).toBe(640)
    expect(long.height).toBeGreaterThan(short.height)
    expect(long.height).toBeLessThanOrEqual(6000)
    expect(long.pages).toHaveLength(1)
  })

  it('keeps a heading with the block that follows it', () => {
    // Fill a page almost completely, then place a heading plus a paragraph.
    const filler = paragraph(1400)
    const result = layout(`${filler}\n\n## 落在页尾的标题\n\n${paragraph(400)}`)
    expect(result.pages.length).toBeGreaterThan(1)
    for (const page of result.pages) {
      const last = page.blocks.at(-1)
      if (last?.kind === 'heading') {
        throw new Error('标题不应单独留在页尾')
      }
    }
  })

  it('fits table columns to the content width', () => {
    const value = settings()
    const result = layout('| 名称 | 数量 | 备注 |\n| --- | --- | --- |\n| 苹果 | 3 | 很甜 |')
    const block = result.pages[0]!.blocks[0]!
    expect(block.kind).toBe('table')
    const table = block.table!
    const { contentWidth } = contentBox(value, result.width, result.height)
    const total = table.columnWidths.reduce((sum, width) => sum + width, 0)
    expect(total).toBeCloseTo(contentWidth, 1)
    expect(table.rows[0]!.map(cell => cell.width)).toEqual(table.columnWidths)
  })

  it('gives a code block a surface and mono lines', () => {
    const result = layout('```ts\nconst a = 1\n```')
    const block = result.pages[0]!.blocks[0]!
    expect(block.kind).toBe('code')
    expect(block.background).toBeTruthy()
    expect(block.lines[0]!.family).toContain('mono')
  })

  it('falls back to a placeholder box when an image size is unknown', () => {
    const result = layout('![图](missing.png)')
    const block = result.pages[0]!.blocks[0]!
    expect(block.kind).toBe('image')
    expect(block.image!.width).toBeGreaterThan(0)
    expect(block.image!.height).toBeGreaterThan(0)
  })

  it('lays a known image inside the content box', () => {
    const value = settings()
    const result = layoutCard({
      doc: parseCardMarkdown('![图](a.png)'),
      settings: value,
      theme: cardTheme(value.themeId),
      measure,
      imageSizes: new Map([['a.png', { width: 2000, height: 3000 }]]),
    })
    const block = result.pages[0]!.blocks[0]!
    const { contentWidth } = contentBox(value, result.width, result.height)
    expect(block.image!.width).toBeLessThanOrEqual(contentWidth + 0.5)
    expect(block.image!.height / block.image!.width).toBeCloseTo(1.5, 3)
  })

  it('scales type with the font scale', () => {
    const small = layout('正文', { fontScale: 0.8 })
    const large = layout('正文', { fontScale: 1.4 })
    const smallLine = small.pages[0]!.blocks[0]!.lines[0]!
    const largeLine = large.pages[0]!.blocks[0]!.lines[0]!
    expect(largeLine.size).toBeGreaterThan(smallLine.size)
    expect(largeLine.baseline).toBeGreaterThan(smallLine.baseline)
  })

  it('leaves the footer area empty when the footer is off', () => {
    const withFooter = layout(paragraph(900))
    const withoutFooter = layout(paragraph(900), { showFooter: false })
    expect(withoutFooter.pages.length).toBeLessThanOrEqual(withFooter.pages.length)
    const value = settings({ showFooter: false })
    const { contentHeight } = contentBox(value, withoutFooter.width, withoutFooter.height)
    for (const page of withoutFooter.pages) {
      expect(usedHeight(page.blocks)).toBeLessThanOrEqual(contentHeight + 1)
    }
  })

  it('keeps line fonts consistent with the measure helper', () => {
    const result = layout('中文 English 混排')
    const line = result.pages[0]!.blocks[0]!.lines[0]!
    const font = fontString(line.size, line.weight, line.italic, line.family)
    expect(font).toContain(`${line.size}px`)
    expect(line.width).toBeLessThanOrEqual(result.width)
  })
})

describe('card line placement', () => {
  const mixed = [
    '# Qwen4-35b 无审查效果接入大懒猫写作，模型效果实测',
    '',
    '## 先说结论',
    '',
    '我的配置是：Windows 11，64GB 内存，5060Ti 16G。开启 128k 上下文，速度平均能达到 70 token/s，峰值有 100 多 token/s。对于大懒猫这种写作软件的日常使用，它是能够真实可用的、辅助工作的模型。',
    '',
    '==有条件的话部署一个，能给你带来惊喜。==',
    '',
    '## 如何接入',
    '',
    '1. 把 http://127.0.0.1:47831/v1 配置到 API 模型即可',
    '2. 测试音频接口',
    '3. 长上下文记忆',
  ].join('\n')

  it('never stacks lines on top of each other in any theme', () => {
    for (const theme of CARD_THEMES) {
      const value = settings({ themeId: theme.id, fontScale: 1, lineHeight: 1.6 })
      const result = layoutCard({
        doc: parseCardMarkdown(mixed), settings: value, theme,
        measure, imageSizes: new Map(),
      })
      assertNoOverlap(result.pages, theme.id)
    }
  })

  it('keeps continued lines clear after a page split', () => {
    // One paragraph long enough to be cut several times.
    const result = layout(paragraph(2600), { lineHeight: 1.55 })
    expect(result.pages.length).toBeGreaterThan(1)
    assertNoOverlap(result.pages, 'split paragraph')
  })

  it("keeps a block's own line tops monotonically increasing", () => {
    const result = layout(paragraph(1800), { fontScale: 1.1 })
    for (const page of result.pages) {
      for (const block of page.blocks) {
        for (let i = 1; i < block.lines.length; i++) {
          expect(block.lines[i]!.y).toBeGreaterThan(block.lines[i - 1]!.y)
        }
      }
    }
  })

  it('shifts baseline together with y when a line is carried over', () => {
    const result = layout(paragraph(2400))
    for (const page of result.pages) {
      for (const block of page.blocks) {
        for (const line of block.lines) {
          expect(line.baseline - line.y).toBeGreaterThan(0)
          expect(line.baseline - line.y).toBeLessThan(line.height * 1.2)
        }
      }
    }
  })
})
