import type {
  CardBlock, CardDocument, CardLine, CardLayoutResult, CardRun, CardSettings,
  LaidBlock, LaidCell, LaidLine, LaidPage, LaidTable,
} from './card-types'
import {
  CARD_MONO_STACK, baseBodySize, cardGeometry, cardRatio, isTextOnlyTheme, resolveCardFont, type CardTheme,
} from './card-themes'
import { fontString, tokenize, wrapTokens, type Measure } from './card-typography'

export interface CardImageSize { width: number; height: number }

export interface LayoutInput {
  doc: CardDocument
  settings: CardSettings
  theme: CardTheme
  measure: Measure
  imageSizes: Map<string, CardImageSize>
}

const HEADING_SCALE = { 1: 1.72, 2: 1.36, 3: 1.16 } as const

interface FontRole {
  size: number
  family: string
  weight: number
  color: string
}

function runFontFor(role: FontRole): (run: CardRun) => string {
  return run => fontString(
    run.code ? role.size * 0.94 : role.size,
    run.bold ? 700 : role.weight,
    Boolean(run.italic),
    run.code ? CARD_MONO_STACK : role.family,
  )
}

interface LinesOptions {
  runs: CardRun[]
  role: FontRole
  maxWidth: number
  lineHeight: number
  letterSpacing: number
  measure: Measure
  insetX: number
  insetY: number
  align: 'left' | 'center'
  /** Extra left offset applied to every line (list continuation indent). */
  hangIndent?: number
  marker?: { text: string; color: string; size: number; family: string; gap: number }
}

function buildLines(options: LinesOptions): { lines: LaidLine[]; contentHeight: number; markerWidth: number } {
  const { runs, role, maxWidth, lineHeight, letterSpacing, measure, insetX, insetY, align } = options
  const wrapped = wrapTokens(tokenize(runs), {
    maxWidth,
    measure,
    fontFor: runFontFor(role),
    letterSpacing,
  })
  const markerWidth = options.marker
    ? measure(options.marker.text, fontString(options.marker.size, 400, false, options.marker.family)) + options.marker.gap
    : 0
  const hang = options.hangIndent ?? 0
  const lines: LaidLine[] = []
  let y = insetY
  wrapped.forEach((line, index) => {
    const baseline = y + (lineHeight + role.size * 0.72) / 2
    const left = insetX + hang + (align === 'center' ? Math.max(0, (maxWidth - line.width) / 2) : 0)
    lines.push({
      tokens: line.tokens,
      width: line.width,
      x: left,
      y,
      height: lineHeight,
      baseline,
      family: role.family,
      size: role.size,
      weight: role.weight,
      italic: false,
      color: role.color,
      letterSpacing,
      ...(index === 0 && options.marker
        ? {
          marker: options.marker.text,
          markerColor: options.marker.color,
          markerSize: options.marker.size,
          markerFamily: options.marker.family,
          // The renderer right-aligns the marker at `x - markerWidth`, so this
          // must be the glyph width, not the gap after it.
          markerWidth,
        }
        : {}),
    })
    y += lineHeight
  })
  return { lines, contentHeight: y - insetY, markerWidth }
}

/* ------------------------------------------------------------------ */
/* Block layout                                                        */
/* ------------------------------------------------------------------ */

interface Context {
  contentWidth: number
  pageHeight: number
  bodySize: number
  lineHeight: number
  letterSpacing: number
  bodyFamily: string
  headingFamily: string
  ink: string
  muted: string
  accent: string
  surface: string
  border: string
  align: 'left' | 'center'
  measure: Measure
  imageSizes: Map<string, CardImageSize>
  settings: CardSettings
}

function layoutHeading(block: Extract<CardBlock, { kind: 'heading' }>, ctx: Context): LaidBlock {
  const size = ctx.bodySize * HEADING_SCALE[block.level]
  const lineHeight = size * 1.28
  const built = buildLines({
    runs: block.runs,
    role: { size, family: ctx.headingFamily, weight: 700, color: ctx.ink },
    maxWidth: ctx.contentWidth,
    lineHeight,
    letterSpacing: ctx.letterSpacing * 0.6,
    measure: ctx.measure,
    insetX: 0,
    insetY: 0,
    align: ctx.align,
  })
  return {
    kind: 'heading',
    gapBefore: block.level === 1 ? ctx.bodySize * 1.05 : ctx.bodySize * 0.78,
    gapAfter: ctx.bodySize * 0.46,
    height: built.contentHeight,
    inset: 0,
    insetY: 0,
    lines: built.lines,
  }
}

