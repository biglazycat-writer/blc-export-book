import { createPageFooter, createPageHeader } from './page-band'
import type {
  BookTemplateId,
  BookMetadata,
  DocxExportSettings,
  EpubExportSettings,
  PageBandSlot,
  PageHeaderSettings,
  PdfExportSettings,
  WorkExportPaper,
  WorkExportSettings,
} from './types'

export interface BookTemplate {
  cover: {
    style: 'plain' | 'songting' | 'monograph' | 'fiction' | 'editorial' | 'tufte' | 'collection' | 'proceedings'
    background: string
    foreground: string
    muted: string
    rule: string
    titleSizeEm: number
    /** 副标题字号（em）；缺省按各版式自己的比例。 */
    subtitleSizeEm?: number
  }
  fonts: {
    body: string
    heading: string
    note: string
  }
  toc: {
    title: string
    alignment: 'center' | 'left'
    decoration: 'rule' | 'short-rule' | 'band' | 'gallery' | 'none'
    titleSizeEm: number
    entrySizeEm: number
    entryGapEm: number
    titleTrackingEm: number
  }
  chapterStyle: 'plain' | 'ruled' | 'banner'
  bodyMode?: 'marginalia' | 'verse' | 'columns'
  runningStyle?: 'centered-chapter' | 'title-and-chapter' | 'outer-folio' | 'editorial'
  runningHeader: PageHeaderSettings
  folioPosition: PageBandSlot
  paper: WorkExportPaper
  margin: { top: number; bottom: number; side: number }
  foreground: string
  accent: string
  muted: string
  rule: string
  bodySizePt: number
  lineHeight: number
  paragraphGapEm: number
  indent: 0 | 2
  align: 'center' | 'left'
  chapterSizeEm: number
  chapterTopEm: number
  chapterBottomEm: number
  readingWidthEm: number
}

export const BOOK_SERIF_FONT = 'Noto Serif SC'
export const BOOK_SANS_FONT = 'Noto Sans SC'
export const BOOK_KAI_FONT = 'LXGW WenKai'
export const BOOK_DISPLAY_FONT = 'Smiley Sans'
export const BOOK_BODY_FONT = BOOK_SERIF_FONT
export const BOOK_SECTION_SIZES = [1.5, 1.28, 1.14] as const
export const DEFAULT_BOOK_TEMPLATE: BookTemplateId = 'basic-a4'
export const BOOK_VOLUME_TITLE_SIZE_EM = 2.0
export const BOOK_MARGIN_NOTE = { widthMm: 42, gapMm: 7 }
export const BOOK_COLUMN_GAP_MM = 6
export const BOOK_TOC_TITLE_GAP_EM = 1.2
/** 「画廊」目录里卷/分类行的浅色底带。 */
export const BOOK_TOC_BAND_FILL = '#f3f3f3'
/**
 * 教材封面的放射扇形渐变端点：深青绿 → 浅灰。
 * 两种格式（Typst 矢量 / Canvas）都按这两个端点做线性插值，保持一致。
 */
export const BOOK_COVER_RAY_FROM = '#176b70'
export const BOOK_COVER_RAY_TO = '#e3ecec'
/** 放射线数量、半径（mm）与线宽（mm），两种格式共用。 */
export const BOOK_COVER_RAY_COUNT = 40
export const BOOK_COVER_RAY_INNER_MM = 0
export const BOOK_COVER_RAY_OUTER_MM = 92
export const BOOK_COVER_RAY_WIDTH_MM = 1.5
/** 教材封面正文的左右内缩（mm）：封面页 margin 为 0，内缩由封面块自己给。 */
export const BOOK_COVER_INSET_MM = 27
/** 扇形张角区间（度，屏幕坐标：180 = 正左，270 = 正上）。 */
export const BOOK_COVER_RAY_FROM_DEG = 180
export const BOOK_COVER_RAY_TO_DEG = 270
/** 放射扇形圆心相对版心右下角的上移量（mm）：0 即从右下角展开。 */
export const BOOK_COVER_RAY_LIFT_MM = 0

