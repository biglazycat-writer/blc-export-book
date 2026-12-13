import { bookSections, pagePlacement } from './book-structure'
import JSZip from 'jszip'
import type {
  BookAssets,
  BookChapter,
  BookVolume,
  EpubExportSettings,
  ExportAsset,
  FrontMatterPage,
  WorkBookModel,
} from './types'
import type { BookMetadata } from './types'
import {
  isValidIsbn,
  normalizeIsbn,
} from './presets'
import { nt } from '../nt'
import {
  collectBookFigureNumbers,
  escapeXml,
  renderDocXhtml,
  xhtmlPage,
  type XhtmlJsonNode,
} from './epub-xhtml'
import {
  buildContainerXml,
  buildContentOpf,
  buildNavXhtml,
  buildTocNcx,
  buildTocPageXhtml,
  type EpubGuideReference,
  type EpubManifestItem,
  type EpubNavEntry,
  type EpubSpineItem,
} from './epub-package'
import { createIllustratedCover } from './illustrated-cover'
import {
  BOOK_SECTION_SIZES, BOOK_TEMPLATES, BOOK_VOLUME_TITLE_SIZE_EM,
  bookChapterHeading, bookCoverImprint, bookFontStack, bookTocCss, type BookTemplate,
} from './book-templates'
import { imageExtension } from './assets'
import { throwIfAborted } from './progress'

export interface BuildEpubBookInput {
  book: WorkBookModel
  settings: EpubExportSettings
  assets: Pick<BookAssets, 'images' | 'mermaid'>
  cover?: ExportAsset | null
  pageImages?: Map<string, ExportAsset>
  onChapter?: (done: number, total: number) => void
  signal?: AbortSignal
  now?: Date
  randomUUID?: () => string
}

type PageFile = {
  id: string
  href: string
  title: string
  body: string
  bodyClass: string
}

type FormulaRenderer = (latex: string, display: boolean) => string | null

function pad(value: number): string {
  return String(value).padStart(3, '0')
}

function fallbackUuid(): string {
  const bytes = new Uint8Array(16)
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes)
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256)
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function identifierFor(metadata: BookMetadata, randomUUID?: () => string): string {
  if (isValidIsbn(metadata.isbn)) return `urn:isbn:${normalizeIsbn(metadata.isbn)}`
  if (randomUUID) return `urn:uuid:${randomUUID()}`
  const crypto = globalThis.crypto
  if (crypto?.randomUUID) return `urn:uuid:${crypto.randomUUID()}`
  return `urn:uuid:${fallbackUuid()}`
}

function modifiedTimestamp(now: Date): string {
  return `${now.toISOString().slice(0, 19)}Z`
}

function paragraphs(text: string, className?: string): string {
  const cls = className ? ` class="${className}"` : ''
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => `<p${cls}>${escapeXml(line)}</p>`)
    .join('\n')
}

function titlePage(book: WorkBookModel): PageFile {
  const meta = book.meta
  const lines = [`<h1 class="book-title">${escapeXml(meta.title)}</h1>`]
  if (meta.subtitle) lines.push(`<p class="book-subtitle">${escapeXml(meta.subtitle)}</p>`)
  if (meta.author) lines.push(`<p class="book-author">${escapeXml(meta.author)}</p>`)
  if (meta.publisher) lines.push(`<p class="book-publisher">${escapeXml(meta.publisher)}</p>`)
  if (meta.publicationDate) lines.push(`<p class="book-publisher">${escapeXml(meta.publicationDate)}</p>`)
  return {
    id: 'titlepage',
    href: 'titlepage.xhtml',
    title: '扉页',
    bodyClass: 'frontmatter title-page',
    body: `<section epub:type="titlepage" class="title-page-inner">\n${lines.join('\n')}\n</section>`,
    // The page wrapper receives the class through xhtmlPage below.
  }
}

function copyrightPage(book: WorkBookModel): PageFile {
  const meta = book.meta
  const rows: string[] = [`<p class="copyright-title">${escapeXml(meta.title)}</p>`]
  if (meta.author) rows.push(`<p>作者：${escapeXml(meta.author)}</p>`)
  if (meta.publisher) rows.push(`<p>出版方：${escapeXml(meta.publisher)}</p>`)
  if (meta.isbn) rows.push(`<p>ISBN：${escapeXml(meta.isbn)}</p>`)
  if (meta.publicationDate) rows.push(`<p>出版日期：${escapeXml(meta.publicationDate)}</p>`)
  if (meta.rights) rows.push(`<p class="copyright-rights">${escapeXml(meta.rights)}</p>`)
  return {
    id: 'copyright',
    href: 'copyright.xhtml',
    title: '版权信息',
    bodyClass: 'frontmatter copyright-page',
    body: `<section epub:type="copyright-page" class="copyright-page-inner">\n<h1 class="front-title">版权信息</h1>\n${rows.join('\n')}\n</section>`,
  }
}