function layoutParagraph(block: Extract<CardBlock, { kind: 'paragraph' }>, ctx: Context): LaidBlock {
  const built = buildLines({
    runs: block.runs,
    role: { size: ctx.bodySize, family: ctx.bodyFamily, weight: 400, color: ctx.ink },
    maxWidth: ctx.contentWidth,
    lineHeight: ctx.lineHeight,
    letterSpacing: ctx.letterSpacing,
    measure: ctx.measure,
    insetX: 0,
    insetY: 0,
    align: ctx.align,
  })
  return {
    kind: 'paragraph',
    gapBefore: 0,
    gapAfter: ctx.bodySize * 0.62,
    height: built.contentHeight,
    inset: 0,
    insetY: 0,
    lines: built.lines,
  }
}

function layoutQuote(block: Extract<CardBlock, { kind: 'quote' }>, ctx: Context): LaidBlock {
  const inset = ctx.bodySize * 1.1
  const insetY = ctx.bodySize * 0.34
  const built = buildLines({
    runs: block.runs,
    role: { size: ctx.bodySize * 0.98, family: ctx.bodyFamily, weight: 400, color: ctx.muted },
    maxWidth: ctx.contentWidth - inset,
    lineHeight: ctx.lineHeight,
    letterSpacing: ctx.letterSpacing,
    measure: ctx.measure,
    insetX: inset,
    insetY,
    align: 'left',
  })
  return {
    kind: 'quote',
    gapBefore: ctx.bodySize * 0.18,
    gapAfter: ctx.bodySize * 0.72,
    height: built.contentHeight + insetY * 2,
    inset,
    insetY,
    lines: built.lines,
    bar: true,
    borderColor: ctx.accent,
  }
}

function layoutCallout(block: Extract<CardBlock, { kind: 'callout' }>, ctx: Context): LaidBlock {
  const inset = ctx.bodySize * 0.95
  const insetY = ctx.bodySize * 0.85
  const innerWidth = ctx.contentWidth - inset * 2
  const titleSize = ctx.bodySize * 0.82
  const titleHeight = titleSize * 1.5
  const toneColor = block.tone === 'warn' ? ctx.accent : block.tone === 'tip' ? ctx.accent : ctx.muted

  const titleLine: LaidLine = {
    tokens: tokenize([{ text: block.title, bold: true }]),
    width: 0,
    x: inset,
    y: insetY,
    height: titleHeight,
    baseline: insetY + (titleHeight + titleSize * 0.72) / 2,
    family: ctx.bodyFamily,
    size: titleSize,
    weight: 700,
    italic: false,
    color: toneColor,
    letterSpacing: titleSize * 0.06,
  }
  titleLine.width = ctx.measure(block.title, fontString(titleSize, 700, false, ctx.bodyFamily))

  const body = buildLines({
    runs: block.runs,
    role: { size: ctx.bodySize * 0.95, family: ctx.bodyFamily, weight: 400, color: ctx.ink },
    maxWidth: innerWidth,
    lineHeight: ctx.lineHeight,
    letterSpacing: ctx.letterSpacing,
    measure: ctx.measure,
    insetX: inset,
    insetY: insetY + titleHeight + ctx.bodySize * 0.18,
    align: 'left',
  })
  return {
    kind: 'callout',
    gapBefore: ctx.bodySize * 0.2,
    gapAfter: ctx.bodySize * 0.72,
    height: body.contentHeight + titleHeight + insetY * 2 + ctx.bodySize * 0.18,
    inset,
    insetY,
    lines: [titleLine, ...body.lines],
    background: ctx.surface,
    borderColor: ctx.border,
    borderWidth: 1,
    radius: ctx.bodySize * 0.6,
  }
}

