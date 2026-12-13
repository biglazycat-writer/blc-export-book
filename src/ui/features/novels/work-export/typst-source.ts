import { bookSections, pagePlacement } from './book-structure'
import { collectJsonFigureNumbers, figureCaptionLabel } from '../../../lib/figure-caption'
import { calloutStyle, COLLAPSIBLE_DEFAULT_SUMMARY } from '../../../lib/rich-blocks'
import type {
  BookChapter,
  BookMetadata,
  FrontMatterPage,
  PageBandSettings,
  PageFooterSettings,
  PageRuleStyle,
  PdfExportSettings,
  WorkBookModel,
} from './types'
import { bandSlotTemplates, parseBandTemplate } from './page-band'
import { paperSizeMm, pdfBodyFontName } from './presets'
import {
  BOOK_COLUMN_GAP_MM,
  BOOK_FIGURE_MAX_PAGE_FRACTION,
  BOOK_MARGIN_NOTE,
  BOOK_SERIF_FONT,
  BOOK_SECTION_SIZES,
  BOOK_TOC_BAND_FILL,
  BOOK_COVER_INSET_MM,
  BOOK_COVER_RAY_FROM_DEG,
  BOOK_COVER_RAY_LIFT_MM,
  BOOK_COVER_RAY_TO_DEG,
  BOOK_COVER_RAY_COUNT,
  BOOK_COVER_RAY_FROM,
  BOOK_COVER_RAY_INNER_MM,
  BOOK_COVER_RAY_OUTER_MM,
  BOOK_COVER_RAY_TO,
  BOOK_COVER_RAY_WIDTH_MM,
  bookCoverRayColor,
  BOOK_TEMPLATES,
  BOOK_TOC_TITLE_GAP_EM,
  BOOK_VOLUME_TITLE_SIZE_EM,
  bookChapterHeading,
  bookCoverImprint,
  bookHeadingFont,
  bookNoteFont,
  bookNumberFont,
  bookSectionFont,
  bookTocCompanion,
  coverTitleLineBreaks,
  type BookTemplate,
} from './book-templates'
import { throwIfAborted } from './progress'
import { nt } from '../nt'

export type TypstJsonNode = {
  type?: string
  text?: string
  attrs?: Record<string, unknown>
  content?: TypstJsonNode[]
  marks?: { type?: string; attrs?: Record<string, unknown> }[]
}

export interface TypstAssetRef {
  /** Compiler shadow path, e.g. `/assets/img-001.png`. */
  path: string
  width: number
  height: number
}

export interface TypstRenderOptions {
  chapterOutline?: boolean
  bodyMode?: BookTemplate['bodyMode']
  /** Theme being rendered; supplies the margin-note face for marginalia layouts. */
  layout?: BookTemplate
  headingOffset: number
  contentWidthPt: number
  maxImageHeightPt?: number
  tableSizePt: number
  /** Original src → embedded picture. Returns null for missing pictures. */
  imageSrc: (src: string) => TypstAssetRef | null
  mermaidSrc: (source: string) => TypstAssetRef | null
  formulaSrc: (latex: string, display: boolean) => TypstAssetRef | null
  figureNumbers: Map<TypstJsonNode, number>
}

const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g
const PX_TO_PT = 72 / 96
const PT_PER_MM = 72 / 25.4

/** Escape user text as a complete Typst string literal. Never emit raw markup. */
export function typstString(value: unknown): string {
  const escaped = String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL_CHARS, '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t')
  return `"${escaped}"`
}

