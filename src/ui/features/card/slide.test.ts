import { describe, expect, it } from 'vitest'
import { createCardSettings } from './card-settings'
import { cardRatio } from './card-themes'
import {
  clampElement, createDeck, createImageElement, createRectElement, createSlide,
  createTextElement, duplicateElement, duplicateSlide,
} from './slide-types'
import { elementRect, estimateLines, hitHandle, hitTest, resizeElement, slideFromMarkdown, slidesFromMarkdown } from './slide-renderer'
import { resolveCardImageSrc } from './card-images'
import { diagramSourceKey } from './card-media'

const PAGE = { width: 1080, height: 1440 }

describe('slide model', () => {
  it('creates a deck with one slide', () => {
    const deck = createDeck('书', createCardSettings())
    expect(deck.slides).toHaveLength(1)
    expect(deck.activeSlide).toBe(0)
    expect(deck.title).toBe('书')
    expect(deck.settings.themeId).toBe('bookpage')
    expect(deck.slides[0]!.elements).toEqual([])
  })

  it('creates each element kind with distinct ids', () => {
    const text = createTextElement()
    const image = createImageElement('data:image/png;base64,AA')
    const rect = createRectElement()
    expect(text.kind).toBe('text')
    expect(image.kind).toBe('image')
    expect(rect.kind).toBe('rect')
    expect(new Set([text.id, image.id, rect.id]).size).toBe(3)
    expect(text.text).toContain('双击')
  })

  it('clamps an element into the canvas', () => {
    const element = createTextElement({ x: -20, y: 120, width: 150, height: 20 })
    const clamped = clampElement(element)
    expect(clamped.x).toBe(0)
    expect(clamped.width).toBeLessThanOrEqual(100)
    expect(clamped.y + clamped.height).toBeLessThanOrEqual(100)
  })

  it('duplicates elements and slides without sharing ids', () => {
    const element = createTextElement({ id: 'fixed', x: 10, y: 10 })
    const copy = duplicateElement(element)
    expect(copy.id).not.toBe(element.id)
    expect(copy.x).toBeGreaterThan(element.x)

    const slide = createSlide({ elements: [element] })
    const slideCopy = duplicateSlide(slide)
    expect(slideCopy.id).not.toBe(slide.id)
    expect(slideCopy.elements[0]!.id).not.toBe(element.id)
  })
})