function layoutList(block: Extract<CardBlock, { kind: 'list' }>, ctx: Context): LaidBlock {
  const markerSize = ctx.bodySize * 0.94
  const marker = block.checked === undefined
    ? { text: block.ordered ? `${block.start}.` : '•', color: ctx.accent, size: markerSize, family: ctx.bodyFamily, gap: ctx.bodySize * 0.52 }
    : { text: block.checked ? '✓' : '□', color: ctx.accent, size: markerSize, family: ctx.bodyFamily, gap: ctx.bodySize * 0.52 }
  const depthIndent = block.depth * ctx.bodySize * 0.92
  const probe = buildLines({
    runs: block.runs,
    role: { size: ctx.bodySize, family: ctx.bodyFamily, weight: 400, color: ctx.ink },
    maxWidth: ctx.contentWidth - depthIndent,
    lineHeight: ctx.lineHeight,
    letterSpacing: ctx.letterSpacing,
    measure: ctx.measure,
    insetX: depthIndent,
    insetY: 0,
    align: 'left',
    marker,
  })
  const contentWidth = ctx.contentWidth - depthIndent - probe.markerWidth
  const built = buildLines({
    runs: block.runs,
    role: { size: ctx.bodySize, family: ctx.bodyFamily, weight: 400, color: ctx.ink },
    maxWidth: Math.max(ctx.bodySize * 2, contentWidth),
    lineHeight: ctx.lineHeight,
    letterSpacing: ctx.letterSpacing,
    measure: ctx.measure,
    insetX: depthIndent + probe.markerWidth,
    insetY: 0,
    align: 'left',
    // Keep the gap: the marker is right-aligned at `x - markerWidth`, so the
    // stored width must include the space after the glyph.
    marker,
  })
  return {
    kind: 'list',
    gapBefore: 0,
    gapAfter: ctx.bodySize * 0.28,
    height: built.contentHeight,
    inset: depthIndent,
    insetY: 0,
    lines: built.lines,
  }
}

function layoutCode(block: Extract<CardBlock, { kind: 'code' }>, ctx: Context): LaidBlock {
  const size = ctx.bodySize * 0.84
  const lineHeight = size * 1.62
  const inset = ctx.bodySize * 0.82
  const insetY = ctx.bodySize * 0.7
  const lines: LaidLine[] = []
  let y = insetY
  for (const source of block.lines) {
    const wrapped = wrapTokens(tokenize([{ text: source || ' ' }]), {
      maxWidth: ctx.contentWidth - inset * 2,
      measure: ctx.measure,
      fontFor: () => fontString(size, 400, false, CARD_MONO_STACK),
      letterSpacing: 0,
    })
    for (const line of wrapped) {
      lines.push({
        tokens: line.tokens,
        width: line.width,
        x: inset,
        y,
        height: lineHeight,
        baseline: y + (lineHeight + size * 0.72) / 2,
        family: CARD_MONO_STACK,
        size,
        weight: 400,
        italic: false,
        color: ctx.ink,
        letterSpacing: 0,
      })
      y += lineHeight
    }
  }
  return {
    kind: 'code',
    gapBefore: ctx.bodySize * 0.2,
    gapAfter: ctx.bodySize * 0.8,
    height: y - insetY + insetY * 2,
    inset,
    insetY,
    lines,
    background: ctx.surface,
    borderColor: ctx.border,
    borderWidth: 1,
    radius: ctx.bodySize * 0.45,
    code: true,
  }
}

function layoutDivider(ctx: Context): LaidBlock {
  return {
    kind: 'divider',
    gapBefore: ctx.bodySize * 0.55,
    gapAfter: ctx.bodySize * 0.55,
    height: 1,
    inset: 0,
    insetY: 0,
    lines: [],
    borderColor: ctx.border,
    borderWidth: 1,
  }
}

function fitColumnWidths(natural: number[], available: number, min: number): number[] {
  const count = natural.length
  if (count === 0) return []
  const safe = natural.map(width => (Number.isFinite(width) && width > 0 ? width : 1))
  const total = safe.reduce((sum, width) => sum + width, 0)
  let widths = safe.map(width => (width / total) * available)
  const floor = Math.min(min, available / count)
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
  if (finalTotal > 0 && Math.abs(finalTotal - available) > 0.5) {
    const scale = available / finalTotal
    widths = widths.map(width => width * scale)
  }
  return widths
}

