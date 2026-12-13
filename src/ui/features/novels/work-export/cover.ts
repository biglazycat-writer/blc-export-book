import {
  BOOK_COVER_INSET_MM,
  BOOK_COVER_RAY_COUNT,
  BOOK_COVER_RAY_FROM_DEG,
  BOOK_COVER_RAY_INNER_MM,
  BOOK_COVER_RAY_LIFT_MM,
  BOOK_COVER_RAY_OUTER_MM,
  BOOK_COVER_RAY_TO_DEG,
  BOOK_COVER_RAY_WIDTH_MM,
  bookCoverImprint,
  bookCoverRayColor,
  bookFontStack,
  coverTitleLineBreaks,
  type BookTemplate,
} from './book-templates'
import type { BookAssetTarget, BookMetadata, ExportAsset, WorkExportCoverDesign } from './types'
import { BOOK_COVER_BACKGROUNDS } from './cover-backgrounds'
import { parseDataUrl, prepareCoverAsset, type ImageProfile } from './assets'
import { paperSizeMm } from './presets'
import { parseMarkdown, type MarkdownRun } from './markdown'
import { nt } from '../nt'

const WIDTH = 1200

/** Renders the independent user-designed cover from the editor model. */
export async function renderDesignedCover(
  design: WorkExportCoverDesign,
  target: BookAssetTarget,
  profile: ImageProfile = 'full',
  /** Paper width / height, so the cover canvas matches the book's trim size. */
  aspect = 1200 / 1697,
): Promise<ExportAsset | null> {
  if (!design.enabled) return null
  return renderDesignedPage(design, target, profile, aspect, 'user-cover')
}

export interface DesignedPageSurface {
  backgroundColor?: string
  backgroundDataUrl?: string
  materialId?: string
  textBoxes: Array<{ id: string; text: string; x: number; y: number; width: number; fontSize: number; color: string; fontWeight: number; align: string; lineHeight: number; fontFamily: string }>
}

type PageTextBox = DesignedPageSurface['textBoxes'][number]
type LayoutRun = MarkdownRun & { size: number; font: string }

const HEADING_SCALES = [1.7, 1.45, 1.25, 1.12, 1.02, 1]

function pageFont(size: number, family: string, weight: number, italic: boolean, code: boolean): string {
  return `${italic ? 'italic ' : ''}${weight} ${size}px "${code ? 'Consolas' : family}", ${code ? 'monospace' : 'serif'}`
}

/** Latin words wrap as words; CJK and full-width punctuation wrap per glyph. */
function markdownTokens(text: string): string[] {
  const tokens: string[] = []
  let word = ''
  const flush = () => {
    if (word) {
      tokens.push(word)
      word = ''
    }
  }
  for (const char of text) {
    if (/\s/.test(char)) {
      flush()
      tokens.push(char)
    } else if (/[\u2e80-\u9fff\uff00-\uffef]/.test(char)) {
      flush()
      tokens.push(char)
    } else {
      word += char
    }
  }
  flush()
  return tokens
}

function layoutMarkdown(ctx: CanvasRenderingContext2D, runs: LayoutRun[], maxWidth: number): LayoutRun[][] {
  const lines: LayoutRun[][] = []
  let line: LayoutRun[] = []
  let lineWidth = 0
  const push = () => {
    if (line.length) {
      lines.push(line)
      line = []
      lineWidth = 0
    }
  }
  for (const run of runs) {
    ctx.font = run.font
    const append = (text: string, width: number) => {
      if (!text) return
      const last = line.at(-1)
      if (last && last.font === run.font) {
        last.text += text
      } else {
        line.push({ ...run, text })
      }
      lineWidth += width
    }
    for (const token of markdownTokens(run.text)) {
      const tokenWidth = ctx.measureText(token).width
      const space = /^\s+$/.test(token)
      if (!space && line.length && lineWidth + tokenWidth > maxWidth) push()
      if (space && line.length === 0) continue
      if (!space && line.length === 0 && tokenWidth > maxWidth && token.length > 1) {
        // A single long word in a narrow measure breaks by glyph, which is what
        // makes a one-character-wide column read as vertical text.
        for (const char of token) {
          const charWidth = ctx.measureText(char).width
          if (line.length && lineWidth + charWidth > maxWidth) push()
          append(char, charWidth)
        }
        continue
      }
      append(token, tokenWidth)
    }
  }
  push()
  return lines
}