describe('slide geometry and hit testing', () => {
  it('maps percent coordinates to pixels', () => {
    const element = createTextElement({ x: 10, y: 20, width: 50, height: 10 })
    expect(elementRect(element, PAGE)).toEqual({ x: 108, y: 288, width: 540, height: 144 })
  })

  it('hits the topmost element first', () => {
    const bottom = createRectElement({ id: 'bottom', x: 10, y: 10, width: 50, height: 50 })
    const top = createTextElement({ id: 'top', x: 20, y: 20, width: 40, height: 40 })
    const slide = createSlide({ elements: [bottom, top] })
    expect(hitTest(slide, PAGE, { x: 300, y: 400 })?.id).toBe('top')
    expect(hitTest(slide, PAGE, { x: 150, y: 150 })?.id).toBe('bottom')
    expect(hitTest(slide, PAGE, { x: 900, y: 900 })).toBeNull()
  })

  it('ignores locked elements', () => {
    const locked = createRectElement({ id: 'locked', x: 10, y: 10, width: 50, height: 50, locked: true })
    const slide = createSlide({ elements: [locked] })
    expect(hitTest(slide, PAGE, { x: 200, y: 200 })).toBeNull()
  })

  it('finds resize handles on the selected element', () => {
    const element = createTextElement({ id: 'sel', x: 10, y: 10, width: 50, height: 20 })
    const slide = createSlide({ elements: [element] })
    const rect = elementRect(element, PAGE)
    expect(hitHandle(slide, PAGE, { x: rect.x, y: rect.y }, 'sel')).toBe('nw')
    expect(hitHandle(slide, PAGE, { x: rect.x + rect.width, y: rect.y + rect.height / 2 }, 'sel')).toBe('e')
    expect(hitHandle(slide, PAGE, { x: rect.x + rect.width / 2, y: rect.y + rect.height }, 'sel')).toBe('s')
    expect(hitHandle(slide, PAGE, { x: rect.x + 40, y: rect.y + 40 }, 'sel')).toBeNull()
  })

  it('resizes from the east handle without moving the left edge', () => {
    const element = createRectElement({ x: 10, y: 10, width: 40, height: 20 })
    const before = elementRect(element, PAGE)
    const resized = resizeElement(element, 'e', 108, 0, PAGE) as typeof element
    const after = elementRect(resized, PAGE)
    expect(after.x).toBeCloseTo(before.x, 5)
    expect(after.width).toBeGreaterThan(before.width)
    expect(after.height).toBeCloseTo(before.height, 5)
  })

  it('resizes from the west handle without moving the right edge', () => {
    const element = createRectElement({ x: 10, y: 10, width: 40, height: 20 })
    const before = elementRect(element, PAGE)
    const resized = resizeElement(element, 'w', 54, 0, PAGE) as typeof element
    const after = elementRect(resized, PAGE)
    expect(after.x).toBeGreaterThan(before.x)
    expect(after.x + after.width).toBeCloseTo(before.x + before.width, 5)
  })

  it('keeps text height fixed while changing its measure', () => {
    const element = createTextElement({ x: 10, y: 10, width: 40, height: 20 })
    const resized = resizeElement(element, 'e', 108, 0, PAGE)
    expect(resized.height).toBe(element.height)
    expect(resized.width).toBeGreaterThan(element.width)
  })
})

describe('markdown to slide', () => {
  const settings = createCardSettings()

  it('turns front matter title and body into editable elements', () => {
    const slide = slideFromMarkdown(['---', 'title: 我的标题', '---', '', '正文段落。'].join('\n'), settings)
    expect(slide.elements.length).toBeGreaterThanOrEqual(2)
    const title = slide.elements[0] as ReturnType<typeof createTextElement>
    expect(title.kind).toBe('text')
    expect(title.text).toBe('我的标题')
    expect(title.bold).toBe(true)
    expect(slide.elements.some(element => element.kind === 'text' && (element as ReturnType<typeof createTextElement>).text.includes('正文段落'))).toBe(true)
  })

  it('gives each imported element a unique id', () => {
    const slide = slideFromMarkdown('# 一\n\n段落甲\n\n段落乙', settings)
    expect(new Set(slide.elements.map(element => element.id)).size).toBe(slide.elements.length)
  })

  it('keeps elements inside the page', () => {
    const slide = slideFromMarkdown('# 标题\n\n' + '很长的一段文字。'.repeat(40), settings)
    for (const element of slide.elements) {
      const rect = elementRect(element, PAGE)
      expect(rect.x).toBeGreaterThanOrEqual(0)
      expect(rect.y).toBeGreaterThanOrEqual(0)
      expect(rect.x + rect.width).toBeLessThanOrEqual(PAGE.width + 1)
      expect(rect.y + rect.height).toBeLessThanOrEqual(PAGE.height + 1)
    }
  })

  it('respects the slide ratio', () => {
    const wide = createCardSettings()
    wide.ratio = '16:9'
    const slide = slideFromMarkdown('# 标题', wide)
    const r = cardRatio(wide.ratio)!
    expect(r.width).toBe(1920)
    expect(r.id).toBe('16:9')
  })
})