const BREAK_CHAR = /[/\\._~:?#@!$&*+=,;|%-]/
const LONG_TOKEN = /[A-Za-z0-9](?:[A-Za-z0-9/\\._~:?#@!$&*+=,;|%-]){11,}/g

/**
 * A long identifier has no line-break opportunity, so Typst paints it past the
 * table cell and past the page, and a justified line that cannot fit it is
 * stretched until the characters sit far apart. `#sym.zws` is not a break
 * this Typst honours. A soft hyphen between the pieces is, once hyphenation
 * is on, and it only draws a hyphen where the line actually breaks.
 * A plain number such as an ISBN is left whole.
 */
function text(value: unknown): string {
  const raw = String(value ?? '')
  let out = ''
  let cursor = 0
  let broke = false
  for (const match of raw.matchAll(LONG_TOKEN)) {
    const token = match[0]
    const index = match.index ?? 0
    if (!BREAK_CHAR.test(token) && token.length < 24) continue
    if (index > cursor) out += textPiece(raw.slice(cursor, index))
    out += breakableToken(token)
    cursor = index + token.length
    broke = true
  }
  if (!broke) return textPiece(raw)
  if (cursor < raw.length) out += textPiece(raw.slice(cursor))
  return out
}

function textPiece(value: string): string {
  return value ? `#text(${typstString(value)})` : ''
}

function breakableToken(token: string): string {
  const parts: string[] = []
  let buf = ''
  const flush = () => {
    if (!buf) return
    if (buf.length > 8) {
      for (let index = 0; index < buf.length; index += 8) parts.push(buf.slice(index, index + 8))
    } else {
      parts.push(buf)
    }
    buf = ''
  }
  for (const char of token) {
    buf += char
    if (BREAK_CHAR.test(char)) flush()
  }
  flush()
  return parts.filter(Boolean).map((part) => textPiece(part)).join('#text("\\u{ad}")')
}

function textOf(node: TypstJsonNode | null | undefined): string {
  if (!node) return ''
  if (typeof node.text === 'string') return node.text
  return (node.content || []).map(textOf).join('')
}

function safeLinkHref(value: unknown): string | null {
  const href = String(value ?? '').trim()
  if (!href || /[\u0000-\u0020]/.test(href)) return null
  if (/^https?:\/\//i.test(href) || /^mailto:/i.test(href)) return href
  return null
}

function renderText(node: TypstJsonNode): string {
  const raw = typeof node.text === 'string' ? node.text : ''
  if (!raw) return ''
  const names = (node.marks || []).map((mark) => mark?.type || '')
  let source: string
  if (names.includes('code')) {
    // Inline code is one unbreakable box. Keep the monospace pieces, and put
    // the soft hyphen outside them so a long URL can still wrap in a cell.
    source = text(raw).replace(/#text\("((?:\\.|[^"\\])*)"\)/g, (full, inner: string) =>
      inner === '\\u{ad}' ? full : `#raw("${inner}")`)
  } else {
    source = raw
      .split('\n')
      .map((line, index) => `${index > 0 ? '#linebreak()' : ''}${text(line)}`)
      .join('')
  }
  if (names.includes('highlight')) source = `#highlight[${source}]`
  if (names.includes('underline')) source = `#underline[${source}]`
  if (names.includes('strike')) source = `#strike[${source}]`
  if (names.includes('italic')) source = `#emph[${source}]`
  if (names.includes('bold')) source = `#strong[${source}]`
  if (names.includes('superscript')) source = `#super[${source}]`
  if (names.includes('subscript')) source = `#sub[${source}]`

  const link = (node.marks || []).find((mark) => mark?.type === 'link')
  if (link) {
    const href = safeLinkHref(link.attrs?.href)
    if (href) source = `#link(${typstString(href)})[${source}]`
  }
  return source
}

function imageBox(ref: TypstAssetRef, contentWidthPt: number, maxHeightPt: number, displayWidth?: number) {
  const sourceWidth = ref.width > 0 ? ref.width * PX_TO_PT : contentWidthPt
  const naturalWidth = displayWidth && displayWidth > 0 ? displayWidth * PX_TO_PT : sourceWidth
  const ratio = ref.width > 0 && ref.height > 0 ? ref.height / ref.width : 0.62
  const naturalHeight = naturalWidth * ratio
  const scale = Math.min(1, contentWidthPt / naturalWidth, maxHeightPt / naturalHeight)
  return { width: Math.max(0.1, naturalWidth * scale), height: Math.max(0.1, naturalHeight * scale) }
}

function imageCall(ref: TypstAssetRef, options: TypstRenderOptions): string {
  return imageMarkup(ref, imageBox(ref, options.contentWidthPt, options.maxImageHeightPt ?? options.contentWidthPt), '图片')
}

function imageMarkup(ref: TypstAssetRef, box: { width: number; height: number }, alt: string): string {
  return `#image(${typstString(ref.path)}, width: ${pt(box.width)}, height: ${pt(box.height)}, fit: "contain", alt: ${typstString(alt)})`
}

function missingImage(alt: string): string {
  return `#block(width: 100%, fill: luma(242), inset: 10pt, radius: 2pt)[#align(center)[#text(fill: luma(110))[#text(${typstString(`[图片缺失：${alt || '图片'}]`)})]]]`
}

function renderFormula(node: TypstJsonNode, options: TypstRenderOptions): string {
  const latex = String(node.attrs?.latex || '')
  if (!latex) return ''
  const display = Boolean(node.attrs?.displayMode)
  const ref = options.formulaSrc(latex, display)
  if (ref) {
    if (display) {
      return `#block(above: 0.7em, below: 0.7em, width: 100%)[#align(center)[${imageCall(ref, options)}]]`
    }
    return `#image(${typstString(ref.path)}, height: 1.15em, alt: "公式")`
  }
  const fallback = display ? `$$${latex}$$` : `$${latex}$`
  if (display) {
    return `#block(width: 100%)[#set par(first-line-indent: 0em)\n#raw(${typstString(fallback)}, block: true)]`
  }
  return `#raw(${typstString(fallback)})`
}

function renderInline(node: TypstJsonNode, options: TypstRenderOptions): string {
  if (!node) return ''
  if (node.type === 'text') return renderText(node)
  if (node.type === 'hardBreak') return '#linebreak()'
  if (node.type === 'formula') return renderFormula(node, options)
  return (node.content || []).map((child) => renderInline(child, options)).join('')
}

function renderImage(
  node: TypstJsonNode,
  options: TypstRenderOptions,
  topLevel = false,
  availableWidthPt = options.contentWidthPt,
): string {
  const src = typeof node.attrs?.src === 'string' ? node.attrs.src : ''
  const alt = String(node.attrs?.alt || '图片')
  const ref = src ? options.imageSrc(src) : null
  if (!ref) return missingImage(alt)
  const caption = figureCaptionLabel(node.attrs?.caption, options.figureNumbers.get(node) ?? null)
  const maxHeight = options.maxImageHeightPt ?? options.contentWidthPt
  const requestedWidth = Number(node.attrs?.width)
  const box = imageBox(ref, availableWidthPt, maxHeight, Number.isFinite(requestedWidth) ? requestedWidth : undefined)
  const image = imageMarkup(ref, box, alt)
  if (caption && topLevel && options.bodyMode === 'marginalia') {
    const layout = options.layout
    const noteFont = pdfFontTuple([layout ? bookNoteFont(layout) : BOOK_SERIF_FONT, 'Noto Emoji', BOOK_SERIF_FONT])
    const noteColor = layout?.muted ?? '#586159'
    const note = `[#set par(first-line-indent: 0em, justify: false, leading: 0.52em)
      #text(font: ${noteFont}, size: 0.8em, fill: rgb("${noteColor}"))[${text(caption)}]]`
    const imageCell = `[${image}]`
    const noteGrid = (imageFirst: boolean) => imageFirst
      ? `grid(columns: (${options.contentWidthPt}pt, ${BOOK_MARGIN_NOTE.widthMm}mm), column-gutter: ${BOOK_MARGIN_NOTE.gapMm}mm, align: (center + top, left + top), ${imageCell}, ${note})`
      : `grid(columns: (${BOOK_MARGIN_NOTE.widthMm}mm, ${options.contentWidthPt}pt), column-gutter: ${BOOK_MARGIN_NOTE.gapMm}mm, align: (left + top, center + top), ${note}, ${imageCell})`
    return `#block(above: 1em, below: 1em, width: 100%)[#context {
      if calc.even(here().page()) {
        pad(left: -${BOOK_MARGIN_NOTE.widthMm + BOOK_MARGIN_NOTE.gapMm}mm)[#${noteGrid(false)}]
      } else {
        ${noteGrid(true)}
      }
    }]`
  }
  const placement = topLevel && options.bodyMode !== 'marginalia' && box.height >= maxHeight * 0.7 ? ', placement: auto' : ''
  const captionArg = caption ? `, caption: [${text(caption)}]` : ''
  return `#figure(${image.slice(1)}${captionArg}, numbering: none${placement})`
}

function renderImageGrid(nodes: TypstJsonNode[], options: TypstRenderOptions): string {
  const columns = nodes.length === 2 || nodes.length === 4 ? 2 : 3
  const gutterPt = 8
  const cellWidthPt = (options.contentWidthPt - gutterPt * (columns - 1)) / columns
  const cells = nodes.map((node) => {
    const src = typeof node.attrs?.src === 'string' ? node.attrs.src : ''
    const alt = String(node.attrs?.alt || '图片')
    const ref = src ? options.imageSrc(src) : null
    if (!ref) return `[${missingImage(alt)}]`
    const caption = figureCaptionLabel(node.attrs?.caption, options.figureNumbers.get(node) ?? null)
    const requestedWidth = Number(node.attrs?.width)
    const maxHeight = options.maxImageHeightPt ?? options.contentWidthPt
    const box = imageBox(
      ref,
      cellWidthPt,
      maxHeight,
      Number.isFinite(requestedWidth) ? requestedWidth : undefined,
    )
    const image = imageMarkup(ref, box, alt)
    const captionArg = caption ? `, caption: [${text(caption)}]` : ''
    return `[#figure(${image.slice(1)}${captionArg}, numbering: none)]`
  })
  const columnSpec = Array.from({ length: columns }, () => '1fr').join(', ')
  return `#block(above: 0.8em, below: 0.8em, width: 100%)[#grid(
    columns: (${columnSpec}),
    column-gutter: ${gutterPt}pt,
    row-gutter: 10pt,
    align: center + top,
    ${cells.join(', ')},
  )]`
}

function renderList(node: TypstJsonNode, options: TypstRenderOptions, ordered: boolean): string {
  const items = node.content || []
  const calls = items.map((item) => {
    const checked = item.attrs?.checked
    // A plain space after a drawn box collapses; the gap has to be explicit.
    const task = typeof checked === 'boolean' ? `${taskMarker(checked)}#h(0.35em)` : ''
    const body = (item.content || [])
      .map((child) => renderBlock(child, options))
      .join('\n\n')
    // A list item is not an indented paragraph, so the document's first-line
    // indent is cancelled inside the item. Cancelling it here rather than
    // around the list keeps the list → item → list chain intact, which is what
    // Typst counts nesting depth from: wrapped in a block, a sub-list prints at
    // its parent's indent and reuses the parent's marker.
    return `[#set par(first-line-indent: 0em)\n${task}${body || text('')}]`
  })
  const start = Number(node.attrs?.start)
  const head = ordered
    ? `#enum(${Number.isFinite(start) && start > 1 ? `start: ${Math.round(start)}, ` : ''}${calls.join(', ')})`
    : `#list(${calls.join(', ')})`
  // A checklist carries its own box, so the bullet is suppressed and the body
  // sits at the margin instead of at a marker indent.
  if (node.type === 'taskList') {
    return `#[#set list(indent: 0.2em, body-indent: 0.2em, spacing: 0.3em, marker: none)\n${head}]`
  }
  return head
}

function cellSource(cell: TypstJsonNode, options: TypstRenderOptions, header: boolean): string {
  const body = (cell.content || []).map((child) => renderBlock(child, options)).join('\n\n')
  const content = body || text('')
  const wrapped = header ? `#strong[${content}]` : content
  const params: string[] = []
  // A faint header band separates the head from the body without a heavy rule.
  if (header) params.push('fill: luma(247)')
  const colspan = Number(cell.attrs?.colspan)
  const rowspan = Number(cell.attrs?.rowspan)
  if (Number.isFinite(colspan) && colspan > 1) params.push(`colspan: ${Math.round(colspan)}`)
  if (Number.isFinite(rowspan) && rowspan > 1) params.push(`rowspan: ${Math.round(rowspan)}`)
  if (params.length > 0) return `table.cell(${params.join(', ')})[${wrapped}]`
  return `[${wrapped}]`
}

function renderTable(node: TypstJsonNode, options: TypstRenderOptions): string {
  const rows = node.content || []
  if (rows.length === 0) return ''
  const headerCount = rows.findIndex((row) =>
    (row.content || []).every((cell) => cell.type !== 'tableHeader'),
  )
  const headRows = headerCount === -1 ? rows : rows.slice(0, headerCount)
  const bodyRows = headerCount === -1 ? [] : rows.slice(headerCount)
  let columns = 1
  for (const row of rows) {
    const width = (row.content || []).reduce(
      (sum, cell) => sum + Math.max(1, Number(cell.attrs?.colspan) || 1),
      0,
    )
    columns = Math.max(columns, width)
  }
  const renderRow = (row: TypstJsonNode, header: boolean) =>
    (row.content || []).map((cell) => cellSource(cell, options, header)).join(', ')
  const parts: string[] = []
  if (headRows.length > 0) {
    parts.push(`table.header(${headRows.map((row) => renderRow(row, true)).join(', ')})`)
  }
  for (const row of bodyRows) parts.push(renderRow(row, false))
  // Equal columns that fill the measure: a content-sized table is centred by
  // Typst and leaves an uneven gap at the right edge of the page.
  const columnSpec = Array.from({ length: columns }, () => '1fr').join(', ')
  return `#block(width: 100%, above: 0.9em, below: 0.9em)[#set par(first-line-indent: 0em, spacing: 0.35em, justify: false)\n#set text(size: ${options.tableSizePt}pt, hyphenate: true)\n#align(left)[#table(columns: (${columnSpec}), stroke: 0.5pt + luma(200), inset: (x: 7pt, y: 5.5pt), ${parts.join(', ')})]]`
}

function renderBlock(node: TypstJsonNode, options: TypstRenderOptions, topLevel = false): string {
  if (!node) return ''
  switch (node.type) {
    case 'heading': {
      const level = Math.min(6, Math.max(1, Number(node.attrs?.level || 1) + options.headingOffset))
      const body = renderInline(node, options)
      const align = node.attrs?.textAlign
      const content =
        align === 'center' || align === 'right'
          ? `#align(${align})[${body || text('')}]`
          : body || text('')
      const outline = options.chapterOutline ? 'outlined: false, bookmarked: true' : 'outlined: true'
      return `#heading(level: ${level}, ${outline})[${content}]`
    }
    case 'paragraph': {
      const body = renderInline(node, options) || text('')
      const align = node.attrs?.textAlign
      const indent = Number(node.attrs?.indent)
      const rules: string[] = []
      if (align === 'center' || align === 'right') {
        rules.push('#set par(first-line-indent: 0em)')
      } else if (align === 'left') {
        rules.push('#set par(justify: false)')
      } else if (align === 'justify') {
        rules.push('#set par(justify: true)')
      }
      if (Number.isFinite(indent) && indent > 0) {
        rules.push(`#set par(first-line-indent: ${Math.min(10, Math.round(indent))}em)`)
      }
      let source = body
      if (rules.length > 0) {
        source = `#block(width: 100%)[${rules.join('\n')}\n${body}]`
      }
      if (align === 'center' || align === 'right') source = `#align(${align})[${source}]`
      return source
    }
    case 'horizontalRule':
      return '#line(length: 100%, stroke: 0.5pt + luma(180))'
    case 'hardBreak':
      return '#linebreak()'
    case 'blockquote': {
      const body = (node.content || []).map((child) => renderBlock(child, options)).join('\n\n')
      return `#block(width: 100%, inset: (left: 12pt), stroke: (left: 2pt + luma(180)), above: 0.8em, below: 0.8em)[#set par(first-line-indent: 0em, spacing: 0.55em)\n${body}]`
    }
    case 'bulletList':
      return renderList(node, options, false)
    case 'orderedList':
      return renderList(node, options, true)
    case 'taskList':
      return renderList(node, options, false)
    case 'listItem':
    case 'taskItem':
      return (node.content || []).map((child) => renderBlock(child, options)).join('\n\n')
    case 'codeBlock': {
      const source = textOf(node)
      if (String(node.attrs?.language || '').toLowerCase() === 'mermaid') {
        const ref = options.mermaidSrc(source.trim())
        if (ref) {
          return `#block(above: 0.8em, below: 0.8em, width: 100%)[#align(center)[${imageCall(ref, options)}]]`
        }
      }
      const language = String(node.attrs?.language || '').toLowerCase().replace(/[^a-z0-9_+-]/g, '')
      const raw = language
        ? `#raw(${typstString(source)}, lang: ${typstString(language)}, block: true)`
        : `#raw(${typstString(source)}, block: true)`
      // `raw(block: true)` centres itself; code has to start at the block's
      // left edge like every other line on the page. Its size comes from the
      // `show raw` rules, not from a local `#text`, because Typst multiplies a
      // raw element's size by 0.8 on its own.
      return `#block(width: 100%, fill: luma(246), inset: (x: 9pt, y: 7pt), radius: 2pt, above: 0.85em, below: 0.85em)[#set par(first-line-indent: 0em, leading: 0.55em, justify: false)\n#align(left)[${raw}]]`
    }
    case 'table':
      return renderTable(node, options)
    case 'image':
    case 'resizableImage':
      return renderImage(node, options, topLevel)
    case 'mediaRow': {
      const children = (node.content || []).flatMap((cell) => cell.content || [])
      const images = children.filter(
        (child) => child.type === 'image' || child.type === 'resizableImage',
      )
      if (images.length >= 2 && images.length === children.length) {
        return renderImageGrid(images, options)
      }
      return children.map((child) => renderBlock(child, options)).filter(Boolean).join('\n\n')
    }
    case 'pageBreak':
      return '#pagebreak()'
    case 'callout': {
      const style = calloutStyle(node.attrs?.kind)
      const body = (node.content || []).map((child) => renderBlock(child, options)).join('\n\n')
      return `#block(width: 100%, fill: rgb("${style.background}"), stroke: (left: 3pt + rgb("${style.accent}")), inset: 10pt, radius: 3pt, above: 0.9em, below: 0.9em)[#set par(first-line-indent: 0em, spacing: 0.5em)\n#text(weight: "bold", fill: rgb("${style.accent}"))[${text(style.label)}]${body ? `\n#parbreak()\n${body}` : ''}]`
    }
    case 'collapsible': {
      const children = node.content || []
      const summary = children[0]?.type === 'collapsibleSummary' ? textOf(children[0]).trim() : ''
      const body = children
        .filter((child) => child.type !== 'collapsibleSummary')
        .map((child) => renderBlock(child, options))
        .join('\n\n')
      return `#block(width: 100%, stroke: 0.5pt + luma(185), inset: 10pt, radius: 3pt, above: 0.9em, below: 0.9em)[#set par(first-line-indent: 0em, spacing: 0.5em)\n#text(weight: "bold")[${text(summary || COLLAPSIBLE_DEFAULT_SUMMARY)}]${body ? `\n#parbreak()\n${body}` : ''}]`
    }
    case 'formula':
      return renderFormula(node, options)
    case 'flowCanvas':
      return `#block(width: 100%, fill: luma(245), inset: 10pt, radius: 2pt)[#align(center)[#text(fill: luma(110))[#text(${typstString(`[流程画布] ${String(node.attrs?.title || '未命名画布')}`)})]]]`
    case 'mindMapEmbed':
      return `#block(width: 100%, fill: luma(245), inset: 10pt, radius: 2pt)[#align(center)[#text(fill: luma(110))[#text(${typstString(`[思维导图] ${String(node.attrs?.title || '未命名思维导图')}`)})]]]`
    case 'tocBlock':
      return ''
    case 'text':
      return renderText(node)
    default:
      return (node.content || []).map((child) => renderBlock(child, options)).join('\n\n')
  }
}

export function renderDocTypst(
  doc: TypstJsonNode | null | undefined,
  options: TypstRenderOptions,
): string {
  if (!doc) return ''
  const nodes = doc.content || []
  const blocks: string[] = []
  for (let index = 0; index < nodes.length;) {
    const node = nodes[index]
    const image = node.type === 'image' || node.type === 'resizableImage'
    if (!image || options.bodyMode === 'marginalia') {
      const block = renderBlock(node, options, true)
      if (block) blocks.push(block)
      index += 1
      continue
    }
    let end = index + 1
    while (end < nodes.length) {
      const next = nodes[end]
      if (next.type !== 'image' && next.type !== 'resizableImage') break
      end += 1
    }
    const group = nodes.slice(index, end)
    blocks.push(group.length > 1 ? renderImageGrid(group, options) : renderImage(node, options, true))
    index = end
  }
  if (options.bodyMode !== 'columns') return blocks.join('\n\n')

  // One column container per page. Closing it at every heading made Typst fill
  // only the left column of each section: this Typst version does not balance
  // `columns`, so a short section printed as a single column and the next
  // heading skipped the empty right half. A continuous container fills both
  // columns on every page, and headings stay inside the flow.
  //
  // An explicit page break cannot live inside a `columns` container ("page
  // breaks are not allowed inside of containers"), so the body is split there
  // and the break is emitted between two containers.
  const parts: string[] = []
  let segment: string[] = []
  const flush = () => {
    if (segment.length === 0) return
    parts.push(`#columns(2, gutter: ${BOOK_COLUMN_GAP_MM}mm)[\n${segment.join('\n\n')}\n]`)
    segment = []
  }
  for (const block of blocks) {
    if (block === '#pagebreak()') {
      flush()
      parts.push(block)
    } else {
      segment.push(block)
    }
  }
  flush()
  while (parts[0] === '#pagebreak()') parts.shift()
  while (parts.at(-1) === '#pagebreak()') parts.pop()
  return parts.join('\n\n')
}

export function collectTypstFigureNumbers(book: {
  chapters: { doc: Record<string, unknown> }[]
}): Map<TypstJsonNode, number> {
  const content = book.chapters.flatMap((chapter) =>
    Array.isArray(chapter.doc.content) ? (chapter.doc.content as TypstJsonNode[]) : [],
  )
  return collectJsonFigureNumbers({ type: 'doc', content }) as Map<TypstJsonNode, number>
}

export interface BuildTypstBookSourceInput {
  book: WorkBookModel
  settings: PdfExportSettings
  contentWidthPt: number
  includeSynopsis?: boolean
  coverPath?: string | null
  pagePaths?: Map<string, string>
  /** Header logo registered as a compiler asset. */
  branding?: TypstBrandingAsset | null
  imageSrc: (src: string) => TypstAssetRef | null
  mermaidSrc: (source: string) => TypstAssetRef | null
  formulaSrc: (latex: string, display: boolean) => TypstAssetRef | null
  signal?: AbortSignal
  onChapter?: (done: number, total: number) => void
}

export interface TypstChapterFile {
  path: string
  source: string
}

export interface TypstBookSource {
  main: string
  chapters: TypstChapterFile[]
}

function pad(value: number, length: number): string {
  return String(value).padStart(length, '0')
}

function paperArg(settings: PdfExportSettings): string {
  // 16开 is not one of Typst's named papers. `paper: (width: ..., height: ...)`
  // is rejected ("found dictionary"); the size has to be two page arguments.
  if (settings.paper === '16k') return 'width: 185mm, height: 260mm'
  // Typst has no paper named "b5". The size this app calls B5 is ISO B5 (176×250).
  const name = settings.paper === 'b5' ? 'iso-b5' : settings.paper
  return `paper: ${typstString(name)}`
}

function mm(value: number): string {
  return `${Math.round(value * 10) / 10}mm`
}

function frontMargin(settings: PdfExportSettings): string {
  const { top, bottom, inside, outside } = settings.marginsMm
  const right = BOOK_TEMPLATES[settings.templateId].bodyMode === 'marginalia' ? inside : outside
  return `(top: ${mm(top)}, bottom: ${mm(bottom)}, left: ${mm(inside)}, right: ${mm(right)})`
}

function bodyMargin(settings: PdfExportSettings): string {
  const { top, bottom, inside, outside } = settings.marginsMm
  const binding = inside + Math.max(0, settings.gutterMm)
  return `(top: ${mm(top)}, bottom: ${mm(bottom)}, inside: ${mm(binding)}, outside: ${mm(outside)})`
}

export interface TypstWatermarkStyle {
  /** `#rrggbb`，非法值退回默认浅灰。 */
  color?: string
  /** 0–1；Typst 用 `transparentize` 表达，传进来的是不透明度。 */
  opacity?: number
  /** pt。 */
  fontSize?: number
  /** 度，顺时针为正。 */
  angle?: number
}

function watermarkArg(settings: PdfExportSettings, style?: TypstWatermarkStyle): string | null {
  const text = settings.watermark.trim()
  if (!text) return null
  const color = /^#[0-9a-f]{6}$/i.test(style?.color || '') ? style!.color! : null
  const opacity = Math.min(0.5, Math.max(0.04, style?.opacity ?? 0.16))
  const size = Math.min(96, Math.max(16, style?.fontSize ?? 60))
  const angle = Math.min(75, Math.max(-75, style?.angle ?? -30))
  const fill = color ? `rgb("${color}").transparentize(${(1 - opacity).toFixed(2)})` : 'luma(225)'
  return `place(center + horizon, rotate(${angle}deg, text(size: ${size}pt, fill: ${fill})[${typstString(text)}]))`
}

export interface TypstBrandingAsset {
  /** Compiler shadow path of the header logo. */
  path: string
  heightMm: number
}

/**
 * Header/footer layout shared by the book and single-chapter exports: three
 * equal columns, an optional rule on the side facing the text, and a page
 * counter. Metadata tokens are resolved here; `{page}` / `{pages}` become the
 * Typst page counter so the number stays live in the reader.
 */
function bandTemplateSource(template: string, meta: BookMetadata): string {
  return parseBandTemplate(template, meta)
    .map((segment) => {
      if (segment.kind === 'text') return text(segment.text)
      if (segment.kind === 'page') return '#counter(page).display()'
      return '#counter(page).final().first()'
    })
    .join('')
}

function bandRule(style: PageRuleStyle): string {
  if (style === 'none') return ''
  if (style === 'dashed') {
    return '#line(length: 100%, stroke: (paint: luma(190), thickness: 0.5pt, dash: "dashed"))'
  }
  if (style === 'double') {
    return '#stack(spacing: 2pt, line(length: 100%, stroke: 0.5pt + luma(190)), line(length: 100%, stroke: 0.5pt + luma(190)))'
  }
  return '#line(length: 100%, stroke: 0.5pt + luma(190))'
}

function logoCall(logo: TypstBrandingAsset | null | undefined): string {
  if (!logo) return ''
  const height = Math.min(30, Math.max(3, logo.heightMm))
  return `#image(${typstString(logo.path)}, height: ${mm(height)})`
}

function pageBandArg(
  band: PageBandSettings,
  meta: BookMetadata,
  kind: 'header' | 'footer',
  layout: BookTemplate,
  logo?: TypstBrandingAsset | null,
): string | null {
  if (!band.enabled) return null

  const slots = bandSlotTemplates(
    band,
    kind === 'footer'
      ? {
          position: (band as PageFooterSettings).pageNumberPosition,
          format: (band as PageFooterSettings).pageNumberFormat,
        }
      : undefined,
  )

  const logoMarkup = logoCall(logo)
  const left = bandTemplateSource(slots.left, meta)
  const cells = [
    logoMarkup && left ? `${logoMarkup}#h(0.6em)${left}` : logoMarkup || left,
    bandTemplateSource(slots.center, meta),
    bandTemplateSource(slots.right, meta),
  ]
  const empty = cells.every((cell) => !cell)
  if (empty) return null

  // An empty slot used to keep a full third of the measure, so a title wrapped
  // onto two lines while the rest of the band sat blank, and a slot that could
  // not shrink pushed the band past the page edge. The longest slot takes the
  // leftover width; an empty one takes none.
  const weights = [
    (logoMarkup ? 4 : 0) + bandPlainLength(slots.left, meta),
    bandPlainLength(slots.center, meta),
    bandPlainLength(slots.right, meta),
  ]
  const widest = Math.max(...weights)
  const columns = weights.map((weight) => (weight <= 0 ? '0pt' : weight === widest ? '1fr' : 'auto')).join(', ')
  const grid = `#grid(columns: (${columns}), column-gutter: 0.9em, align(left)[${cells[0]}], align(center)[${cells[1]}], align(right)[${cells[2]}])`
  const rule = bandRule(band.separator)
  // The rule sits under the words. Justify must be turned off inside the
  // content: a set in the code block is overridden by the body's paragraph
  // settings, and a full-width cell then stretches a short title apart.
  const body = rule
    ? (kind === 'header' ? `${grid}\n#v(2pt)\n${rule}` : `${rule}\n#v(2pt)\n${grid}`)
    : grid
  return `${kind}: context {
    set text(font: ${pdfFontTuple([bookNumberFont(layout), BOOK_SERIF_FONT])}, size: 9pt, fill: luma(105))
    block(width: 100%)[
      #set par(justify: false, first-line-indent: 0em, spacing: 0.2em)
      ${body}
    ]
  }`
}

function runningText(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

function bookPageBands(book: WorkBookModel, settings: PdfExportSettings) {
  const layout = BOOK_TEMPLATES[settings.templateId]
  const numberFont = pdfFontTuple([bookNumberFont(layout), BOOK_SERIF_FONT])
  const style = layout.runningStyle
  const title = typstString(runningText(book.meta.title))
  const headerSetup = `
    let physical-page = here().page()
    let opening = query(<book-chapter>).find(it => it.location().page() == physical-page)
    let previous = query(selector(<book-chapter>).before(here())).at(-1, default: none)
    let chapter = if opening != none { opening } else { previous }
    let fit = value => layout(size => {
      let natural = measure(text(value))
      let scale = if natural.width > 0pt { calc.min(1, size.width / natural.width) } else { 1 }
      text(size: 8.5pt * scale, value)
    })
  `
  let header = ''
  let footer = ''
  if (style === 'centered-chapter') {
    header = `
      align(center, fit(if chapter == none { ${title} } else { chapter.value }))
      v(2pt)
      line(length: 100%, stroke: 0.5pt + rgb("${layout.rule}"))
    `
  } else if (style === 'title-and-chapter' || style === 'editorial') {
    header = `
      layout(size => {
        let gap = 8.5pt
        let title-width = calc.min(measure(text(${title})).width, (size.width - gap) / 2)
        grid(
          columns: (title-width, 1fr),
          column-gutter: gap,
          align(left, fit(${title})),
          align(right, fit(if chapter == none { [] } else { chapter.value })),
        )
      })
      v(2pt)
      line(length: 100%, stroke: 0.5pt + rgb("${layout.rule}"))
    `
    if (style === 'editorial') {
      footer = `footer: context {
        align(right, box(fill: rgb("${layout.accent}"), inset: (x: 0.6em, y: 0.22em),
          text(font: ${numberFont}, size: 9pt, fill: white, weight: "bold", counter(page).display())))
      }`
    }
  } else if (style === 'outer-folio') {
    header = `
      let last-body = query(selector(<book-chapter-end>).before(here())).at(-1, default: none)
      let next-opening = query(selector(<book-chapter>).after(here())).at(0, default: none)
      let blank = (next-opening != none and next-opening.location().page() > physical-page
        and last-body != none and last-body.location().page() < physical-page)
      if opening != none or chapter == none or blank { return }
      let even = calc.even(physical-page)
      grid(
        columns: (2em, 1fr, 2em),
        if even { counter(page).display() } else { [] },
        align(center, fit(if even { text(style: "italic", ${typstString(runningText(book.meta.author || book.meta.title))}) }
          else { smallcaps(${title}) })),
        align(right, if even { [] } else { counter(page).display() }),
      )
    `
    footer = 'footer: none'
  }
  return {
    header: header && settings.header.enabled ? `header: context {
      set par(justify: false, first-line-indent: 0em)
      set text(font: ${numberFont}, size: 8.5pt, fill: rgb("${layout.muted}"))
      ${headerSetup}
      ${header}
    }` : null,
    footer: footer && settings.footer.enabled ? footer : null,
  }
}

function bandPlainLength(template: string, meta: BookMetadata): number {
  return parseBandTemplate(template, meta).reduce(
    (sum, segment) => sum + (segment.kind === 'text' ? segment.text.length : 2),
    0,
  )
}

function pageArgs(parts: Array<string | null | false | undefined>): string {
  return parts.filter((part): part is string => Boolean(part)).join(', ')
}

function parseDate(value: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim())
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const date = new Date(Date.UTC(year, month - 1, day))
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null
  }
  return { year, month, day }
}

function typstLanguage(language: string): { lang: string; region?: string } {
  const [lang, region] = String(language || '')
    .trim()
    .toLowerCase()
    .split('-')
  return {
    lang: /^[a-z]{2,3}$/.test(lang) ? lang : 'zh',
    region: region && /^[a-z]{2}$/.test(region) ? region : lang === 'zh' ? 'cn' : undefined,
  }
}

function documentSource(book: WorkBookModel): string {
  const meta = book.meta
  const args: string[] = [`title: ${typstString(meta.title)}`]
  if (meta.author) args.push(`author: ${typstString(meta.author)}`)
  if (meta.keywords.length > 0) {
    args.push(`keywords: (${meta.keywords.map(typstString).join(', ')},)`)
  }
  const date = parseDate(meta.publicationDate)
  if (date) {
    args.push(`date: datetime(year: ${date.year}, month: ${date.month}, day: ${date.day})`)
  }
  return `#set document(${args.join(', ')})`
}

/**
 * Typst measures a line box from the tallest glyph's box, and Noto Serif SC
 * reports 0.73em, so the baseline pitch is `0.73em + par.leading`. `lineSpacing`
 * is a line-height multiplier (1.5 = one and a half lines), therefore the
 * leading is the *difference* between the two — passing the multiplier straight
 * to `leading` yields 2.4 lines for a 1.7 setting.
 */
const LINE_BOX_EM = 0.73

interface LineMetrics {
  /** Target baseline-to-baseline distance in points. */
  pitch: number
  /** `par.leading`, in em. */
  leading: number
  /** `par.spacing`, in em. */
  spacing: number
}

function lineMetrics(settings: PdfExportSettings): LineMetrics {
  const leading = Math.round(Math.max(0.2, settings.lineSpacing - LINE_BOX_EM) * 100) / 100
  return {
    pitch: settings.bodySizePt * settings.lineSpacing,
    leading,
    // A paragraph break needs at least one full pitch, otherwise it reads
    // tighter than a line break. The extra 0.25em keeps the break visible
    // when paragraphs are not indented.
    spacing: Math.round((leading + BOOK_TEMPLATES[settings.templateId].paragraphGapEm) * 100) / 100,
  }
}

function pt(value: number): string {
  return `${Math.round(value * 10) / 10}pt`
}

function pdfFontTuple(names: string[]): string {
  const unique: string[] = []
  for (const name of names) {
    if (name && !unique.includes(name)) unique.push(name)
  }
  return `(${unique.map((name) => typstString(name)).join(', ')})`
}

function pdfTextFont(settings: PdfExportSettings): string {
  const body = pdfBodyFontName(settings.bodyFont)
  return pdfFontTuple([body, 'Noto Emoji', 'Noto Serif SC'])
}

function pdfRawFont(settings: PdfExportSettings): string {
  const body = pdfBodyFontName(settings.bodyFont)
  return pdfFontTuple(['Noto Sans Mono', 'Noto Emoji', body, 'Noto Serif SC'])
}

function headingShows(settings: PdfExportSettings, chapterLevel = 1, book = false): string {
  const layout = BOOK_TEMPLATES[settings.templateId]
  const { pitch } = lineMetrics(settings)
  return Array.from({ length: 6 }, (_, index) => {
    const level = index + 1
    const chapter = level === chapterLevel
    if (book && chapter && layout.chapterStyle !== 'plain') return ''
    const sizeEm = chapter ? layout.chapterSizeEm
      : level < chapterLevel ? BOOK_VOLUME_TITLE_SIZE_EM
      : BOOK_SECTION_SIZES[level - chapterLevel - 1] ?? 1.14
    const align = level <= chapterLevel ? layout.align : 'left'
    const above = chapter ? '0pt' : pt(pitch * 1.1)
    const below = chapter ? pt(settings.bodySizePt * layout.chapterBottomEm) : pt(pitch * 0.5)
    const inset = chapter ? `#v(${pt(settings.bodySizePt * layout.chapterTopEm)})\n` : ''
    const color = level <= chapterLevel ? layout.accent : layout.foreground
    const font = pdfFontTuple([level <= chapterLevel ? bookHeadingFont(layout) : bookSectionFont(layout), settings.bodyFont, 'Noto Emoji', BOOK_SERIF_FONT])
    const rule = chapter && layout.bodyMode === 'columns' ? `\n#v(0.7em)\n#line(length: 100%, stroke: 0.55pt + rgb("${layout.rule}"))` : ''
    const block = `block(above: ${above}, below: ${below}, width: 100%, sticky: true)[${inset}#set par(leading: 0.45em, justify: false, first-line-indent: 0em)\n#align(${align})[#text(font: ${font}, size: ${pt(settings.bodySizePt * sizeEm)}, fill: rgb("${color}"), weight: "bold")[#it.body]]${rule}]`
    // The front matter and the contents title are bookmark-only headings: their
    // text is hidden, so the block above would print nothing but the chapter
    // rule — a stray line under 目录 and on every front matter page.
    const show = rule ? `if it.outlined { ${block} } else { it }` : block
    return `#show heading.where(level: ${level}): it => ${show}`
  }).filter(Boolean).join('\n')
}

function chapterOpeningRule(settings: PdfExportSettings, chapterLevel: number): string {
  const layout = BOOK_TEMPLATES[settings.templateId]
  if (layout.chapterStyle === 'plain') return ''
  const size = pt(settings.bodySizePt * layout.chapterSizeEm)
  const below = pt(settings.bodySizePt * layout.chapterBottomEm)
  const font = pdfFontTuple([bookHeadingFont(layout), settings.bodyFont, 'Noto Emoji', BOOK_SERIF_FONT])
  const numberFont = pdfFontTuple([bookNumberFont(layout), BOOK_SERIF_FONT])
  // Keep the complete source title in the native heading for the outline and bookmarks.
  const opening = layout.chapterStyle === 'ruled'
    ? `
      #v(${pt(settings.bodySizePt * layout.chapterTopEm)})
      #if lead != "" [#text(font: ${numberFont}, size: 11pt, fill: rgb("${layout.accent}"), lead)#v(5mm)]
      #text(size: ${size}, fill: rgb("${layout.foreground}"), caption)
      #v(5mm)
      #line(length: 100%, stroke: 0.6pt + rgb("${layout.rule}"))
    `
    : `
      #block(width: 100%, inset: (x: 1.4em, y: 1.3em),
        fill: gradient.linear(rgb("${layout.accent}"), rgb("#fae5ea")))[
        #if lead != "" [#text(font: ${numberFont}, size: 1.5em, fill: white, lead)#v(0.65em)]
        #align(right)[#block(width: 80%, fill: rgb("${layout.accent}"),
          radius: 1em, inset: (x: 0.85em, y: 0.5em))[
          #text(size: ${size}, fill: white, caption)
        ]]
      ]
    `
  return `#show heading.where(level: ${chapterLevel}): it => {
    if type(it.supplement) != content or it.supplement.func() != metadata { return it }
    let (lead, caption) = it.supplement.value
    block(width: 100%, below: ${below}, sticky: true)[
      #set par(leading: 0.48em, justify: false, first-line-indent: 0em)
      #set text(font: ${font}, weight: "bold")
      ${opening}
    ]
  }`
}

/**
 * List markers are drawn, not typed. The bullet glyph in Noto Serif SC is a
 * thin, high dot that all but disappears at body size; a small circle scales
 * with the text and keeps its weight at every font size.
 *
 * `move(dy:)` is what puts the circle at the optical middle of a CJK line:
 * a marker is baseline-aligned, which leaves any box ~2pt above the centre.
 */
const BULLET_MARKERS = [
  'box(move(dy: 0.18em, circle(radius: 0.12em, fill: black)))',
  'box(move(dy: 0.18em, circle(radius: 0.09em, stroke: 0.55pt)))',
  '[–]',
]

function listShows(layout: BookTemplate): string {
  const font = pdfFontTuple([bookNumberFont(layout), BOOK_SERIF_FONT])
  return [
    `#set list(indent: 1.5em, body-indent: 0.55em, spacing: 0.35em, marker: (${BULLET_MARKERS.join(', ')}))`,
    `#set enum(indent: 1.8em, body-indent: 0.55em, spacing: 0.35em, numbering: (..numbers) => text(font: ${font}, numbering("1.", ..numbers)))`,
  ].join('\n')
}

/**
 * A checkbox drawn with a box and a check mark. `☐` (U+2610) has no glyph in
 * the bundled fonts and prints as tofu, while the drawn box always renders.
 */
function taskMarker(checked: boolean): string {
  const frame = `#box(width: 0.92em, height: 0.92em, stroke: 0.6pt + luma(120), radius: 1.5pt, baseline: 0.12em${checked ? ', fill: luma(245)' : ''})`
  if (!checked) return frame
  return `${frame}[#align(center + horizon)[#text(size: 0.72em, weight: "bold")[✓]]]`
}

/**
 * A PDF bookmark without visible text.
 *
 * `bookmarked: true, outlined: false` puts the heading in the bookmark tree
 * only, so front matter shows in readers' 书签 panel without leaking into the
 * printed 目录. `place` keeps the zero-height anchor out of the page layout.
 */
function bookmarkAnchor(level: number, title: string): string {
  return `#place(top + left)[#heading(level: ${level}, outlined: false, bookmarked: true)[#hide[${text(title)}]]]`
}

/**
 * 教材封面：几何放射扇形（纯 Typst 矢量）。
 *
 * 参考技术教程样张的「放射扇形」版：右下角一组同心圆弧带，颜色由深青绿渐变
 * 到浅灰；左上依次是栏目标签、大标题、副标题、短细线、作者/日期。文字排在
 * 左半页，避开图形。所有尺寸用 mm/em，跟随纸张与正文字号缩放。
 */
function monographCoverSource(
  book: WorkBookModel,
  design: BookTemplate['cover'],
  settings: PdfExportSettings,
  titleFont: string,
): string {
  const { title, subtitle, author } = book.meta
  // 所有封面只包含书名、副标题与作者；出版信息留给书籍元数据。

  // 放射楔形：圆心锚在版心右下、上移一段，40 条细线从正上(270°)到正左(180°)
  // 张开，颜色沿深青绿 → 浅灰线性插值。Typst 内容块里每行代码前必须加 `#`，
  // 否则 rgb("#…") 里的 `#` 会被当成行内表达式起点而报错。
  const rayFrom = BOOK_COVER_RAY_FROM_DEG * Math.PI / 180
  const rayTo = BOOK_COVER_RAY_TO_DEG * Math.PI / 180
  const rays = Array.from({ length: BOOK_COVER_RAY_COUNT }, (_, index) => {
    const t = index / (BOOK_COVER_RAY_COUNT - 1)
    const angle = rayTo - (rayTo - rayFrom) * t
    const x1 = (Math.cos(angle) * BOOK_COVER_RAY_INNER_MM).toFixed(2)
    const y1 = (Math.sin(angle) * BOOK_COVER_RAY_INNER_MM).toFixed(2)
    const x2 = (Math.cos(angle) * BOOK_COVER_RAY_OUTER_MM).toFixed(2)
    const y2 = (Math.sin(angle) * BOOK_COVER_RAY_OUTER_MM).toFixed(2)
    const c = bookCoverRayColor(index)
    return `#line(start: (${x1}mm, ${y1}mm), end: (${x2}mm, ${y2}mm), stroke: ${BOOK_COVER_RAY_WIDTH_MM}mm + rgb("${c}"))`
  }).join('\n      ')

  const titleSize = settings.bodySizePt * design.titleSizeEm
  const innerWidthPt = paperSizeMm(settings.paper).width * 72 / 25.4 - 2 * 26
  const breaks = coverTitleLineBreaks(title, Math.floor(innerWidthPt / titleSize))
  const titleChars = Array.from(title.trim())
  let offset = 0
  const titleSource = (breaks.length
    ? breaks.map(size => {
      const part = text(titleChars.slice(offset, offset + size).join(''))
      offset += size
      return part
    })
    : [text(title)]).join(' \\\n')

  // 封面页的 page margin 是 0pt（让扇形能贴到纸张边缘），所以文字一侧的留白由
  // 这里的 pad 给；否则书名会正好压在第一像素上，看起来像被裁掉半个字。
  const inset = `${BOOK_COVER_INSET_MM}mm`
  return `#block(width: 100%, height: 100%, fill: rgb("${design.background}"))[
    #set par(justify: false, first-line-indent: 0em, leading: 0.5em, spacing: 0em)
    #place(bottom + right, dy: -${BOOK_COVER_RAY_LIFT_MM}mm)[#block(width: 0pt, height: 0pt)[
      ${rays}
    ]]
    #v(24%)
    #pad(left: ${inset}, right: ${inset})[
      #text(font: ${titleFont}, size: ${pt(titleSize)}, weight: "bold", fill: rgb("${design.foreground}"))[${titleSource}]
      ${subtitle.trim() ? `#v(0.9em)\n#text(size: 1.25em)[${text(subtitle)}]` : ''}
      #v(2.6em)
      #line(length: 22mm, stroke: 0.9pt + rgb("${design.rule}"))
      ${author.trim() ? `#v(1em)\n#text(size: 1.05em)[${text(author)}]` : ''}
    ]
  ]`
}

function coverSource(book: WorkBookModel, coverPath: string | null, settings: PdfExportSettings): string {
  if (coverPath) {
    return `#image(${typstString(coverPath)}, width: 100%, height: 100%, fit: "cover")`
  }
  const layout = BOOK_TEMPLATES[settings.templateId]
  const design = layout.cover
  const { title, subtitle, author } = book.meta
  const style = design.style
  const align = style === 'plain' || style === 'editorial' ? 'left' : 'center'
  const titleFont = pdfFontTuple([bookHeadingFont(layout), settings.bodyFont, 'Noto Emoji', BOOK_SERIF_FONT])
  if (style === 'tufte') {
    return `#block(width: 100%, height: 100%, fill: rgb("${design.background}"))[
      #set par(justify: false, first-line-indent: 0em, leading: 0.55em)
      #v(9%)
      #align(center)[#block(width: 76%, height: 81%)[#align(left)[
        #text(size: 1.05em, tracking: 0.08em, fill: rgb("${design.muted}"))[${text(author)}]
        #v(16%)
        #text(font: ${titleFont}, size: ${pt(settings.bodySizePt * design.titleSizeEm)}, fill: rgb("${design.foreground}"))[${text(title)}]
        #v(1em)
        #text(size: 1.2em, fill: rgb("${design.muted}"))[${text(subtitle)}]
        #v(1fr)
        #text(size: 1.05em, fill: rgb("${design.foreground}"))[${text(author)}]
      ]]]
    ]`
  }
  const lines: string[] = []
  if (style === 'plain') {
    // 极简内框：整页一道细框，框内一枚短粗墨条、左对齐大标题，底部一条细线压住
    // 作者名。No edition line: the framed cover carries the book alone.
    const bar = `#rect(width: 22mm, height: 4.4mm, fill: rgb("${design.foreground}"))`
    const foot = [
      `#line(length: 100%, stroke: 0.5pt + rgb("${design.rule}"))`,
      author.trim() ? `#v(1.4em)\n#text(size: 1.05em, fill: rgb("${design.foreground}"))[${text(author)}]` : '',
    ].filter(Boolean).join('\n')
    // 内框的可用宽度（pt）：框宽 86% 的页宽减去两侧 15mm 内缩。标题按这个宽度
    // 算一行放得下几个字，再由 coverTitleLineBreaks 均分，避免末尾挂孤字。
    const titlePt = settings.bodySizePt * design.titleSizeEm
    const innerWidthPt = paperSizeMm(settings.paper).width * 72 / 25.4 * 0.86 - 2 * 15 * 72 / 25.4
    const breaks = coverTitleLineBreaks(title, Math.floor(innerWidthPt / titlePt))
    const titleChars = Array.from(title.trim())
    let titleOffset = 0
    const titleSource = breaks.length
      ? breaks
        .map(size => {
          const part = text(titleChars.slice(titleOffset, titleOffset + size).join(''))
          titleOffset += size
          return part
        })
        .join(' \\\n')
      : text(title)
    return `#block(width: 100%, height: 100%, fill: rgb("${design.background}"))[
      #set par(justify: false, first-line-indent: 0em, leading: 0.36em, spacing: 0em)
      #align(center + horizon)[
        #block(width: 86%, height: 86.5%, stroke: 0.6pt + rgb("${design.foreground}"), inset: (left: 15mm, right: 15mm, top: 12mm, bottom: 7mm))[
          #set align(left)
          #v(0.38fr)
          ${bar}
          #v(3.5em)
          #text(font: ${titleFont}, size: ${pt(titlePt)}, weight: "bold", fill: rgb("${design.foreground}"))[${titleSource}]
          ${subtitle.trim() ? `#v(3.5em)\n#text(size: ${pt(settings.bodySizePt * (design.subtitleSizeEm ?? 1.2))}, fill: rgb("${design.muted}"))[${text(subtitle)}]` : ''}
          #v(1fr)
          ${foot}
        ]
      ]
    ]`
  }
  if (style === 'monograph') return monographCoverSource(book, design, settings, titleFont)
  if (style === 'collection') lines.push(`#line(length: 15mm, stroke: 0.7pt + rgb("${design.rule}"))\n#v(1.7em)`)
  lines.push(`#text(font: ${titleFont}, size: ${pt(settings.bodySizePt * design.titleSizeEm)}, weight: "bold", fill: rgb("${design.foreground}"))[${text(title)}]`)
  if (subtitle.trim()) lines.push(`#v(0.85em)\n#text(size: ${style === 'songting' ? 2 : 1.25}em, fill: rgb("${design.muted}"))[${text(subtitle)}]`)
  if (author.trim()) {
    const gap = style === 'songting' ? '3em' : '1.6em'
    const size = style === 'fiction' ? 1.6 : style === 'songting' ? 1.5 : 1.1
    lines.push(`#v(${gap})\n#text(size: ${size}em, fill: rgb("${design.foreground}"))[${text(author)}]`)
  }
  if (style === 'proceedings') lines.push(`#v(2em)\n#line(length: 100%, stroke: 0.75pt + rgb("${design.rule}"))`)
  const block = `#align(${align})[${lines.join('\n')}]`
  if (style === 'editorial') {
    const strip = `#rect(width: 100%, height: 8mm, stroke: none, fill: rgb("${design.rule}"))`
    return `#block(width: 100%, height: 100%)[
      #set par(justify: false, first-line-indent: 0em, leading: 0.5em)
      ${strip}
      #v(19%)
      #align(center)[#block(width: 86%, inset: (x: 1.15em, y: 1.25em),
        stroke: (top: 0.7pt + rgb("${design.rule}"), bottom: 0.7pt + rgb("${design.rule}")))[${block}]]
      #v(1fr)
      ${strip}
    ]`
  }
  const offset = style === 'proceedings' ? '20%' : style === 'collection' ? '28%' : ''
  const width = '76%'
  const body = offset
    ? `#v(${offset})\n#align(center)[#block(width: ${width})[${block}]]`
    : `#align(center + horizon)[#block(width: 76%)[${block}]]`
  return `#block(width: 100%, height: 100%, fill: rgb("${design.background}"))[
    #set par(justify: false, first-line-indent: 0em, leading: 0.53em)
    ${body}
]`
}