function synopsisPage(book: WorkBookModel): PageFile {
  return {
    id: 'synopsis',
    href: 'synopsis.xhtml',
    title: '内容简介',
    bodyClass: 'frontmatter synopsis-page',
    body: `<section epub:type="preface" class="synopsis-page-inner">\n<h1 class="front-title">内容简介</h1>\n${paragraphs(book.meta.description)}\n</section>`,
  }
}

function coverPage(book: WorkBookModel, layout: BookTemplate, coverHref: string | null): PageFile {
  if (coverHref) {
    return {
      id: 'cover-page',
      href: 'cover.xhtml',
      title: '封面',
      bodyClass: 'cover-page',
      body: `<section epub:type="cover" class="cover">\n<img src="${escapeXml(coverHref)}" alt="${escapeXml(`《${book.meta.title}》封面`)}"/>\n</section>`,
    }
  }
  const tufte = layout.cover.style === 'tufte'
  // 教材封面只印书名：副标题、作者、出版信息都留给正书，与 PDF/Word 一致。
  const monograph = layout.cover.style === 'monograph'
  const author = book.meta.author ? `<p class="book-author">${escapeXml(book.meta.author)}</p>` : ''
  const lines = [
    tufte ? author : '',
    `<h1 class="book-title">${escapeXml(book.meta.title)}</h1>`,
  ]
  if (book.meta.subtitle) lines.push(`<p class="book-subtitle">${escapeXml(book.meta.subtitle)}</p>`)
  if (layout.cover.style === 'plain' || monograph) lines.push('<hr class="text-cover-rule"/>')
  if (!tufte) lines.push(author)
  if (layout.cover.style === 'proceedings') lines.push('<hr class="text-cover-rule"/>')
  return {
    id: 'cover-page',
    href: 'cover.xhtml',
    title: '封面',
    bodyClass: 'cover-page text-cover-page',
    body: `<section epub:type="cover" class="text-cover">\n<div class="text-cover-inner">${lines.join('\n')}</div>\n</section>`,
  }
}

function volumePage(volume: BookVolume): PageFile {
  return {
    id: 'volume-page',
    href: '',
    title: volume.title,
    bodyClass: 'volume-page',
    body: `<section epub:type="part" class="volume-page-inner">\n<h1 class="volume-title">${escapeXml(volume.title)}</h1>\n</section>`,
  }
}

export function readingChapterHeading(layout: BookTemplate, title: string, index: number, language: string): string {
  const heading = bookChapterHeading(layout, title, index, language)
  if (layout.chapterStyle === 'plain') return `<h1 class="chapter-title">${escapeXml(heading.title)}</h1>`
  const label = heading.label ? `<span class="chapter-label">${escapeXml(heading.label)}</span> ` : ''
  return `<h1 class="chapter-title">${label}<span class="chapter-caption">${escapeXml(heading.title)}</span></h1>`
}

export function readingChapterBody(layout: BookTemplate, body: string): string {
  return layout.bodyMode ? `<div class="chapter-body">${body}</div>` : body
}

function chapterPage(
  chapter: BookChapter,
  index: number,
  layout: BookTemplate,
  lang: string,
  renderBody: (chapter: BookChapter) => string,
): PageFile {
  const synopsis = chapter.synopsis
    ? `<div class="chapter-synopsis">\n${paragraphs(chapter.synopsis)}\n</div>\n`
    : ''
  const body = `<section epub:type="chapter" class="chapter">\n${readingChapterHeading(layout, chapter.title, index, lang)}\n${synopsis}${readingChapterBody(layout, renderBody(chapter))}\n</section>`
  return {
    id: '',
    href: '',
    title: chapter.title,
    bodyClass: 'chapter-page',
    body: xhtmlPage({ title: chapter.title, lang, body, bodyClass: 'chapter-page' }),
  }
}