function drawMarkdownLine(
  ctx: CanvasRenderingContext2D,
  line: LayoutRun[],
  left: number,
  width: number,
  top: number,
  align: string,
  color: string,
): void {
  let total = 0
  for (const run of line) {
    ctx.font = run.font
    total += ctx.measureText(run.text).width
  }
  let x = align === 'left' ? left : align === 'right' ? left + width - total : left + (width - total) / 2
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  ctx.fillStyle = color
  for (const run of line) {
    ctx.font = run.font
    ctx.fillText(run.text, x, top)
    const measured = ctx.measureText(run.text).width
    if (run.strike) {
      ctx.fillRect(x, top + run.size * 0.56, measured, Math.max(1, run.size / 18))
    }
    x += measured
  }
}

function drawMarkdownBox(ctx: CanvasRenderingContext2D, box: PageTextBox, pageWidth: number, pageHeight: number): void {
  const left = pageWidth * box.x / 100
  const top = pageHeight * box.y / 100
  const maxWidth = pageWidth * box.width / 100
  const base = box.fontSize * pageWidth / 420
  let y = top
  for (const block of parseMarkdown(box.text)) {
    if (block.type === 'hr') {
      ctx.save()
      ctx.globalAlpha = 0.35
      ctx.strokeStyle = box.color
      ctx.beginPath()
      ctx.moveTo(left, y + base * 0.45)
      ctx.lineTo(left + maxWidth, y + base * 0.45)
      ctx.stroke()
      ctx.restore()
      y += base * 0.95
      continue
    }
    const heading = block.type === 'heading'
    const size = heading ? base * (HEADING_SCALES[block.level - 1] ?? 1) : base
    const weight = heading ? 700 : box.fontWeight
    const prefix = block.type === 'bullet' ? '•  ' : block.type === 'ordered' ? `${block.start ?? 1}.  ` : block.type === 'quote' ? '│  ' : ''
    const runs: LayoutRun[] = []
    if (prefix) {
      runs.push({ text: prefix, size, font: pageFont(size, box.fontFamily, weight, false, false) })
    }
    for (const run of block.runs) {
      runs.push({
        ...run,
        size,
        font: pageFont(size, box.fontFamily, run.bold ? 700 : weight, Boolean(run.italic), Boolean(run.code)),
      })
    }
    const lineHeight = size * box.lineHeight
    for (const line of layoutMarkdown(ctx, runs, maxWidth)) {
      drawMarkdownLine(ctx, line, left, maxWidth, y, box.align, box.color)
      y += lineHeight
    }
    y += heading ? base * 0.45 : base * 0.28
  }
}