describe('automatic slide pagination', () => {
  const settings = createCardSettings()

  it('keeps a short article on one slide', () => {
    const slides = slidesFromMarkdown('# 标题\n\n只有一句话。', settings)
    expect(slides).toHaveLength(1)
    expect(slides[0]!.elements.length).toBeGreaterThan(0)
  })

  it('flows a long article onto multiple slides', () => {
    const paragraphs = Array.from({ length: 30 }, (_, i) => `第${i + 1}段：${'这是一段用于测试自动分页的正文内容。'.repeat(4)}`).join('\n\n')
    const slides = slidesFromMarkdown('# 长文\n\n' + paragraphs, settings)
    expect(slides.length).toBeGreaterThan(2)
  })

  it('puts the title only on the first slide', () => {
    const paragraphs = Array.from({ length: 30 }, (_, i) => `第${i + 1}段：${'正文内容'.repeat(20)}`).join('\n\n')
    const slides = slidesFromMarkdown('# 唯一标题\n\n' + paragraphs, settings)
    const titled = slides.flatMap(slide => slide.elements).filter(element => element.kind === 'text' && (element as ReturnType<typeof createTextElement>).text === '唯一标题')
    expect(titled).toHaveLength(1)
  })

  it('honours === as a forced page break', () => {
    const slides = slidesFromMarkdown('第一页内容\n\n===\n\n第二页内容', settings)
    expect(slides).toHaveLength(2)
  })

  it('keeps every element inside its slide', () => {
    const paragraphs = Array.from({ length: 40 }, (_, i) => `第${i + 1}段${'内容'.repeat(30)}`).join('\n\n')
    const slides = slidesFromMarkdown(paragraphs, settings)
    for (const slide of slides) {
      for (const element of slide.elements) {
        expect(element.x).toBeGreaterThanOrEqual(0)
        expect(element.y).toBeGreaterThanOrEqual(0)
        expect(element.x + element.width).toBeLessThanOrEqual(100 + 0.5)
        expect(element.y + element.height).toBeLessThanOrEqual(100 + 0.5)
      }
    }
  })

  it('includes list markers and code lines in imported text', () => {
    const slides = slidesFromMarkdown('- 第一项\n- 第二项\n\n```\ncode here\n```', settings)
    const allText = slides.flatMap(slide => slide.elements).map(element => {
      if (element.kind === 'text') return element.text
      if (element.kind === 'code') return element.code
      if (element.kind === 'list') return element.items.map(item => item.runs.map(run => run.text).join('')).join(' ')
      return ''
    }).join(' ')
    expect(allText).toContain('第一项')
    expect(allText).toContain('code here')
  })

  it('gives each generated slide a unique id and sensible name', () => {
    const slides = slidesFromMarkdown('甲\n\n===\n\n乙\n\n===\n\n丙', settings)
    expect(new Set(slides.map(slide => slide.id)).size).toBe(slides.length)
    expect(slides[0]!.name).toBeTruthy()
    expect(slides[1]!.name).toContain('第 2 页')
  })
})

describe('theme-aware text colour', () => {
  it('imported text follows the theme ink', () => {
    const settings = createCardSettings('bookpage')
    const slides = slidesFromMarkdown('# 标题\n\n正文', settings)
    for (const slide of slides) {
      for (const element of slide.elements) {
        if (element.kind === 'text') expect((element as ReturnType<typeof createTextElement>).colorAuto).toBe(true)
      }
    }
  })

  it('new text elements default to following the theme', () => {
    expect(createTextElement().colorAuto).toBe(true)
  })

  it('keeps an explicit colour when colourAuto is off', () => {
    const element = createTextElement({ color: '#ff0000', colorAuto: false })
    expect(element.colorAuto).toBe(false)
    expect(element.color).toBe('#ff0000')
  })
})