function layoutTable(block: Extract<CardBlock, { kind: 'table' }>, ctx: Context): LaidBlock {
  const size = ctx.bodySize * 0.88
  const lineHeight = size * 1.55
  const padX = ctx.bodySize * 0.42
  const padY = ctx.bodySize * 0.36
  const columns = block.headers.length
  const natural = block.headers.map((cell, index) => {
    const widths = [ctx.measure(plainRuns(cell), fontString(size, 700, false, ctx.bodyFamily))]
    for (const row of block.rows) {
      const run = row[index]
      if (run) widths.push(ctx.measure(plainRuns(run), fontString(size, 400, false, ctx.bodyFamily)))
    }
    return Math.max(...widths) + padX * 2
  })
  const widths = fitColumnWidths(natural, ctx.contentWidth, ctx.bodySize * 2.2)

  const makeCell = (
    runs: CardRun[], columnIndex: number, cellX: number, cellY: number, weight: number, color: string,
  ): LaidCell => {
    const cellWidth = widths[columnIndex]!
    const wrapped = wrapTokens(tokenize(runs), {
      maxWidth: Math.max(ctx.bodySize, cellWidth - padX * 2),
      measure: ctx.measure,
      fontFor: run => fontString(size, run.bold ? 700 : weight, Boolean(run.italic), ctx.bodyFamily),
      letterSpacing: ctx.letterSpacing * 0.5,
    })
    const align = block.align[columnIndex] ?? 'left'
    const lines: LaidLine[] = wrapped.map((line: CardLine, lineIndex: number) => {
      const x = cellX + padX + (align === 'center'
        ? Math.max(0, (cellWidth - padX * 2 - line.width) / 2)
        : align === 'right' ? Math.max(0, cellWidth - padX * 2 - line.width) : 0)
      return {
        tokens: line.tokens,
        width: line.width,
        x,
        y: cellY + padY + lineIndex * lineHeight,
        height: lineHeight,
        baseline: cellY + padY + lineIndex * lineHeight + (lineHeight + size * 0.72) / 2,
        family: ctx.bodyFamily,
        size,
        weight,
        italic: false,
        color,
        letterSpacing: ctx.letterSpacing * 0.5,
      }
    })
    return { lines, x: cellX, width: cellWidth, align }
  }

  let cursorX = 0
  const header = block.headers.map((cell, index) => {
    const result = makeCell(cell, index, cursorX, 0, 700, ctx.ink)
    cursorX += widths[index]!
    return result
  })
  const headerLines = header.reduce((max, cell) => Math.max(max, cell.lines.length), 0)
  const headerHeight = headerLines * lineHeight + padY * 2

  const rows: LaidCell[][] = []
  const rowHeights: number[] = []
  let rowY = headerHeight
  for (const row of block.rows) {
    let x = 0
    const cells = row.map((cell, index) => {
      const result = makeCell(cell, index, x, rowY, 400, ctx.ink)
      x += widths[index]!
      return result
    })
    const maxLines = cells.reduce((max, cell) => Math.max(max, cell.lines.length), 1)
    const rowHeight = maxLines * lineHeight + padY * 2
    rowHeights.push(rowHeight)
    rows.push(cells)
    rowY += rowHeight
  }

  const table: LaidTable = {
    columns, columnWidths: widths, header, rows, rowHeights, headerHeight, cellPaddingX: padX, cellPaddingY: padY,
  }
  return {
    kind: 'table',
    gapBefore: ctx.bodySize * 0.24,
    gapAfter: ctx.bodySize * 0.86,
    height: headerHeight + rowHeights.reduce((sum, height) => sum + height, 0),
    inset: 0,
    insetY: 0,
    lines: [],
    table,
    borderColor: ctx.border,
    borderWidth: 1,
  }
}

function plainRuns(runs: CardRun[]): string {
  return runs.map(run => run.text).join('')
}