function titlePageSource(book: WorkBookModel, settings: PdfExportSettings): string {
  const body = settings.bodySizePt
  const meta = book.meta
  const lines = [
    // Full-height block so the imprint can be pushed to the bottom edge with
    // `1fr`; without it the imprint trails the title into the middle of the page.
    '#block(width: 100%, height: 100%)[',
    '#set par(first-line-indent: 0em)',
    '#v(28%)',
    `#align(center)[#text(size: ${pt(body * 2.2)}, weight: "bold")[${text(meta.title)}]]`,
  ]
  if (meta.subtitle) {
    lines.push(
      `#v(0.7em)\n#align(center)[#text(size: ${pt(body * 1.2)}, fill: luma(90))[${text(meta.subtitle)}]]`,
    )
  }
  lines.push('#v(3em)')
  if (meta.author) {
    lines.push(`#align(center)[#text(size: ${pt(body * 1.1)})[${text(meta.author)}]]`)
  }
  if (meta.publisher) {
    lines.push(
      `#v(0.9em)\n#align(center)[#text(size: ${pt(body * 0.95)}, fill: luma(100))[${text(meta.publisher)}]]`,
    )
  }
  lines.push('#v(1fr)')
  lines.push(`#align(center)[#text(size: 9pt, fill: luma(150))[${text('大懒猫写作')}]]`)
  lines.push(']')
  return lines.join('\n')
}

