import type { CardSettings } from './card-types'
import type { CardLine, CardRun, CardToken } from './card-types'
import type {
  CardSlide, CardElement, CardTextElement, CardImageElement, CardRectElement,
  CardCodeElement, CardFormulaElement, CardDiagramElement, CardTableElement,
  CardListElement, CardListItem,
} from './slide-types'
import {
  newId, createImageElement, createCodeElement, createFormulaElement, createDiagramElement,
  createTableElement, createListElement, orientSlide,
} from './slide-types'
import {
  CARD_MONO_STACK, baseBodySize, cardGeometry, cardRatio, cardTheme, isTextOnlyTheme, paintCardBackground, resolveCardBackground,
  resolveCardFont, type CardTheme, type CardGeometry,
} from './card-themes'
import { drawFooter, drawThemeChrome, drawThemePageNumber, roundRect, withAlpha } from './card-renderer'
import { fontString, wrapTokens, tokenize, type Measure } from './card-typography'
import { parseCardMarkdown } from './card-markdown'
import { highlightCode, type CodeToken } from './card-code'
import { diagramImageKey, diagramSourceKey, formulaImageKey, splitInlineMath } from './card-media'

export interface SlideRenderOptions {
  /** Element currently selected; drawn with a highlight frame and handles. */
  selectedId?: string | null
  images?: Map<string, CanvasImageSource>
  /** Zero-based index of this slide in the deck. */
  index?: number
  /** Total number of slides in the deck. */
  total?: number
}

interface Size { width: number; height: number }

/** Resolve an element's pixel rectangle from percent coordinates. */
export function elementRect(element: CardElement, page: Size): { x: number; y: number; width: number; height: number } {
  return {
    x: (element.x / 100) * page.width,
    y: (element.y / 100) * page.height,
    width: (element.width / 100) * page.width,
    height: (element.height / 100) * page.height,
  }
}

/** Hit test in top-most-first order; `point` is in canvas CSS pixels. */
export function hitTest(slide: CardSlide, page: Size, point: { x: number; y: number }): CardElement | null {
  for (let index = slide.elements.length - 1; index >= 0; index--) {
    const element = slide.elements[index]!
    if (element.locked) continue
    const rect = elementRect(element, page)
    if (point.x >= rect.x && point.x <= rect.x + rect.width && point.y >= rect.y && point.y <= rect.y + rect.height) {
      return element
    }
  }
  return null
}

export type Handle = 'nw' | 'ne' | 'sw' | 'se' | 'e' | 'w' | 'n' | 's'

/** Which resize handle (if any) sits at `point` for the selected element. */
export function hitHandle(slide: CardSlide, page: Size, point: { x: number; y: number }, selectedId: string): Handle | null {
  const element = slide.elements.find(item => item.id === selectedId)
  if (!element || element.locked) return null
  const rect = elementRect(element, page)
  const r = 7
  const spots: Array<[Handle, number, number]> = [
    ['nw', rect.x, rect.y], ['ne', rect.x + rect.width, rect.y],
    ['sw', rect.x, rect.y + rect.height], ['se', rect.x + rect.width, rect.y + rect.height],
    ['e', rect.x + rect.width, rect.y + rect.height / 2], ['w', rect.x, rect.y + rect.height / 2],
    ['n', rect.x + rect.width / 2, rect.y], ['s', rect.x + rect.width / 2, rect.y + rect.height],
  ]
  for (const [handle, x, y] of spots) {
    if (Math.abs(point.x - x) <= r && Math.abs(point.y - y) <= r) return handle
  }
  return null
}

const ASPECT_LOCKED: ReadonlySet<CardElement['kind']> = new Set<CardElement['kind']>(['image', 'diagram', 'formula'])

function resizeAspectLocked(
  element: CardElement,
  handle: Handle,
  dx: number,
  dy: number,
  page: Size,
  rect: { x: number; y: number; width: number; height: number },
): CardElement {
  const aspect = rect.width / rect.height
  const minWidth = page.width * 0.04
  const minHeight = page.height * 0.01
  let x = rect.x
  let y = rect.y
  let width = rect.width
  let height = rect.height
  const horizontal = handle.includes('e') || handle.includes('w')
  const vertical = handle.includes('n') || handle.includes('s')
  if (horizontal && vertical) {
    // Corner drag: follow whichever axis the pointer moved more, then lock
    // the other axis so photos never stretch.
    const scaleW = (rect.width + (handle.includes('e') ? dx : -dx)) / rect.width
    const scaleH = (rect.height + (handle.includes('s') ? dy : -dy)) / rect.height
    const dominant = Math.abs(scaleW - 1) >= Math.abs(scaleH - 1) ? scaleW : scaleH
    const scale = Math.max(dominant, minWidth / rect.width, minHeight / rect.height)
    width = rect.width * scale
    height = rect.height * scale
    if (handle.includes('w')) x = rect.x + rect.width - width
    if (handle.includes('n')) y = rect.y + rect.height - height
  } else if (horizontal) {
    width = Math.max(minWidth, rect.width + (handle.includes('e') ? dx : -dx))
    height = width / aspect
    if (height < minHeight) { height = minHeight; width = height * aspect }
    if (handle.includes('w')) x = rect.x + rect.width - width
    y = rect.y + (rect.height - height) / 2
  } else {
    height = Math.max(minHeight, rect.height + (handle.includes('s') ? dy : -dy))
    width = height * aspect
    if (width < minWidth) { width = minWidth; height = width / aspect }
    if (handle.includes('n')) y = rect.y + rect.height - height
    x = rect.x + (rect.width - width) / 2
  }
  return {
    ...element,
    x: (x / page.width) * 100,
    y: (y / page.height) * 100,
    width: (width / page.width) * 100,
    height: (height / page.height) * 100,
  }
}

/** Applies a resize handle; width and height stay content-driven for text. */
export function resizeElement(element: CardElement, handle: Handle, dx: number, dy: number, page: Size): CardElement {
  const rect = elementRect(element, page)
  // Images (and rendered media) keep their aspect ratio when scaled by hand.
  if (ASPECT_LOCKED.has(element.kind) && rect.width > 0 && rect.height > 0) {
    return resizeAspectLocked(element, handle, dx, dy, page, rect)
  }
  let { x, y, width, height } = rect
  if (handle.includes('w')) { x += dx; width -= dx }
  if (handle.includes('e')) { width += dx }
  if (handle.includes('n')) { y += dy; height -= dy }
  if (handle.includes('s')) { height += dy }
  const next: CardElement = {
    ...element,
    x: (x / page.width) * 100,
    y: (y / page.height) * 100,
    width: Math.max(4, (width / page.width) * 100),
    height: Math.max(1, (height / page.height) * 100),
  }
  // Text height follows wrapping, so the drag only changes the measure.
  if (next.kind === 'text') next.height = element.height
  return next
}

function familyFor(element: CardTextElement, theme: CardTheme): string {
  return resolveCardFont(element.fontId, theme, 'body')
}

/** Classical vertical typesetting, ported from Joka's verticalLayout. */
const TOP_RIGHT_PUNCT = new Set([...'「」『』（）〈〉《》【】、。，．：；！？〜～'])
const ROTATE_PUNCT = new Set([...'—…“”‘’'])
const NO_COL_START = /^[，。、：；！？）」』》〉,.!?;:)\]…—]/
type GlyphKind = 'cjk' | 'punct-top-right' | 'punct-rotate' | 'latin'
interface VGlyph { char: string; kind: GlyphKind }
function classify(ch: string): GlyphKind {
  if (TOP_RIGHT_PUNCT.has(ch)) return 'punct-top-right'
  if (ROTATE_PUNCT.has(ch)) return 'punct-rotate'
  if (/[A-Za-z0-9]/.test(ch)) return 'latin'
  return 'cjk'
}
/** Split text into right-to-left columns with kinsoku (no punctuation column start). */
function verticalColumns(text: string, cap: number): VGlyph[][] {
  const paras = text.split(/\n+/).map(p => p.trim()).filter(Boolean)
  const out: VGlyph[][] = []
  for (const para of paras) {
    const glyphs = [...para].filter(ch => !/[\r\t]/.test(ch)).map(ch => ({ char: ch, kind: classify(ch) }))
    let current: VGlyph[] = []
    for (const g of glyphs) {
      if (!current.length && g.char === ' ') continue
      if (current.length >= cap) {
        if (NO_COL_START.test(g.char) && current.length > 1) {
          const carried = current.pop()!
          out.push(current)
          current = [carried, g]
        } else {
          out.push(current)
          current = g.char === ' ' ? [] : [g]
        }
      } else current.push(g)
    }
    if (current.length) out.push(current)
  }
  return out
}

function drawVerticalText(
  ctx: CanvasRenderingContext2D,
  element: CardTextElement,
  rect: { x: number; y: number; width: number; height: number },
  family: string,
  pageWidth: number,
  ink: string,
): void {
  const size = Math.max(8, element.fontSize * pageWidth / 1080)
  const step = size * 1.12
  const rowsAt = (advance: number) => Math.max(1, Math.floor(rect.height / advance))
  const colsAt = (advance: number) => Math.max(1, Math.floor(rect.width / advance))
  let columns = verticalColumns(element.text, rowsAt(step))
  let drawSize = size
  let drawStep = step
  while (columns.length > colsAt(drawStep) && drawSize > 6) {
    drawSize = Math.max(6, drawSize * 0.9)
    drawStep = drawSize * 1.12
    columns = verticalColumns(element.text, rowsAt(drawStep))
  }

  ctx.save()
  ctx.beginPath()
  ctx.rect(rect.x, rect.y, rect.width, rect.height)
  ctx.clip()
  ctx.font = fontString(drawSize, element.bold ? 700 : 400, element.italic, family)
  ctx.fillStyle = element.colorAuto ? ink : element.color
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  // Right-to-left: first column sits at the right edge.
  const startX = rect.x + rect.width - drawStep / 2
  columns.forEach((col, colIndex) => {
    const x = startX - colIndex * drawStep
    if (x < rect.x) return
    // Rule the gutter between the actual columns, not a separate page grid.
    if (colIndex > 0) {
      const ruleX = x + drawStep / 2
      ctx.strokeStyle = 'rgba(169, 50, 38, 0.22)'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(ruleX, rect.y)
      ctx.lineTo(ruleX, rect.y + rect.height)
      ctx.stroke()
    }
    col.forEach((g, rowIndex) => {
      const y = rect.y + drawStep * rowIndex + drawStep * 0.55
      if (y > rect.y + rect.height) return
      if (g.kind === 'latin' || g.kind === 'punct-rotate') {
        ctx.save()
        ctx.translate(x, y)
        ctx.rotate(Math.PI / 2)
        ctx.fillText(g.char, 0, 0)
        ctx.restore()
      } else {
        // Top-right punctuation shares the cell's upper-right corner.
        const ox = g.kind === 'punct-top-right' ? drawSize * 0.24 : 0
        const oy = g.kind === 'punct-top-right' ? -drawSize * 0.24 : 0
        ctx.fillText(g.char, x + ox, y + oy)
      }
    })
  })
  ctx.restore()
}