function layoutImage(block: Extract<CardBlock, { kind: 'image' }>, ctx: Context): LaidBlock {
  const known = ctx.imageSizes.get(block.src)
  const naturalWidth = known?.width ?? 3
  const naturalHeight = known?.height ?? 2
  const maxWidth = ctx.contentWidth
  const maxHeight = Math.max(ctx.bodySize * 6, ctx.pageHeight * 0.52)
  const scale = Math.min(maxWidth / naturalWidth, maxHeight / naturalHeight, maxWidth / naturalWidth)
  const width = Math.max(1, naturalWidth * scale)
  const height = Math.max(1, naturalHeight * scale)
  return {
    kind: 'image',
    gapBefore: ctx.bodySize * 0.24,
    gapAfter: ctx.bodySize * 0.86,
    height,
    inset: 0,
    insetY: 0,
    lines: [],
    image: { src: block.src, width, height },
  }
}

function layoutBlock(block: CardBlock, ctx: Context): LaidBlock | null {
  switch (block.kind) {
    case 'heading': return layoutHeading(block, ctx)
    case 'paragraph': return layoutParagraph(block, ctx)
    case 'quote': return layoutQuote(block, ctx)
    case 'callout': return layoutCallout(block, ctx)
    case 'list': return layoutList(block, ctx)
    case 'code': return layoutCode(block, ctx)
    case 'table': return layoutTable(block, ctx)
    case 'divider': return layoutDivider(ctx)
    case 'image': return layoutImage(block, ctx)
    default: return null
  }
}

/* ------------------------------------------------------------------ */
/* Pagination                                                          */
/* ------------------------------------------------------------------ */

/** Vertical gap between two stacked blocks; adjacent margins collapse. */
export function gapBetween(previous: LaidBlock | null, next: LaidBlock): number {
  return previous ? Math.max(previous.gapAfter, next.gapBefore) : 0
}

function groupHeight(blocks: LaidBlock[]): number {
  let total = 0
  let previous: LaidBlock | null = null
  for (const block of blocks) {
    total += gapBetween(previous, block) + block.height
    previous = block
  }
  return total
}

/**
 * Splits a block at a line boundary so a paragraph taller than the page can
 * continue on the next one. Blocks without text lines (images, dividers,
 * tables) are never split.
 */
export function splitBlock(block: LaidBlock, available: number): { head: LaidBlock; tail: LaidBlock } | null {
  if (block.kind === 'table' || block.kind === 'image' || block.kind === 'divider') return null
  if (block.lines.length < 2) return null
  // Line coordinates already start at `insetY`, so the last line's bottom is
  // the head height measured from the block's top edge.
  let count = 0
  let headHeight = 0
  for (let index = 0; index < block.lines.length; index++) {
    const line = block.lines[index]!
    const lineBottom = line.y + line.height
    if (lineBottom > available) break
    count = index + 1
    headHeight = lineBottom
  }
  if (count === 0 || count >= block.lines.length) return null
  if (headHeight <= 0 || headHeight >= block.height) return null
  const head: LaidBlock = { ...block, lines: block.lines.slice(0, count), height: headHeight }
  const tail: LaidBlock = {
    ...block,
    // `drawLine` paints at `baseline`, not at `y`. Both must shift or every
    // continued line lands `headHeight` too low and overlaps the next block.
    lines: block.lines.slice(count).map(line => ({ ...line, y: line.y - headHeight, baseline: line.baseline - headHeight })),
    height: block.height - headHeight,
    gapBefore: 0,
  }
  return { head, tail }
}

function packGroup(blocks: LaidBlock[], contentHeight: number, auto: boolean): { pages: LaidBlock[][]; overflow: boolean } {
  const pages: LaidBlock[][] = []
  let current: LaidBlock[] = []
  let used = 0
  let overflow = false

  const pushPage = () => {
    if (!current.length) return
    pages.push(current)
    current = []
    used = 0
  }

  for (const source of blocks) {
    if (!auto) {
      used += gapBetween(current.at(-1) ?? null, source) + source.height
      current.push(source)
      if (used > contentHeight + 0.5) overflow = true
      continue
    }

    let rest: LaidBlock | null = source
    while (rest) {
      const gap = gapBetween(current.at(-1) ?? null, rest)
      const remaining = contentHeight - used - gap

      // A heading needs some content below it, or it looks stranded.
      if (rest.kind === 'heading' && current.length > 0 && remaining - rest.height < rest.height * 0.8) {
        pushPage()
        continue
      }

      if (rest.height <= remaining + 0.5) {
        used += gap + rest.height
        current.push(rest)
        break
      }

      const split = splitBlock(rest, Math.max(0, remaining))
      if (split) {
        used += gap + split.head.height
        current.push(split.head)
        pushPage()
        rest = split.tail
        continue
      }

      if (current.length === 0) {
        // Taller than a whole page and unsplittable: keep it and flag the overflow.
        used += rest.height
        current.push(rest)
        overflow = true
        break
      }

      pushPage()
    }
  }
  pushPage()
  return { pages, overflow }
}