function copyrightPageSource(book: WorkBookModel, body: number): string {
  const meta = book.meta
  const lines = [
    '#block(width: 100%, height: 100%)[',
    '#set par(first-line-indent: 0em)',
    '#v(12%)',
    `#text(size: ${pt(body * 1.5)}, weight: "bold")[${text(meta.title)}]`,
    '#v(0.9em)',
    '#line(length: 32%, stroke: 0.8pt + luma(170))',
    '#v(1.4em)',
  ]
  const entry = (label: string, value: string) =>
    `#text(size: ${pt(body * 0.95)}, fill: luma(70))[${text(`${label}：${value}`)}]`
  if (meta.author) lines.push(entry('作者', meta.author), '#parbreak()')
  if (meta.publisher) lines.push(entry('出版方', meta.publisher), '#parbreak()')
  if (meta.isbn) lines.push(entry('ISBN', meta.isbn), '#parbreak()')
  if (meta.publicationDate) lines.push(entry('出版日期', meta.publicationDate), '#parbreak()')
  // Rights notice belongs at the foot of the page, not under the metadata.
  if (meta.rights) {
    lines.push('#v(1fr)')
    lines.push(`#text(size: ${pt(body * 0.85)}, fill: luma(110))[${text(meta.rights)}]`)
  }
  lines.push(']')
  return lines.join('\n')
}