describe('deck-wide look', () => {
  it('stores look once on the deck, not per slide', () => {
    const deck = createDeck('卡片', createCardSettings('bookpage'))
    const second = createSlide({ name: '第 2 页' })
    deck.slides.push(second)
    // Changing the deck's theme affects every slide because there is only one
    // shared settings object — exactly how Joka models a poster series.
    deck.settings.themeId = 'monolith'
    expect(deck.slides.every(slide => !('settings' in slide))).toBe(true)
    expect(deck.settings.themeId).toBe('monolith')
  })

  it('keeps each slide free to have its own elements', () => {
    const deck = createDeck('卡片', createCardSettings())
    deck.slides[0]!.elements.push(createTextElement({ text: '第一页' }))
    deck.slides.push(createSlide({ name: '第 2 页', elements: [createTextElement({ text: '第二页' })] }))
    expect(deck.slides[0]!.elements[0]!.kind).toBe('text')
    expect(deck.slides).toHaveLength(2)
  })
})

describe('imported text never overflows', () => {
  it('sizes each text box tall enough for its wrapped lines', () => {
    const settings = createCardSettings()
    const article = [
      '# 本周花时间部署了一下 Qwen4-35B 无审查版本，接入了大懒猫写作',
      '',
      '本周花时间部署了一下 Qwen4-35B 无审查版本，接入了大懒猫写作，测试了一下午，真的爽飞了。',
      '',
      '这是一段更长的正文，用来验证导入后的文字不会因为行数估算偏少而互相遮挡重叠在一起。',
    ].join('\n')
    const slides = slidesFromMarkdown(article, settings)
    for (const slide of slides) {
      for (const element of slide.elements) {
        if (element.kind !== 'text') continue
        const text = (element as ReturnType<typeof createTextElement>).text
        const size = (element as ReturnType<typeof createTextElement>).fontSize
        const lineHeight = size * (element as ReturnType<typeof createTextElement>).lineHeight
        const widthPx = (element.width / 100) * 1080
        const needed = estimateLines(text, size, widthPx) * lineHeight
        const boxPx = (element.height / 100) * 1440
        expect(boxPx, `文字「${text.slice(0, 12)}」超出元素框`).toBeGreaterThanOrEqual(needed - 2)
      }
    }
  })

  it('uses geometry-aware margins for panel themes', () => {
    const settings = createCardSettings('aurora-dawn')
    const slides = slidesFromMarkdown('标题\n\n' + '正文内容'.repeat(30), settings)
    for (const slide of slides) {
      for (const element of slide.elements) {
        expect(element.x).toBeGreaterThan(5)
        expect(element.x + element.width).toBeLessThan(96)
      }
    }
  })

  it('keeps consecutive elements from overlapping vertically', () => {
    const settings = createCardSettings()
    const text = Array.from({ length: 8 }, (_, i) => `第${i + 1}段：${'这是一段较长的中文正文内容，用来测试换行。'.repeat(3)}`).join('\n\n')
    const slides = slidesFromMarkdown('# 标题\n\n' + text, settings)
    for (const slide of slides) {
      const sorted = [...slide.elements].sort((a, b) => a.y - b.y)
      for (let i = 1; i < sorted.length; i++) {
        expect(sorted[i]!.y, '相邻文字元素不应重叠').toBeGreaterThanOrEqual(sorted[i - 1]!.y + sorted[i - 1]!.height - 0.5)
      }
    }
  })
})

describe('image resizing', () => {
  it('keeps the aspect ratio when dragging a corner handle', () => {
    const image = createImageElement('a.png', { x: 10, y: 10, width: 40, height: 20 })
    const before = elementRect(image, PAGE)
    const resized = resizeElement(image, 'se', 108, 0, PAGE)
    const after = elementRect(resized, PAGE)
    expect(after.width / after.height).toBeCloseTo(before.width / before.height, 5)
    expect(after.width).toBeGreaterThan(before.width)
    expect(after.x).toBeCloseTo(before.x, 5)
    expect(after.y).toBeCloseTo(before.y, 5)
  })

  it('keeps the ratio from a side handle and anchors the opposite edge', () => {
    const image = createImageElement('a.png', { x: 10, y: 10, width: 40, height: 20 })
    const before = elementRect(image, PAGE)
    const resized = resizeElement(image, 'w', -54, 0, PAGE)
    const after = elementRect(resized, PAGE)
    expect(after.width / after.height).toBeCloseTo(before.width / before.height, 5)
    expect(after.x + after.width).toBeCloseTo(before.x + before.width, 5)
    expect(after.y + after.height / 2).toBeCloseTo(before.y + before.height / 2, 5)
  })
})