/**
 * 放射扇形第 `index` 条线的颜色：沿 `BOOK_COVER_RAY_FROM → TO` 线性插值。
 * Typst 与 Canvas 两条渲染路径共用，保证 PDF 和 PNG 封面同色。
 */
export function bookCoverRayColor(index: number, count = BOOK_COVER_RAY_COUNT): string {
  const channel = (hex: string, offset: number) => parseInt(hex.slice(offset, offset + 2), 16)
  const t = count <= 1 ? 0 : Math.min(1, Math.max(0, index / (count - 1)))
  return '#' + [1, 3, 5]
    .map(offset => Math.round(
      channel(BOOK_COVER_RAY_FROM, offset)
      + (channel(BOOK_COVER_RAY_TO, offset) - channel(BOOK_COVER_RAY_FROM, offset)) * t,
    ).toString(16).padStart(2, '0'))
    .join('')
}

// Sources and licenses for the book layouts are in docs/book-templates.md.
export const BOOK_TEMPLATES: Record<BookTemplateId, BookTemplate> = {
  'basic-a4': {
    cover: { style: 'plain', background: '#ffffff', foreground: '#20252a', muted: '#5d6369', rule: '#bac1c7', titleSizeEm: 5.5, subtitleSizeEm: 3 },
    fonts: { body: BOOK_SERIF_FONT, heading: BOOK_SERIF_FONT, note: BOOK_SERIF_FONT },
    toc: { title: '目录', alignment: 'left', decoration: 'gallery', titleSizeEm: 2.6, entrySizeEm: 0.95, entryGapEm: 0.5, titleTrackingEm: 0 },
    chapterStyle: 'plain',
    runningHeader: createPageHeader(false),
    folioPosition: 'center',
    paper: 'a4',
    margin: { top: 23, bottom: 23, side: 24 },
    foreground: '#262626',
    accent: '#272727',
    muted: '#626262',
    rule: '#c2c2c2',
    bodySizePt: 11,
    lineHeight: 1.62,
    paragraphGapEm: 0.23,
    indent: 2,
    align: 'left',
    chapterSizeEm: 1.75,
    chapterTopEm: 1.45,
    chapterBottomEm: 1.65,
    readingWidthEm: 39,
  },
  'songting-book': {
    cover: { style: 'songting', background: '#ffffff', foreground: '#181818', muted: '#555555', rule: '#333333', titleSizeEm: 3 },
    fonts: { body: BOOK_SERIF_FONT, heading: BOOK_SANS_FONT, note: BOOK_SERIF_FONT },
    toc: { title: '目　　录', alignment: 'center', decoration: 'rule', titleSizeEm: 1.9, entrySizeEm: 0.96, entryGapEm: 0.52, titleTrackingEm: 0.12 },
    chapterStyle: 'plain',
    runningStyle: 'centered-chapter',
    runningHeader: createPageHeader(true, { center: '{title}', separator: 'solid' }),
    folioPosition: 'center',
    paper: 'a5',
    margin: { top: 25, bottom: 25, side: 20 },
    foreground: '#222222',
    accent: '#181818',
    muted: '#565656',
    rule: '#333333',
    bodySizePt: 12,
    lineHeight: 1.87,
    paragraphGapEm: 0.15,
    indent: 2,
    align: 'center',
    chapterSizeEm: 1.83,
    chapterTopEm: 0.85,
    chapterBottomEm: 1.85,
    readingWidthEm: 26,
  },
  'neat-book': {
    cover: { style: 'monograph', background: '#ffffff', foreground: '#243746', muted: '#687882', rule: '#176b70', titleSizeEm: 31 / 10.5 },
    fonts: { body: BOOK_SERIF_FONT, heading: BOOK_SANS_FONT, note: BOOK_SERIF_FONT },
    toc: { title: '目录', alignment: 'left', decoration: 'short-rule', titleSizeEm: 1.75, entrySizeEm: 0.94, entryGapEm: 0.45, titleTrackingEm: 0.12 },
    chapterStyle: 'ruled',
    runningStyle: 'title-and-chapter',
    runningHeader: createPageHeader(true, { left: '{title}', separator: 'solid' }),
    folioPosition: 'center',
    paper: 'a4',
    margin: { top: 25, bottom: 24, side: 26 },
    foreground: '#243746',
    accent: '#176b70',
    muted: '#687882',
    rule: '#dce3e8',
    bodySizePt: 10.5,
    lineHeight: 1.53,
    paragraphGapEm: 0.15,
    indent: 2,
    align: 'left',
    chapterSizeEm: 25 / 10.5,
    chapterTopEm: 2.7,
    chapterBottomEm: 3.2,
    readingWidthEm: 40,
  },
  'wonderous-book': {
    cover: { style: 'fiction', background: '#ffffff', foreground: '#171717', muted: '#454545', rule: '#171717', titleSizeEm: 2 },
    fonts: { body: BOOK_SERIF_FONT, heading: BOOK_SERIF_FONT, note: BOOK_SERIF_FONT },
    toc: { title: '目　录', alignment: 'center', decoration: 'short-rule', titleSizeEm: 1.5, entrySizeEm: 0.92, entryGapEm: 0.32, titleTrackingEm: 0.16 },
    chapterStyle: 'plain',
    runningStyle: 'outer-folio',
    runningHeader: createPageHeader(true, { center: '{title}', separator: 'none' }),
    folioPosition: 'center',
    paper: 'b5',
    margin: { top: 22.5, bottom: 17.5, side: 20 },
    foreground: '#222222',
    accent: '#171717',
    muted: '#565656',
    rule: '#b7b7b7',
    bodySizePt: 11,
    lineHeight: 1.51,
    paragraphGapEm: 0,
    indent: 2,
    align: 'left',
    chapterSizeEm: 2,
    chapterTopEm: 2.8,
    chapterBottomEm: 1.25,
    readingWidthEm: 33,
  },
  'bookly-modern': {
    cover: { style: 'editorial', background: '#ffffff', foreground: '#1c1c1c', muted: '#545454', rule: '#c1002a', titleSizeEm: 2.8 },
    fonts: { body: BOOK_SERIF_FONT, heading: BOOK_DISPLAY_FONT, note: BOOK_SERIF_FONT },
    toc: { title: '目录', alignment: 'left', decoration: 'band', titleSizeEm: 1.8, entrySizeEm: 0.95, entryGapEm: 0.4, titleTrackingEm: 0.08 },
    chapterStyle: 'banner',
    runningStyle: 'editorial',
    runningHeader: createPageHeader(true, { left: '{title}', separator: 'solid' }),
    folioPosition: 'right',
    paper: 'b5',
    margin: { top: 22, bottom: 22, side: 20 },
    foreground: '#252328',
    accent: '#c1002a',
    muted: '#5e5157',
    rule: '#e5b4be',
    bodySizePt: 11,
    lineHeight: 1.62,
    paragraphGapEm: 0.6,
    indent: 0,
    align: 'left',
    chapterSizeEm: 1.75,
    chapterTopEm: 0,
    chapterBottomEm: 2.3,
    readingWidthEm: 35,
  },
  'tufte-book': {
    cover: { style: 'tufte', background: '#fcfaf4', foreground: '#232925', muted: '#4c554b', rule: '#6b766c', titleSizeEm: 3.15 },
    fonts: { body: BOOK_KAI_FONT, heading: BOOK_SERIF_FONT, note: BOOK_KAI_FONT },
    toc: { title: '目录', alignment: 'left', decoration: 'short-rule', titleSizeEm: 1.75, entrySizeEm: 0.9, entryGapEm: 0.42, titleTrackingEm: 0.16 },
    chapterStyle: 'plain',
    bodyMode: 'marginalia',
    runningHeader: createPageHeader(true, { left: '{title}', separator: 'none' }),
    folioPosition: 'left',
    paper: 'a4',
    margin: { top: 26, bottom: 25, side: 23 },
    foreground: '#292c26',
    accent: '#303c33',
    muted: '#586159',
    rule: '#bac2b8',
    bodySizePt: 11,
    lineHeight: 1.57,
    paragraphGapEm: 0.35,
    indent: 0,
    align: 'left',
    chapterSizeEm: 2.35,
    chapterTopEm: 1.8,
    chapterBottomEm: 2.35,
    readingWidthEm: 48,
  },
  'memoir-verse': {
    cover: { style: 'collection', background: '#f9f4e8', foreground: '#33291f', muted: '#65564b', rule: '#9a704b', titleSizeEm: 2.5 },
    fonts: { body: BOOK_KAI_FONT, heading: BOOK_KAI_FONT, note: BOOK_KAI_FONT },
    toc: { title: '篇目', alignment: 'center', decoration: 'short-rule', titleSizeEm: 1.65, entrySizeEm: 0.96, entryGapEm: 0.62, titleTrackingEm: 0.25 },
    chapterStyle: 'plain',
    bodyMode: 'verse',
    runningHeader: createPageHeader(false),
    folioPosition: 'center',
    paper: 'a6',
    margin: { top: 17, bottom: 16, side: 16 },
    foreground: '#302820',
    accent: '#503b2b',
    muted: '#6b5e53',
    rule: '#c5b29a',
    bodySizePt: 10.5,
    lineHeight: 1.52,
    paragraphGapEm: 1.05,
    indent: 0,
    align: 'center',
    chapterSizeEm: 1.72,
    chapterTopEm: 2.6,
    chapterBottomEm: 2.4,
    readingWidthEm: 24,
  },
  'charged-ieee': {
    cover: { style: 'proceedings', background: '#ffffff', foreground: '#202b34', muted: '#4b5864', rule: '#324c60', titleSizeEm: 3 },
    fonts: { body: BOOK_SERIF_FONT, heading: BOOK_SANS_FONT, note: BOOK_SERIF_FONT },
    toc: { title: '目录', alignment: 'center', decoration: 'none', titleSizeEm: 1.5, entrySizeEm: 0.88, entryGapEm: 0.22, titleTrackingEm: 0.1 },
    chapterStyle: 'plain',
    bodyMode: 'columns',
    runningHeader: createPageHeader(true, { left: '{title}', right: '{author}' }),
    folioPosition: 'right',
    paper: 'a4',
    margin: { top: 22, bottom: 23, side: 19 },
    foreground: '#21272d',
    accent: '#223e52',
    muted: '#515c66',
    rule: '#b8c5cd',
    bodySizePt: 10,
    lineHeight: 1.36,
    paragraphGapEm: 0.24,
    indent: 2,
    align: 'center',
    chapterSizeEm: 2.05,
    chapterTopEm: 0.6,
    chapterBottomEm: 1.6,
    readingWidthEm: 51,
  },
}