function synopsisPageSource(book: WorkBookModel, body: number): string {
  const paragraphs = book.meta.description
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  const content = paragraphs.flatMap((line, index) => [
    ...(index > 0 ? ['#parbreak()'] : []),
    text(line),
  ])
  return `#block(width: 100%)[#set par(first-line-indent: 0em)\n#text(size: ${pt(body * 1.5)}, weight: "bold")[${text('内容简介')}]\n#v(1.2em)\n${content.join('\n')}]`
}

function chapterSynopsisSource(synopsis: string): string {
  const paragraphs = synopsis
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  if (paragraphs.length === 0) return ''
  const body = paragraphs
    .map((line, index) => `${index > 0 ? '#parbreak()\n' : ''}${text(line)}`)
    .join('')
  return `#block(width: 100%, inset: 9pt, fill: luma(247), radius: 2pt)[#set par(first-line-indent: 0em)\n#text(fill: luma(90))[${body}]]`
}

function chapterSource(
  chapter: BookChapter,
  chapterLevel: number,
  options: TypstRenderOptions,
  settings: PdfExportSettings,
  index: number,
  language: string,
): string {
  const layout = BOOK_TEMPLATES[settings.templateId]
  const { title, label } = bookChapterHeading(layout, chapter.title, index, language)
  const heading = layout.chapterStyle === 'plain'
    ? `#heading(level: ${chapterLevel}, outlined: true)[${text(title)}]`
    : `#heading(level: ${chapterLevel}, outlined: true, supplement: metadata((${typstString(label)}, [${text(title)}])))[${text(chapter.title)}]`
  const marker = layout.runningStyle ? `#metadata(${typstString(runningText(chapter.title))}) <book-chapter>` : ''
  const end = layout.runningStyle === 'outer-folio' ? '#metadata(none) <book-chapter-end>' : ''
  const synopsis = chapter.synopsis ? chapterSynopsisSource(chapter.synopsis) : ''
  const body = renderDocTypst(chapter.doc as TypstJsonNode, options)
  return [marker, heading, synopsis, body, end].filter(Boolean).join('\n\n') + '\n'
}