function pageBodyToXhtml(page: PageFile, lang: string): string {
  return xhtmlPage({ title: page.title, lang, body: page.body, bodyClass: page.bodyClass })
}

export function readingFrontPages(book: WorkBookModel, settings: EpubExportSettings, coverHref: string | null): PageFile[] {
  const pages: PageFile[] = []
  if (settings.includeCover || coverHref) pages.push(coverPage(book, BOOK_TEMPLATES[settings.templateId], coverHref))
  if (settings.includeTitlePage) pages.push(titlePage(book))
  if (settings.includeCopyright) pages.push(copyrightPage(book))
  if (settings.includeSynopsisPage && book.meta.description.trim()) pages.push(synopsisPage(book))
  return pages
}

export function userPageFile(page: FrontMatterPage, index: number, image?: { href: string; width: number; height: number }): PageFile {
  return {
    id: `front-${index + 1}`,
    href: `front-${index + 1}.xhtml`,
    title: page.title || '空白页',
    bodyClass: 'user-front-page',
    body: image
      ? `<section class="user-front-page-image"><img src="${escapeXml(image.href)}" alt="${escapeXml(page.title || '页面')}" style="display:block;width:100%;height:auto"/></section>`
      : `<section style="font-family:serif;color:#262626;padding:12%;text-indent:0;line-height:1.7">${page.kind === 'blank' ? '<p>&#160;</p>' : `${page.title && !page.textBoxes?.length ? `<h1 style="font-size:20pt;margin:0 0 1em">${escapeXml(page.title)}</h1>` : ''}${page.content.split(/\r?\n/).map(line => `<p style="white-space:pre-wrap;text-indent:0">${escapeXml(line) || '&#160;'}</p>`).join('')}`}</section>`,
  }
}