const TITLE_TREATMENTS: Readonly<Partial<Record<string, 'marker' | 'ribbon' | 'wave' | 'keyline' | 'offset'>>> = {
  'magazine-cover': 'marker', 'aurora-dawn': 'wave', 'aurora-mist': 'ribbon',
  monolith: 'ribbon', notebook: 'wave', klein: 'keyline', 'acid-zine': 'offset', 'aurora-night': 'offset',
}

interface InlineMathBox {
  width: number
  height: number
  image?: CanvasImageSource
}

function inlineMathBox(
  latex: string,
  fontSize: number,
  maxWidth: number,
  ink: string,
  images: Map<string, CanvasImageSource> | undefined,
  measure: Measure,
  family: string,
): InlineMathBox {
  const height = fontSize * 1.18
  const image = images?.get(formulaImageKey(latex, false, ink))
  if (image) {
    const size = intrinsicSize(image, { width: height * 1.6, height })
    let width = height * (size.width / size.height)
    let drawHeight = height
    if (maxWidth > 0 && width > maxWidth) {
      const shrink = maxWidth / width
      width = maxWidth
      drawHeight = height * shrink
    }
    return { width, height: drawHeight, image }
  }
  const text = latex.replace(/\s+/g, ' ').trim()
  const width = Math.min(
    Math.max(fontSize * 0.8, measure(text, fontString(fontSize * 0.92, 400, true, family)) + fontSize * 0.3),
    Math.max(maxWidth, fontSize),
  )
  return { width, height }
}

function drawText(
  ctx: CanvasRenderingContext2D,
  element: CardTextElement,
  rect: { x: number; y: number; width: number; height: number },
  page: Size,
  theme: CardTheme,
  measure: Measure,
  images?: Map<string, CanvasImageSource>,
): void {
  if (element.vertical) {
    drawVerticalText(ctx, element, rect, familyFor(element, theme), page.width, theme.ink)
    return
  }
  const family = resolveCardFont(element.fontId, theme, element.posterRole === 'title' || element.posterRole === 'section' ? 'heading' : 'body')
  // Element font sizes are stored in 1080-normalised units, so scale once here
  // to the actual canvas. Scaling again in the importer used to nearly double
  // the type on wide ratios and made lines overflow their boxes.
  let fontSize = Math.max(8, element.fontSize * (page.width / 1080))
  let lineHeight = fontSize * element.lineHeight
  let letterSpacing = fontSize * element.letterSpacing
  const ink = element.colorAuto ? theme.ink : element.color

  // Inline `$...$` segments become image-like tokens so they can flow and wrap
  // with the surrounding prose; plain text keeps the fast path.
  const rawText = element.text || ' '
  const parts = splitInlineMath(rawText)
  const mathWidths = new Map<string, string>()
  let tokens: CardToken[]
  if (parts.some(part => part.kind === 'math')) {
    tokens = []
    let mathIndex = 0
    for (const part of parts) {
      if (part.kind === 'math') {
        const placeholder = `\uFFFC${mathIndex++}`
        const latex = part.latex ?? ''
        mathWidths.set(placeholder, latex)
        tokens.push({ text: placeholder, space: false, run: { text: '', math: latex } })
      } else {
        tokens.push(...tokenize([{ text: part.text }]))
      }
    }
  } else {
    tokens = tokenize([{ text: rawText }])
  }

  const wrapAt = (size: number, spacing: number) => wrapTokens(tokens, {
    maxWidth: rect.width,
    measure: (text, font) => {
      const latex = mathWidths.get(text)
      if (latex !== undefined) {
        return inlineMathBox(latex, size, rect.width * 0.92, ink, images, measure, family).width
      }
      return measure(text, font)
    },
    fontFor: () => fontString(size, element.bold ? 700 : 400, element.italic, family),
    letterSpacing: spacing,
  })

  // Safety net: if a box was resized (or the theme changed its content area),
  // fit the text by shrinking it rather than letting lines cover each other.
  let wrapped = wrapAt(fontSize, letterSpacing)
  let guard = 0
  while (wrapped.length * lineHeight > rect.height && fontSize > 8 && guard++ < 24) {
    fontSize *= 0.94
    lineHeight = fontSize * element.lineHeight
    letterSpacing = fontSize * element.letterSpacing
    wrapped = wrapAt(fontSize, letterSpacing)
  }

  ctx.save()
  ctx.beginPath()
  ctx.rect(rect.x, rect.y, rect.width, rect.height)
  ctx.clip()

  if (element.background && element.background !== 'transparent') {
    ctx.fillStyle = element.background
    roundRect(ctx, rect.x, rect.y, rect.width, Math.min(rect.height, lineHeight * 1.3), fontSize * 0.3)
    ctx.fill()
  }

  const blockHeight = wrapped.length * lineHeight
  const offsetY = element.align === 'center' ? Math.max(0, (rect.height - blockHeight) / 2) : 0
  let y = rect.y + offsetY
  for (const line of wrapped) {
    const baseline = y + (lineHeight + fontSize * 0.72) / 2
    const x = element.align === 'center'
      ? rect.x + (rect.width - line.width) / 2
      : element.align === 'right' ? rect.x + rect.width - line.width : rect.x
    const role = element.posterRole
    const treatment = role === 'title' ? TITLE_TREATMENTS[theme.id]
      : role === 'emphasis' && theme.id !== 'swiss' && theme.id !== 'cinema'
        ? (theme.dark ? 'ribbon' : 'marker') : undefined
    const font = fontString(fontSize, element.bold ? 700 : 400, element.italic, family)
    if (treatment === 'marker' || treatment === 'ribbon') {
      ctx.fillStyle = withAlpha(treatment === 'marker' ? '#DB424A' : theme.accent, theme.dark ? 0.26 : 0.22)
      roundRect(ctx, x, baseline - fontSize * 0.46, line.width, fontSize * 0.55, fontSize * 0.12)
      ctx.fill()
    } else if (treatment === 'wave' || treatment === 'keyline') {
      const bottom = baseline + fontSize * 0.15
      ctx.strokeStyle = withAlpha(theme.accent, 0.85)
      ctx.lineWidth = Math.max(1, fontSize * 0.045)
      ctx.beginPath()
      ctx.moveTo(x, bottom)
      const length = Math.min(line.width, fontSize * (treatment === 'wave' ? 4.5 : 2.2))
      for (let dx = 2; dx < length; dx += 2) {
        ctx.lineTo(x + dx, bottom + (treatment === 'wave' ? Math.sin(dx / fontSize * 14) * fontSize * 0.045 : 0))
      }
      ctx.stroke()
    }
    ctx.font = font
    ctx.fillStyle = ink
    let cursor = x
    for (const token of line.tokens) {
      const latex = mathWidths.get(token.text)
      if (latex !== undefined) {
        const box = inlineMathBox(latex, fontSize, rect.width * 0.92, ink, images, measure, family)
        const top = baseline - fontSize * 0.3 - box.height / 2
        if (box.image) {
          if (treatment === 'offset') {
            ctx.save()
            ctx.globalAlpha *= 0.45
            ctx.drawImage(box.image, cursor + fontSize * 0.065, top + fontSize * 0.065, box.width, box.height)
            ctx.restore()
          }
          ctx.drawImage(box.image, cursor, top, box.width, box.height)
        } else {
          const text = latex.replace(/\s+/g, ' ').trim()
          ctx.save()
          ctx.font = fontString(fontSize * 0.92, 400, true, family)
          ctx.fillStyle = ink
          ctx.fillText(text, cursor + fontSize * 0.12, baseline)
          ctx.restore()
          ctx.font = font
        }
        cursor += box.width + letterSpacing * [...token.text].length
        continue
      }
      if (treatment === 'offset') {
        ctx.fillStyle = withAlpha(theme.accent, 0.45)
        ctx.fillText(token.text, cursor + fontSize * 0.065, baseline + fontSize * 0.065)
        ctx.fillStyle = ink
      }
      ctx.fillText(token.text, cursor, baseline)
      cursor += measure(token.text, ctx.font) + letterSpacing * [...token.text].length
    }
    y += lineHeight
  }
  ctx.restore()
}

function intrinsicSize(image: CanvasImageSource, fallback: { width: number; height: number }): { width: number; height: number } {
  const candidate = image as { naturalWidth?: number; naturalHeight?: number; width?: number; height?: number }
  const width = candidate.naturalWidth || (typeof candidate.width === 'number' ? candidate.width : 0) || fallback.width
  const height = candidate.naturalHeight || (typeof candidate.height === 'number' ? candidate.height : 0) || fallback.height
  return { width: Math.max(1, width), height: Math.max(1, height) }
}

/** Draws `image` inside `rect` without cropping or stretching (letterboxed). */
function drawContained(
  ctx: CanvasRenderingContext2D,
  image: CanvasImageSource,
  rect: { x: number; y: number; width: number; height: number },
  padding = 0,
): void {
  const { width: iw, height: ih } = intrinsicSize(image, rect)
  const availableWidth = Math.max(1, rect.width - padding * 2)
  const availableHeight = Math.max(1, rect.height - padding * 2)
  const scale = Math.min(availableWidth / iw, availableHeight / ih)
  const width = iw * scale
  const height = ih * scale
  ctx.drawImage(image, rect.x + (rect.width - width) / 2, rect.y + (rect.height - height) / 2, width, height)
}

/** Fills `rect` proportionally, cropping the overflow. */
function drawCovered(
  ctx: CanvasRenderingContext2D,
  image: CanvasImageSource,
  rect: { x: number; y: number; width: number; height: number },
): void {
  const { width: iw, height: ih } = intrinsicSize(image, rect)
  const scale = Math.max(rect.width / iw, rect.height / ih)
  const width = iw * scale
  const height = ih * scale
  ctx.drawImage(image, rect.x + (rect.width - width) / 2, rect.y + (rect.height - height) / 2, width, height)
}