export const BOOK_FIGURE_MAX_PAGE_FRACTION = 0.42

const FONT_STACKS: Record<string, string> = {
  [BOOK_SERIF_FONT]: '"Noto Serif SC", "Songti SC", SimSun, serif',
  [BOOK_SANS_FONT]: '"Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif',
  [BOOK_KAI_FONT]: '"LXGW WenKai", "KaiTi", "STKaiti", "Kaiti SC", serif',
  [BOOK_DISPLAY_FONT]: '"Smiley Sans", "PingFang SC", "Microsoft YaHei", sans-serif',
}

export function bookFontStack(name: string): string {
  return FONT_STACKS[name] ?? `"${name}", serif`
}

export function bookBodyFont(layout: BookTemplate): string {
  return layout.fonts.body
}

export function bookHeadingFont(layout: BookTemplate): string {
  return layout.fonts.heading
}

export function bookNoteFont(layout: BookTemplate): string {
  return layout.fonts.note
}

export function bookSectionFont(layout: BookTemplate): string {
  return layout.bodyMode === 'verse' ? BOOK_KAI_FONT : BOOK_SANS_FONT
}

export function bookNumberFont(layout: BookTemplate): string {
  return layout.cover.style === 'fiction' || layout.bodyMode === 'verse' ? BOOK_SERIF_FONT : BOOK_SANS_FONT
}

