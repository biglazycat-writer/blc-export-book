import { bookSections, pagePlacement } from './book-structure'
import katex from 'katex'
import { buildEpubStyles, readingChapterBody, readingChapterHeading, readingFrontPages, userPageFile } from './epub-book'
import { BOOK_TEMPLATES, resolveEpubSettings } from './book-templates'
import { collectBookFigureNumbers, escapeXml, renderDocXhtml } from './epub-xhtml'
import { throwIfAborted } from './progress'
import type { BookAssets, ExportAsset, WorkBookModel, WorkExportSettings } from './types'

interface BuildHtmlBookInput {
  book: WorkBookModel
  settings: WorkExportSettings
  assets: BookAssets
  cover?: ExportAsset | null
  pageImages?: Map<string, ExportAsset>
  preview?: boolean
  chapterPreview?: boolean
  signal?: AbortSignal
  onChapter?: (done: number, total: number) => void
}

// FileReader encodes off the JS string heap, including in macOS JavaScriptCore.
function assetDataUrl(asset: ExportAsset): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error || new Error('图片编码失败'))
    reader.readAsDataURL(new Blob([asset.bytes.slice().buffer as ArrayBuffer], { type: asset.mime }))
  })
}

/** A complete offline document: CSS, pictures, diagrams and MathML stay inline. */
export async function buildHtmlBook(input: BuildHtmlBookInput): Promise<Blob> {
  const { book, settings, assets } = input
  const urls = new Map<ExportAsset, string>()
  const all = new Set([...assets.images.values(), ...assets.mermaid.values()])
  if (input.cover) all.add(input.cover)
  for (const asset of input.pageImages?.values() ?? []) all.add(asset)
  for (const asset of all) {
    throwIfAborted(input.signal)
    urls.set(asset, await assetDataUrl(asset))
  }
  const urlFor = (asset: ExportAsset | undefined) => asset ? urls.get(asset) || null : null
  const paragraphs = (value: string) => value.split(/\r?\n/).filter(Boolean).map(line => `<p>${escapeXml(line)}</p>`).join('\n')
  const sections: string[] = []
  const readerSettings = resolveEpubSettings(settings, input.chapterPreview)
  const layout = BOOK_TEMPLATES[settings.templateId]
  const placement = pagePlacement(settings.frontMatterPages.filter(page => page.enabled), book.chapters.map(chapter => chapter.id), settings.pageOrder)
  let userPageIndex = 0
  const userSection = (page: (typeof settings.frontMatterPages)[number]) => {
    const image = input.pageImages?.get(page.id)
    const src = image ? urlFor(image) : null
    const file = userPageFile(page, userPageIndex, src ? { href: src, width: image!.width, height: image!.height } : undefined)
    userPageIndex += 1
    return `<section class="${file.bodyClass}">${file.body}</section>`
  }
  const front = [
    ...readingFrontPages(book, readerSettings, input.chapterPreview ? null : urlFor(input.cover ?? undefined)).map(page => `<section class="${page.bodyClass}">${page.body}</section>`),
    ...placement.front.map(userSection),
  ].join('\n')
  const toc: string[] = []
  const figureNumbers = collectBookFigureNumbers(book)
  let volumeIndex = 0
  for (const section of bookSections(book)) {
    throwIfAborted(input.signal)
    if (section.kind === 'volume') {
      const id = `volume-${++volumeIndex}`
      const title = escapeXml(section.volume.title)
      sections.push(`<section class="volume-page" id="${id}"><h1 class="volume-title">${title}</h1></section>`)
      toc.push(`<li class="toc-volume"><a href="#${id}">${title}</a></li>`)
      continue
    }
    for (const page of placement.before.get(section.chapter.id) ?? []) sections.push(userSection(page))
    const { chapter, index } = section
    const id = `chapter-${index + 1}`
    const body = renderDocXhtml(chapter.doc, {
      headingOffset: 1,
      imageSrc: src => urlFor(assets.images.get(src)),
      mermaidSrc: source => urlFor(assets.mermaid.get(source)),
      figureNumbers,
      formula: (latex, displayMode) => katex.renderToString(latex, { output: 'mathml', displayMode, throwOnError: false, trust: false }),
    })
    const synopsis = book.options.includeChapterSynopsis && chapter.synopsis
      ? `<div class="chapter-synopsis">${paragraphs(chapter.synopsis)}</div>` : ''
    sections.push(`<article class="chapter" id="${id}">${readingChapterHeading(layout, chapter.title, index, book.meta.language)}${synopsis}${readingChapterBody(layout, body)}</article>`)
      toc.push(`<li class="toc-chapter"><a href="#${id}">${escapeXml(chapter.title)}</a></li>`)
    input.onChapter?.(index + 1, book.chapters.length)
  }
  for (const page of placement.end) sections.push(userSection(page))
  const navigation = book.options.includeToc ? `<nav class="toc-page" aria-label="${escapeXml(layout.toc.title)}"><h1 class="toc-title">${escapeXml(layout.toc.title)}</h1><ol>${toc.join('\n')}</ol></nav>` : ''
  const css = `${buildEpubStyles(readerSettings)}
body { max-width: ${layout.readingWidthEm}em; margin: 0 auto; padding: 2rem; overflow-wrap: anywhere; }
.chapter, .volume-page, .cover, .synopsis-page, .toc-page { margin-bottom: 3rem; }
a { text-decoration: underline; }
.text-cover-page { margin-bottom: 3rem; }
.cover p, .synopsis-page p { text-indent: 0; }
@media (max-width: 600px) { body { padding: 1rem; } }
@media print { body { max-width: none; padding: 0; } .toc-page { break-after: page; } img { max-height: 100mm; object-fit: contain; } figure { break-inside: avoid; } }
`
  const html = `<!DOCTYPE html>
<html lang="${escapeXml(book.meta.language || 'zh-CN')}">
<head><meta charset="utf-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/>
${input.preview ? `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:;">` : ''}
<title>${escapeXml(book.meta.title)}</title>
<meta name="author" content="${escapeXml(book.meta.author)}"/>
<meta name="description" content="${escapeXml(book.meta.description)}"/>
<style>${css}</style></head>
<body><main>${front}${navigation}${sections.join('\n')}</main></body></html>`
  return new Blob([html], { type: 'text/html;charset=utf-8' })
}