function drawImage(
  ctx: CanvasRenderingContext2D,
  element: CardImageElement,
  rect: { x: number; y: number; width: number; height: number },
  images: Map<string, CanvasImageSource> | undefined,
): void {
  const image = element.src ? images?.get(element.src) : undefined
  ctx.save()
  // Always clip to the element box: `cover` scales past the box and used to
  // bleed outside when the radius was zero.
  roundRect(ctx, rect.x, rect.y, rect.width, rect.height, element.radius > 0 ? element.radius * (rect.width / 1080) : 0)
  ctx.clip()
  if (image) {
    if (element.fit === 'cover') drawCovered(ctx, image, rect)
    else drawContained(ctx, image, rect)
  } else {
    ctx.fillStyle = 'rgba(127,127,127,0.14)'
    ctx.fillRect(rect.x, rect.y, rect.width, rect.height)
    ctx.fillStyle = 'rgba(127,127,127,0.6)'
    const label = element.alt || '图片'
    ctx.font = fontString(Math.max(12, rect.width * 0.05), 400, false, 'system-ui, sans-serif')
    ctx.textAlign = 'center'
    ctx.fillText(label, rect.x + rect.width / 2, rect.y + rect.height / 2)
    ctx.textAlign = 'start'
  }
  ctx.restore()
}

function codeTokenColor(className: string | undefined, theme: CardTheme): string {
  if (!className) return theme.ink
  const classes = className.split(/\s+/)
  const has = (name: string) => classes.some(item => item === `hljs-${name}` || item === name)
  const dark = theme.dark
  if (has('comment') || has('quote')) return dark ? '#7F8794' : '#8A8F98'
  if (has('keyword') || has('selector-tag') || has('doctag') || has('meta-keyword')) return dark ? '#C792EA' : '#8B3DFF'
  if (has('string') || has('regexp') || has('addition') || has('meta-string')) return dark ? '#C3E88D' : '#2E7D32'
  if (has('number') || has('literal') || has('symbol') || has('bullet')) return dark ? '#F78C6C' : '#B45309'
  if (has('title') || has('function') || has('section')) return dark ? '#82AAFF' : '#1D4ED8'
  if (has('type') || has('class') || has('built_in') || has('builtin-name')) return dark ? '#FFCB6B' : '#9A3412'
  if (has('attr') || has('attribute') || has('variable') || has('template-variable') || has('property')) return dark ? '#FFCB6B' : '#0F766E'
  if (has('tag') || has('name') || has('selector-id') || has('selector-class')) return dark ? '#F07178' : '#C81E2B'
  if (has('meta')) return dark ? '#A7A9B0' : '#6B7280'
  return theme.ink
}

function paintCodePanel(
  ctx: CanvasRenderingContext2D,
  source: string,
  lang: string,
  rect: { x: number; y: number; width: number; height: number },
  pageWidth: number,
  theme: CardTheme,
): void {
  const unit = pageWidth / 1080
  const padX = 18 * unit
  const padY = 14 * unit
  const headerHeight = lang ? 22 * unit : 0
  ctx.save()
  ctx.beginPath()
  roundRect(ctx, rect.x, rect.y, rect.width, rect.height, 10 * unit)
  ctx.fillStyle = theme.dark ? withAlpha('#ffffff', 0.07) : withAlpha(theme.ink, 0.055)
  ctx.fill()
  ctx.strokeStyle = theme.dark ? withAlpha('#ffffff', 0.14) : withAlpha(theme.ink, 0.13)
  ctx.lineWidth = Math.max(1, unit)
  ctx.stroke()
  ctx.clip()
  ctx.fillStyle = withAlpha(theme.accent, 0.9)
  ctx.fillRect(rect.x, rect.y, Math.max(2, 3 * unit), rect.height)

  let top = rect.y + padY
  if (lang) {
    ctx.fillStyle = withAlpha(theme.accent, 0.95)
    ctx.font = fontString(11 * unit, 600, false, CARD_MONO_STACK)
    ctx.textAlign = 'left'
    ctx.textBaseline = 'top'
    ctx.fillText(lang.toUpperCase(), rect.x + padX, top)
    top += headerHeight
  }

  const text = (source || '').replace(/\r\n?/g, '\n')
  const tokens = highlightCode(text, lang)
  const lineTokens: CodeToken[][] = [[]]
  for (const token of tokens) {
    const parts = token.text.split('\n')
    parts.forEach((part, index) => {
      if (index > 0) lineTokens.push([])
      if (part) lineTokens.at(-1)!.push({ ...token, text: part })
    })
  }
  const innerWidth = Math.max(1, rect.width - padX * 2)
  const innerHeight = Math.max(1, rect.y + rect.height - padY - top)
  const measureLine = (line: CodeToken[], font: string) => {
    ctx.font = font
    return line.reduce((sum, token) => sum + ctx.measureText(token.text).width, 0)
  }
  let fontSize = 21 * unit
  let lineHeight = fontSize * 1.55
  let guard = 0
  while (fontSize > 9 * unit && guard++ < 30) {
    const font = fontString(fontSize, 400, false, CARD_MONO_STACK)
    const widest = lineTokens.reduce((max, line) => Math.max(max, measureLine(line, font)), 1)
    if (widest <= innerWidth && lineTokens.length * lineHeight <= innerHeight) break
    fontSize *= 0.92
    lineHeight = fontSize * 1.55
  }

  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.font = fontString(fontSize, 400, false, CARD_MONO_STACK)
  let baseline = top + fontSize * 0.95
  for (const line of lineTokens) {
    if (baseline > rect.y + rect.height - padY * 0.5) break
    let cursor = rect.x + padX
    for (const token of line) {
      ctx.fillStyle = codeTokenColor(token.className, theme)
      ctx.fillText(token.text, cursor, baseline)
      cursor += ctx.measureText(token.text).width
    }
    baseline += lineHeight
  }
  ctx.restore()
}

function drawCode(
  ctx: CanvasRenderingContext2D,
  element: CardCodeElement,
  rect: { x: number; y: number; width: number; height: number },
  page: Size,
  theme: CardTheme,
): void {
  paintCodePanel(ctx, element.code, element.lang, rect, page.width, theme)
}

function drawFormula(
  ctx: CanvasRenderingContext2D,
  element: CardFormulaElement,
  rect: { x: number; y: number; width: number; height: number },
  theme: CardTheme,
  images: Map<string, CanvasImageSource> | undefined,
): void {
  const image = images?.get(formulaImageKey(element.latex, element.display, theme.ink))
  if (image) {
    drawContained(ctx, image, rect)
    return
  }
  // Readable LaTeX fallback while the KaTeX bitmap is still being produced.
  ctx.save()
  ctx.fillStyle = withAlpha(theme.ink, 0.72)
  const size = Math.max(12, Math.min(rect.height * 0.45, rect.width * 0.045))
  ctx.font = fontString(size, 400, true, 'ui-serif, Georgia, serif')
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const text = element.latex.replace(/\s+/g, ' ').trim()
  ctx.fillText(text, rect.x + rect.width / 2, rect.y + rect.height / 2, rect.width * 0.94)
  ctx.restore()
}

function drawDiagram(
  ctx: CanvasRenderingContext2D,
  element: CardDiagramElement,
  rect: { x: number; y: number; width: number; height: number },
  page: Size,
  theme: CardTheme,
  images: Map<string, CanvasImageSource> | undefined,
): void {
  const image = images?.get(diagramImageKey(element.code, theme.dark))
  if (image) {
    drawContained(ctx, image, rect)
    return
  }
  // While rendering (or on a syntax error) keep the Mermaid source visible.
  paintCodePanel(ctx, element.code, 'mermaid', rect, page.width, theme)
}

function tableColumnWidths(natural: number[], available: number, minWidth: number): number[] {
  const count = natural.length
  if (!count) return []
  const safe = natural.map(width => (Number.isFinite(width) && width > 0 ? width : 1))
  const total = safe.reduce((sum, width) => sum + width, 0)
  let widths = safe.map(width => (width / total) * available)
  const floor = Math.min(minWidth, available / count)
  let deficit = 0
  widths = widths.map(width => {
    if (width < floor) { deficit += floor - width; return floor }
    return width
  })
  if (deficit > 0) {
    const flexible = widths.map((width, index) => (width > floor ? index : -1)).filter(index => index >= 0)
    const flexTotal = flexible.reduce((sum, index) => sum + widths[index]!, 0)
    if (flexTotal > 0) {
      for (const index of flexible) {
        widths[index] = Math.max(floor, widths[index]! - (deficit * widths[index]!) / flexTotal)
      }
    }
  }
  const finalTotal = widths.reduce((sum, width) => sum + width, 0)
  if (finalTotal > 0) {
    const scale = available / finalTotal
    widths = widths.map(width => width * scale)
  }
  return widths
}