function bookOutline(settings: PdfExportSettings, withVolumes: boolean): string {
  const layout = BOOK_TEMPLATES[settings.templateId]
  const { toc } = layout
  const titleSize = pt(settings.bodySizePt * toc.titleSizeEm)
  const entrySize = pt(settings.bodySizePt * toc.entrySizeEm)
  const titleFont = pdfFontTuple([bookHeadingFont(layout), settings.bodyFont, 'Noto Emoji', BOOK_SERIF_FONT])
  const band = toc.decoration === 'band'
  const companion = bookTocCompanion(layout)
  const title = `#text(font: ${titleFont}, size: ${titleSize}, weight: "bold", tracking: ${toc.titleTrackingEm}em, fill: ${band ? 'white' : `rgb("${layout.accent}")`})[${text(toc.title)}]`
  if (toc.decoration === 'gallery') {
    // 画廊式目录：顶部墨条 + 「目录 CONTENTS」+ 细线，卷/分类行整条浅底带并带左侧
    // 色条，页码右对齐且不用点线引导。条目靠 `outline.entry` 的 `it.element.body`
    // 与 `it.page()` 重排——Typst 0.13 的 entry 只有这两个可用字段。
    const entryBlock = (inset: string, body: string, page: string, extra = '') =>
      `block(width: 100%, ${extra}inset: (${inset}), {
        grid(columns: (1fr, auto), column-gutter: 0.9em, ${body}, align(right)[#${page}])
      })`
    const bandBody = `text(weight: "bold", fill: rgb("${layout.accent}"))[#it.element.body]`
    const bandPage = `text(weight: "bold", fill: rgb("${layout.accent}"))[#it.page()]`
    const rowBody = `text(fill: rgb("${layout.foreground}"))[#it.element.body]`
    const rowPage = `text(fill: rgb("${layout.muted}"))[#it.page()]`
    const bandRow = entryBlock(
      'left: 0.85em, right: 0.7em, top: 0.5em, bottom: 0.5em',
      bandBody,
      bandPage,
      `fill: rgb("${BOOK_TOC_BAND_FILL}"), stroke: (left: 2.5pt + rgb("${layout.accent}")), below: 0.45em, `,
    )
    const plainRow = entryBlock('left: 1.9em, right: 0.7em, top: 0.42em, bottom: 0.42em', rowBody, rowPage)
    return [
      '#{',
      `  set par(justify: false, first-line-indent: 0em, spacing: 0em, leading: 0.42em)`,
      `  set text(font: ${titleFont}, size: ${entrySize})`,
      `  block(width: 100%, below: ${pt(settings.bodySizePt * BOOK_TOC_TITLE_GAP_EM * 2)})[
        #rect(width: 22mm, height: 4.4mm, fill: rgb("${layout.accent}"))
        #v(1.5em)
        #text(font: ${titleFont}, size: ${titleSize}, weight: "bold", fill: rgb("${layout.accent}"))[${text(toc.title)}]${companion
          ? `#h(0.55em)#text(size: ${pt(settings.bodySizePt * toc.titleSizeEm * 0.4)}, tracking: 0.2em, fill: rgb("${layout.muted}"))[${companion}]`
          : ''}
        #v(0.75em)
        #line(length: 100%, stroke: 0.6pt + rgb("${layout.rule}"))
      ]`,
      `  show outline.entry: it => ${withVolumes
        ? `if it.level == 1 { ${bandRow} } else { ${plainRow} }`
        : plainRow}`,
      '  outline(title: none, depth: 2)',
      '}',
    ].join('\n')
  }
  const titleBlock = band
    ? `#block(width: 100%, inset: (x: 0.8em, y: 0.55em), fill: rgb("${layout.accent}"))[${title}]`
    : `#align(${toc.alignment})[${title}]${toc.decoration === 'none'
      ? ''
      : `\n#v(0.45em)\n#align(${toc.alignment})[#line(length: ${toc.decoration === 'short-rule' ? '22mm' : '100%'}, stroke: 0.65pt + rgb("${layout.rule}"))]`}`
  return [
    '#{',
    `  set par(justify: false, first-line-indent: 0em, spacing: ${toc.entryGapEm}em, leading: 0.42em)`,
    // The contents are set in the heading face, the same face the HTML and
    // Word contents use, so the three exports agree.
    `  set text(font: ${titleFont}, size: ${entrySize})`,
    `  show outline.entry: set block(spacing: ${toc.entryGapEm}em)`,
    `  show outline.entry.where(level: 1): set text(weight: "bold", fill: rgb("${layout.accent}"))`,
    `  show outline.entry.where(level: 2): set text(fill: rgb("${layout.muted}"))`,
    `  block(width: 100%, below: ${pt(settings.bodySizePt * BOOK_TOC_TITLE_GAP_EM)}, sticky: true)[${titleBlock}]`,
    '  outline(title: none, depth: 2, indent: auto)',
    '}',
  ].join('\n')
}