export function bookTocCss(layout: BookTemplate): string {
  const { toc } = layout
  const titleRule = toc.decoration === 'band'
    ? `background: ${layout.accent}; color: #ffffff; padding: 0.55em 0.8em; border-bottom: 0;`
    : toc.decoration === 'short-rule' || toc.decoration === 'none'
      ? `border-bottom: 0; padding-bottom: 0;`
      : `border-bottom: 1px solid ${layout.rule}; padding-bottom: 0.45em;`
  const shortRule = toc.decoration === 'short-rule'
    ? `
.toc-title::after {
  content: "";
  display: block;
  width: 22mm;
  margin: 0.55em ${toc.alignment === 'center' ? 'auto' : '0'} 0;
  border-top: 1px solid ${layout.rule};
}`
    : ''
  // 「画廊」目录：标题上方一截墨条 + 英文小标，卷行整条浅底带并带左侧色条，
  // 章行去掉原本的竖线缩进。EPUB 没有页码，所以这里只对齐条目样式。
  const companion = bookTocCompanion(layout)
  const galleryStyle = toc.decoration === 'gallery' ? `
.toc-title { position: relative; padding-top: 11mm; padding-bottom: 0.5em; }
.toc-title::before {
  content: "";
  position: absolute;
  top: 0;
  left: 0;
  width: 22mm;
  height: 4.4mm;
  background: ${layout.accent};
}${companion ? `
.toc-title::after {
  content: "${companion}";
  margin-left: 0.55em;
  font-size: 0.4em;
  font-weight: 400;
  letter-spacing: 0.2em;
  color: ${layout.muted};
}` : ''}
.toc-page li.toc-volume > a {
  display: block;
  background: ${BOOK_TOC_BAND_FILL};
  border-left: 2.5pt solid ${layout.accent};
  padding: 0.5em 0.7em;
  color: ${layout.accent};
}
.toc-page li.toc-chapter > a {
  display: block;
  background: none;
  border-left: 0;
  padding: 0.42em 0 0.42em 1.1em;
  font-weight: 400;
  color: ${layout.foreground};
}
.toc-page li li {
  border-left: 0;
  padding-left: 0;
  margin-left: 0;
  color: ${layout.foreground};
}
.toc-page li { margin-bottom: 0.1em; }` : ''
  const entryStyle = layout.cover.style === 'proceedings'
    ? `
.toc-page ol { counter-reset: toc-entry; }
.toc-page li.toc-chapter > a::before {
  content: counter(toc-entry, decimal-leading-zero) ". ";
  counter-increment: toc-entry;
  color: ${layout.muted};
  font-family: ${bookFontStack(bookNumberFont(layout))};
}`
    : layout.cover.style === 'editorial'
      ? `
.toc-page li.toc-chapter {
  border-left: 2px solid ${layout.accent};
  padding-left: 0.75em;
}`
      : layout.cover.style === 'monograph'
        ? `
.toc-page li.toc-chapter {
  border-bottom: 1px dotted ${layout.rule};
  padding-bottom: 0.38em;
}`
        : ''
  return `
.toc-page ol {
  list-style: none;
  padding-left: 0;
  margin: 0;
}
.toc-page ol ol { padding-left: 1.4em; }
.toc-page li {
  font-size: ${toc.entrySizeEm}em;
  margin: 0 0 ${toc.entryGapEm}em;
  line-height: 1.35;
  text-indent: 0;
}
.toc-page li li {
  font-size: 1em;
  margin-left: 1.15em;
  color: ${layout.muted};
  border-left: 1px solid ${layout.rule};
  padding-left: 0.65em;
}
.toc-page li.toc-volume > a,
.toc-page li.toc-chapter > a {
  color: ${layout.accent};
  font-family: ${bookFontStack(layout.fonts.heading)};
  font-weight: 700;
}
.toc-page li.toc-chapter > a { font-weight: 500; }
.toc-title {
  color: ${toc.decoration === 'band' ? '#ffffff' : layout.accent};
  font-family: ${bookFontStack(layout.fonts.heading)};
  font-size: ${toc.titleSizeEm}em;
  text-align: ${toc.alignment};
  letter-spacing: ${toc.titleTrackingEm}em;
  margin: 0 0 ${BOOK_TOC_TITLE_GAP_EM / toc.titleSizeEm}em;
  page-break-before: auto;
  break-before: auto;
  ${titleRule}
}${shortRule}${galleryStyle}${entryStyle}`
}

