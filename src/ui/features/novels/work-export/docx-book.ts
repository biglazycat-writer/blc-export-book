import { bookSections, pagePlacement } from './book-structure'
import {
  AlignmentType,
  BookmarkEnd,
  BookmarkStart,
  BorderStyle,
  Document,
  Footer,
  Header,
  HeadingLevel,
  ImageRun,
  InternalHyperlink,
  LeaderType,
  LevelFormat,
  LineRuleType,
  NumberFormat,
  PageNumber,
  PageReference,
  Packer,
  Paragraph,
  Run,
  SectionType,
  ShadingType,
  SimpleField,
  Tab,
  TabStopType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  WidthType,
  XmlAttributeComponent,
  XmlComponent,
} from 'docx'
import type {
  ISectionOptions,
  ParagraphChild,
} from 'docx'
import type { DocxStyleTemplate as Template } from '../../../lib/docx-templates'
import {
  renderDocxBlock,
  renderDocxImageBlock,
  withDocxBookRenderContext,
} from '../../../lib/export-utils'
import type { DocxFormulaImage } from '../../../lib/export-utils'
import { collectJsonFigureNumbers } from '../../../lib/figure-caption'
import type { MermaidPng } from '../../../lib/mermaid-render'
import type {
  BookMetadata,
  DocxExportSettings,
  FrontMatterPage,
  ExportAsset,
  PageBandSettings,
  PageRuleStyle,
  WorkBookModel,
} from './types'
import { bandSlotTemplates, parseBandTemplate, type BandSlotTemplates } from './page-band'
import { bytesToDataUrl } from './assets'
import { paperSizeMm } from './presets'
import {
  BOOK_COLUMN_GAP_MM, BOOK_FIGURE_MAX_PAGE_FRACTION, BOOK_TOC_BAND_FILL, BOOK_MARGIN_NOTE, BOOK_SECTION_SIZES, BOOK_TEMPLATES, BOOK_TOC_TITLE_GAP_EM, BOOK_VOLUME_TITLE_SIZE_EM,
  bookChapterHeading, bookCoverImprint, bookHeadingFont, bookNumberFont, bookSectionFont, bookTocCompanion, coverTitleLineBreaks, type BookTemplate,
} from './book-templates'

type JsonNode = {
  type?: string
  text?: string
  attrs?: Record<string, unknown>
  content?: JsonNode[]
  marks?: { type?: string; attrs?: Record<string, unknown> }[]
}

type AdapterMark = { type: { name: string }; attrs: Record<string, unknown> }

type AdapterNode = {
  type: { name: string; create: (attrs: Record<string, unknown>, content: AdapterNode[]) => AdapterNode }
  attrs: Record<string, unknown>
  content: AdapterNode[]
  childCount: number
  firstChild: AdapterNode | null
  isText: boolean
  text: string
  textContent: string
  marks: AdapterMark[]
  json: JsonNode
  forEach: (fn: (node: AdapterNode, offset: number, index: number) => void) => void
  descendants: (fn: (node: AdapterNode, pos: number) => boolean | void) => void
}

type ImageSize = { width: number; height: number }

const TWIPS_PER_MM = 1440 / 25.4
const PX_PER_MM = 96 / 25.4

class RawAttributes extends XmlAttributeComponent<Record<string, string>> {}

class FieldChar extends XmlComponent {
  constructor(type: 'begin' | 'separate' | 'end', dirty = false) {
    super('w:fldChar')
    this.root.push(
      new RawAttributes({
        'w:fldCharType': type,
        ...(dirty ? { 'w:dirty': 'true' } : {}),
      }),
    )
  }
}

class InstructionText extends XmlComponent {
  constructor(instruction: string) {
    super('w:instrText')
    this.root.push(new RawAttributes({ 'xml:space': 'preserve' }))
    this.root.push(instruction)
  }
}

function mmToTwips(mm: number): number {
  return Math.round(mm * TWIPS_PER_MM)
}

function mmToPx(mm: number): number {
  return Math.round(mm * PX_PER_MM)
}

function positiveNumber(value: unknown, fallback: number): number {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : fallback
}

/**
 * ProseMirror-shaped view over stored JSON.
 *
 * The chapter DOCX exporter already knows how to turn a document tree into
 * paragraphs, tables and image runs. Reusing it is cheaper and far less risky
 * than writing a second renderer, so the book exporter only supplies the
 * ProseMirror surface those functions actually touch.
 */
function toAdapter(json: JsonNode, imageSizes: Map<string, ImageSize>): AdapterNode {
  const typeName = json.type || 'unknown'
  const isText = typeName === 'text'
  let attrs: Record<string, unknown> = json.attrs || {}
  if (typeName === 'image' || typeName === 'resizableImage') {
    const src = typeof attrs.src === 'string' ? attrs.src : ''
    const size = imageSizes.get(src)
    attrs = {
      ...attrs,
      width: positiveNumber(attrs.width, size?.width || 0) || undefined,
      height: positiveNumber(attrs.height, size?.height || 0) || undefined,
    }
  }

  const content = (json.content || []).map((child) => toAdapter(child, imageSizes))
  const marks: AdapterMark[] = (json.marks || []).map((mark) => ({
    type: { name: mark.type || '' },
    attrs: mark.attrs || {},
  }))

  let textContent = isText ? json.text || '' : ''
  if (!isText) {
    for (const child of content) textContent += child.textContent
  }

  const node: AdapterNode = {
    type: {
      name: typeName,
      create(nextAttrs: Record<string, unknown>, nextContent: AdapterNode[]) {
        return toAdapter(
          {
            type: typeName,
            attrs: { ...attrs, ...nextAttrs },
            content: nextContent.map((child) => child.json),
            marks: json.marks,
          },
          imageSizes,
        )
      },
    },
    attrs,
    content,
    childCount: content.length,
    firstChild: content[0] || null,
    isText,
    text: isText ? json.text || '' : '',
    textContent,
    marks,
    json,
    forEach(fn) {
      content.forEach((child, index) => fn(child, 0, index))
    },
    descendants(fn) {
      const walk = (parent: AdapterNode): void => {
        for (const child of parent.content) {
          if (fn(child, 0) !== false) walk(child)
        }
      }
      walk(node)
    },
  }
  return node
}

type BookDocxTemplate = Template & { layout: BookTemplate }

function bookTemplate(settings: DocxExportSettings): BookDocxTemplate {
  const layout = BOOK_TEMPLATES[settings.templateId]
  const bodySize = Math.round(settings.bodySizePt * 2)
  const indent = settings.firstLineIndentChars > 0 ? bodySize * 10 * settings.firstLineIndentChars : 0
  return {
    layout,
    id: 'book',
    name: '合集',
    description: '',
    headingFont: bookHeadingFont(layout),
    bodyFont: settings.bodyFont,
    headingSizes: {
      h1: Math.round(bodySize * BOOK_SECTION_SIZES[0]),
      h2: Math.round(bodySize * BOOK_SECTION_SIZES[1]),
      h3: Math.round(bodySize * BOOK_SECTION_SIZES[2]),
    },
    bodySize,
    lineSpacing: Math.round(240 * settings.lineSpacing),
    paragraphSpacing: Math.round(settings.bodySizePt * layout.paragraphGapEm * 20),
    firstLineIndent: indent,
    headingColor: layout.accent.slice(1),
    bodyColor: layout.foreground.slice(1),
  }
}