export async function buildTypstBookSource(
  input: BuildTypstBookSourceInput,
): Promise<TypstBookSource> {
  const { book, settings } = input
  if (book.chapters.length === 0) throw new Error(nt('export.errorNoExportableContent'))
  const withVolumes = book.options.includeVolumeTitles && book.volumes.length > 0
  const chapterLevel = withVolumes ? 2 : 1
  const headingOffset = chapterLevel
  const figureNumbers = collectTypstFigureNumbers(book)
  const layout = BOOK_TEMPLATES[settings.templateId]
  const measureHeightMm = Math.max(1, paperSizeMm(settings.paper).height - settings.marginsMm.top - settings.marginsMm.bottom)
  const renderOptions: TypstRenderOptions = {
    chapterOutline: true,
    bodyMode: layout.bodyMode,
    layout,
    headingOffset,
    maxImageHeightPt: Math.min(
      100 * PT_PER_MM,
      measureHeightMm * PT_PER_MM * BOOK_FIGURE_MAX_PAGE_FRACTION,
    ),
    contentWidthPt: layout.bodyMode === 'columns'
      ? (input.contentWidthPt - BOOK_COLUMN_GAP_MM * PT_PER_MM) / 2
      : input.contentWidthPt,
    tableSizePt: Math.max(8.5, Math.round(settings.bodySizePt * 0.9 * 10) / 10),
    imageSrc: input.imageSrc,
    mermaidSrc: input.mermaidSrc,
    formulaSrc: input.formulaSrc,
    figureNumbers,
  }

  const language = typstLanguage(book.meta.language)
  const indent = settings.firstLineIndentChars > 0 ? settings.firstLineIndentChars : 0
  const watermark = watermarkArg(settings)
  const bands = bookPageBands(book, settings)
  const header = pageBandArg(settings.header, book.meta, 'header', layout, input.branding)
  const footer = pageBandArg(settings.footer, book.meta, 'footer', layout)
  // Front matter carries its own page settings; the band only appears there
  // when the user explicitly turns off the "hide on front matter" option.
  const frontPage = `#set page(${pageArgs([
    paperArg(settings),
    `margin: ${frontMargin(settings)}`,
    'numbering: none',
    settings.header.hideOnFrontMatter ? 'header: none' : header,
    settings.footer.hideOnFrontMatter ? 'footer: none' : footer,
    watermark ? `background: ${watermark}` : null,
  ])})`
  const bodyPage = `#set page(${pageArgs([
    paperArg(settings),
    `margin: ${bodyMargin(settings)}`,
    settings.gutterMm > 0 || layout.bodyMode === 'marginalia' ? 'binding: left' : null,
    'numbering: none',
    bands.header || header,
    bands.footer || footer,
    watermark ? `background: ${watermark}` : null,
  ])})`

  const metrics = lineMetrics(settings)
  const meta = [
    documentSource(book),
    frontPage,
    // "Noto Emoji" is the fallback for icons: without it every emoji prints as
    // a tofu box, because the serif face has no emoji glyphs.
    `#set text(font: ${pdfTextFont(settings)}, size: ${pt(settings.bodySizePt)}, fill: rgb("${BOOK_TEMPLATES[settings.templateId].foreground}"), hyphenate: true, lang: ${typstString(language.lang)}${language.region ? `, region: ${typstString(language.region)}` : ''})`,
    `#set par(justify: ${settings.justify}, leading: ${metrics.leading}em, first-line-indent: (amount: ${indent}em, all: true), spacing: ${metrics.spacing}em)`,
    `#show strong: set text(fill: rgb("${layout.accent}"))`,
    listShows(layout),
    // `raw` does not pick a monospace face out of the body font stack; it has
    // to be shown explicitly or code prints in the serif body font. Typst also
    // shrinks a raw element to 0.8em by default, so 1.12em lands at ~0.9em of
    // the surrounding text.
    `#show raw: set text(font: ${pdfRawFont(settings)})`,
    '#show raw.where(block: true): set text(size: 1.12em)',
    '#show raw.where(block: false): set text(size: 1.12em)',
    headingShows(settings, chapterLevel, true),
    chapterOpeningRule(settings, chapterLevel),
  ].join('\n')

  // A custom page keeps its own paper margins; after a body page the next
  // chapter must get the body page setup back, so the closing `#set` differs
  // between a front-matter page and a page interleaved with the chapters.
  const customPageSource = (page: FrontMatterPage, inBody: boolean): string => {
    const imagePath = input.pagePaths?.get(page.id)
    if (imagePath) {
      return [
        `#set page(${pageArgs([
          paperArg(settings),
          'margin: 0pt',
          'numbering: none',
          'header: none',
          'footer: none',
        ])})`,
        `#image(${typstString(imagePath)}, width: 100%, height: 100%, fit: "cover")`,
        inBody ? bodyPage : '#pagebreak()\n' + frontPage,
      ].join('\n')
    }
    const paragraphs = page.content.split(/\r?\n/).map(line => line.trim()
      ? `#par[${text(line)}]` : '#v(0.5em)').join('\n')
    // Pages laid out in the designer carry their title inside the text boxes,
    // so printing the title again would duplicate the first line.
    const heading = page.textBoxes?.length ? '' : page.title.trim()
    return [
      `#set page(${pageArgs([
        paperArg(settings),
        `margin: ${frontMargin(settings)}`,
        'numbering: none',
        page.showHeader ? header : 'header: none',
        page.showFooter ? footer : 'footer: none',
      ])})`,
      page.kind === 'blank' ? '#v(1pt)' : `#[
#set text(font: ${pdfFontTuple([BOOK_SERIF_FONT, 'Noto Emoji'])}, size: 11pt, fill: rgb("#262626"))
#set par(justify: false, first-line-indent: 0pt, leading: 0.65em, spacing: 0.55em)
${heading ? `#text(size: 20pt, weight: "bold")[${text(heading)}]\n#v(1em)` : ''}
${paragraphs || '#v(1pt)'}
]`,
      inBody ? bodyPage : '#pagebreak()\n' + frontPage,
    ].join('\n')
  }
  const placement = pagePlacement(settings.frontMatterPages ?? [], book.chapters.map(chapter => chapter.id), settings.pageOrder)
  const front: string[] = []
  if (settings.includeCover) {
    front.push(
      `#set page(${pageArgs([
        'margin: 0pt',
        'numbering: none',
        'header: none',
        'footer: none',
        watermark ? `background: ${watermark}` : null,
      ])})`,
      bookmarkAnchor(chapterLevel, '封面'),
      coverSource(book, input.coverPath || null, settings),
      '#pagebreak()',
      frontPage,
    )
  }
  if (settings.includeTitlePage) {
    front.push(bookmarkAnchor(chapterLevel, '扉页'), titlePageSource(book, settings), '#pagebreak()')
  }
  if (settings.includeCopyright) {
    front.push(bookmarkAnchor(chapterLevel, '版权信息'), copyrightPageSource(book, settings.bodySizePt), '#pagebreak()')
  }
  if (input.includeSynopsis !== false && book.meta.description.trim()) {
    front.push(bookmarkAnchor(chapterLevel, '内容简介'), synopsisPageSource(book, settings.bodySizePt), '#pagebreak()')
  }
  for (const page of placement.front) front.push(customPageSource(page, false))
  if (book.options.includeToc) {
    if (settings.footer.enabled && (layout.cover.style === 'songting' || layout.cover.style === 'monograph')) {
      front.push('#set page(footer: context align(center, text(size: 9pt, counter(page).display("i"))))', '#counter(page).update(1)')
    }
    front.push(
      bookmarkAnchor(chapterLevel, layout.toc.title),
      bookOutline(settings, withVolumes),
      '#pagebreak()',
    )
  }

  const total = book.chapters.length
  const chapterFiles: TypstChapterFile[] = []
  const bodyParts: string[] = []
  let done = 0
  const addChapter = async (chapter: BookChapter): Promise<void> => {
    throwIfAborted(input.signal)
    const filePath = `/chapters/${pad(done + 1, 4)}.typ`
    chapterFiles.push({
      path: filePath,
      source: chapterSource(chapter, chapterLevel, renderOptions, settings, done, book.meta.language),
    })
    bodyParts.push(`#include ${typstString(filePath.slice(1))}`)
    done += 1
    input.onChapter?.(done, total)
    if (done % 8 === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
    }
  }
  for (const section of bookSections(book)) {
    if (section.kind === 'volume') {
      bodyParts.push(`#v(30%)\n#heading(level: 1, outlined: true)[${text(section.volume.title)}]`)
    } else {
      for (const page of placement.before.get(section.chapter.id) ?? []) bodyParts.push(customPageSource(page, true))
      await addChapter(section.chapter)
    }
  }
  for (const page of placement.end) bodyParts.push(customPageSource(page, true))
  if (bodyParts.length === 0) throw new Error(nt('export.errorNoExportableContent'))
  throwIfAborted(input.signal)

  const separator = settings.chapterStart === 'recto' ? '#pagebreak(to: "odd")' : '#pagebreak()'
  const blankPage = `#set page(${pageArgs([
    paperArg(settings),
    `margin: ${bodyMargin(settings)}`,
    settings.gutterMm > 0 || layout.bodyMode === 'marginalia' ? 'binding: left' : null,
    'numbering: none',
    'header: none',
    'footer: none',
  ])})`
  const firstPage = settings.chapterStart === 'recto' && front.length
    ? `${blankPage}\n#pagebreak(to: "odd", weak: true)\n${bodyPage}`
    : ''
  const body = [bodyPage, firstPage, '#counter(page).update(1)', bodyParts.join(`\n${separator}\n`)].filter(Boolean).join('\n')
  const main = [meta, front.join('\n'), body].filter(Boolean).join('\n\n') + '\n'
  return { main, chapters: chapterFiles }
}