export function buildEpubStyles(settings: EpubExportSettings): string {
  const layout = BOOK_TEMPLATES[settings.templateId]
  const cover = layout.cover
  const indent = `${settings.paragraphIndent}em`
  const chapterBreak = settings.chapterPageBreak ? 'always' : 'auto'
  const headings = bookFontStack(layout.fonts.heading)
  const chapterStyle = layout.chapterStyle === 'ruled' ? `
.chapter-title {
  color: ${layout.foreground};
  border-bottom: 1px solid ${layout.rule};
  padding-bottom: 0.65em;
}
.chapter-label {
  color: ${layout.accent};
  font-size: 0.44em;
  margin-bottom: 0.85em;
}` : layout.chapterStyle === 'banner' ? `
.chapter-title {
  background-color: ${layout.accent};
  background-image: linear-gradient(100deg, ${layout.accent}, #fae5ea);
  color: #ffffff;
  padding: 0.9em 0.9em 0.75em;
}
.chapter-label { font-size: 0.84em; margin-bottom: 0.6em; }
.chapter-caption {
  background: ${layout.accent};
  color: #ffffff;
  border-radius: 0.9em;
  margin-left: auto;
  max-width: 80%;
  padding: 0.35em 0.75em;
  box-sizing: border-box;
  text-align: right;
}` : ''
  const coverStyle = cover.style === 'plain' ? `
.text-cover {
  border: 1px solid ${cover.foreground};
  padding: 12mm 15mm 7mm;
  margin: 7% 7%;
}
.text-cover-inner {
  display: flex;
  flex-direction: column;
  min-height: 78vh;
}
.text-cover-inner::before {
  content: "";
  display: block;
  width: 22mm;
  height: 4.4mm;
  margin: 22vh 0 2.2em;
  background: ${cover.foreground};
}
.text-cover .book-title { font-size: ${cover.titleSizeEm}em; line-height: 1.09; font-weight: 700; text-wrap: balance; }
.text-cover .book-subtitle { font-size: ${cover.subtitleSizeEm ?? 1.25}em; margin-top: 0.5em; }
.text-cover .text-cover-rule {
  margin: auto 0 0;
  border: 0;
  border-top: 1px solid ${cover.rule};
  width: 100%;
}
.text-cover .book-author { margin: 1.4em 0 0; }` : cover.style === 'monograph' ? `
.text-cover { padding-top: 24%; text-align: left; }
.text-cover .text-cover-rule { width: 22mm; margin: 1.5em 0 0; }` : cover.style === 'collection' ? `
.text-cover { padding-top: 16%; }
.text-cover-inner::before {
  content: "";
  display: block;
  width: 3.8em;
  margin: 0 auto 2.4em;
  border-top: 2px solid ${cover.rule};
}` : cover.style === 'editorial' ? `
.text-cover {
  border-top: 0.9em solid ${cover.rule};
  border-bottom: 0.9em solid ${cover.rule};
  padding: 21% 7% 18%;
}
.text-cover-inner {
  border-top: 1px solid ${cover.rule};
  border-bottom: 1px solid ${cover.rule};
  padding: 1.25em;
}` : cover.style === 'tufte' ? `
.text-cover { padding: 9% 12% 11%; }
.text-cover-inner { display: flex; flex-direction: column; min-height: 24em; }
.text-cover .book-author { margin: 0 0 4.5em; letter-spacing: 0.08em; }
.text-cover .book-title { font-weight: 400; }
.text-cover .cover-imprint { margin-top: auto; padding-top: 3em; }` : ''
  const bodyStyle = layout.bodyMode === 'marginalia' ? `
@media (min-width: 42em) {
  .chapter-body > * { max-width: 70%; }
  .chapter-body > .figure { max-width: none; }
  .chapter-body > figure {
    display: grid;
    grid-template-columns: 70% minmax(0, 1fr);
    column-gap: 1em;
    max-width: none;
    align-items: start;
  }
  .chapter-body > figure > img { margin-inline: auto; }
  .chapter-body > figure > figcaption {
    font-family: ${bookFontStack(layout.fonts.note)};
    margin: 0 1em 0 0;
    text-align: left;
  }
}` : layout.bodyMode === 'verse' ? `
.chapter-body { max-width: 20em; margin-inline: auto; }
.chapter-body p { white-space: pre-wrap; text-align: left; }` : layout.bodyMode === 'columns' ? `
.chapter-title { border-bottom: 1px solid ${layout.rule}; padding-bottom: 0.75em; }
@media (min-width: 48em), print {
  .chapter-body { column-count: 2; column-gap: 1.8em; }
  .chapter-body table, .chapter-body figure { break-inside: avoid; }
}` : ''
  return `/* ${settings.templateId} */
html {
  font-size: 100%;
}
body {
  margin: 0 5%;
  font-family: ${bookFontStack(layout.fonts.body)};
  font-size: ${layout.bodySizePt / 10.5}em;
  line-height: ${layout.lineHeight};
  color: ${layout.foreground};
}
p {
  margin: 0 0 ${layout.paragraphGapEm}em;
  text-align: justify;
  text-indent: ${indent};
}
.frontmatter p,
.cover-page p,
.toc-page p,
.chapter-synopsis p,
figcaption,
.callout p,
.note p,
.media-cell p,
li p,
td p,
th p {
  text-indent: 0;
}
h1, h2, h3, h4, h5, h6 {
  font-family: ${headings};
  font-weight: 700;
  line-height: 1.35;
  /* The gap above is always clearly larger than the gap below: that asymmetry
     is what attaches a heading to the text it introduces. */
  margin: 1.6em 0 0.6em;
  page-break-after: avoid;
  break-after: avoid;
}
h1 {
  font-size: 2em;
  page-break-before: always;
  break-before: page;
}
h2 { font-size: ${BOOK_SECTION_SIZES[0]}em; }
h3 { font-size: ${BOOK_SECTION_SIZES[1]}em; }
h4, h5, h6 { font-size: ${BOOK_SECTION_SIZES[2]}em; }
/* Padding preserves the opening space in a paginated reader. */
.chapter-title {
  font-size: ${layout.chapterSizeEm}em;
  padding-top: ${layout.chapterTopEm / layout.chapterSizeEm}em;
  margin: 0 0 ${layout.chapterBottomEm / layout.chapterSizeEm}em;
  text-align: ${layout.align};
  color: ${layout.accent};
  page-break-before: ${chapterBreak};
  break-before: ${chapterBreak};
  overflow-wrap: anywhere;
}
.chapter-label, .chapter-caption { display: block; }
${chapterStyle}
${bodyStyle}
.frontmatter h1,
body.cover-page h1,
body.toc-page h1,
.volume-page h1,
.title-page h1,
.copyright-page h1,
.synopsis-page h1 {
  page-break-before: auto;
  break-before: auto;
}
a {
  color: inherit;
  text-decoration: none;
}
img {
  display: block;
  max-width: 100%;
  max-height: 100mm;
  object-fit: contain;
  margin-inline: auto;
}
figure {
  margin: 1.1em 0;
  text-align: center;
  text-indent: 0;
  break-inside: avoid;
}
figcaption {
  margin-top: 0.4em;
  font-size: 0.85em;
  color: #666666;
}
table {
  max-width: 100%;
  width: 100%;
  margin: 1em 0;
  border-collapse: collapse;
  font-size: 0.9em;
}
th, td {
  border: 1px solid ${layout.rule};
  padding: 0.35em 0.5em;
  text-align: left;
  vertical-align: top;
}
th {
  background: #f4f5f5;
  font-weight: 600;
}
pre {
  white-space: pre-wrap;
  overflow-wrap: break-word;
  word-wrap: break-word;
  margin: 1em 0;
  padding: 0.7em 0.8em;
  background: #f4f5f5;
  border-radius: 3px;
  font-size: 0.85em;
  line-height: 1.5;
}
code {
  font-family: "SFMono-Regular", "Consolas", "Liberation Mono", monospace;
  font-size: 0.92em;
}
pre code {
  font-size: 1em;
}
/* A fixed advance keeps the icon off the next character in readers whose
   emoji fallback paints wider than it measures. */
.emoji {
  display: inline-block;
  width: 1.25em;
  font-family: "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif;
  font-style: normal;
  font-weight: normal;
  text-align: left;
  text-indent: 0;
}
blockquote {
  margin: 1em 1.2em;
  padding-left: 0.9em;
  border-left: 3px solid ${layout.rule};
  color: #555555;
}
blockquote p {
  text-indent: 0;
}
hr {
  border: none;
  border-top: 1px solid ${layout.rule};
  margin: 1.5em 0;
}
ul, ol {
  margin: 0.8em 0;
  padding-left: 1.6em;
}
li {
  margin: 0.25em 0;
}
li > p {
  margin: 0;
}
/* A nested list belongs to the item above it, not to the paragraph rhythm. */
li > ul,
li > ol {
  margin: 0.2em 0;
}
.callout {
  margin: 1em 0;
  padding: 0.7em 0.9em;
  border-left: 4px solid ${layout.rule};
  background: #f4f5f5;
}
.callout-label {
  font-weight: 600;
  margin-bottom: 0.3em;
  text-indent: 0;
}
.note {
  margin: 1em 0;
  padding: 0.7em 0.9em;
  border: 1px solid ${layout.rule};
}
.note-title {
  font-weight: 600;
  text-indent: 0;
  margin-bottom: 0.3em;
}
.embed-placeholder {
  margin: 1.2em 0;
  padding: 1em;
  text-align: center;
  color: #777777;
  border: 1px dashed ${layout.rule};
}
.missing-image {
  color: #888888;
  text-align: center;
  text-indent: 0;
}
.formula-block {
  display: block;
  margin: 1em 0;
  text-align: center;
  overflow-x: auto;
}
.formula-fallback {
  white-space: pre-wrap;
}
.page-break {
  page-break-after: always;
  break-after: page;
}
.task-checkbox {
  margin-right: 0.3em;
}
.cover {
  margin: 0;
  padding: 0;
  text-align: center;
  page-break-after: always;
  break-after: page;
}
body.cover-page {
  margin: 0;
  padding: 0;
}
.cover img {
  max-width: 100%;
  max-height: 100vh;
  width: auto;
  height: auto;
}
.text-cover {
  padding: ${cover.style === 'monograph' ? '16% 12% 24%' : '26% 12%'};
  box-sizing: border-box;
  background: ${cover.background};
  color: ${cover.foreground};
  text-align: ${cover.style === 'plain' || cover.style === 'editorial' || cover.style === 'tufte' ? 'left' : 'center'};
}
.text-cover .book-title {
  font-size: ${cover.titleSizeEm}em;
  line-height: 1.35;
  margin: 0 0 0.4em;
  page-break-before: auto;
  break-before: auto;
  overflow-wrap: anywhere;
}
.text-cover p {
  text-align: inherit;
  text-indent: 0;
}
.text-cover .book-subtitle {
  font-size: ${cover.style === 'songting' ? 2 : 1.25}em;
  color: ${cover.muted};
}
.text-cover .book-author {
  margin-top: ${cover.style === 'songting' || cover.style === 'monograph' ? 2.8 : 1.5}em;
  font-size: ${cover.style === 'fiction' ? 1.6 : cover.style === 'songting' ? 1.5 : 1.1}em;
}
.text-cover-rule {
  border: 0;
  border-top: 1px solid ${cover.rule};
  margin: 1.1em 0;
}
${coverStyle}
.title-page {
  padding-top: 18%;
  text-align: center;
}
.title-page h1 {
  font-size: 2.2em;
  margin-bottom: 0.5em;
}
.book-subtitle {
  font-size: 1.3em;
  color: #555555;
  text-indent: 0;
}
.book-author {
  margin-top: 3em;
  font-size: 1.1em;
  text-indent: 0;
}
.book-publisher {
  margin-top: 1em;
  font-size: 0.95em;
  color: #666666;
  text-indent: 0;
}
.copyright-page {
  padding-top: 12%;
}
.front-title {
  font-size: 1.4em;
  text-align: left;
  border-bottom: 1px solid ${layout.rule};
  padding-bottom: 0.4em;
}
.copyright-title {
  font-size: 1.2em;
  font-weight: 600;
  text-indent: 0;
}
.copyright-rights {
  margin-top: 2em;
  color: #555555;
  text-indent: 0;
}
.synopsis-page p {
  text-indent: ${indent};
}
.chapter-synopsis {
  margin: 0 0 1.5em;
  padding: 0.6em 0.9em;
  border-left: 3px solid ${layout.rule};
  color: #555555;
  font-size: 0.95em;
}
.chapter-synopsis p {
  margin-bottom: 0.4em;
}
.volume-page {
  text-align: ${layout.align};
}
.volume-page-inner {
  padding-top: 28%;
}
.volume-title {
  font-size: ${BOOK_VOLUME_TITLE_SIZE_EM}em;
  color: ${layout.accent};
  text-align: ${layout.align};
  page-break-before: auto;
  break-before: auto;
}
${bookTocCss(layout)}
`
}