export function layoutCard(input: LayoutInput): CardLayoutResult {
  const { doc, settings, theme, measure, imageSizes } = input
  const ratio = cardRatio(settings.ratio)
  const pageWidth = ratio.width
  const bodySize = baseBodySize(pageWidth) * settings.fontScale
  const lineHeight = bodySize * settings.lineHeight
  const letterSpacing = bodySize * settings.letterSpacing
  const footerHeight = settings.showFooter && !isTextOnlyTheme(theme) ? bodySize * 2.1 : 0

  // The theme decides how much of the page the body may use, so measurement
  // runs against the same geometry the renderer paints.
  const provisionalHeight = ratio.height ?? 1440
  const provisional = cardGeometry(theme, settings, pageWidth, provisionalHeight, footerHeight)
  const contentWidth = Math.max(bodySize * 6, provisional.content.width)

  const ctx: Context = {
    contentWidth,
    pageHeight: provisionalHeight,
    bodySize,
    lineHeight,
    letterSpacing,
    bodyFamily: resolveCardFont(settings.fontId, theme, 'body'),
    headingFamily: resolveCardFont(settings.fontId, theme, 'heading'),
    ink: theme.ink,
    muted: theme.muted,
    accent: theme.accent,
    surface: theme.surface,
    border: theme.border,
    align: settings.align,
    measure,
    imageSizes,
    settings,
  }

  const laid = doc.blocks
    .map(block => layoutBlock(block, ctx))
    .filter((block): block is LaidBlock => block !== null)

  const groups: LaidBlock[][] = []
  {
    let current: LaidBlock[] = []
    let laidIndex = 0
    for (const block of doc.blocks) {
      if (block.kind === 'pagebreak') { groups.push(current); current = []; continue }
      const laidBlock = laid[laidIndex]
      laidIndex += 1
      if (laidBlock) current.push(laidBlock)
    }
    groups.push(current)
  }
  const nonEmptyGroups = groups.filter(group => group.length > 0)
  const effectiveGroups = nonEmptyGroups.length ? nonEmptyGroups : [[]]

  let pageHeight: number
  let contentHeight: number
  if (ratio.height === null) {
    const tallest = effectiveGroups.reduce((max, group) => Math.max(max, groupHeight(group)), 0)
    // Grow until the theme's chrome (panel, bars, band, label, footer) leaves
    // room for the whole article on one page.
    pageHeight = Math.min(6000, Math.max(640, Math.ceil(tallest) + Math.round(bodySize * 8)))
    for (let attempt = 0; attempt < 4; attempt++) {
      const geometry = cardGeometry(theme, settings, pageWidth, pageHeight, footerHeight)
      if (geometry.content.height >= tallest) break
      pageHeight = Math.min(6000, pageHeight + Math.ceil(tallest - geometry.content.height) + 1)
    }
    contentHeight = cardGeometry(theme, settings, pageWidth, pageHeight, footerHeight).content.height
  } else {
    pageHeight = ratio.height
    contentHeight = cardGeometry(theme, settings, pageWidth, pageHeight, footerHeight).content.height
  }

  const auto = settings.pagination === 'auto'
  const pages: LaidPage[] = []
  let overflow = false
  for (const group of effectiveGroups) {
    const packed = packGroup(group, contentHeight, auto)
    overflow = overflow || packed.overflow
    for (const pageBlocks of packed.pages) pages.push({ width: pageWidth, height: pageHeight, blocks: pageBlocks })
  }
  if (!pages.length) pages.push({ width: pageWidth, height: pageHeight, blocks: [] })

  return { pages, width: pageWidth, height: pageHeight, overflow }
}