export interface BuildTypstChapterSourceInput {
  doc: TypstJsonNode
  /** 只进 PDF 元数据（阅读器的标题栏），不排进正文。 */
  title: string
  settings: PdfExportSettings
  contentWidthPt: number
  /** 水印样式。书籍导出只有文字，单章导出按用户在弹窗里调的颜色/字号/角度走。 */
  watermarkStyle?: TypstWatermarkStyle
  branding?: TypstBrandingAsset | null
  imageSrc: (src: string) => TypstAssetRef | null
  mermaidSrc: (source: string) => TypstAssetRef | null
  formulaSrc: (latex: string, display: boolean) => TypstAssetRef | null
}

/**
 * 单章导出：正文按编辑器的 TipTap JSON 重新排版，产出可选中、可搜索的真文字 PDF。
 *
 * 和书籍导出的差别只在「壳」：没有封面 / 扉页 / 目录，也不替用户补一个章节标题
 * （正文里本来就有他自己写的一级标题），标题层级原样保留（`headingOffset: 0`）。
 */
export function buildTypstChapterSource(input: BuildTypstChapterSourceInput): string {
  const { settings, doc } = input
  const layout = BOOK_TEMPLATES[settings.templateId]
  // The chapter shell has no book metadata, so band tokens resolve against the
  // chapter title; `{author}` and friends stay empty rather than leak "undefined".
  const bandMeta: BookMetadata = {
    title: input.title,
    subtitle: '',
    author: '',
    language: 'zh-CN',
    publisher: '',
    isbn: '',
    publicationDate: '',
    description: '',
    rights: '',
    keywords: [],
  }
  const figureNumbers = collectJsonFigureNumbers(doc) as Map<TypstJsonNode, number>
  const renderOptions: TypstRenderOptions = {
    headingOffset: 0,
    contentWidthPt: input.contentWidthPt,
    tableSizePt: Math.max(8.5, Math.round(settings.bodySizePt * 0.9 * 10) / 10),
    imageSrc: input.imageSrc,
    mermaidSrc: input.mermaidSrc,
    formulaSrc: input.formulaSrc,
    figureNumbers,
  }
  const metrics = lineMetrics(settings)
  const watermark = watermarkArg(settings, input.watermarkStyle)
  const indent = settings.firstLineIndentChars > 0 ? settings.firstLineIndentChars : 0
  const meta = [
    `#set document(title: ${typstString(input.title)})`,
    `#set page(${pageArgs([
      paperArg(settings),
      `margin: ${bodyMargin(settings)}`,
      'numbering: none',
      pageBandArg(settings.header, bandMeta, 'header', layout, input.branding),
      pageBandArg(settings.footer, bandMeta, 'footer', layout),
      watermark ? `background: ${watermark}` : null,
    ])})`,
    // "Noto Emoji" 兜底图标：正文里的 emoji 在衬线字里没有字形，不兜底就是豆腐块。
    `#set text(font: ${pdfTextFont(settings)}, size: ${pt(settings.bodySizePt)}, hyphenate: true, lang: "zh", region: "cn")`,
    `#set par(justify: ${settings.justify}, leading: ${metrics.leading}em, first-line-indent: (amount: ${indent}em, all: true), spacing: ${metrics.spacing}em)`,
    listShows(layout),
    // `raw` 不会自己从正文字体栈里挑等宽字体，必须显式 show 一次；1.12em 是为了
    // 抵消 Typst 给 raw 默认的 0.8 倍缩字。
    `#show raw: set text(font: ${pdfRawFont(settings)})`,
    '#show raw.where(block: true): set text(size: 1.12em)',
    '#show raw.where(block: false): set text(size: 1.12em)',
    headingShows(settings),
  ].join('\n')
  const body = renderDocTypst(doc, renderOptions)
  return [meta, body].filter(Boolean).join('\n\n') + '\n'
}

export function typstContentWidthPt(settings: PdfExportSettings): number {
  const paper = paperSizeMm(settings.paper)
  const widthMm =
    paper.width - settings.marginsMm.inside - settings.marginsMm.outside - settings.gutterMm
  return Math.max(80, widthMm * PT_PER_MM)
}