function spacerParagraphs(count: number, template: Template): Paragraph[] {
  return Array.from(
    { length: count },
    () => new Paragraph({ children: [new TextRun({ text: '', font: template.bodyFont, size: template.bodySize })] }),
  )
}

function textParagraph(
  text: string,
  template: Template,
  options: { size?: number; font?: string; bold?: boolean; color?: string; alignment?: (typeof AlignmentType)[keyof typeof AlignmentType]; pageBreakBefore?: boolean; spacingAfter?: number; italics?: boolean; outlineLevel?: number; lines?: string[] } = {},
): Paragraph {
  const runs = options.lines && options.lines.length > 1 ? options.lines : [text]
  return new Paragraph({
    pageBreakBefore: options.pageBreakBefore,
    alignment: options.alignment,
    outlineLevel: options.outlineLevel,
    spacing: { after: options.spacingAfter ?? 120 },
    children: runs.map((line, index) => new TextRun({
      text: line,
      // Word 自己换行会把末字挤成孤行，均分好的行用硬换行落下来。
      break: index > 0 ? 1 : undefined,
      font: options.font ?? template.bodyFont,
      size: options.size || template.bodySize,
      bold: options.bold,
      italics: options.italics,
      color: options.color,
    })),
  })
}

function metadataParagraphs(book: WorkBookModel, template: BookDocxTemplate, pageBreakBefore: boolean): Paragraph[] {
  const { meta } = book
  const paragraphs: Paragraph[] = []
  const add = (text: string, options: Parameters<typeof textParagraph>[2] = {}) => {
    paragraphs.push(
      textParagraph(text, template, {
        ...options,
        alignment: AlignmentType.CENTER,
        pageBreakBefore: paragraphs.length === 0 ? pageBreakBefore : false,
      }),
    )
  }

  add('', { size: template.bodySize })
  add('', { size: template.bodySize })
  add('', { size: template.bodySize })
  add('', { size: template.bodySize })
  add('', { size: template.bodySize })
  // The title page is the book-title entry in Word's 导航窗格.
  add(meta.title, { size: Math.round(template.bodySize * 2.2), bold: true, spacingAfter: 240, outlineLevel: 0 })
  if (meta.subtitle) add(meta.subtitle, { size: Math.round(template.bodySize * 1.25), color: '555555', spacingAfter: 360 })
  if (meta.author) add(meta.author, { size: Math.round(template.bodySize * 1.1), spacingAfter: 120 })
  add('', { size: template.bodySize })
  add('', { size: template.bodySize })
  add('', { size: template.bodySize })
  add('', { size: template.bodySize })
  add('大懒猫写作', { size: 20, color: '888888' })
  if (meta.publicationDate) add(meta.publicationDate, { size: 20, color: '888888' })
  return paragraphs
}

function textCoverBlocks(book: WorkBookModel, template: BookDocxTemplate, width: number): Paragraph[] {
  const { meta } = book
  const { layout, bodySize } = template
  const design = layout.cover
  const editorial = design.style === 'editorial'
  const monograph = design.style === 'monograph'
  const songting = design.style === 'songting'
  const tufte = design.style === 'tufte'
  const alignment = design.style === 'plain' || editorial || tufte || monograph ? AlignmentType.LEFT : AlignmentType.CENTER
  const color = design.rule.slice(1)
  // inset 是左侧缩进，rightInset 单独给：教材封面要的是「左对齐的短横线」，
  // 两侧同缩进只会把它缩成居中的一截。
  const rule = (weight: number, inset = 0, after = 180, rightInset = inset) => new Paragraph({
    indent: { left: inset, right: rightInset },
    spacing: { after },
    border: { bottom: { style: BorderStyle.SINGLE, size: weight, color } },
  })
  const spacer = (millimeters: number) => new Paragraph({ spacing: { after: mmToTwips(millimeters) } })
  const strip = () => new Paragraph({
    shading: { type: ShadingType.CLEAR, fill: color },
    spacing: { line: 280, after: 0 },
  })
  const lines: Paragraph[] = []
  if (editorial) lines.push(strip())
  if (tufte && meta.author) lines.push(textParagraph(meta.author, template, { alignment, color: design.muted.slice(1) }))
  const start = monograph ? paperSizeMm(layout.paper).height * 0.24 : editorial || design.style === 'proceedings' ? 31 : tufte ? 34 : paperSizeMm(layout.paper).height * 0.26
  lines.push(spacer(start))
  if (design.style === 'collection') lines.push(rule(5, Math.max(0, Math.round((width - mmToTwips(15)) / 2))))
  if (editorial) lines.push(rule(5, 0, 250))
  const titleSize = Math.round(bodySize * design.titleSizeEm)
  const titleChars = Array.from(meta.title.trim())
  const titleBreaks = design.style === 'plain'
    ? coverTitleLineBreaks(meta.title, Math.floor(width / (titleSize * 10)))
    : []
  const titleLines: string[] = []
  let titleOffset = 0
  for (const size of titleBreaks) {
    titleLines.push(titleChars.slice(titleOffset, titleOffset + size).join(''))
    titleOffset += size
  }
  lines.push(textParagraph(meta.title, template, {
    size: titleSize,
    font: template.headingFont,
    bold: !tufte,
    color: design.foreground.slice(1),
    alignment,
    spacingAfter: 220,
    lines: titleLines.length > 1 ? titleLines : undefined,
  }))
  if (meta.subtitle) {
    lines.push(textParagraph(meta.subtitle, template, {
      size: Math.round(bodySize * (design.subtitleSizeEm ?? (songting ? 2 : 1.25))),
      color: design.muted.slice(1),
      alignment,
    }))
  }
  if (design.style === 'plain') lines.push(rule(5))
  if (monograph) lines.push(rule(9, 0, mmToTwips(7), Math.max(0, width - mmToTwips(22))))
  if (meta.author && !tufte) {
    if (songting || monograph) lines.push(spacer(songting ? 10 : 14))
    lines.push(textParagraph(meta.author, template, {
      size: Math.round(bodySize * (design.style === 'fiction' ? 1.6 : songting ? 1.5 : 1.1)),
      color: design.foreground.slice(1),
      alignment,
    }))
  }
  if (editorial || design.style === 'proceedings') lines.push(rule(5))
  return lines
}