export function bookChapterHeading(layout: BookTemplate, title: string, index: number, language: string) {
  if (layout.chapterStyle === 'plain') return { title, label: '' }
  const numbered = /^(第\s*[0-9０-９〇零一二两三四五六七八九十百千万]+\s*[章节回]|Chapter\s+[0-9]+\b)(.*)$/iu.exec(title)
  if (numbered) {
    const caption = numbered[2].replace(/^[\s、.．:：·—-]+/u, '')
    return caption ? { title: caption, label: numbered[1] } : { title, label: '' }
  }
  const number = index + 1
  return { title, label: language.toLowerCase().startsWith('zh') ? `第 ${number} 章` : `Chapter ${number}` }
}

export function bookCoverImprint(layout: BookTemplate, meta: BookMetadata): string[] {
  if (layout.cover.style === 'plain' || layout.cover.style === 'fiction') return []
  const date = layout.cover.style === 'songting'
    ? meta.publicationDate.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$1 年 $2 月 $3 日')
    : meta.publicationDate
  return [meta.publisher, date].filter(value => value.trim())
}

/**
 * 画廊式目录在中文「目录」右侧补的英文小标。
 *
 * 英文书的目录标题本身就是 Contents，再加一个就成了两遍，所以只在标题是中文时给。
 */