function drawTable(
  ctx: CanvasRenderingContext2D,
  element: CardTableElement,
  rect: { x: number; y: number; width: number; height: number },
  page: Size,
  theme: CardTheme,
  measure: Measure,
): void {
  const unit = page.width / 1080
  const family = resolveCardFont('auto', theme, 'body')
  const columns = Math.max(1, element.headers.length)
  const align = element.align ?? []
  const padX = 10 * unit
  const padY = 8 * unit
  const baseSize = 22 * unit
  const ink = theme.ink
  const normalize = (cells: CardRun[][]): CardRun[][] =>
    Array.from({ length: columns }, (_, index) => cells[index] ?? [])
  const header = normalize(element.headers)
  const rows = element.rows.map(normalize)
  const runFont = (run: CardRun, size: number, weight: number) =>
    fontString(run.code ? size * 0.92 : size, run.bold ? 700 : weight, Boolean(run.italic), run.code ? CARD_MONO_STACK : family)
  const measureCell = (runs: CardRun[], size: number, weight: number) =>
    runs.reduce((sum, run) => sum + measure(run.text, runFont(run, size, weight)), 0)

  const natural = header.map((cell, index) => {
    let width = measureCell(cell, baseSize, 700)
    for (const row of rows) width = Math.max(width, measureCell(row[index] ?? [], baseSize, 400))
    return width + padX * 2
  })
  const colWidths = tableColumnWidths(natural, rect.width, 64 * unit)

  const layoutAt = (size: number) => {
    const lineHeight = size * 1.5
    const wrapCell = (runs: CardRun[], columnIndex: number, weight: number): CardLine[] => {
      const maxWidth = Math.max(1, colWidths[columnIndex]! - padX * 2)
      return wrapTokens(tokenize(runs.length ? runs : [{ text: '' }]), {
        maxWidth,
        measure,
        fontFor: run => runFont(run, size, weight),
        letterSpacing: 0,
      })
    }
    const headerLines = header.map((cell, index) => wrapCell(cell, index, 700))
    const bodyLines = rows.map(row => row.map((cell, index) => wrapCell(cell, index, 400)))
    const rowHeights = [Math.max(...headerLines.map(lines => lines.length), 1) * lineHeight + padY * 2]
    for (const row of bodyLines) {
      rowHeights.push(Math.max(...row.map(lines => lines.length), 1) * lineHeight + padY * 2)
    }
    return {
      lineHeight, headerLines, bodyLines, rowHeights,
      totalHeight: rowHeights.reduce((sum, height) => sum + height, 0),
    }
  }

  let size = baseSize
  let layout = layoutAt(size)
  let guard = 0
  while (layout.totalHeight > rect.height && size > 9 * unit && guard++ < 24) {
    size *= 0.92
    layout = layoutAt(size)
  }

  ctx.save()
  ctx.beginPath()
  roundRect(ctx, rect.x, rect.y, rect.width, rect.height, 8 * unit)
  ctx.fillStyle = theme.dark ? withAlpha('#ffffff', 0.05) : withAlpha(theme.ink, 0.035)
  ctx.fill()
  ctx.strokeStyle = withAlpha(theme.ink, 0.14)
  ctx.lineWidth = Math.max(1, unit)
  ctx.stroke()
  ctx.clip()

  const headerHeight = layout.rowHeights[0]!
  ctx.fillStyle = withAlpha(theme.accent, theme.dark ? 0.22 : 0.11)
  ctx.fillRect(rect.x, rect.y, rect.width, headerHeight)
  ctx.strokeStyle = withAlpha(theme.accent, 0.65)
  ctx.lineWidth = Math.max(1, 1.2 * unit)
  ctx.beginPath()
  ctx.moveTo(rect.x, rect.y + headerHeight)
  ctx.lineTo(rect.x + rect.width, rect.y + headerHeight)
  ctx.stroke()

  const colX: number[] = []
  let cursorX = rect.x
  for (const width of colWidths) { colX.push(cursorX); cursorX += width }
  ctx.strokeStyle = withAlpha(theme.ink, 0.08)
  ctx.lineWidth = Math.max(1, unit * 0.8)
  for (let index = 1; index < columns; index++) {
    const x = colX[index]!
    ctx.beginPath()
    ctx.moveTo(x, rect.y)
    ctx.lineTo(x, rect.y + Math.min(rect.height, layout.totalHeight))
    ctx.stroke()
  }

  const drawRow = (cells: CardLine[][], rowY: number, weight: number) => {
    cells.forEach((lines, columnIndex) => {
      const cellX = colX[columnIndex]!
      const cellWidth = colWidths[columnIndex]!
      const alignment = align[columnIndex] ?? 'left'
      let baseline = rowY + padY + (layout.lineHeight + size * 0.72) / 2
      for (const line of lines) {
        const startX = alignment === 'center'
          ? cellX + (cellWidth - line.width) / 2
          : alignment === 'right' ? cellX + cellWidth - padX - line.width : cellX + padX
        let cursor = startX
        for (const token of line.tokens) {
          const run = token.run
          const font = runFont(run, size, weight)
          const color = run.code ? (theme.dark ? '#C3E88D' : '#0F766E') : run.link ? theme.accent : ink
          ctx.font = font
          const tokenWidth = measure(token.text, font)
          if (run.code && token.text.trim()) {
            ctx.fillStyle = withAlpha(theme.ink, theme.dark ? 0.12 : 0.07)
            roundRect(ctx, cursor - size * 0.1, baseline - size * 0.82, tokenWidth + size * 0.2, size * 1.06, size * 0.16)
            ctx.fill()
          }
          ctx.fillStyle = color
          ctx.fillText(token.text, cursor, baseline)
          cursor += tokenWidth
        }
        baseline += layout.lineHeight
      }
    })
  }

  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  let rowY = rect.y
  drawRow(layout.headerLines, rowY, 700)
  rowY += headerHeight
  layout.bodyLines.forEach((cells, rowIndex) => {
    const height = layout.rowHeights[rowIndex + 1]!
    if (rowY + height > rect.y + rect.height + 0.5) return
    if (rowIndex > 0) {
      ctx.strokeStyle = withAlpha(theme.ink, 0.08)
      ctx.lineWidth = Math.max(1, unit * 0.8)
      ctx.beginPath()
      ctx.moveTo(rect.x, rowY)
      ctx.lineTo(rect.x + rect.width, rowY)
      ctx.stroke()
    }
    drawRow(cells, rowY, 400)
    rowY += height
  })
  ctx.restore()
}

/** Bullet geometry per theme: the marker is a typographic signature, not a glyph. */
const LIST_MARKER_SHAPES: Readonly<Record<string, 'dot' | 'square' | 'diamond' | 'dash' | 'ring'>> = {
  gallery: 'square',
  swiss: 'square',
  obsidian: 'diamond',
  monolith: 'square',
  bookpage: 'dot',
  tategaki: 'dot',
  notebook: 'ring',
  'aurora-dawn': 'dot',
  'aurora-mist': 'dot',
  'aurora-night': 'dot',
  klein: 'square',
  vermilion: 'diamond',
  calendar: 'square',
  'magazine-cover': 'dash',
  'acid-zine': 'square',
  cinema: 'dash',
}

/** Picks dark or light ink that stays readable on top of `color`. */
function contrastInk(color: string): string {
  const match = /^#?([0-9a-f]{6})$/i.exec(color.trim())
  if (!match) return '#FFFFFF'
  const value = Number.parseInt(match[1]!, 16)
  const r = (value >> 16) & 255
  const g = (value >> 8) & 255
  const b = value & 255
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255
  return luminance > 0.62 ? '#111111' : '#FFFFFF'
}

/** Expands rich runs into tokens, turning inline math into placeholder tokens. */
function inlineTokens(runs: CardRun[]): { tokens: CardToken[]; mathWidths: Map<string, string> } {
  const tokens: CardToken[] = []
  const mathWidths = new Map<string, string>()
  let mathIndex = 0
  const pushMath = (run: CardRun, latex: string) => {
    const placeholder = `\uFFFC${mathIndex++}`
    mathWidths.set(placeholder, latex)
    tokens.push({ text: placeholder, space: false, run: { ...run, text: '', math: latex } })
  }
  for (const run of runs) {
    if (run.math) { pushMath(run, run.math); continue }
    for (const part of splitInlineMath(run.text)) {
      if (part.kind === 'math' && part.latex) pushMath(run, part.latex)
      else if (part.text) tokens.push(...tokenize([{ ...run, text: part.text }]))
    }
  }
  return { tokens, mathWidths }
}

/**
 * Draws a grouped Markdown list: hanging indent, compact item rhythm and
 * theme-specific markers (geometric bullets, accent numbers, task boxes).
 */