function copyrightParagraphs(book: WorkBookModel, template: Template): Paragraph[] {
  const { meta } = book
  const paragraphs = spacerParagraphs(4, template)
  paragraphs.push(
    textParagraph('版权信息', template, {
      size: Math.round(template.bodySize * 1.4),
      bold: true,
      alignment: AlignmentType.CENTER,
      spacingAfter: 300,
      outlineLevel: 0,
    }),
  )
  paragraphs.push(...spacerParagraphs(2, template))
  const add = (text: string, size = template.bodySize, color?: string, bold?: boolean) => {
    paragraphs.push(
      textParagraph(text, template, {
        size,
        color,
        bold,
        alignment: AlignmentType.CENTER,
        spacingAfter: 180,
      }),
    )
  }

  add(meta.title, Math.round(template.bodySize * 1.5), undefined, true)
  if (meta.author) add(meta.author, Math.round(template.bodySize * 1.05))
  paragraphs.push(...spacerParagraphs(2, template))
  if (meta.publisher) add(`出版方：${meta.publisher}`, template.bodySize, '444444')
  if (meta.isbn) add(`ISBN ${meta.isbn}`, template.bodySize, '444444')
  if (meta.publicationDate) add(`出版日期：${meta.publicationDate}`, template.bodySize, '444444')
  if (meta.rights) add(meta.rights, Math.round(template.bodySize * 0.95), '666666')
  return paragraphs
}

function synopsisParagraphs(book: WorkBookModel, template: Template, pageBreakBefore: boolean): Paragraph[] {
  const text = book.meta.description.trim()
  if (!text) return []
  const paragraphs: Paragraph[] = [
    new Paragraph({
      pageBreakBefore,
      alignment: AlignmentType.CENTER,
      outlineLevel: 0,
      spacing: { before: 240, after: 360 },
      children: [
        new TextRun({
          text: '内容简介',
          font: template.headingFont,
          size: Math.round(template.bodySize * 1.5),
          bold: true,
          color: '111111',
        }),
      ],
    }),
  ]
  for (const line of text.split(/\n+/).map((item) => item.trim()).filter(Boolean)) {
    paragraphs.push(
      new Paragraph({
        alignment: AlignmentType.JUSTIFIED,
        spacing: { line: template.lineSpacing, after: 160 },
        indent: template.firstLineIndent > 0 ? { firstLine: template.firstLineIndent } : undefined,
        children: [
          new TextRun({
            text: line,
            font: template.bodyFont,
            size: template.bodySize,
            color: template.bodyColor,
          }),
        ],
      }),
    )
  }
  return paragraphs
}

/**
 * Bookmark name for a TOC target. A Word bookmark name takes no spaces and no
 * Chinese, so the name is built from a position rather than from the title.
 */
function chapterAnchor(index: number): string {
  return `chapter_${index + 1}`
}

/**
 * Bookmark ids must be unique across the document. Deriving the number from the
 * anchor name keeps the ranges apart without another running counter.
 */
function bookmarkId(anchor: string): number {
  const match = /^(volume|chapter)_(\d+)$/.exec(anchor)
  const index = Number(match?.[2] || 1)
  return match?.[1] === 'volume' ? index * 2 - 1 : index * 2
}

function bookmarkRange(anchor: string, children: ParagraphChild[]): ParagraphChild[] {
  const id = bookmarkId(anchor)
  return [
    // Paragraph accepts every XmlComponent at runtime; the public child type
    // only lists the runs and hyperlinks.
    new BookmarkStart(anchor, id) as unknown as ParagraphChild,
    ...children,
    new BookmarkEnd(id) as unknown as ParagraphChild,
  ]
}

/**
 * Anchor per category, keyed by its path.
 *
 * Deriving the name from the path rather than from a running counter means the
 * table of contents and the body cannot drift apart: both ask this map.
 */
function volumeAnchors(book: WorkBookModel): Map<string, string> {
  const anchors = new Map<string, string>()
  for (const section of bookSections(book)) {
    if (section.kind === 'volume') anchors.set(section.volume.path, `volume_${anchors.size + 1}`)
  }
  return anchors
}

/**
 * The entries of the table of contents, in the order the body renders them.
 *
 * Volumes own the chapters that name them, so one walk over the chapter list
 * produces both levels: the list is already in body order.
 */
type TocEntry = { title: string; anchor: string; level: 1 | 2 }

function tocEntries(book: WorkBookModel, hasVolumePages: boolean): TocEntry[] {
  const anchors = volumeAnchors(book)
  const entries: TocEntry[] = []
  for (const section of bookSections(book)) {
    if (section.kind === 'volume') {
      entries.push({ title: section.volume.title, anchor: anchors.get(section.volume.path)!, level: 1 })
    } else {
      entries.push({ title: section.chapter.title, anchor: chapterAnchor(section.index), level: hasVolumePages ? 2 : 1 })
    }
  }
  return entries
}

function tocEntryParagraph(entry: TocEntry, tabPosition: number, layout: BookTemplate): Paragraph {
  return new Paragraph({
    style: entry.level === 1 ? 'TOC1' : 'TOC2',
    tabStops: [
      { type: TabStopType.RIGHT, position: tabPosition, leader: contentsLeader(layout) },
    ],
    children: [
      new InternalHyperlink({
        anchor: entry.anchor,
        children: [
          new TextRun({ text: entry.title }),
          new Run({ children: [new Tab()] }),
          // The page number is a field, not literal text: Word fills it in on
          // 更新域, and 只更新页码 updates these references in place.
          new PageReference(entry.anchor, { hyperlink: true }),
        ],
      }),
    ],
  })
}

function contentsLeader(layout: BookTemplate) {
  const plain = layout.toc.decoration === 'band' || layout.toc.decoration === 'short-rule' || layout.toc.decoration === 'gallery'
  return plain ? LeaderType.NONE : LeaderType.DOT
}

/**
 * The rule under the contents title.
 *
 * It gets a paragraph of its own instead of a border on the title: Word owns
 * the TOC field below, and a border on the title is drawn at the bottom of the
 * field's first result paragraph once Word rebuilds the field on open — which
 * puts a stray line between the first and second entry.
 */
function contentsRule(layout: BookTemplate, template: BookDocxTemplate): Paragraph | null {
  if (layout.toc.decoration === 'band' || layout.toc.decoration === 'none') return null
  return new Paragraph({
    keepNext: true,
    spacing: {
      before: Math.round(template.bodySize * 10 * 0.45),
      after: Math.round(template.bodySize * 10 * BOOK_TOC_TITLE_GAP_EM),
    },
    border: { bottom: { style: BorderStyle.SINGLE, size: 5, space: 0, color: layout.rule.slice(1) } },
    // A two-point empty run keeps the paragraph as thin as the rule it carries.
    children: [new TextRun({ text: '', font: template.bodyFont, size: 4 })],
  })
}

/**
 * A real Word table of contents: a multi-paragraph `TOC` field with a cached
 * result, written the same way Word writes it.
 *
 * The field is what Word owns — right-click 更新域, F9 or 更新目录 rebuilds it
 * from the Heading 1/2 paragraphs and fills in the page numbers; `w:dirty` and
 * `w:updateFields` ask for that refresh on open. The cached entries keep the
 * page readable in viewers that do not update fields, and stay clickable
 * because every entry links to its bookmark.
 *
 * The page numbers cannot be known before Word paginates the document, so the
 * cache leaves them to the PAGEREF fields instead of printing invented values.
 */