/** Renders any designed page (cover or custom page) to a full-page image. */
export async function renderDesignedPage(
  design: DesignedPageSurface,
  target: BookAssetTarget,
  profile: ImageProfile = 'full',
  aspect = 1200 / 1697,
  name = 'page',
): Promise<ExportAsset | null> {
  const width = 1200
  const height = Math.round(width / Math.max(0.3, Math.min(3, aspect)))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) return null
  context.fillStyle = design.backgroundColor || '#ffffff'
  context.fillRect(0, 0, width, height)
  const material = design.materialId as keyof typeof BOOK_COVER_BACKGROUNDS | undefined
  const background = design.backgroundDataUrl || (material ? BOOK_COVER_BACKGROUNDS[material] : '')
  if (background) {
    await new Promise<void>((resolve, reject) => {
      const image = new Image()
      image.onload = () => {
        const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight)
        const w = image.naturalWidth * scale
        const h = image.naturalHeight * scale
        context.drawImage(image, (width - w) / 2, (height - h) / 2, w, h)
        resolve()
      }
      image.onerror = () => reject(new Error('封面背景图片加载失败'))
      image.src = background
    })
  }
  for (const box of design.textBoxes) {
    if (!box.text.trim()) continue
    drawMarkdownBox(context, box, width, height)
  }
  const asset = await prepareCoverAsset(canvas.toDataURL('image/png'), target, name, profile)
  return asset
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const source = text.trim()
  if (!source) return []
  const lines: string[] = []
  for (const paragraph of source.split(/\r?\n/)) {
    let line = ''
    for (const char of Array.from(paragraph)) {
      const next = line + char
      if (line && ctx.measureText(next).width > maxWidth) {
        lines.push(line.trimEnd())
        line = char.trimStart()
        if (lines.length >= maxLines) return lines
      } else {
        line = next
      }
    }
    if (line.trim()) lines.push(line.trimEnd())
    if (lines.length >= maxLines) return lines.slice(0, maxLines)
  }
  return lines
}

function drawLines(
  ctx: CanvasRenderingContext2D,
  lines: string[],
  x: number,
  y: number,
  lineHeight: number,
): number {
  let cursor = y
  for (const line of lines) {
    ctx.fillText(line, x, cursor)
    cursor += lineHeight
  }
  return cursor
}

/**
 * Draw the selected template's cover at the same aspect ratio as its paper.
 * Returns null when Canvas is
 * unavailable (tests) so the caller can fall back to a text cover page.
 */