describe('markdown rich blocks', () => {
  const settings = createCardSettings()

  it('imports a fenced code block as a code element with language and source', () => {
    const slides = slidesFromMarkdown('```ts\nconst a = 1\n```', settings)
    const code = slides.flatMap(slide => slide.elements).find(element => element.kind === 'code')
    expect(code?.kind).toBe('code')
    if (code?.kind !== 'code') throw new Error('expected code')
    expect(code.lang).toBe('ts')
    expect(code.code).toBe('const a = 1')
  })

  it('imports a mermaid fence as a diagram element', () => {
    const slides = slidesFromMarkdown('```mermaid\ngraph TD\n  A --> B\n```', settings)
    const diagram = slides.flatMap(slide => slide.elements).find(element => element.kind === 'diagram')
    expect(diagram?.kind).toBe('diagram')
    if (diagram?.kind !== 'diagram') throw new Error('expected diagram')
    expect(diagram.code).toContain('graph TD')
  })

  it('imports display math as a formula element and keeps inline math in text', () => {
    const slides = slidesFromMarkdown('$$\nE = mc^2\n$$\n\n质能方程 $E = mc^2$ 成立', settings)
    const elements = slides.flatMap(slide => slide.elements)
    const formula = elements.find(element => element.kind === 'formula')
    expect(formula?.kind).toBe('formula')
    if (formula?.kind !== 'formula') throw new Error('expected formula')
    expect(formula.latex).toBe('E = mc^2')
    const text = elements.filter(element => element.kind === 'text').map(element => (element as ReturnType<typeof createTextElement>).text).join('\n')
    expect(text).toContain('$E = mc^2$')
  })

  it('splits long code blocks across slides without overflowing', () => {
    const code = Array.from({ length: 80 }, (_, index) => `const line${index + 1} = ${index + 1}`).join('\n')
    const slides = slidesFromMarkdown('```ts\n' + code + '\n```', settings)
    expect(slides.length).toBeGreaterThan(1)
    for (const slide of slides) {
      for (const element of slide.elements) {
        expect(element.y + element.height).toBeLessThanOrEqual(100.5)
      }
    }
  })
})

describe('media-aware layout', () => {
  const settings = createCardSettings()

  it('lays out a portrait image at its real ratio and keeps following text below it', () => {
    const mediaSizes = new Map([['photo.png', { width: 600, height: 1200 }]])
    const slides = slidesFromMarkdown('# 标题\n\n![照片](photo.png)\n\n后面的正文', settings, { mediaSizes })
    const elements = slides.flatMap(slide => slide.elements)
    const image = elements.find(element => element.kind === 'image')
    const text = elements.find(element => element.kind === 'text' && element.text.includes('后面的正文'))
    expect(image?.kind).toBe('image')
    expect(text).toBeTruthy()
    if (image?.kind !== 'image' || !text) throw new Error('expected image and text')
    const rect = elementRect(image, PAGE)
    expect(rect.width / rect.height).toBeCloseTo(0.5, 2)
    expect(text.y).toBeGreaterThanOrEqual(image.y + image.height - 0.5)
    expect(elementRect(text, PAGE).y).toBeGreaterThanOrEqual(rect.y + rect.height - 1)
  })

  it('reserves the real diagram height so the next code block starts below it', () => {
    const source = 'graph TD\n  A --> B\n  B --> C\n  C --> D'
    const mediaSizes = new Map([[diagramSourceKey(source), { width: 400, height: 1000 }]])
    const markdown = '```mermaid\n' + source + '\n```\n\n```ts\nconst a = 1\n```'
    const slides = slidesFromMarkdown(markdown, settings, { mediaSizes })
    const diagram = slides.flatMap(slide => slide.elements).find(element => element.kind === 'diagram')
    const code = slides.flatMap(slide => slide.elements).find(element => element.kind === 'code')
    expect(diagram?.kind).toBe('diagram')
    expect(code?.kind).toBe('code')
    if (diagram?.kind !== 'diagram' || code?.kind !== 'code') throw new Error('expected diagram and code')
    const diagramRect = elementRect(diagram, PAGE)
    expect(diagramRect.width / diagramRect.height).toBeCloseTo(0.4, 2)
    const codeSlideIndex = slides.findIndex(slide => slide.elements.includes(code))
    const diagramSlideIndex = slides.findIndex(slide => slide.elements.includes(diagram))
    if (codeSlideIndex === diagramSlideIndex) {
      expect(code.y).toBeGreaterThanOrEqual(diagram.y + diagram.height - 0.5)
    } else {
      expect(codeSlideIndex).toBeGreaterThan(diagramSlideIndex)
    }
  })
})