function tableOfContents(
  book: WorkBookModel,
  layout: BookTemplate,
  hasVolumePages: boolean,
  tabPosition: number,
): Paragraph[] {
  const entries = tocEntries(book, hasVolumePages)
  // No \u switch: front matter uses direct outline levels for the 导航窗格;
  // including outline levels here would also pull it into the printed 目录.
  const instruction = ` TOC \\o "1-${hasVolumePages ? 2 : 1}" \\h \\z `
  if (entries.length === 0) {
    return [
      new Paragraph({
        children: [
          new Run({
            children: [
              new FieldChar('begin', true),
              new InstructionText(instruction),
              new FieldChar('separate'),
              new FieldChar('end'),
            ],
          }),
        ],
      }),
    ]
  }

  const paragraphs = entries.map((entry) => tocEntryParagraph(entry, tabPosition, layout))
  paragraphs[0].addRunToFront(new Run({ children: [new FieldChar('separate')] }))
  paragraphs[0].addRunToFront(new Run({ children: [new InstructionText(instruction)] }))
  paragraphs[0].addRunToFront(new Run({ children: [new FieldChar('begin', true)] }))
  paragraphs[paragraphs.length - 1].addChildElement(
    new Run({ children: [new FieldChar('end')] }),
  )
  return paragraphs
}

/** A dedicated contents title followed by the cached Word field. */
function tocParagraphs(
  book: WorkBookModel,
  template: BookDocxTemplate,
  hasVolumePages: boolean,
  pageBreakBefore: boolean,
  tabPosition: number,
): Paragraph[] {
  const { layout } = template
  const { toc } = layout
  const rule = contentsRule(layout, template)
  const titleSize = Math.round(template.bodySize * toc.titleSizeEm)
  const gallery = toc.decoration === 'gallery'
  const companion = bookTocCompanion(layout)
  // 0.7em 的页码内边距，换算成缇（1pt = 20 缇）。
  const tocEntryPt = (template.bodySize / 2) * toc.entrySizeEm
  return [
    ...(gallery ? [contentsBar(layout, template, tabPosition, pageBreakBefore)] : []),
    new Paragraph({
      pageBreakBefore: gallery ? false : pageBreakBefore,
      alignment: toc.alignment === 'center' ? AlignmentType.CENTER : AlignmentType.LEFT,
      outlineLevel: 0,
      keepNext: true,
      spacing: {
        before: gallery ? 0 : 160,
        after: rule
          ? Math.round(template.bodySize * 10 * 0.45)
          : Math.round(template.bodySize * 10 * BOOK_TOC_TITLE_GAP_EM),
      },
      shading: toc.decoration === 'band' ? { type: ShadingType.CLEAR, fill: layout.accent.slice(1) } : undefined,
      children: [
        new TextRun({
          text: toc.title,
          font: template.headingFont,
          size: titleSize,
          bold: true,
          color: toc.decoration === 'band' ? 'FFFFFF' : layout.accent.slice(1),
        }),
        // 「目录」旁边的小号 CONTENTS：Word 没有伪元素，只能作为同一段的第二个 run。
        ...(companion
          ? [new TextRun({
            text: companion,
            font: template.headingFont,
            size: Math.round(titleSize * 0.4),
            characterSpacing: Math.round(titleSize * 0.4 * 0.2 * 10),
            color: layout.muted.slice(1),
          })]
          : []),
      ],
    }),
    ...(rule ? [rule] : []),
    ...tableOfContents(book, layout, hasVolumePages, gallery ? tabPosition - Math.round(tocEntryPt * 14) : tabPosition),
  ]
}

/**
 * 「画廊」目录顶部的墨条。
 *
 * Word 的 run 没有宽度，所以用一段只有下边框的空段落：右缩进把它压到 22mm 宽，
 * 边框粗细给到 4pt，看上去就是一截短墨条。
 */
function contentsBar(layout: BookTemplate, template: BookDocxTemplate, tabPosition: number, pageBreak: boolean): Paragraph {
  return new Paragraph({
    pageBreakBefore: pageBreak,
    keepNext: true,
    indent: { right: Math.max(0, tabPosition - mmToTwips(22)) },
    spacing: { before: 0, after: Math.round(template.bodySize * 10 * 0.55) },
    border: { bottom: { style: BorderStyle.SINGLE, size: 32, space: 4, color: layout.accent.slice(1) } },
    children: [new TextRun({ text: '', font: template.bodyFont, size: 4 })],
  })
}

function volumePage(
  title: string,
  template: BookDocxTemplate,
  startPage: boolean,
  anchor: string,
): Paragraph[] {
  const paragraphs: Paragraph[] = []
  const first = new Paragraph({
    pageBreakBefore: startPage,
    children: [new TextRun({ text: '', font: template.bodyFont, size: template.bodySize })],
  })
  paragraphs.push(first)
  paragraphs.push(...spacerParagraphs(7, template))
  paragraphs.push(
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      alignment: template.layout.align === 'center' ? AlignmentType.CENTER : AlignmentType.LEFT,
      spacing: { before: 240, after: 360 },
      // The bookmark is what the table of contents links to.
      children: bookmarkRange(anchor, [
        new TextRun({
          text: title,
          font: template.headingFont,
          size: Math.round(template.bodySize * BOOK_VOLUME_TITLE_SIZE_EM),
          bold: true,
          color: template.headingColor,
        }),
      ]),
    }),
  )
  paragraphs.push(...spacerParagraphs(4, template))
  return paragraphs
}

function chapterTitleParagraph(
  chapter: { title: string; label: string },
  template: BookDocxTemplate,
  hasVolumes: boolean,
  pageBreakBefore: boolean,
  anchor: string,
): Paragraph {
  const { layout, bodySize } = template
  const banner = layout.chapterStyle === 'banner'
  const ruled = layout.chapterStyle === 'ruled' || layout.bodyMode === 'columns'
  const children: TextRun[] = []
  if (chapter.label) children.push(new TextRun({
    text: chapter.label,
    font: bookNumberFont(layout),
    size: banner ? Math.round(bodySize * 1.25) : bodySize,
    bold: true,
    color: banner ? 'FFFFFF' : template.headingColor,
  }))
  children.push(new TextRun({
    text: chapter.title,
    break: chapter.label ? 1 : 0,
    font: template.headingFont,
    size: Math.round(bodySize * layout.chapterSizeEm),
    bold: true,
    color: banner ? 'FFFFFF' : layout.foreground.slice(1),
  }))
  return new Paragraph({
    heading: hasVolumes ? HeadingLevel.HEADING_2 : HeadingLevel.HEADING_1,
    pageBreakBefore,
    alignment: template.layout.align === 'center' ? AlignmentType.CENTER : AlignmentType.LEFT,
    keepNext: true,
    shading: banner ? { type: ShadingType.CLEAR, fill: template.headingColor } : undefined,
    indent: banner ? { left: bodySize * 8, right: bodySize * 8 } : undefined,
    border: ruled ? { bottom: { style: BorderStyle.SINGLE, size: 5, space: 8, color: layout.rule.slice(1) } } : undefined,
    spacing: {
      before: Math.round(template.bodySize * 10 * template.layout.chapterTopEm),
      after: Math.round(template.bodySize * 10 * template.layout.chapterBottomEm),
    },
    // The bookmark is what the table of contents links to.
    children: bookmarkRange(anchor, children),
  })
}