function drawList(
  ctx: CanvasRenderingContext2D,
  element: CardListElement,
  rect: { x: number; y: number; width: number; height: number },
  page: Size,
  theme: CardTheme,
  measure: Measure,
  images?: Map<string, CanvasImageSource>,
): void {
  if (!element.items.length) return
  const unit = page.width / 1080
  const family = resolveCardFont(element.fontId, theme, 'body')
  const ink = element.colorAuto ? theme.ink : element.color
  const markerShape = LIST_MARKER_SHAPES[theme.id] ?? 'dot'
  const serifLike = theme.bodyFont === 'serif' || theme.bodyFont === 'wenkai'
  const markerWeight = serifLike ? 500 : 700
  const items = element.items
  const baseFontSize = Math.max(8, element.fontSize * unit)
  const letterSpacingRatio = element.letterSpacing

  const runFont = (run: CardRun, size: number) => fontString(
    size * (run.code ? 0.92 : 1),
    run.bold ? 700 : 400,
    Boolean(run.italic),
    run.code ? CARD_MONO_STACK : family,
  )
  const tokenized = items.map(item => inlineTokens(item.runs))

  const layoutAt = (fontSize: number) => {
    const lineHeight = fontSize * element.lineHeight
    const letterSpacing = fontSize * letterSpacingRatio
    const indentStep = fontSize * 1.5
    const markerGap = fontSize * 0.62
    const gutters = [0, 0, 0, 0]
    items.forEach(item => {
      const depth = Math.max(0, Math.min(3, item.depth))
      let markerWidth = fontSize * 0.5
      if (item.checked !== undefined) markerWidth = fontSize * 1.0
      else if (item.ordered) {
        markerWidth = measure(`${item.start}.`, fontString(fontSize * 0.94, markerWeight, false, family))
      }
      gutters[depth] = Math.max(gutters[depth]!, markerWidth + markerGap)
    })
    for (let depth = 0; depth < 4; depth++) {
      gutters[depth] = Math.max(gutters[depth]!, fontSize * 1.3)
    }
    let top = 0
    const blocks = items.map((item, index) => {
      const depth = Math.max(0, Math.min(3, item.depth))
      const indent = depth * indentStep
      const textX = indent + gutters[depth]!
      const maxWidth = Math.max(fontSize * 2, rect.width - textX)
      const { tokens, mathWidths } = tokenized[index]!
      const wrapped = wrapTokens(tokens, {
        maxWidth,
        measure: (text, font) => {
          const latex = mathWidths.get(text)
          if (latex !== undefined) {
            return inlineMathBox(latex, fontSize, maxWidth * 0.92, ink, images, measure, family).width
          }
          return measure(text, font)
        },
        fontFor: run => runFont(run, fontSize),
        letterSpacing,
      })
      const lines: CardLine[] = wrapped.length ? wrapped : [{ tokens: [], width: 0, indent: 0 }]
      const height = lines.length * lineHeight
      const next = items[index + 1]
      const nested = next !== undefined && next.depth > item.depth
      const gap = index === items.length - 1 ? 0 : nested ? fontSize * 0.18 : fontSize * 0.46
      const block = { item, lines, mathWidths, depth, indent, textX, top, height, gap }
      top += height + gap
      return block
    })
    return { fontSize, lineHeight, letterSpacing, gutters, blocks, totalHeight: top }
  }

  let layout = layoutAt(baseFontSize)
  let guard = 0
  while (layout.totalHeight > rect.height && layout.fontSize > 8 && guard++ < 24) {
    layout = layoutAt(layout.fontSize * 0.94)
  }

  ctx.save()
  ctx.beginPath()
  ctx.rect(rect.x, rect.y, rect.width, rect.height)
  ctx.clip()
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'

  const { fontSize, lineHeight, letterSpacing, gutters, blocks } = layout
  const markerFont = fontString(fontSize * 0.94, markerWeight, false, family)
  const checkInk = contrastInk(theme.accent)

  for (const block of blocks) {
    const { item, lines, mathWidths, depth, indent, textX, top } = block
    const gutter = gutters[depth]!
    const markerGap = fontSize * 0.62
    const markerSlot = gutter - markerGap
    const markerRight = rect.x + indent + markerSlot
    const markerCenterX = rect.x + indent + markerSlot / 2
    const firstBaseline = rect.y + top + (lineHeight + fontSize * 0.72) / 2
    const markerCenterY = firstBaseline - fontSize * 0.31

    ctx.save()
    if (item.checked !== undefined) {
      const boxSize = fontSize * 0.86
      const bx = markerCenterX - boxSize / 2
      const by = markerCenterY - boxSize / 2
      const radius = boxSize * 0.22
      if (item.checked) {
        ctx.fillStyle = theme.accent
        roundRect(ctx, bx, by, boxSize, boxSize, radius)
        ctx.fill()
        ctx.strokeStyle = checkInk
        ctx.lineWidth = Math.max(1.2, fontSize * 0.09)
        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'
        ctx.beginPath()
        ctx.moveTo(bx + boxSize * 0.22, by + boxSize * 0.52)
        ctx.lineTo(bx + boxSize * 0.43, by + boxSize * 0.72)
        ctx.lineTo(bx + boxSize * 0.79, by + boxSize * 0.28)
        ctx.stroke()
      } else {
        ctx.strokeStyle = withAlpha(theme.ink, 0.5)
        ctx.lineWidth = Math.max(1, fontSize * 0.075)
        roundRect(ctx, bx, by, boxSize, boxSize, radius)
        ctx.stroke()
      }
    } else if (item.ordered) {
      ctx.font = markerFont
      ctx.fillStyle = theme.accent
      ctx.textAlign = 'right'
      ctx.fillText(`${item.start}.`, markerRight, firstBaseline)
      ctx.textAlign = 'left'
    } else {
      ctx.fillStyle = theme.accent
      ctx.strokeStyle = theme.accent
      if (markerShape === 'dot') {
        ctx.beginPath()
        ctx.arc(markerCenterX, markerCenterY, fontSize * 0.115, 0, Math.PI * 2)
        ctx.fill()
      } else if (markerShape === 'ring') {
        ctx.lineWidth = Math.max(1, fontSize * 0.085)
        ctx.beginPath()
        ctx.arc(markerCenterX, markerCenterY, fontSize * 0.145, 0, Math.PI * 2)
        ctx.stroke()
      } else if (markerShape === 'square') {
        const side = fontSize * 0.26
        ctx.fillRect(markerCenterX - side / 2, markerCenterY - side / 2, side, side)
      } else if (markerShape === 'diamond') {
        const radius = fontSize * 0.185
        ctx.beginPath()
        ctx.moveTo(markerCenterX, markerCenterY - radius)
        ctx.lineTo(markerCenterX + radius, markerCenterY)
        ctx.lineTo(markerCenterX, markerCenterY + radius)
        ctx.lineTo(markerCenterX - radius, markerCenterY)
        ctx.closePath()
        ctx.fill()
      } else {
        const width = fontSize * 0.52
        const thickness = Math.max(1.6, fontSize * 0.095)
        roundRect(ctx, markerCenterX - width / 2, markerCenterY - thickness / 2, width, thickness, thickness / 2)
        ctx.fill()
      }
    }
    ctx.restore()

    let baseline = firstBaseline
    const lineStartX = rect.x + textX
    for (const line of lines) {
      let cursor = lineStartX
      for (const token of line.tokens) {
        const latex = mathWidths.get(token.text)
        if (latex !== undefined) {
          const maxWidth = Math.max(fontSize, rect.width - textX) * 0.92
          const box = inlineMathBox(latex, fontSize, maxWidth, ink, images, measure, family)
          const topY = baseline - fontSize * 0.3 - box.height / 2
          if (box.image) {
            ctx.drawImage(box.image, cursor, topY, box.width, box.height)
          } else {
            const text = latex.replace(/\s+/g, ' ').trim()
            ctx.save()
            ctx.font = fontString(fontSize * 0.92, 400, true, family)
            ctx.fillStyle = ink
            ctx.fillText(text, cursor + fontSize * 0.12, baseline)
            ctx.restore()
          }
          cursor += box.width + letterSpacing * [...token.text].length
          continue
        }
        const run = token.run
        const font = runFont(run, fontSize)
        ctx.font = font
        const tokenWidth = measure(token.text, font)
        if (run.code && token.text.trim()) {
          ctx.fillStyle = withAlpha(theme.ink, theme.dark ? 0.12 : 0.07)
          roundRect(ctx, cursor - fontSize * 0.1, baseline - fontSize * 0.82, tokenWidth + fontSize * 0.2, fontSize * 1.06, fontSize * 0.16)
          ctx.fill()
        } else if (run.highlight && token.text.trim()) {
          ctx.fillStyle = withAlpha(theme.accent, theme.dark ? 0.28 : 0.2)
          ctx.fillRect(cursor - fontSize * 0.04, baseline - fontSize * 0.78, tokenWidth + fontSize * 0.08, fontSize * 0.98)
        }
        const color = run.code ? (theme.dark ? '#C3E88D' : '#0F766E') : run.link ? theme.accent : ink
        ctx.fillStyle = color
        ctx.fillText(token.text, cursor, baseline)
        if (run.strike) {
          ctx.strokeStyle = color
          ctx.lineWidth = Math.max(1, fontSize * 0.06)
          ctx.beginPath()
          ctx.moveTo(cursor, baseline - fontSize * 0.3)
          ctx.lineTo(cursor + tokenWidth, baseline - fontSize * 0.3)
          ctx.stroke()
        }
        cursor += tokenWidth + letterSpacing * [...token.text].length
      }
      baseline += lineHeight
    }
  }
  ctx.restore()
}

function drawRect(
  ctx: CanvasRenderingContext2D,
  element: CardRectElement,
  rect: { x: number; y: number; width: number; height: number },
): void {  ctx.beginPath()
  roundRect(ctx, rect.x, rect.y, rect.width, rect.height, element.radius * (rect.width / 1080))
  ctx.fillStyle = element.fill
  ctx.fill()
  if (element.strokeWidth > 0 && element.stroke !== 'transparent') {
    ctx.strokeStyle = element.stroke
    ctx.lineWidth = element.strokeWidth
    ctx.stroke()
  }
}