describe('markdown tables', () => {
  const settings = createCardSettings()

  it('imports a markdown table as a grid element with headers, rows and alignment', () => {
    const markdown = [
      '# 表格',
      '',
      '| 名称 | 数量 | 备注 |',
      '| :--- | ---: | :---: |',
      '| 苹果 | 3 | 甜 |',
      '| 梨 | 12 | 脆 |',
    ].join('\n')
    const slides = slidesFromMarkdown(markdown, settings)
    const table = slides.flatMap(slide => slide.elements).find(element => element.kind === 'table')
    expect(table?.kind).toBe('table')
    if (table?.kind !== 'table') throw new Error('expected table')
    const cellText = (runs: Array<{ text: string }>) => runs.map(run => run.text).join('')
    expect(table.headers.map(cellText)).toEqual(['名称', '数量', '备注'])
    expect(table.rows).toHaveLength(2)
    expect(table.rows[1]!.map(cellText)).toEqual(['梨', '12', '脆'])
    expect(table.align).toEqual(['left', 'right', 'center'])
    expect(table.y + table.height).toBeLessThanOrEqual(100.5)
  })

  it('splits a long table across slides without overflowing', () => {
    const rows = Array.from({ length: 60 }, (_, index) => `| 项目${index + 1} | ${index + 1} | 说明文字 |`).join('\n')
    const markdown = ['# 长表', '', '| 名称 | 数量 | 备注 |', '| --- | --- | --- |', rows].join('\n')
    const slides = slidesFromMarkdown(markdown, settings)
    const tables = slides.flatMap(slide => slide.elements).filter(element => element.kind === 'table')
    expect(tables.length).toBeGreaterThan(1)
    for (const table of tables) {
      expect(table.y + table.height).toBeLessThanOrEqual(100.5)
    }
  })
})