function chapterSynopsisParagraph(text: string, template: BookDocxTemplate): Paragraph {
  return new Paragraph({
    alignment: template.layout.align === 'center' ? AlignmentType.CENTER : AlignmentType.LEFT,
    spacing: { after: 360 },
    children: [
      new TextRun({
        text,
        font: template.bodyFont,
        size: Math.max(18, template.bodySize - 2),
        italics: true,
        color: '666666',
      }),
    ],
  })
}

function imageType(mime: string): 'png' | 'jpg' | 'gif' {
  if (mime === 'image/jpeg') return 'jpg'
  if (mime === 'image/gif') return 'gif'
  return 'png'
}

function coverSection(cover: ExportAsset, settings: DocxExportSettings) {
  const paper = paperSizeMm(settings.paper)
  const pageWidth = mmToPx(paper.width)
  const pageHeight = mmToPx(paper.height)
  const scale = Math.min(pageWidth / cover.width, pageHeight / cover.height)
  const width = Math.max(1, Math.round(cover.width * scale))
  const height = Math.max(1, Math.round(cover.height * scale))

  return {
    properties: {
      type: SectionType.NEXT_PAGE,
      page: {
        size: { width: mmToTwips(paper.width), height: mmToTwips(paper.height) },
        margin: { top: 0, right: 0, bottom: 0, left: 0, header: 0, footer: 0 },
      },
    },
    children: [
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 0, after: 0 },
        children: [
          new ImageRun({
            data: cover.bytes,
            transformation: { width, height },
            type: imageType(cover.mime),
          }),
        ],
      }),
    ],
  }
}

const noBandBorder = { style: BorderStyle.NONE, size: 0, color: 'auto' }

function docxBandBorder(style: PageRuleStyle) {
  if (style === 'none') return noBandBorder
  return {
    style:
      style === 'dashed'
        ? BorderStyle.DASHED
        : style === 'double'
          ? BorderStyle.DOUBLE
          : BorderStyle.SINGLE,
    size: style === 'double' ? 6 : 4,
    color: 'D0D0D0',
    space: 1,
  }
}

function bandTableBorders(style: PageRuleStyle, kind: 'header' | 'footer') {
  const edge = docxBandBorder(style)
  return {
    top: kind === 'footer' ? edge : noBandBorder,
    bottom: kind === 'header' ? edge : noBandBorder,
    left: noBandBorder,
    right: noBandBorder,
    insideHorizontal: noBandBorder,
    insideVertical: noBandBorder,
  }
}

function bandRunChildren(
  template: string,
  meta: BookMetadata,
  font: string,
): ParagraphChild[] {
  return parseBandTemplate(template, meta).map((segment) => {
    if (segment.kind === 'text') {
      return new TextRun({ text: segment.text, font, size: 18, color: '888888' })
    }
    return new TextRun({
      children: [segment.kind === 'page' ? PageNumber.CURRENT : PageNumber.TOTAL_PAGES],
      font,
      size: 18,
      color: '888888',
    })
  })
}

function logoRun(logo: NonNullable<BuildDocxBookInput['logo']>): ImageRun {
  const height = Math.max(1, Math.round(logo.heightMm * 96 / 25.4))
  const width = Math.max(1, Math.round(height * logo.asset.width / Math.max(1, logo.asset.height)))
  return new ImageRun({
    data: logo.asset.bytes,
    transformation: { width, height },
    type: imageType(logo.asset.mime),
  })
}

function bandTable(
  band: PageBandSettings,
  kind: 'header' | 'footer',
  slots: BandSlotTemplates,
  meta: BookMetadata,
  settings: DocxExportSettings,
  logo?: BuildDocxBookInput['logo'],
  chapterStyle?: string,
): Table | null {
  const logoMarkup = kind === 'header' && logo ? logoRun(logo) : null
  const empty =
    !slots.left.trim() && !slots.center.trim() && !slots.right.trim() && !logoMarkup
  if (empty) return null

  const paper = paperSizeMm(settings.paper)
  const contentTwips = mmToTwips(
    Math.max(40, paper.width - settings.marginsMm.left - settings.marginsMm.right),
  )
  const weights = slots.center === '{chapter}' ? [0.14, 0.72, 0.14]
    : slots.right === '{chapter}' ? [0.42, 0, 0.58]
    : [1 / 3, 1 / 3, 1 / 3]
  const columnWidths = weights.map(weight => Math.max(1, Math.floor(contentTwips * weight)))
  const slotsOrder: Array<keyof BandSlotTemplates> = ['left', 'center', 'right']

  const cell = (slot: keyof BandSlotTemplates, width: number) => {
    const children: ParagraphChild[] = []
    if (slot === 'left' && logoMarkup) children.push(logoMarkup)
    if (slot === 'left' && logoMarkup && slots.left.trim()) {
      children.push(new TextRun({ text: '  ', font: settings.bodyFont, size: 18 }))
    }
    if (slots[slot] === '{chapter}' && chapterStyle) {
      children.push(new SimpleField(`STYLEREF "${chapterStyle}"`))
    } else {
      children.push(...bandRunChildren(slots[slot], meta, bookNumberFont(BOOK_TEMPLATES[settings.templateId])))
    }
    return new TableCell({
      width: { size: width, type: WidthType.DXA },
      margins: { top: 0, bottom: 0, left: 0, right: 0 },
      borders: bandTableBorders('none', kind),
      children: [
        new Paragraph({
          alignment:
            slot === 'left'
              ? AlignmentType.LEFT
              : slot === 'right'
                ? AlignmentType.RIGHT
                : AlignmentType.CENTER,
          spacing: { before: 0, after: 0 },
          children,
        }),
      ],
    })
  }

  return new Table({
    width: { size: contentTwips, type: WidthType.DXA },
    columnWidths,
    borders: bandTableBorders(band.separator, kind),
    rows: [
      new TableRow({
        children: slotsOrder.map((slot, index) => cell(slot, columnWidths[index])),
      }),
    ],
  })
}

function headerFor(
  book: WorkBookModel,
  settings: DocxExportSettings,
  logo?: BuildDocxBookInput['logo'],
  chapterStyle?: string,
  even = false,
): Header {
  const style = BOOK_TEMPLATES[settings.templateId].runningStyle
  const slots = bandSlotTemplates(settings.header)
  if (chapterStyle) {
    if (style === 'centered-chapter') slots.center = '{chapter}'
    if (style === 'title-and-chapter' || style === 'editorial') slots.right = '{chapter}'
    if (style === 'outer-folio') {
      slots.center = even && book.meta.author ? '{author}' : '{title}'
      if (settings.footer.enabled) slots[even ? 'left' : 'right'] = '{page}'
    }
  }
  const table = bandTable(
    settings.header,
    'header',
    slots,
    book.meta,
    settings,
    logo,
    chapterStyle,
  )
  return new Header({
    children: [
      table || new Paragraph({ children: [new TextRun({ text: '' })] }),
    ],
  })
}