export function bookTocCompanion(layout: BookTemplate): string {
  if (layout.toc.decoration !== 'gallery') return ''
  return /[\u3400-\u9fff]/.test(layout.toc.title) ? 'CONTENTS' : ''
}

export function isBookTemplateId(value: unknown): value is BookTemplateId {
  return typeof value === 'string' && Object.hasOwn(BOOK_TEMPLATES, value)
}

/**
 * 把封面标题按字均分成若干行，返回每行的字数。
 *
 * 画廊式封面（内框 + 大标题）里一行末尾挂一个孤字很难看，而 Typst 的
 * `linebreaks: "optimized"` 对中文不起作用（中文没有可拉伸的空白，贪心断行
 * 与最优断行的代价相同）。所以由调用方算出「一行放得下几个字」，再在这里
 * 均分成 `ceil(字数 / 每行)` 行。只对没有空格的纯中文标题生效，拉丁标题交给
 * 各自排版引擎按词断行。
 */
export function coverTitleLineBreaks(title: string, perLine: number): number[] {
  const chars = Array.from(title.trim())
  if (perLine < 1 || chars.length <= perLine) return []
  if (/\s/.test(title) || chars.some(char => /[A-Za-z0-9]/.test(char))) return []
  const rows = Math.ceil(chars.length / perLine)
  const base = Math.floor(chars.length / rows)
  const extra = chars.length % rows
  return Array.from({ length: rows }, (_, index) => base + (index < extra ? 1 : 0))
}