function drawSelection(
  ctx: CanvasRenderingContext2D,
  rect: { x: number; y: number; width: number; height: number },
): void {
  ctx.save()
  ctx.strokeStyle = '#5b8def'
  ctx.lineWidth = 1.5
  ctx.setLineDash([5, 3])
  ctx.strokeRect(rect.x, rect.y, rect.width, rect.height)
  ctx.setLineDash([])
  ctx.fillStyle = '#fff'
  ctx.strokeStyle = '#5b8def'
  for (const [x, y] of [
    [rect.x, rect.y], [rect.x + rect.width, rect.y],
    [rect.x, rect.y + rect.height], [rect.x + rect.width, rect.y + rect.height],
    [rect.x + rect.width, rect.y + rect.height / 2], [rect.x, rect.y + rect.height / 2],
    [rect.x + rect.width / 2, rect.y], [rect.x + rect.width / 2, rect.y + rect.height],
  ] as const) {
    ctx.beginPath()
    ctx.arc(x, y, 4, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
  }
  ctx.restore()
}

/** Theme-specific title architecture, behind the editable text elements. */
function drawTitleArchitecture(
  ctx: CanvasRenderingContext2D,
  theme: CardTheme,
  page: Size,
  geometry: CardGeometry,
  bodySize: number,
): void {
  const sig = theme.layout.signature
  if (sig === 'galleryCard') return
  const x = geometry.content.x
  const w = geometry.content.width
  const y = geometry.content.y
  const titleBand = Math.max(80, bodySize * 3.2)
  ctx.save()
  if (sig === 'museum') {
    ctx.fillStyle = theme.accent
    ctx.fillRect(x, y - bodySize * 1.2, Math.max(34, bodySize * 1.4), Math.max(6, bodySize * 0.18))
    ctx.strokeStyle = theme.border
    ctx.lineWidth = 1
    ctx.beginPath(); ctx.moveTo(x, y + titleBand); ctx.lineTo(x + w, y + titleBand); ctx.stroke()
  } else if (sig === 'crosshair' || sig === 'swissGrid') {
    ctx.fillStyle = theme.accent
    ctx.fillRect(x, y - bodySize * 1.1, Math.max(34, bodySize * 1.1), Math.max(6, bodySize * 0.22))
    ctx.strokeStyle = theme.border
    ctx.lineWidth = 1.5
    ctx.beginPath(); ctx.moveTo(x, y + titleBand); ctx.lineTo(x + w, y + titleBand); ctx.stroke()
  } else if (sig === 'spotlight') {
    const g = ctx.createRadialGradient(x + w * 0.5, y, 4, x + w * 0.5, y, w * 0.7)
    g.addColorStop(0, withAlpha(theme.accent, 0.28)); g.addColorStop(1, withAlpha(theme.accent, 0))
    ctx.fillStyle = g
    ctx.fillRect(x - bodySize, y - bodySize * 2, w + bodySize * 2, titleBand * 1.5)
    ctx.strokeStyle = withAlpha(theme.accent, 0.6)
    ctx.lineWidth = 2
    ctx.beginPath(); ctx.moveTo(x, y + titleBand); ctx.lineTo(x + w * 0.42, y + titleBand); ctx.stroke()
  } else if (sig === 'neon') {
    ctx.fillStyle = theme.accent
    ctx.fillRect(0, 0, page.width, Math.max(8, bodySize * 0.28))
    ctx.fillStyle = withAlpha('#000000', 0.42)
    ctx.fillRect(x, y - bodySize * 1.4, w, titleBand)
    ctx.strokeStyle = theme.accent
    ctx.lineWidth = 2
    ctx.beginPath(); ctx.moveTo(x, y + titleBand); ctx.lineTo(x + w, y + titleBand); ctx.stroke()
  } else if (sig === 'spine' || sig === 'seal' || sig === 'rules') {
    ctx.strokeStyle = theme.accent
    ctx.lineWidth = Math.max(2, bodySize * 0.08)
    ctx.beginPath(); ctx.moveTo(x, y + titleBand); ctx.lineTo(x + w, y + titleBand); ctx.stroke()
    ctx.fillStyle = theme.accent
    ctx.fillRect(x, y - bodySize * 1.1, Math.max(24, bodySize * 0.7), Math.max(5, bodySize * 0.16))
  } else if (sig === 'dots') {
    ctx.fillStyle = withAlpha(theme.accent, 0.2)
    for (let px = x; px < x + w; px += bodySize * 1.2) {
      ctx.beginPath(); ctx.arc(px, y - bodySize * 0.25, Math.max(1, bodySize * 0.06), 0, Math.PI * 2); ctx.fill()
    }
    ctx.strokeStyle = theme.accent; ctx.lineWidth = 2
    ctx.beginPath(); ctx.moveTo(x, y + titleBand); ctx.lineTo(x + w * 0.32, y + titleBand); ctx.stroke()
  } else if (sig === 'glass') {
    ctx.fillStyle = 'rgba(255,255,255,0.24)'
    ctx.fillRect(x, y - bodySize * 1.4, w, titleBand)
    ctx.strokeStyle = 'rgba(255,255,255,0.68)'; ctx.lineWidth = 1.5
    ctx.beginPath(); ctx.moveTo(x + bodySize, y + titleBand); ctx.lineTo(x + w - bodySize, y + titleBand); ctx.stroke()
  } else if (sig === 'solid') {
    ctx.fillStyle = theme.accent
    ctx.fillRect(0, 0, page.width, Math.max(10, bodySize * 0.34))
    ctx.fillRect(x, y - bodySize * 1.1, w * 0.16, titleBand)
  } else if (sig === 'gold') {
    ctx.strokeStyle = withAlpha(theme.accent, 0.75); ctx.lineWidth = 1.5
    ctx.beginPath(); ctx.moveTo(x, y + titleBand); ctx.lineTo(x + w, y + titleBand); ctx.stroke()
    ctx.fillStyle = theme.accent
    ctx.fillRect(x, y - bodySize * 1.1, Math.max(28, bodySize * 0.9), Math.max(5, bodySize * 0.16))
  } else if (sig === 'date') {
    ctx.fillStyle = withAlpha(theme.accent, 0.12)
    ctx.font = fontString(bodySize * 5, 700, false, 'serif')
    ctx.textAlign = 'right'; ctx.fillText('01', x + w, y + bodySize * 2.1); ctx.textAlign = 'start'
    ctx.strokeStyle = theme.accent; ctx.lineWidth = 2
    ctx.beginPath(); ctx.moveTo(x, y + titleBand); ctx.lineTo(x + w, y + titleBand); ctx.stroke()
  } else if (sig === 'masthead') {
    ctx.fillStyle = withAlpha(theme.accent, 0.12)
    ctx.fillRect(x, y - bodySize * 1.1, w, titleBand)
    ctx.fillStyle = theme.accent
    ctx.fillRect(x, y - bodySize * 1.1, w * 0.3, Math.max(12, bodySize * 0.5))
    ctx.fillRect(x + w * 0.33, y - bodySize * 1.1, w * 0.08, Math.max(12, bodySize * 0.5))
    ctx.strokeStyle = theme.accent; ctx.lineWidth = 1.5
    ctx.beginPath(); ctx.moveTo(x, y + titleBand); ctx.lineTo(x + w, y + titleBand); ctx.stroke()
  } else if (sig === 'hardshadow') {
    // Acid-zine: dark title plate with neon outline; never put neon ink
    // directly underneath white title glyphs.
    ctx.fillStyle = theme.surface
    ctx.fillRect(x, y - bodySize * 1.1, w, titleBand)
    ctx.strokeStyle = theme.accent; ctx.lineWidth = Math.max(2, bodySize * 0.1)
    ctx.strokeRect(x + bodySize * 0.35, y - bodySize * 0.75, w, titleBand)
    ctx.fillStyle = theme.accent
    ctx.fillRect(x, y - bodySize * 1.1, Math.max(24, bodySize * 0.9), Math.max(5, bodySize * 0.18))
  } else if (sig === 'film') {
    ctx.fillStyle = theme.accent
    ctx.fillRect(x, y - bodySize * 1.1, w * 0.2, Math.max(8, bodySize * 0.24))
    ctx.strokeStyle = withAlpha(theme.accent, 0.55); ctx.lineWidth = 1
    ctx.beginPath(); ctx.moveTo(x, y + titleBand); ctx.lineTo(x + w, y + titleBand); ctx.stroke()
  }
  ctx.restore()
}

function drawPosterTitleTreatment(
  ctx: CanvasRenderingContext2D,
  theme: CardTheme,
  geometry: CardGeometry,
  bodySize: number,
  page: Size,
): void {
  const sig = theme.layout.signature
  const x = geometry.content.x
  const y = geometry.content.y
  const w = geometry.content.width
  const h = Math.max(72, bodySize * 4.8)
  ctx.save()
  // Each treatment is a composition, not the same rule with another colour.
  if (sig === 'date') {
    ctx.fillStyle = withAlpha(theme.accent, 0.13)
    ctx.font = fontString(bodySize * 5, 700, false, 'serif')
    ctx.textAlign = 'right'
    ctx.fillText('01', x + w, y + bodySize * 2)
    ctx.textAlign = 'start'
  } else if (sig === 'galleryCard') {
    ctx.fillStyle = theme.accent
    ctx.fillRect(x, y - bodySize * 1.1, bodySize * 0.34, bodySize * 0.34)
  } else if (sig === 'swissGrid') {
    ctx.fillStyle = theme.accent
    ctx.fillRect(x, y - bodySize * 1.3, bodySize * 1.6, bodySize * 0.18)
    ctx.strokeStyle = theme.border; ctx.lineWidth = 1
    ctx.beginPath(); ctx.moveTo(x, y + h); ctx.lineTo(x + w, y + h); ctx.stroke()
  } else if (sig === 'spotlight') {
    const g=ctx.createRadialGradient(x+w*.42,y,2,x+w*.42,y,w*.55); g.addColorStop(0,withAlpha(theme.accent,.3));g.addColorStop(1,withAlpha(theme.accent,0));ctx.fillStyle=g;ctx.fillRect(x,y-bodySize*1.5,w,h)
  } else if (sig === 'neon') {
    ctx.fillStyle=withAlpha('#000000',.55);ctx.fillRect(x,y-bodySize*1.4,w,h)
    ctx.fillStyle=theme.accent;ctx.fillRect(0,0,page.width,Math.max(8,bodySize*.22))
  } else if (sig === 'spine') {
    ctx.fillStyle=withAlpha(theme.accent,.16);ctx.fillRect(x,y-bodySize*1.25,w,h)
    ctx.fillStyle=theme.accent;ctx.fillRect(x,y-bodySize*1.25,bodySize*.28,h)
  } else if (sig === 'rules') {
    ctx.strokeStyle=withAlpha(theme.accent,.5);ctx.lineWidth=1
    for(let i=0;i<3;i++){ctx.beginPath();ctx.moveTo(x+i*bodySize*1.2,y-bodySize);ctx.lineTo(x+i*bodySize*1.2,y+h);ctx.stroke()}
  } else if (sig === 'dots') {
    ctx.fillStyle=withAlpha(theme.accent,.35);for(let px=x;px<x+w;px+=bodySize*1.15){ctx.beginPath();ctx.arc(px,y-bodySize*.5,Math.max(1,bodySize*.05),0,Math.PI*2);ctx.fill()}
  } else if (sig === 'glass') {
    ctx.fillStyle='rgba(255,255,255,.2)';ctx.fillRect(x,y-bodySize*1.25,w,h);ctx.strokeStyle='rgba(255,255,255,.7)';ctx.lineWidth=1;ctx.strokeRect(x,y-bodySize*1.25,w,h)
  } else if (sig === 'solid') {
    ctx.fillStyle=theme.accent;ctx.beginPath();ctx.moveTo(x,y-bodySize*1.3);ctx.lineTo(x+w*.22,y-bodySize*1.3);ctx.lineTo(x,y+h);ctx.closePath();ctx.fill()
  } else if (sig === 'gold') {
    ctx.strokeStyle=withAlpha(theme.accent,.8);ctx.lineWidth=2;ctx.strokeRect(x,y-bodySize*1.25,w,h);ctx.fillStyle=theme.accent;ctx.fillRect(x+bodySize,y-bodySize*.8,bodySize*.5,bodySize*.5)
  } else if (sig === 'masthead') {
    ctx.fillStyle=theme.accent;ctx.fillRect(x,y-bodySize*1.2,w*.42,bodySize*.48);ctx.fillStyle=withAlpha(theme.accent,.12);ctx.fillRect(x,y-bodySize*.62,w,h*.72)
  } else if (sig === 'hardshadow') {
    ctx.fillStyle=theme.accent;ctx.fillRect(x+bodySize*.35,y-bodySize*.8,w,h);ctx.fillStyle=theme.surface;ctx.fillRect(x,y-bodySize*1.1,w,h);ctx.strokeStyle=theme.accent;ctx.lineWidth=2;ctx.strokeRect(x,y-bodySize*1.1,w,h)
  } else if (sig === 'film') {
    ctx.fillStyle=theme.accent;ctx.fillRect(x,y-bodySize*1.15,w*.25,bodySize*.2);ctx.strokeStyle=withAlpha(theme.accent,.6);ctx.lineWidth=1;ctx.strokeRect(x,y-bodySize*1.15,w,h)
  }
  ctx.restore()
}

/** Paints one free-form slide. */
export function renderSlide(
  ctx: CanvasRenderingContext2D,
  slide: CardSlide,
  settings: CardSettings,
  options: SlideRenderOptions = {},
): void {
  const ratio = cardRatio(settings.ratio)
  const page: Size = { width: ratio.width, height: ratio.height ?? 1440 }
  const theme = cardTheme(settings.themeId)
  const bodySize = baseBodySize(page.width) * settings.fontScale
  const footerHeight = settings.showFooter && !isTextOnlyTheme(theme) ? bodySize * 2.1 : 0
  const geometry = cardGeometry(theme, settings, page.width, page.height, footerHeight)

  ctx.save()
  paintCardBackground(ctx, resolveCardBackground(settings, theme), theme, page.width, page.height)
  const index = options.index ?? 0
  const total = options.total ?? 1
  drawThemeChrome(ctx, { width: page.width, height: page.height, blocks: [] }, theme, geometry, bodySize, {
    index, total, enabled: settings.showPageNumber,
  })

  const measure: Measure = (text, font) => {
    ctx.font = font
    return ctx.measureText(text).width
  }
  for (const element of slide.elements) {
    ctx.save()
    ctx.globalAlpha = element.opacity
    const rect = elementRect(element, page)
    if (element.kind === 'text') drawText(ctx, element, rect, page, theme, measure, options.images)
    else if (element.kind === 'image') drawImage(ctx, element, rect, options.images)
    else if (element.kind === 'code') drawCode(ctx, element, rect, page, theme)
    else if (element.kind === 'formula') drawFormula(ctx, element, rect, theme, options.images)
    else if (element.kind === 'diagram') drawDiagram(ctx, element, rect, page, theme, options.images)
    else if (element.kind === 'table') drawTable(ctx, element, rect, page, theme, measure)
    else if (element.kind === 'list') drawList(ctx, element, rect, page, theme, measure, options.images)
    else drawRect(ctx, element, rect)
    ctx.restore()
    if (options.selectedId === element.id) drawSelection(ctx, rect)
  }
  drawThemePageNumber(ctx, theme, geometry, bodySize, page, {
    index, total, enabled: settings.showPageNumber,
  })
  if (settings.showFooter) {
    drawFooter(ctx, settings, theme, geometry, bodySize, {
      index, total, title: '', images: options.images ?? new Map(),
    })
  }
  ctx.restore()
}

/**
 * Turns Markdown into a starting slide: title, body and each section heading
 * become separate text elements the user can then move and restyle freely.
 */
/** Text extracted from a block, including list markers and code lines. */
function blockText(block: ReturnType<typeof parseCardMarkdown>['blocks'][number]): string {
  if (block.kind === 'code') return block.lines.join('\n')
  if (block.kind === 'table') {
    const cells = (runs: Array<{ text: string }>) => runs.map(run => run.text).join('')
    const rows = [block.headers, ...block.rows]
    return rows.map(row => row.map(cells).join('  ·  ')).join('\n')
  }
  if ('runs' in block) {
    const text = block.runs.map(run => run.text).join('')
    if (block.kind === 'list') {
      const marker = block.checked === undefined
        ? (block.ordered ? `${block.start}. ` : '• ')
        : (block.checked ? '✓ ' : '□ ')
      return marker + text
    }
    if (block.kind === 'quote') return `“ ${text} ”`
    if (block.kind === 'callout') return `${block.title}：${text}`
    return text
  }
  return ''
}

function makeTextElement(
  text: string, y: number, height: number, size: number, theme: CardTheme, settings: CardSettings,
  options: Partial<CardTextElement> = {},
): CardTextElement {
  return {
    id: newId('text'), kind: 'text',
    x: 10, y, width: 80, height, rotation: 0, opacity: 1, locked: false,
    text, fontId: 'auto', fontSize: size, lineHeight: settings.lineHeight,
    letterSpacing: settings.letterSpacing, color: theme.ink, colorAuto: true, align: settings.align,
    bold: false, italic: false, background: 'transparent', vertical: false,
    ...options,
  }
}

// Title scale and line measure are layout inputs, not painted decorations.
const POSTER_COMPOSITIONS: Record<string, { scale: number; width: number; gap: number; align?: CardSettings['align'] }> = {
  gallery: { scale: 1.56, width: 0.92, gap: 3.1 },
  swiss: { scale: 1.76, width: 0.89, gap: 2.2, align: 'left' },
  obsidian: { scale: 1.66, width: 0.9, gap: 3.4, align: 'center' },
  monolith: { scale: 2.05, width: 1, gap: 3.2, align: 'left' },
  bookpage: { scale: 1.48, width: 0.87, gap: 2.8, align: 'center' },
  tategaki: { scale: 1.53, width: 1, gap: 1.7 },
  notebook: { scale: 1.52, width: 0.85, gap: 1.8, align: 'left' },
  'aurora-dawn': { scale: 1.63, width: 0.96, gap: 3.1 },
  'aurora-mist': { scale: 1.45, width: 0.86, gap: 3.2, align: 'center' },
  'aurora-night': { scale: 1.78, width: 0.98, gap: 2.3 },
  klein: { scale: 1.94, width: 0.95, gap: 2.6, align: 'left' },
  vermilion: { scale: 1.65, width: 0.9, gap: 3.6, align: 'center' },
  calendar: { scale: 1.45, width: 0.8, gap: 3.2 },
  'magazine-cover': { scale: 1.92, width: 1, gap: 2.7, align: 'left' },
  'acid-zine': { scale: 1.81, width: 0.88, gap: 1.9 },
  cinema: { scale: 1.56, width: 0.92, gap: 3.6, align: 'center' },
}

/** Rough line count used by the importer; CJK counts as one em, ASCII ~0.55em. */
export function estimateLines(text: string, fontSize: number, widthPx: number): number {
  const maxUnits = Math.max(1, widthPx / Math.max(1, fontSize))
  let lines = 0
  for (const line of text.split('\n')) {
    let units = 0
    for (const char of line) {
      units += /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(char) ? 1 : 0.55
    }
    lines += Math.max(1, Math.ceil(units / maxUnits))
  }
  return Math.max(1, lines)
}

export interface SlideImportOptions {
  /**
   * Natural pixel sizes for media, keyed by image `src` or
   * `diagramSourceKey(mermaidSource)`. When provided, images and diagrams are
   * laid out at their real aspect ratio so following blocks are never covered
   * by a late resize.
   */
  mediaSizes?: Map<string, { width: number; height: number }>
}

/**
 * Converts Markdown into a deck of editable slides. Content flows from the
 * top margin to the bottom one; when the next block would overflow, a new
 * slide is started. `===` always starts a new slide.
 */
export function slidesFromMarkdown(
  markdown: string,
  settings: CardSettings,
  options: SlideImportOptions = {},
): CardSlide[] {
  const { blocks, title } = parseCardMarkdown(markdown)
  const ratio = cardRatio(settings.ratio)
  const pageWidth = ratio.width
  const pageHeight = ratio.height ?? 1440
  // Store sizes in 1080-normalised units; the renderer scales to the canvas.
  const bodySize = baseBodySize(1080) * settings.fontScale
  const theme = cardTheme(settings.themeId)
  const footerHeight = settings.showFooter && !isTextOnlyTheme(theme) ? bodySize * 2.1 : 0
  const geometry = cardGeometry(theme, settings, pageWidth, pageHeight, footerHeight)
  const xPercent = (geometry.content.x / pageWidth) * 100
  const widthPercent = (geometry.content.width / pageWidth) * 100
  const topPercent = (geometry.content.y / pageHeight) * 100
  const bottomPercent = ((geometry.content.y + geometry.content.height) / pageHeight) * 100
  const contentWidthPx = (widthPercent / 100) * 1080
  const composition = POSTER_COMPOSITIONS[theme.id] ?? { scale: 1.7, width: 1, gap: 2, align: settings.align }
  const titleAlign = composition.align ?? settings.align
  const titleWidth = widthPercent * composition.width
  const titleX = xPercent + (titleAlign === 'center' ? (widthPercent - titleWidth) / 2 : 0)

  const slides: CardSlide[] = []
  let elements: CardElement[] = []
  let y = topPercent
  let pageIndex = 0

  const newPage = () => {
    if (elements.length) {
      slides.push({ id: newId('slide'), name: pageIndex === 0 ? (title.slice(0, 12) || '第 1 页') : `第 ${pageIndex + 1} 页`, elements })
      pageIndex += 1
    }
    elements = []
    y = topPercent
  }

  // Only add a separate title element when it comes from front matter. If the
  // title is simply the first `# heading`, that block is imported below and
  // adding it here would duplicate the text.
  const firstHeading = blocks.find(block => block.kind === 'heading')
  const firstHeadingText = firstHeading && 'runs' in firstHeading
    ? firstHeading.runs.map((run: { text: string }) => run.text).join('').trim()
    : ''
  if (title && title !== firstHeadingText) {
    const titleSize = Math.round(bodySize * composition.scale)
    const titleLines = estimateLines(title, titleSize, (titleWidth / 100) * 1080)
    const titleHeight = titleLines * (titleSize * 1.25 * (pageWidth / 1080) / pageHeight) * 100 + 1
    elements.push(makeTextElement(title, y, titleHeight, titleSize, theme, settings, {
      x: titleX, width: titleWidth, bold: true, lineHeight: 1.25,
      posterRole: 'title', align: titleAlign,
    }))
    y += titleHeight + composition.gap
  }

  for (let blockIndex = 0; blockIndex < blocks.length; blockIndex++) {
    const block = blocks[blockIndex]!
    if (block.kind === 'pagebreak') { newPage(); continue }

    // Display math (`$$...$$`) becomes its own centred formula element.
    if (block.kind === 'math') {
      const scale = pageWidth / 1080
      const formulaHeight = Math.max(8, Math.min(24, (bodySize * 3.4 * scale / pageHeight) * 100))
      const height = Math.min(formulaHeight, bottomPercent - topPercent)
      if (y + height > bottomPercent && elements.length) newPage()
      elements.push(createFormulaElement(block.latex, {
        x: xPercent, y, width: widthPercent, height, display: true,
      }))
      y += height + 3
      continue
    }

    // Fenced code: Mermaid turns into a rendered diagram, everything else into
    // a syntax-highlighted code panel. Long blocks split across slides.
    if (block.kind === 'code') {
      const scale = pageWidth / 1080
      const codeSize = Math.round(bodySize * 0.62)
      const lang = block.lang || ''
      const lineHeightPx = codeSize * 1.55 * scale
      const chromePx = (codeSize * 1.55 + (lang ? codeSize * 1.2 : 0)) * scale
      const contentHeight = geometry.content.height
      const rawLines = block.lines.length ? block.lines : ['']
      if (lang.toLowerCase() === 'mermaid') {
        const source = block.lines.join('\n')
        const known = options.mediaSizes?.get(diagramSourceKey(source))
        let diagramWidth = widthPercent
        let diagramHeight = Math.min(38, Math.max(14, (geometry.content.width * 0.55 / pageHeight) * 100))
        if (known && known.width > 0 && known.height > 0) {
          const aspect = known.width / known.height
          const maxHeightPercent = Math.min(38, bottomPercent - topPercent)
          const maxHeightPx = (maxHeightPercent / 100) * pageHeight
          let widthPx = (widthPercent / 100) * pageWidth
          let heightPx = widthPx / aspect
          if (heightPx > maxHeightPx) {
            heightPx = maxHeightPx
            widthPx = heightPx * aspect
          }
          diagramWidth = (widthPx / pageWidth) * 100
          diagramHeight = (heightPx / pageHeight) * 100
        }
        if (y + diagramHeight > bottomPercent && elements.length) newPage()
        elements.push(createDiagramElement(source, {
          x: xPercent + (widthPercent - diagramWidth) / 2,
          y, width: diagramWidth,
          height: Math.min(diagramHeight, bottomPercent - topPercent),
        }))
        y += diagramHeight + 3
        continue
      }
      const maxLines = Math.max(1, Math.floor((contentHeight - chromePx) / lineHeightPx))
      const chunks: string[][] = []
      for (let line = 0; line < rawLines.length; line += maxLines) {
        chunks.push(rawLines.slice(line, line + maxLines))
      }
      chunks.forEach((chunk, chunkIndex) => {
        const heightPx = chromePx + chunk.length * lineHeightPx
        const height = Math.max(1, Math.min(bottomPercent - topPercent, (heightPx / pageHeight) * 100))
        if (y + height > bottomPercent && elements.length) newPage()
        elements.push(createCodeElement(chunk.join('\n'), {
          x: xPercent, y, width: widthPercent, height, lang,
        }))
        y += height + 3
        if (chunkIndex < chunks.length - 1) newPage()
      })
      continue
    }

    // Keep real Markdown images as editable image elements instead of silently
    // dropping them. When the natural size is known the box is laid out at the
    // real aspect ratio (capped so a tall photo never swallows the whole page).
    if (block.kind === 'image') {
      const known = options.mediaSizes?.get(block.src)
      let imageWidth = widthPercent
      let imageHeight = Math.min(28, Math.max(16, (widthPercent / 100) * 1080 * 0.42 / pageHeight * 100))
      if (known && known.width > 0 && known.height > 0) {
        const aspect = known.width / known.height
        const maxHeightPercent = Math.min(40, bottomPercent - topPercent)
        const maxHeightPx = (maxHeightPercent / 100) * pageHeight
        let widthPx = (widthPercent / 100) * pageWidth
        let heightPx = widthPx / aspect
        if (heightPx > maxHeightPx) {
          heightPx = maxHeightPx
          widthPx = heightPx * aspect
        }
        imageWidth = (widthPx / pageWidth) * 100
        imageHeight = (heightPx / pageHeight) * 100
      }
      if (y + imageHeight > bottomPercent && elements.length) newPage()
      elements.push(createImageElement(block.src, {
        x: xPercent + (widthPercent - imageWidth) / 2,
        y, width: imageWidth,
        height: Math.min(imageHeight, bottomPercent - topPercent),
        alt: block.alt || '插图', fit: 'contain', radius: 2,
      }))
      y += imageHeight + 3
      continue
    }

    // Markdown tables keep their grid: columns, header row and per-column
    // alignment are painted by `drawTable` instead of being flattened to text.
    if (block.kind === 'table') {
      const scale = pageWidth / 1080
      const tableSize = 22 * scale
      const padX = 10 * scale
      const padY = 8 * scale
      const lineHeight = tableSize * 1.5
      const columns = Math.max(1, block.headers.length)
      const tableWidthPx = (widthPercent / 100) * pageWidth
      const colWidth = tableWidthPx / columns
      const textOf = (runs: Array<{ text: string }>) => runs.map(run => run.text).join('')
      const rowHeight = (cells: Array<Array<{ text: string }>>) => {
        let maxLines = 1
        for (const cell of cells) {
          const lines = estimateLines(textOf(cell), tableSize, Math.max(1, colWidth - padX * 2))
          if (lines > maxLines) maxLines = lines
        }
        return maxLines * lineHeight + padY * 2
      }
      const headerHeight = rowHeight(block.headers)
      const rowsWithHeight = block.rows.map(row => ({ row, height: rowHeight(row) }))
      const maxHeightPx = geometry.content.height * 0.96
      const chunks: Array<{ rows: CardRun[][][]; height: number }> = []
      let currentRows: CardRun[][][] = []
      let currentHeight = headerHeight
      for (const item of rowsWithHeight) {
        if (currentRows.length && currentHeight + item.height > maxHeightPx) {
          chunks.push({ rows: currentRows, height: currentHeight })
          currentRows = []
          currentHeight = headerHeight
        }
        currentRows.push(item.row)
        currentHeight += item.height
      }
      chunks.push({ rows: currentRows, height: Math.min(currentHeight, maxHeightPx) })
      chunks.forEach((chunk, chunkIndex) => {
        const height = Math.max(1, (chunk.height / pageHeight) * 100 + 1)
        if (y + height > bottomPercent && elements.length) newPage()
        elements.push(createTableElement(block.headers, chunk.rows, {
          x: xPercent, y, width: widthPercent,
          height: Math.min(height, bottomPercent - topPercent),
          align: block.align,
        }))
        y += height + 3
        if (chunkIndex < chunks.length - 1) newPage()
      })
      continue
    }

    // Consecutive list items are grouped into one list element so they share a
    // hanging indent, compact rhythm and theme-specific markers. Long lists
    // split between items, never mid-item.
    if (block.kind === 'list' && theme.id !== 'tategaki') {
      const scale = pageWidth / 1080
      const listSize = bodySize
      const listLineHeight = Math.max(1.35, Math.min(1.6, settings.lineHeight * 0.88))
      const lineHeightPx = listSize * listLineHeight * scale
      const itemGapPx = listSize * 0.46 * scale
      const nestedGapPx = listSize * 0.18 * scale
      const indentStepPx = listSize * 1.5 * scale
      const items: CardListItem[] = []
      let end = blockIndex
      while (end < blocks.length && blocks[end]!.kind === 'list') {
        const listBlock = blocks[end] as Extract<typeof block, { kind: 'list' }>
        items.push({
          runs: listBlock.runs,
          ordered: listBlock.ordered,
          start: listBlock.start,
          depth: listBlock.depth,
          ...(listBlock.checked !== undefined ? { checked: listBlock.checked } : {}),
        })
        end += 1
      }
      blockIndex = end - 1
      const measured = items.map((item, index) => {
        const depth = Math.max(0, Math.min(3, item.depth))
        const gutter = item.checked !== undefined ? listSize * 1.48 : item.ordered ? listSize * 1.62 : listSize * 1.3
        const textIndentPx = depth * indentStepPx + gutter * scale
        const maxWidth = Math.max(listSize * 2 * scale, contentWidthPx * scale - textIndentPx)
        const text = item.runs.map(run => run.text).join('')
        const lines = estimateLines(text || ' ', listSize * scale, maxWidth)
        const height = lines * lineHeightPx
        const next = items[index + 1]
        const gap = index === items.length - 1 ? 0 : (next && next.depth > item.depth ? nestedGapPx : itemGapPx)
        return { item, height, gap }
      })
      const maxHeightPx = geometry.content.height
      // Fill the rest of the current page before continuing on a new slide, so
      // a heading never dangles alone above a list that jumped to the next page.
      let cursor = 0
      while (cursor < measured.length) {
        const availablePx = Math.max(0, ((bottomPercent - y) / 100) * pageHeight)
        const budgetPx = Math.max(0, availablePx - 0.006 * pageHeight)
        let endIndex = cursor
        let usedPx = 0
        while (endIndex < measured.length) {
          const entry = measured[endIndex]!
          const added = entry.height + entry.gap
          const fits = usedPx + added <= budgetPx || (endIndex === cursor && elements.length === 0)
          if (!fits) break
          usedPx += added
          endIndex += 1
        }
        if (endIndex === cursor && elements.length) {
          const last = elements.at(-1)
          const orphanHeading = last && last.kind === 'text' && last.posterRole === 'section' ? elements.pop() : null
          newPage()
          if (orphanHeading) {
            elements.push({ ...orphanHeading, y: topPercent })
            y = topPercent + orphanHeading.height + 2
          }
          continue
        }
        const chunkItems = measured.slice(cursor, endIndex).map(entry => entry.item)
        const heightPx = Math.min(usedPx, maxHeightPx)
        const height = Math.max(1, Math.min((heightPx / pageHeight) * 100 + 0.6, bottomPercent - topPercent))
        elements.push(createListElement(chunkItems, {
          x: xPercent, y, width: widthPercent,
          height,
          fontSize: listSize,
          lineHeight: listLineHeight,
          letterSpacing: settings.letterSpacing,
        }))
        y += height + 2
        cursor = endIndex
        if (cursor < measured.length) newPage()
      }
      continue
    }

    const isHeading = block.kind === 'heading'
    const text = blockText(block)
    if (!text.trim()) continue
    const isTitle = block === firstHeading && isHeading && title === firstHeadingText
    const emphasized = block.kind === 'paragraph' && block.runs.some(run => run.text.trim()) && block.runs.every(run => !run.text.trim() || run.bold || run.highlight)
    const size = Math.round(bodySize * (isTitle ? composition.scale : isHeading ? 1.35 : 1))
    const lineHeight = isTitle ? 1.25 : isHeading ? 1.3 : settings.lineHeight
    const lines = estimateLines(text, size, isTitle ? titleWidth * 10.8 : contentWidthPx)
    const height = lines * (size * lineHeight * (pageWidth / 1080) / pageHeight) * 100 + 1

    if (y + height > bottomPercent && elements.length) newPage()
    elements.push(makeTextElement(
      text, y, height, size, theme, settings,
      {
        x: isTitle ? titleX : xPercent,
        width: isTitle ? titleWidth : widthPercent,
        ...(isTitle ? { bold: true, lineHeight: 1.25, posterRole: 'title' as const, align: titleAlign } : isHeading ? { bold: true, lineHeight: 1.3, posterRole: 'section' as const } : emphasized ? { bold: true, posterRole: 'emphasis' as const } : {}),
      },
    ))
    y += height + (isTitle ? composition.gap : 2)
  }
  newPage()
  if (!slides.length) slides.push({ id: newId('slide'), name: title.slice(0, 12) || '第 1 页', elements: [] })
  return theme.id === 'tategaki' ? slides.map(slide => orientSlide(slide, true)) : slides
}

/** Backwards-compatible single-slide entry point. */
export function slideFromMarkdown(markdown: string, settings: CardSettings): CardSlide {
  return slidesFromMarkdown(markdown, settings)[0]!
}