function editorialFooter(settings: DocxExportSettings): Footer {
  const color = BOOK_TEMPLATES[settings.templateId].accent.slice(1)
  return new Footer({ children: [new Paragraph({
    alignment: AlignmentType.RIGHT,
    children: [new TextRun({
      children: ['  ', PageNumber.CURRENT, '  '],
      font: bookNumberFont(BOOK_TEMPLATES[settings.templateId]),
      size: 18,
      bold: true,
      color: 'FFFFFF',
      shading: { type: ShadingType.CLEAR, fill: color },
    })],
  })] })
}

function footerFor(book: WorkBookModel, settings: DocxExportSettings): Footer {
  const footer = settings.footer
  const table = bandTable(
    footer,
    'footer',
    bandSlotTemplates(footer, {
      position: footer.pageNumberPosition,
      format: footer.pageNumberFormat,
    }),
    book.meta,
    settings,
  )
  return new Footer({
    children: [
      table || new Paragraph({ children: [new TextRun({ text: '' })] }),
    ],
  })
}

function emptyHeaderFooter() {
  return {
    header: new Header({ children: [new Paragraph({ children: [new TextRun({ text: '' })] })] }),
    footer: new Footer({ children: [new Paragraph({ children: [new TextRun({ text: '' })] })] }),
  }
}

export interface BuildDocxBookInput {
  book: WorkBookModel
  settings: DocxExportSettings
  assets: {
    images: Map<string, ExportAsset>
    mermaid: Map<string, ExportAsset>
    formulas: Map<string, ExportAsset>
  }
  cover?: ExportAsset
  pageImages?: Map<string, ExportAsset>
  logo?: { asset: ExportAsset; heightMm: number }
  onChapter?: (done: number, total: number) => void
}

function marginCaptionTable(figure: Paragraph, caption: Paragraph, bodyWidth: number): Table {
  const gap = mmToTwips(BOOK_MARGIN_NOTE.gapMm)
  const noteWidth = mmToTwips(BOOK_MARGIN_NOTE.widthMm) + gap
  const none = { style: BorderStyle.NONE }
  return new Table({
    alignment: AlignmentType.LEFT,
    layout: TableLayoutType.FIXED,
    width: { size: bodyWidth + noteWidth, type: WidthType.DXA },
    columnWidths: [bodyWidth, noteWidth],
    borders: { top: none, right: none, bottom: none, left: none, insideHorizontal: none, insideVertical: none },
    rows: [new TableRow({
      cantSplit: true,
      children: [
        new TableCell({ width: { size: bodyWidth, type: WidthType.DXA }, children: [figure] }),
        new TableCell({ width: { size: noteWidth, type: WidthType.DXA }, margins: { left: gap }, children: [caption] }),
      ],
    })],
  })
}