export function resolveBookStructure(settings: WorkExportSettings, chapterPreview = false) {
  const layout = BOOK_TEMPLATES[settings.templateId]
  const book = !chapterPreview
  return {
    // 封面和前置页由用户的独立页面配置控制，不再由主题推导。
    frontMatterPages: book ? settings.frontMatterPages.filter(page => page.enabled) : [],
    // The cover is an ordinary page now, so the legacy cover slot stays empty.
    includeCover: false,
    includeTitlePage: false,
    includeCopyright: false,
    includeSynopsis: false,
    includeToc: book,
    includeVolumeTitles: book,
    includeChapterSynopsis: !chapterPreview && (layout.chapterStyle === 'banner' || layout.bodyMode === 'columns'),
    preserveVerseLines: layout.bodyMode === 'verse',
  }
}

function pagedSettings(settings: WorkExportSettings, chapterPreview: boolean) {
  const layout = BOOK_TEMPLATES[settings.templateId]
  const structure = resolveBookStructure(settings, chapterPreview)
  return {
    templateId: settings.templateId,
    paper: layout.paper,
    bodyFont: bookBodyFont(layout),
    bodySizePt: layout.bodySizePt,
    lineSpacing: layout.lineHeight,
    firstLineIndentChars: layout.indent,
    pageOrder: chapterPreview ? [] : settings.pageOrder,
    frontMatterPages: structure.frontMatterPages,
    includeCover: structure.includeCover,
    includeTitlePage: structure.includeTitlePage,
    includeCopyright: structure.includeCopyright,
    includeToc: structure.includeToc,
    header: { ...layout.runningHeader },
    footer: createPageFooter(true, { pageNumberPosition: layout.folioPosition }),
  }
}

export function resolvePdfSettings(settings: WorkExportSettings, chapterPreview = false): PdfExportSettings {
  const { margin, runningStyle, bodyMode } = BOOK_TEMPLATES[settings.templateId]
  const outside = margin.side + (bodyMode === 'marginalia' ? BOOK_MARGIN_NOTE.widthMm + BOOK_MARGIN_NOTE.gapMm : 0)
  return {
    ...pagedSettings(settings, chapterPreview),
    marginsMm: { top: margin.top, bottom: margin.bottom, inside: margin.side, outside },
    gutterMm: 0,
    justify: bodyMode !== 'verse',
    chapterStart: !chapterPreview && (runningStyle === 'outer-folio' || bodyMode === 'marginalia')
      ? 'recto'
      : 'next',
    watermark: '',
  }
}

export function resolveDocxSettings(settings: WorkExportSettings, chapterPreview = false): DocxExportSettings {
  const { margin, bodyMode } = BOOK_TEMPLATES[settings.templateId]
  const right = margin.side + (bodyMode === 'marginalia' ? BOOK_MARGIN_NOTE.widthMm + BOOK_MARGIN_NOTE.gapMm : 0)
  return {
    ...pagedSettings(settings, chapterPreview),
    marginsMm: { top: margin.top, bottom: margin.bottom, left: margin.side, right },
    chapterPageBreak: true,
    includeSynopsis: resolveBookStructure(settings, chapterPreview).includeSynopsis,
  }
}

export function resolveEpubSettings(settings: WorkExportSettings, chapterPreview = false): EpubExportSettings {
  const structure = resolveBookStructure(settings, chapterPreview)
  return {
    templateId: settings.templateId,
    paragraphIndent: BOOK_TEMPLATES[settings.templateId].indent,
    chapterPageBreak: true,
    pageOrder: chapterPreview ? [] : settings.pageOrder,
    frontMatterPages: structure.frontMatterPages,
    includeCover: structure.includeCover,
    includeTitlePage: structure.includeTitlePage,
    includeCopyright: structure.includeCopyright,
    includeSynopsisPage: structure.includeSynopsis,
  }
}