function formulaRenderer(katex: {
  renderToString: (latex: string, options: Record<string, unknown>) => string
}): FormulaRenderer {
  return (latex, display) => {
    try {
      return katex.renderToString(latex, {
        output: 'mathml',
        displayMode: display,
        throwOnError: true,
      })
    } catch {
      return null
    }
  }
}

async function loadFormulaRenderer(): Promise<FormulaRenderer | undefined> {
  try {
    const katex = (await import('katex')).default
    return formulaRenderer(katex)
  } catch {
    return undefined
  }
}

function sanitizeAssetBase(asset: ExportAsset, index: number): string {
  const base = String(asset.id || asset.fileName || '')
    .replace(/\.[A-Za-z0-9]+$/, '')
    .replace(/[^A-Za-z0-9_-]/g, '-')
    .replace(/^-+|-+$/g, '')
  return base || `asset-${pad(index + 1)}`
}

function mediaTypeOf(asset: ExportAsset): string {
  const mime = String(asset.mime || '').split(';')[0].trim()
  if (mime.startsWith('image/')) return mime
  return 'image/png'
}

export async function buildEpubBook(input: BuildEpubBookInput): Promise<Blob> {
  const { book, settings, assets } = input
  const layout = BOOK_TEMPLATES[settings.templateId]
  const lang = book.meta.language.trim() || 'zh-CN'
  const now = input.now || new Date()
  const identifier = identifierFor(book.meta, input.randomUUID)
  const modified = modifiedTimestamp(now)

  let cover = input.cover || null
  if (!settings.frontMatterPages && settings.includeCover && !cover) {
    cover = await createIllustratedCover(book.meta, settings.templateId)
  }

  const assetHrefs = new Map<ExportAsset, string>()
  const hrefAssets = new Map<string, ExportAsset>()
  let assetIndex = 0
  const hrefFor = (asset: ExportAsset): string => {
    const existing = assetHrefs.get(asset)
    if (existing) return existing
    let base = sanitizeAssetBase(asset, assetIndex)
    assetIndex += 1
    let href = `images/${base}.${imageExtension(mediaTypeOf(asset))}`
    let suffix = 1
    while (hrefAssets.has(href)) {
      suffix += 1
      href = `images/${base}-${suffix}.${imageExtension(mediaTypeOf(asset))}`
    }
    assetHrefs.set(asset, href)
    hrefAssets.set(href, asset)
    return href
  }

  const usedImages = new Set<ExportAsset>()
  const usedMermaid = new Set<ExportAsset>()
  const imageSrc = (src: string): string | null => {
    const asset = assets.images.get(src)
    if (!asset) return null
    usedImages.add(asset)
    return hrefFor(asset)
  }
  const mermaidSrc = (source: string): string | null => {
    const asset = assets.mermaid.get(source.trim())
    if (!asset) return null
    usedMermaid.add(asset)
    return hrefFor(asset)
  }

  const coverHref = cover ? hrefFor(cover) : null
  const figureNumbers = collectBookFigureNumbers(book)
  const formula = await loadFormulaRenderer()

  const chapterHrefs = new Map<string, string>()
  book.chapters.forEach((chapter, index) => {
    chapterHrefs.set(chapter.id, `chapter-${pad(index + 1)}.xhtml`)
  })
  const volumeHrefs = new Map<string, string>()
  book.volumes.forEach((volume, index) => {
    volumeHrefs.set(volume.path, `volume-${pad(index + 1)}.xhtml`)
  })

  const renderChapterBody = (chapter: BookChapter): string => {
    const rendered = renderDocXhtml(chapter.doc as XhtmlJsonNode, {
      headingOffset: 1,
      imageSrc,
      mermaidSrc,
      figureNumbers,
      formula,
    })
    return rendered
  }

  const pages: PageFile[] = []
  const navEntries: EpubNavEntry[] = []
  let renderedChapters = 0
  let chaptersSinceYield = 0
  const totalChapters = book.chapters.length

  const addChapter = async (chapter: BookChapter): Promise<EpubNavEntry> => {
    throwIfAborted(input.signal)
    const href = chapterHrefs.get(chapter.id) || `chapter-${pad(renderedChapters + 1)}.xhtml`
    const page = chapterPage(chapter, renderedChapters, layout, lang, renderChapterBody)
    pages.push({ ...page, id: href.replace(/\.xhtml$/, ''), href })
    renderedChapters += 1
    input.onChapter?.(renderedChapters, totalChapters)
    chaptersSinceYield += 1
    if (chaptersSinceYield % 6 === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
    }
    return { title: chapter.title, href }
  }

  const placement = pagePlacement(settings.frontMatterPages ?? [], book.chapters.map((chapter) => chapter.id), settings.pageOrder)
  const userPages: PageFile[] = []
  let userPageIndex = 0
  const makeUserPage = (page: FrontMatterPage): PageFile => {
    const asset = input.pageImages?.get(page.id)
    const href = asset ? hrefFor(asset) : undefined
    if (asset) usedImages.add(asset)
    const file = userPageFile(page, userPageIndex, asset && href ? { href, width: asset.width, height: asset.height } : undefined)
    userPageIndex += 1
    return file
  }
  const addUserPages = (list: FrontMatterPage[]) => {
    for (const page of list) {
      const file = makeUserPage(page)
      userPages.push(file)
      pages.push(file)
    }
  }

  const volumeEntries = new Map<string, EpubNavEntry[]>()
  for (const section of bookSections(book)) {
    if (section.kind === 'volume') {
      const { volume } = section
      const href = volumeHrefs.get(volume.path)
      if (!href) continue
      const page = volumePage(volume)
      pages.push({ ...page, id: href.replace(/\.xhtml$/, ''), href })
      const children: EpubNavEntry[] = []
      volumeEntries.set(volume.path, children)
      const parentEntries = volumeEntries.get(volume.parentPath) ?? navEntries
      parentEntries.push({ title: volume.title, href, children })
    } else {
      addUserPages(placement.before.get(section.chapter.id) ?? [])
      const entries = volumeEntries.get(section.chapter.volumePath) ?? navEntries
      entries.push(await addChapter(section.chapter))
    }
  }
  addUserPages(placement.end)

  if (pages.length === 0) throw new Error(nt('export.errorNoExportableContent'))
  throwIfAborted(input.signal)

  const frontPages = readingFrontPages(book, settings, coverHref)
    .map(page => ({ ...page, body: pageBodyToXhtml(page, lang) }))
  const frontUserPages = placement.front.map(page => {
    const file = makeUserPage(page)
    userPages.push(file)
    return file
  })
  frontPages.push(...frontUserPages.map(page => ({ ...page, body: pageBodyToXhtml(page, lang) })))
  const hasCoverPage = frontPages.some(page => page.id === 'cover-page')
  if (book.options.includeToc) {
    frontPages.push({
      id: 'toc',
      href: 'toc.xhtml',
      title: layout.toc.title,
      bodyClass: 'toc-page',
      body: buildTocPageXhtml(navEntries, lang, layout.toc.title),
    })
  }

  for (const page of pages) {
    if (!page.body.startsWith('<?xml')) page.body = pageBodyToXhtml(page, lang)
  }

  pages.splice(0, 0, ...frontPages)
  const firstTextPage = pages.find((page) => page.bodyClass === 'chapter-page')

  const frontNavEntries = frontPages.map(({ title, href }) => ({ title, href }))
  // Reader navigation gets the front matter; the printed 目录 page stays chapters-only.
  const seenNav = new Set(frontNavEntries.map(entry => entry.href))
  const bodyUserNav = userPages.filter(page => !seenNav.has(page.href)).map(({ title, href }) => ({ title, href }))
  const allNavEntries = [...frontNavEntries, ...bodyUserNav, ...navEntries]

  const manifest: EpubManifestItem[] = [
    { id: 'nav', href: 'nav.xhtml', mediaType: 'application/xhtml+xml', properties: 'nav' },
    { id: 'ncx', href: 'toc.ncx', mediaType: 'application/x-dtbncx+xml' },
    { id: 'style', href: 'style.css', mediaType: 'text/css' },
  ]
  for (const page of pages) {
    manifest.push({ id: page.id, href: page.href, mediaType: 'application/xhtml+xml' })
  }

  const packagedAssets = new Map<string, ExportAsset>()
  if (cover && coverHref) packagedAssets.set(coverHref, cover)
  for (const asset of usedImages) packagedAssets.set(hrefFor(asset), asset)
  for (const asset of usedMermaid) packagedAssets.set(hrefFor(asset), asset)
  const coverImageId = cover && coverHref ? 'cover-image' : undefined
  for (const [href, asset] of packagedAssets) {
    manifest.push({
      id: href === coverHref ? 'cover-image' : href.replace(/^images\//, '').replace(/\.[^.]+$/, ''),
      href,
      mediaType: mediaTypeOf(asset),
      properties: href === coverHref ? 'cover-image' : undefined,
    })
  }

  const spine: EpubSpineItem[] = pages.map((page) => ({ id: page.id }))

  const guide: EpubGuideReference[] = []
  if (hasCoverPage) guide.push({ type: 'cover', title: '封面', href: 'cover.xhtml' })
  if (book.options.includeToc) guide.push({ type: 'toc', title: '目录', href: 'toc.xhtml' })
  if (firstTextPage) guide.push({ type: 'text', title: '正文', href: firstTextPage.href })

  const landmarks: { type: string; href: string; title: string }[] = []
  if (hasCoverPage) landmarks.push({ type: 'cover', href: 'cover.xhtml', title: '封面' })
  if (book.options.includeToc) landmarks.push({ type: 'toc', href: 'toc.xhtml', title: '目录' })
  if (firstTextPage) landmarks.push({ type: 'bodymatter', href: firstTextPage.href, title: '正文' })

  const opf = buildContentOpf({
    metadata: {
      identifier,
      title: book.meta.title,
      subtitle: book.meta.subtitle,
      author: book.meta.author,
      language: lang,
      publisher: book.meta.publisher,
      date: book.meta.publicationDate,
      description: book.meta.description,
      subjects: book.meta.keywords,
      rights: book.meta.rights,
      modified,
    },
    manifest,
    spine,
    coverImageId,
    navId: 'nav',
    ncxId: 'ncx',
    guide,
  })

  const nav = buildNavXhtml(allNavEntries, { lang, title: layout.toc.title, landmarks })
  const ncx = buildTocNcx({
    identifier,
    title: book.meta.title,
    author: book.meta.author,
    language: lang,
    entries: allNavEntries,
  })

  const zip = new JSZip()
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' })
  zip.file('META-INF/container.xml', buildContainerXml())
  const oebps = zip.folder('OEBPS')
  if (!oebps) throw new Error(nt('export.errorEpubDir'))
  oebps.file('content.opf', opf)
  oebps.file('nav.xhtml', nav)
  oebps.file('toc.ncx', ncx)
  oebps.file('style.css', buildEpubStyles(settings))
  for (const page of pages) oebps.file(page.href, page.body)
  for (const [href, asset] of packagedAssets) oebps.file(href, asset.bytes)

  throwIfAborted(input.signal)
  return zip.generateAsync({
    type: 'blob',
    mimeType: 'application/epub+zip',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  })
}