describe('markdown lists', () => {
  const settings = createCardSettings()

  it('groups consecutive list items into one list element with markers, depth and tasks', () => {
    const markdown = [
      '- **Protocol**: 8 小时进食窗口',
      '- Measurement: 每两周记录',
      '  - 同一台秤',
      '1. 第一步',
      '2. 第二步',
      '- [x] 已完成',
      '- [ ] 待办',
    ].join('\n')
    const slides = slidesFromMarkdown(markdown, settings)
    const elements = slides.flatMap(slide => slide.elements)
    const lists = elements.filter(element => element.kind === 'list')
    expect(lists).toHaveLength(1)
    const list = lists[0]!
    if (list.kind !== 'list') throw new Error('expected list')
    expect(list.items).toHaveLength(7)
    expect(list.items[0]!.runs.some(run => run.bold && run.text === 'Protocol')).toBe(true)
    expect(list.items[2]!.depth).toBe(1)
    expect(list.items[3]!.ordered).toBe(true)
    expect(list.items[3]!.start).toBe(1)
    expect(list.items[4]!.start).toBe(2)
    expect(list.items[5]!.checked).toBe(true)
    expect(list.items[6]!.checked).toBe(false)
    // Items are no longer flattened into independent text boxes with a "• " prefix.
    expect(elements.some(element => element.kind === 'text' && element.text.includes('Protocol'))).toBe(false)
    expect(list.lineHeight).toBeLessThan(settings.lineHeight)
  })

  it('keeps list items compact and flows the following paragraph below the list', () => {
    const markdown = [
      '# 列表',
      '',
      '- 第一项',
      '- 第二项',
      '- 第三项',
      '',
      '列表后的正文',
    ].join('\n')
    const slides = slidesFromMarkdown(markdown, settings)
    const elements = slides.flatMap(slide => slide.elements)
    const list = elements.find(element => element.kind === 'list')
    const paragraph = elements.find(element => element.kind === 'text' && element.text === '列表后的正文')
    expect(list?.kind).toBe('list')
    expect(paragraph?.kind).toBe('text')
    if (list?.kind !== 'list' || !paragraph) throw new Error('expected list and paragraph')
    // Three one-line items should occupy a compact band, not three spaced paragraphs.
    expect(list.height).toBeLessThan(20)
    expect(paragraph.y).toBeGreaterThanOrEqual(list.y + list.height - 0.5)
  })

  it('splits a long list between items and keeps every item inside the page', () => {
    const markdown = Array.from({ length: 45 }, (_, index) => `${index + 1}. 第${index + 1}条 ${'内容'.repeat(10)}`).join('\n')
    const slides = slidesFromMarkdown(markdown, settings)
    const lists = slides.flatMap(slide => slide.elements).filter(element => element.kind === 'list')
    expect(slides.length).toBeGreaterThan(1)
    expect(lists.length).toBeGreaterThan(1)
    const total = lists.reduce((sum, list) => sum + (list.kind === 'list' ? list.items.length : 0), 0)
    expect(total).toBe(45)
    for (const list of lists) {
      expect(list.y + list.height).toBeLessThanOrEqual(100.5)
    }
  })

  it('keeps vertical text elements for the vertical typesetting theme', () => {
    const tategaki = createCardSettings('tategaki')
    const slides = slidesFromMarkdown('- 第一项\n- 第二项', tategaki)
    const elements = slides.flatMap(slide => slide.elements)
    expect(elements.some(element => element.kind === 'list')).toBe(false)
    const texts = elements.filter(element => element.kind === 'text')
    expect(texts.length).toBeGreaterThan(0)
    expect(texts.every(element => element.kind === 'text' && element.vertical)).toBe(true)
    expect(texts.map(element => (element.kind === 'text' ? element.text : '')).join(' ')).toContain('第一项')
  })
})

describe('real markdown media import', () => {
  it('keeps an image block as an editable image element', () => {
    const slides = slidesFromMarkdown('# 标题\n\n![截图](image.png)\n\n正文', createCardSettings())
    const image = slides.flatMap(slide => slide.elements).find(element => element.kind === 'image')
    expect(image?.kind).toBe('image')
    expect((image as { alt?: string } | undefined)?.alt).toBe('截图')
  })
})

describe('card image source resolution', () => {
  it('resolves relative Markdown image paths against the document folder', () => {
    const resolved = resolveCardImageSrc('%E8%A5%BF%E8%A1%97.png', '游记/泉州/西街.md', 'ws1')
    expect(resolved).toBe('/creation-image/ws1/%E6%B8%B8%E8%AE%B0/%E6%B3%89%E5%B7%9E/%E8%A5%BF%E8%A1%97.png')
  })

  it('keeps host creation-image identifiers and rejects remote URLs', () => {
    expect(resolveCardImageSrc('/creation-image/ws1/a.png', '', 'ws1')).toBe('/creation-image/ws1/a.png')
    expect(resolveCardImageSrc('https://example.com/a.png', '', 'ws1')).toBeNull()
  })
})