export async function buildDocxBook(input: BuildDocxBookInput): Promise<Blob> {
  const { book, settings, assets } = input
  const template = bookTemplate(settings)
  const twoColumns = template.layout.bodyMode === 'columns'
  const marginalia = template.layout.bodyMode === 'marginalia'
  const paper = paperSizeMm(settings.paper)
  const pageSize = { width: mmToTwips(paper.width), height: mmToTwips(paper.height) }
  const margins = {
    top: mmToTwips(settings.marginsMm.top),
    right: mmToTwips(settings.marginsMm.right),
    bottom: mmToTwips(settings.marginsMm.bottom),
    left: mmToTwips(settings.marginsMm.left),
    header: mmToTwips(12),
    footer: mmToTwips(12),
  }
  const contentMeasure = Math.max(40, paper.width - settings.marginsMm.left - settings.marginsMm.right)
  const contentWidthPx = mmToPx(twoColumns ? (contentMeasure - BOOK_COLUMN_GAP_MM) / 2 : contentMeasure)
  const maxImageHeight = Math.min(
    100 * 96 / 25.4,
    mmToPx(Math.max(1, paper.height - settings.marginsMm.top - settings.marginsMm.bottom) * BOOK_FIGURE_MAX_PAGE_FRACTION),
  )
  const contentWidthTwips = pageSize.width - margins.left - margins.right
  const frontMargins = marginalia ? { ...margins, right: margins.left } : margins
  const frontWidthTwips = pageSize.width - frontMargins.left - frontMargins.right
  const noBorder = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' } as const

  const imageGrid = (
    nodes: AdapterNode[],
    figureNumbers: Map<unknown, number>,
  ): Table => {
    const columns = nodes.length === 2 || nodes.length === 4 ? 2 : 3
    const columnWidth = Math.floor(contentWidthTwips / columns)
    const imageWidth = Math.floor(contentWidthPx / columns) - 12
    return new Table({
      rows: [
        new TableRow({
          cantSplit: true,
          children: nodes.map((node) => new TableCell({
            width: { size: columnWidth, type: WidthType.DXA },
            margins: { left: 60, right: 60, top: 0, bottom: 0 },
            children: renderDocxImageBlock(
              node,
              imageMap,
              template,
              figureNumbers.get(node) ?? null,
              imageWidth,
            ),
          })),
        }),
      ],
      width: { size: contentWidthTwips, type: WidthType.DXA },
      columnWidths: Array.from({ length: columns }, () => columnWidth),
      layout: TableLayoutType.FIXED,
      borders: {
        top: noBorder,
        bottom: noBorder,
        left: noBorder,
        right: noBorder,
        insideHorizontal: noBorder,
        insideVertical: noBorder,
      },
    })
  }

  const imageMap = new Map<string, Uint8Array>()
  const imageSizes = new Map<string, ImageSize>()
  for (const [src, asset] of assets.images) {
    imageMap.set(src, asset.bytes)
    imageSizes.set(src, { width: asset.width, height: asset.height })
  }
  const mermaidPngs = new Map<string, MermaidPng>()
  for (const [source, asset] of assets.mermaid) {
    mermaidPngs.set(source, {
      dataUrl: bytesToDataUrl(asset.bytes, asset.mime),
      width: asset.width,
      height: asset.height,
    })
  }
  const formulas = new Map<string, DocxFormulaImage>()
  for (const [key, asset] of assets.formulas) {
    formulas.set(key, {
      data: asset.bytes,
      width: asset.width,
      height: asset.height,
      display: key.startsWith('block:'),
    })
  }

  const hasVolumePages =
    book.options.includeVolumeTitles && book.chapters.some((chapter) => chapter.volumePath !== '')
  const headingOffset = hasVolumePages ? 2 : 1
  const chapterStyle = hasVolumePages ? 'Heading 2' : 'Heading 1'
  const outerFolio = template.layout.runningStyle === 'outer-folio' && settings.header.enabled
  const editorial = template.layout.runningStyle === 'editorial'
  const evenAndOddHeaderAndFooters = outerFolio

  const placement = pagePlacement(settings.frontMatterPages ?? [], book.chapters.map((chapter) => chapter.id), settings.pageOrder)
  const customPageBlocks = (page: FrontMatterPage, breakBefore: boolean): Array<Paragraph | Table> => {
    const image = input.pageImages?.get(page.id)
    if (image) {
      const ratio = image.height / image.width
      let width = Math.max(1, contentWidthPx)
      let height = Math.max(1, Math.round(width * ratio))
      const maxHeight = Math.max(1, Math.round(mmToPx(pageSize.height - margins.top - margins.bottom)))
      if (height > maxHeight) {
        height = maxHeight
        width = Math.max(1, Math.round(height / ratio))
      }
      return [new Paragraph({
        pageBreakBefore: breakBefore,
        alignment: AlignmentType.CENTER,
        spacing: { before: 0, after: 0 },
        children: [new ImageRun({
          data: image.bytes,
          transformation: { width, height },
          type: imageType(image.mime),
        })],
      })]
    }
    const isBlank = page.kind === 'blank'
    const hasTitle = !isBlank && !page.textBoxes?.length && Boolean(page.title.trim())
    const blocks: Array<Paragraph | Table> = []
    if (hasTitle) blocks.push(new Paragraph({
      pageBreakBefore: breakBefore,
      alignment: AlignmentType.CENTER,
      spacing: { before: 2400, after: 600 },
      children: [new TextRun({ text: page.title, font: template.headingFont, color: '262626', size: 36, bold: true })],
    }))
    if (!isBlank) {
      blocks.push(...page.content.split(/\r?\n/).map((line, index) => new Paragraph({
        pageBreakBefore: index === 0 && !hasTitle && breakBefore,
        spacing: { line: 360, after: 120 },
        children: [new TextRun({ text: line, font: 'Noto Serif SC', color: '262626', size: 22 })],
      })))
    }
    if (isBlank) blocks.push(new Paragraph({ pageBreakBefore: breakBefore, children: [] }))
    return blocks
  }

  const frontMatter: Array<Paragraph | Table> = []
  if (settings.includeCover && input.cover) {
    // 封面走独立零页边距节，和正文的页眉页脚、页码完全隔离。
  } else if (settings.includeCover) {
    frontMatter.push(...textCoverBlocks(book, template, frontWidthTwips))
  }
  if (settings.includeTitlePage) {
    frontMatter.push(...metadataParagraphs(book, template, frontMatter.length > 0))
  }
  if (settings.includeCopyright) {
    const copyright = copyrightParagraphs(book, template)
    copyright[0] = new Paragraph({
      pageBreakBefore: frontMatter.length > 0,
      children: [new TextRun({ text: '', font: template.bodyFont, size: template.bodySize })],
    })
    frontMatter.push(...copyright)
  }
  if (settings.includeSynopsis && book.meta.description.trim()) {
    frontMatter.push(...synopsisParagraphs(book, template, frontMatter.length > 0))
  }
  for (const page of placement.front) frontMatter.push(...customPageBlocks(page, frontMatter.length > 0))
  if (settings.includeToc && book.options.includeToc) {
    frontMatter.push(
      ...tocParagraphs(
        book,
        template,
        hasVolumePages,
        frontMatter.length > 0,
        frontWidthTwips,
      ),
    )
  }

  const body: Array<Paragraph | Table> = []
  const bodySectionStarts: { start: number; columns?: boolean }[] = [{ start: 0 }]
  const chapterTotal = book.chapters.length
  const bookFigureNumbers = collectJsonFigureNumbers({
    type: 'doc',
    content: book.chapters.flatMap((chapter) =>
      Array.isArray(chapter.doc.content) ? (chapter.doc.content as JsonNode[]) : [],
    ),
  })

  withDocxBookRenderContext(
    {
      headingOffset,
      maxImageWidth: contentWidthPx,
      maxImageHeight,
      sectionFont: bookSectionFont(template.layout),
      captionFont: template.layout.fonts.note,
      formulas,
    },
    () => {
      // The same anchors the table of contents linked to.
      const anchors = volumeAnchors(book)
      for (const section of bookSections(book)) {
        const separateSections = outerFolio || twoColumns
        if (separateSections && settings.chapterPageBreak && body.length > bodySectionStarts.at(-1)!.start) {
          bodySectionStarts.push({ start: body.length })
        }
        if (section.kind === 'volume') {
          body.push(...volumePage(section.volume.title, template, !separateSections && body.length > 0, anchors.get(section.volume.path)!))
          continue
        }
        const { chapter, index: chapterIndex } = section
        for (const page of placement.before.get(chapter.id) ?? []) body.push(...customPageBlocks(page, body.length > 0))
        body.push(
          chapterTitleParagraph(
            bookChapterHeading(template.layout, chapter.title, chapterIndex, book.meta.language),
            template,
            hasVolumePages,
            !separateSections && settings.chapterPageBreak && body.length > 0,
            chapterAnchor(chapterIndex),
          ),
        )
        if (book.options.includeChapterSynopsis && chapter.synopsis) {
          body.push(chapterSynopsisParagraph(chapter.synopsis, template))
        }

        const doc = toAdapter(chapter.doc as JsonNode, imageSizes)
        const figureNumbers = new Map<unknown, number>()
        doc.descendants((node) => {
          if (node.type.name !== 'image' && node.type.name !== 'resizableImage') return true
          const number = bookFigureNumbers.get(node.json)
          if (number) figureNumbers.set(node, number)
          return true
        })
        const textStart = body.length
        for (let blockIndex = 0; blockIndex < doc.content.length;) {
          const block = doc.content[blockIndex]
          const image = block.type.name === 'image' || block.type.name === 'resizableImage'
          if (!marginalia && image) {
            let end = blockIndex + 1
            while (end < doc.content.length) {
              const next = doc.content[end]
              if (next.type.name !== 'image' && next.type.name !== 'resizableImage') break
              end += 1
            }
            const images = doc.content.slice(blockIndex, end)
            if (images.length > 1) {
              body.push(imageGrid(images, figureNumbers))
              blockIndex = end
              continue
            }
          }
          const rendered = renderDocxBlock(block, template, imageMap, figureNumbers, mermaidPngs)
          if (marginalia && (block.type.name === 'image' || block.type.name === 'resizableImage')
            && rendered.length === 2 && rendered[0] instanceof Paragraph && rendered[1] instanceof Paragraph) {
            body.push(marginCaptionTable(rendered[0], rendered[1], contentWidthTwips))
          } else {
            body.push(...rendered)
          }
          blockIndex += 1
        }
        if (twoColumns && body.length > textStart) bodySectionStarts.push({ start: textStart, columns: true })
        input.onChapter?.(chapterIndex + 1, chapterTotal)
      }
    },
  )
  for (const page of placement.end) body.push(...customPageBlocks(page, body.length > 0))

  const sections: ISectionOptions[] = []
  if (settings.includeCover && input.cover) {
    sections.push(coverSection(input.cover, settings))
  }

  if (frontMatter.length > 0) {
    const blank = emptyHeaderFooter()
    sections.push({
      properties: {
        type: SectionType.NEXT_PAGE,
        page: { size: pageSize, margin: frontMargins },
      },
      headers:
        settings.header.enabled && !settings.header.hideOnFrontMatter
          ? { default: headerFor(book, settings, input.logo) }
          : { first: blank.header, default: blank.header },
      footers:
        settings.footer.enabled && !settings.footer.hideOnFrontMatter
          ? { default: footerFor(book, settings) }
          : { first: blank.footer, default: blank.footer },
      children: frontMatter,
    })
  }

  const bodyHeaders = settings.header.enabled ? {
    default: headerFor(book, settings, input.logo, chapterStyle),
    even: evenAndOddHeaderAndFooters ? headerFor(book, settings, input.logo, chapterStyle, true) : undefined,
    first: outerFolio ? emptyHeaderFooter().header : undefined,
  } : undefined
  const bodyFooters = settings.footer.enabled && !outerFolio ? {
    default: editorial ? editorialFooter(settings) : footerFor(book, settings),
  } : undefined
  for (const [index, section] of bodySectionStarts.entries()) {
    sections.push({
      properties: {
        type: section.columns ? SectionType.CONTINUOUS
          : outerFolio && settings.chapterPageBreak ? SectionType.ODD_PAGE : SectionType.NEXT_PAGE,
        column: twoColumns ? { count: section.columns ? 2 : 1, space: mmToTwips(BOOK_COLUMN_GAP_MM) } : undefined,
        titlePage: outerFolio,
        page: {
          size: pageSize,
          margin: margins,
          pageNumbers: index === 0 ? { start: 1, formatType: NumberFormat.DECIMAL } : undefined,
        },
      },
      // Subsequent chapters inherit these headers, including the blank opening.
      headers: index === 0 ? bodyHeaders : undefined,
      footers: index === 0 ? bodyFooters : undefined,
      children: body.slice(section.start, bodySectionStarts[index + 1]?.start),
    })
  }

  // The table of contents sets its own rhythm: an entry line is one and a half
  // times its own size, a category keeps a wider gap above it so its chapters
  // read as a group, and chapters inside a group sit close together.
  const galleryToc = template.layout.toc.decoration === 'gallery'
  const tocEntryPt = (template.bodySize / 2) * template.layout.toc.entrySizeEm
  const tocTwips = (em: number) => Math.round(tocEntryPt * 20 * em)
  const tocGroupGap = Math.max(0.7, template.layout.toc.entryGapEm)
  const tocEntryGap = Math.max(0.12, template.layout.toc.entryGapEm * 0.3)

  const document = new Document({
    title: book.meta.title,
    subject: book.meta.subtitle || undefined,
    creator: book.meta.author || '大懒猫写作',
    description: book.meta.description || undefined,
    keywords: book.meta.keywords.join(', ') || undefined,
    lastModifiedBy: '大懒猫写作',
    revision: 1,
    evenAndOddHeaderAndFooters,
    features: { updateFields: true },
    styles: {
      default: {
        document: {
          run: {
            font: template.bodyFont,
            size: template.bodySize,
            color: template.bodyColor,
          },
          paragraph: {
            spacing: { line: template.lineSpacing, after: template.paragraphSpacing },
          },
        },
        heading1: {
          run: { font: template.headingFont, size: template.headingSizes.h1, bold: true, color: template.headingColor },
          paragraph: { spacing: { before: 240, after: 160 } },
        },
        heading2: {
          run: { font: template.headingFont, size: template.headingSizes.h2, bold: true, color: template.headingColor },
          paragraph: { spacing: { before: 200, after: 120 } },
        },
        heading3: {
          run: { font: template.headingFont, size: template.headingSizes.h3, bold: true, color: template.headingColor },
          paragraph: { spacing: { before: 160, after: 100 } },
        },
      },
      // Word rebuilds the TOC with these styles on 更新域; defining them here
      // keeps an updated field looking the same as the cached result.
      paragraphStyles: [
        {
          id: 'TOC1',
          name: 'toc 1',
          basedOn: 'Normal',
          next: 'Normal',
          quickFormat: true,
          run: {
            font: bookHeadingFont(template.layout),
            size: Math.round(template.bodySize * template.layout.toc.entrySizeEm),
            bold: true,
            color: template.layout.accent.slice(1),
          },
          paragraph: {
            spacing: {
              line: tocTwips(1.5),
              lineRule: LineRuleType.AT_LEAST,
              before: tocTwips(tocGroupGap),
              after: 0,
            },
            // 「画廊」目录的卷行是整条浅底带 + 左侧色条，Word 用段落底纹和左边框画。
            ...(galleryToc ? {
              shading: { type: ShadingType.CLEAR, fill: BOOK_TOC_BAND_FILL.slice(1) },
              border: { left: { style: BorderStyle.SINGLE, size: 20, space: 6, color: template.layout.accent.slice(1) } },
              indent: { left: 0, right: tocTwips(0.7) },
              spacing: {
                line: tocTwips(1.5),
                lineRule: LineRuleType.AT_LEAST,
                before: tocTwips(0.9),
                after: tocTwips(0.6),
              },
            } : {}),
          },
        },
        {
          id: 'TOC2',
          name: 'toc 2',
          basedOn: 'Normal',
          next: 'Normal',
          quickFormat: true,
          run: {
            // The table of contents is set in the heading face, not the body
            // serif: the same rule the HTML and EPUB contents already follow.
            font: bookHeadingFont(template.layout),
            size: Math.round(template.bodySize * template.layout.toc.entrySizeEm),
            color: galleryToc ? template.layout.foreground.slice(1) : template.layout.muted.slice(1),
          },
          paragraph: {
            spacing: {
              line: tocTwips(1.5),
              lineRule: LineRuleType.AT_LEAST,
              before: tocTwips(tocEntryGap),
              after: 0,
            },
            indent: { left: galleryToc ? tocTwips(1.9) : tocTwips(2), right: galleryToc ? tocTwips(0.7) : undefined },
            ...(galleryToc ? {
              spacing: {
                line: tocTwips(1.5),
                lineRule: LineRuleType.AT_LEAST,
                before: tocTwips(0.42),
                after: tocTwips(0.42),
              },
            } : {}),
          },
        },
      ],
    },
    numbering: {
      config: [
        {
          reference: 'default-numbering',
          levels: [
            ...[0, 1, 2].map(level => ({
              level,
              format: LevelFormat.DECIMAL,
              text: `%${level + 1}.`,
              alignment: AlignmentType.LEFT,
              style: { run: { font: bookNumberFont(template.layout) } },
            })),
          ],
        },
      ],
    },
    sections,
  })

  return Packer.toBlob(document)
}