export function createDefaultCover(meta: BookMetadata, layout: BookTemplate): ExportAsset | null {
  if (typeof document === 'undefined' || typeof navigator === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = WIDTH
  const paper = paperSizeMm(layout.paper)
  const height = Math.round(WIDTH * paper.height / paper.width)
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return null

  const { cover } = layout
  const { foreground, muted, rule, background, style } = cover
  const editorial = style === 'editorial'
  const monograph = style === 'monograph'
  const songting = style === 'songting'
  const tufte = style === 'tufte'
  const inset = WIDTH * (editorial ? 0.11 : 0.12)
  const contentWidth = WIDTH - inset * 2
  const align = style === 'plain' || editorial || tufte ? 'left' : 'center'
  const x = align === 'center' ? WIDTH / 2 : inset
  ctx.fillStyle = background
  ctx.fillRect(0, 0, WIDTH, height)
  if (editorial) {
    const stripHeight = WIDTH * 8 / paper.width
    ctx.fillStyle = rule
    ctx.fillRect(0, 0, WIDTH, stripHeight)
    ctx.fillRect(0, height - stripHeight, WIDTH, stripHeight)
  }
  ctx.textAlign = align
  ctx.textBaseline = 'top'

  ctx.fillStyle = foreground
  const em = layout.bodySizePt * 25.4 / 72 * WIDTH / paper.width
  const headingFonts = bookFontStack(layout.fonts.heading)
  const bodyFonts = bookFontStack(layout.fonts.body)
  const titleWeight = tufte ? 400 : 700
  let titleSize = Math.round(em * cover.titleSizeEm)
  let titleLines: string[]
  do {
    ctx.font = `${titleWeight} ${titleSize}px ${headingFonts}`
    titleLines = wrapText(ctx, meta.title || nt('unnamed.content'), contentWidth, Infinity)
    if (titleLines.length <= 9 || titleSize <= 45) break
    titleSize -= 6
  } while (true)
  const titleLeading = titleSize * 1.24
  const subtitleSize = em * (songting ? 2 : 1.25)
  const authorSize = em * (style === 'fiction' ? 1.6 : songting ? 1.5 : 1.1)
  const authorGap = em * (songting ? 3 : 1.6)
  ctx.font = `400 ${subtitleSize}px ${bodyFonts}`
  const subtitles = wrapText(ctx, meta.subtitle, contentWidth, 6)
  ctx.font = `400 ${authorSize}px ${bodyFonts}`
  const authors = wrapText(ctx, meta.author, contentWidth, 4)
  ctx.font = `400 ${em * 0.9}px ${bodyFonts}`
  const imprint: string[] = []
  // 极简内框：整页一道细框，框内一枚短粗墨条、左对齐大标题，底部细线压住作者。
  // Word 的文字封面画不出边框，这里与 PDF 的封面保持一致。
  if (style === 'plain') {
    const mm = (value: number) => value * WIDTH / paper.width
    const frameX = WIDTH * 0.07
    const frameY = height * 0.0675
    const frameW = WIDTH * 0.86
    const frameH = height * 0.865
    ctx.strokeStyle = foreground
    ctx.lineWidth = Math.max(1, mm(0.6))
    ctx.strokeRect(frameX, frameY, frameW, frameH)
    const left = frameX + mm(15)
    const innerWidth = frameW - mm(30)
    const barTop = height * 0.2476
    ctx.fillStyle = foreground
    ctx.fillRect(left, barTop, mm(22), mm(4.4))
    // 标题按内框宽度均分，与 Typst 端同一套断行规则，免得末行挂孤字。
    const plainSubtitle = em * (cover.subtitleSizeEm ?? 1.25)
    ctx.font = `${titleWeight} ${titleSize}px ${headingFonts}`
    const perLine = Math.max(1, Math.floor(innerWidth / titleSize))
    const breaks = coverTitleLineBreaks(meta.title, perLine)
    const chars = Array.from(meta.title.trim())
    const plainLines = breaks.length
      ? breaks.reduce<{ lines: string[]; offset: number }>((acc, size) => {
        acc.lines.push(chars.slice(acc.offset, acc.offset + size).join(''))
        acc.offset += size
        return acc
      }, { lines: [], offset: 0 }).lines
      : wrapText(ctx, meta.title || nt('unnamed.content'), innerWidth, 6)
    ctx.font = `400 ${plainSubtitle}px ${bodyFonts}`
    const plainSubtitles = wrapText(ctx, meta.subtitle, innerWidth, 6)
    const plainLeading = titleSize * 1.09
    // 这里的坐标按基线算（与 PDF 端一致），所以要改掉函数开头设的 'top'。
    ctx.textAlign = 'left'
    ctx.textBaseline = 'alphabetic'
    ctx.font = `${titleWeight} ${titleSize}px ${headingFonts}`
    ctx.fillStyle = foreground
    let baseline = height * 0.3017 + titleSize * 0.88
    for (const line of plainLines) {
      ctx.fillText(line, left, baseline)
      baseline += plainLeading
    }
    let subtitleBottom = baseline
    if (plainSubtitles.length) {
      ctx.font = `400 ${plainSubtitle}px ${bodyFonts}`
      ctx.fillStyle = muted
      baseline = baseline - plainLeading + titleSize * 0.5 + plainSubtitle * 0.88
      baseline = drawLines(ctx, plainSubtitles, left, baseline, plainSubtitle * 1.25)
      subtitleBottom = baseline
    }
    const ruleY = Math.max(height * 0.858, subtitleBottom + height * 0.04)
    ctx.strokeStyle = rule
    ctx.lineWidth = Math.max(1, mm(0.5))
    ctx.beginPath()
    ctx.moveTo(left, ruleY)
    ctx.lineTo(left + innerWidth, ruleY)
    ctx.stroke()
    if (authors.length) {
      ctx.fillStyle = foreground
      ctx.font = `400 ${authorSize}px ${bodyFonts}`
      drawLines(ctx, authors, left, Math.max(height * 0.909, ruleY + em * 1.4 + authorSize * 0.88), authorSize * 1.25)
    }
    const framed = parseDataUrl(canvas.toDataURL('image/png'))
    if (!framed) return null
    return { id: 'cover', fileName: 'cover.png', mime: 'image/png', bytes: framed.bytes, width: WIDTH, height }
  }
  // 旧教材扇形由主题背景图承载；Canvas 不可用时回退到标准文字封面，避免重复绘图。
  if (monograph) {
    ctx.textAlign = 'left'
    const left = WIDTH * 0.12
    ctx.font = `700 ${titleSize}px ${headingFonts}`
    ctx.fillStyle = foreground
    let cursor = height * 0.26
    cursor = drawLines(ctx, titleLines, left, cursor, titleLeading)
    if (subtitles.length) {
      ctx.font = `400 ${subtitleSize}px ${bodyFonts}`
      ctx.fillStyle = muted
      cursor = drawLines(ctx, subtitles, left, cursor + em * 0.75, subtitleSize * 1.3)
    }
    if (authors.length) {
      ctx.font = `400 ${authorSize}px ${bodyFonts}`
      ctx.fillStyle = foreground
      drawLines(ctx, authors, left, Math.max(cursor + em * 2, height * 0.82), authorSize * 1.3)
    }
    const parsed = parseDataUrl(canvas.toDataURL('image/png'))
    return parsed ? { id: 'cover', fileName: 'cover.png', mime: 'image/png', bytes: parsed.bytes, width: WIDTH, height } : null
  }
  const contentHeight = titleLines.length * titleLeading + subtitles.length * subtitleSize * 1.25
    + authors.length * authorSize * 1.25 + (authors.length ? authorGap : 0) + imprint.length * em * 1.4
  const coverTop = editorial ? 0.22 : tufte ? 0.24
    : style === 'collection' ? 0.28 : style === 'proceedings' ? 0.2 : 0
  let cursor = coverTop ? height * coverTop : Math.max(height * 0.08, (height - contentHeight) / 2)
  const drawRule = (y: number, left: number, right: number, width = 2) => {
    ctx.strokeStyle = rule
    ctx.lineWidth = width
    ctx.beginPath()
    ctx.moveTo(left, y)
    ctx.lineTo(right, y)
    ctx.stroke()
  }
  if (style === 'collection') {
    const ruleWidth = WIDTH * 15 / paper.width
    drawRule(cursor, x - ruleWidth / 2, x + ruleWidth / 2, 4)
    cursor += em * 1.7
  }
  if (tufte) {
    ctx.fillStyle = muted
    ctx.font = `400 ${authorSize}px ${bodyFonts}`
    drawLines(ctx, authors, x, height * 0.09, authorSize * 1.25)
  }
  if (editorial) drawRule(cursor - em * 1.25, WIDTH * 0.07, WIDTH * 0.93, 4)
  ctx.font = `${titleWeight} ${titleSize}px ${headingFonts}`
  ctx.fillStyle = foreground
  cursor = drawLines(ctx, titleLines, x, cursor, titleLeading)
  ctx.font = `400 ${subtitleSize}px ${bodyFonts}`
  ctx.fillStyle = muted
  if (subtitles.length) cursor = drawLines(ctx, subtitles, x, cursor + em * 0.7, subtitleSize * 1.25)
  ctx.fillStyle = foreground
  ctx.font = `400 ${authorSize}px ${bodyFonts}`
  if (authors.length && !tufte) cursor = drawLines(ctx, authors, x, cursor + authorGap, authorSize * 1.25)
  ctx.fillStyle = muted
  ctx.font = `400 ${em * 0.9}px ${bodyFonts}`
  if (imprint.length) {
    const start = tufte ? Math.max(cursor + em, height * 0.84) : cursor + em * 0.7
    cursor = drawLines(ctx, imprint, x, start, em * 1.4)
  }
  if (style === 'proceedings') drawRule(cursor + em, inset, WIDTH - inset, 4)
  if (editorial) drawRule(cursor + em, WIDTH * 0.07, WIDTH * 0.93, 4)

  const parsed = parseDataUrl(canvas.toDataURL('image/png'))
  if (!parsed) return null
  return {
    id: 'cover',
    fileName: 'cover.png',
    mime: 'image/png',
    bytes: parsed.bytes,
    width: WIDTH,
    height,
  }
}
