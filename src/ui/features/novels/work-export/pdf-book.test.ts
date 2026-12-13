import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { CompileFormatEnum } from '@myriaddreamin/typst.ts/compiler'
import type { TypstCompiler } from '@myriaddreamin/typst.ts'
import { PDFDict, PDFName, PDFDocument, PDFRawStream } from 'pdf-lib'
import JSZip from 'jszip'
import { buildPdfBook } from './pdf-book'
import { buildDocxBook } from './docx-book'
import { buildEpubBook } from './epub-book'
import { buildHtmlBook } from './html-book'
import { bookSourceDocument } from '../../../lib/book-source-content'
import { BOOK_TEMPLATES, resolveBookStructure, resolveDocxSettings, resolveEpubSettings, resolvePdfSettings } from './book-templates'
import type { TypstCompileInput } from './typst-runtime'
import { createDefaultWorkExportSettings, paperSizeMm } from './presets'
import { formulaKey } from './assets'
import { isCancelError } from './progress'
import type {
  BookAssets,
  BookChapter,
  BookTemplateId,
  BookVolume,
  ExportAsset,
  PdfExportSettings,
  WorkBookModel,
} from './types'

/** Valid 1x1 transparent PNG: Typst decodes real dimensions from the bytes. */
const REAL_PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
])

function imageAsset(id: string, fileName: string, width = 320, height = 200): ExportAsset {
  return { id, fileName, mime: 'image/png', bytes: REAL_PNG, width, height }
}

function textNode(value: string) {
  return { type: 'text', text: value }
}

function paragraph(...children: unknown[]) {
  return { type: 'paragraph', content: children }
}

function docJson(...blocks: unknown[]) {
  return { type: 'doc', content: blocks }
}

function chapter(
  id: string,
  volumePath: string,
  title: string,
  doc: Record<string, unknown>,
  synopsis = '',
): BookChapter {
  return {
    id,
    volumePath,
    volumeTitle: '',
    title,
    synopsis,
    doc,
    wordCount: 100,
    updatedAt: '2026-10-20 10:00:00',
    empty: false,
  }
}

function bookFixture(): WorkBookModel {
  const root = chapter(
    'c0',
    '',
    '根章',
    docJson(
      paragraph(textNode('根章正文。')),
      { type: 'image', attrs: { src: 'asset://inner', alt: '插图', caption: '插图说明' } },
      paragraph(
        textNode('带公式：'),
        { type: 'formula', attrs: { latex: 'E = mc^2', displayMode: false } },
      ),
    ),
    '根章梗概',
  )
  const first = chapter(
    'c1',
    'v1',
    '第一章',
    docJson(
      paragraph(textNode('第一章正文。')),
      { type: 'heading', attrs: { level: 1 }, content: [textNode('章内标题')] },
      { type: 'callout', attrs: { kind: 'warn' }, content: [paragraph(textNode('小心'))] },
    ),
    '第一章梗概',
  )
  const second = chapter('c2', 'v1', '第二章', docJson(paragraph(textNode('第二章正文。'))))
  const volume: BookVolume = {
    path: 'v1',
    parentPath: '',
    title: '第一卷',
    depth: 1,
    chapters: [first, second],
  }
  return {
    meta: {
      title: '测试书',
      subtitle: '副标题',
      author: '作者甲',
      language: 'zh-CN',
      publisher: '测试出版社',
      isbn: '9780306406157',
      publicationDate: '2026-10-20',
      description: '简介第一段。\n简介第二段。',
      rights: '© 2026 作者甲',
      keywords: ['小说', '测试'],
    },
    options: { includeVolumeTitles: true, includeChapterSynopsis: true, includeToc: true },
    chapters: [root, first, second],
    volumes: [volume],
    rootChapters: [root],
    wordCount: 300,
  }
}

async function withTestFileReader<T>(action: () => Promise<T>): Promise<T> {
  if (typeof globalThis.FileReader !== 'undefined') return action()
  const original = globalThis.FileReader
  class TestFileReader {
    result: string | ArrayBuffer | null = null
    error: DOMException | null = null
    onload: ((event: ProgressEvent<FileReader>) => void) | null = null
    onerror: ((event: ProgressEvent<FileReader>) => void) | null = null
    readAsDataURL(blob: Blob) {
      void blob.arrayBuffer().then(buffer => {
        const bytes = new Uint8Array(buffer)
        const binary = Array.from(bytes, value => String.fromCharCode(value)).join('')
        this.result = `data:${blob.type};base64,${btoa(binary)}`
        this.onload?.({} as ProgressEvent<FileReader>)
      })
    }
  }
  Object.defineProperty(globalThis, 'FileReader', { configurable: true, writable: true, value: TestFileReader })
  try {
    return await action()
  } finally {
    if (original === undefined) delete (globalThis as { FileReader?: typeof FileReader }).FileReader
    else Object.defineProperty(globalThis, 'FileReader', { configurable: true, writable: true, value: original })
  }
}

function assetMaps(overrides: Partial<Pick<BookAssets, 'images' | 'mermaid' | 'formulas'>> = {}) {
  return {
    images: new Map([['asset://inner', imageAsset('img-001', 'photo.png')]]),
    mermaid: new Map<string, ExportAsset>(),
    formulas: new Map<string, ExportAsset>(),
    ...overrides,
  }
}

function pdfSettings(overrides: Partial<PdfExportSettings> = {}): PdfExportSettings {
  return { ...resolvePdfSettings(createDefaultWorkExportSettings({ title: '样书' })), includeTitlePage: true, includeCopyright: true, ...overrides }
}

describe('buildPdfBook 打包', () => {
  it('registers assets once, reports progress and returns PDF bytes', async () => {
    const captured: TypstCompileInput[] = []
    const order: string[] = []
    const chapters: Array<[number, number]> = []
    const bytes = await buildPdfBook({
      book: bookFixture(),
      settings: pdfSettings(),
      assets: assetMaps(),
      pageImages: new Map([['cover', imageAsset('cover', 'cover.png', 800, 1200)]]),
      onChapter: (done, total) => chapters.push([done, total]),
      onCompile: () => order.push('callback'),
      compile: async (input) => {
        captured.push(input)
        order.push('compile')
        return new TextEncoder().encode('%PDF-1.7 fake')
      },
    })

    expect(String.fromCharCode(...bytes.subarray(0, 5))).toBe('%PDF-')
    expect(order).toEqual(['callback', 'compile'])
    expect(chapters).toEqual([
      [1, 3],
      [2, 3],
      [3, 3],
    ])

    const input = captured[0]
    const paths = input.assets.map((asset) => asset.path)
    expect(paths).toContain('/assets/cover.png')
    expect(paths).toContain('/assets/photo.png')
    expect(new Set(paths).size).toBe(paths.length)
    expect(input.main).toContain('#image("/assets/cover.png", width: 100%, height: 100%, fit: "cover")')
    expect(input.chapters.map((chapterFile) => chapterFile.path)).toEqual([
      '/chapters/0001.typ',
      '/chapters/0002.typ',
      '/chapters/0003.typ',
    ])
    expect(input.chapters[0].source).toContain('image("/assets/photo.png", width: 240pt')
  })

  it('embeds a designed custom page as a full-page image', async () => {
    const captured: TypstCompileInput[] = []
    const defaults = createDefaultWorkExportSettings({ title: '样书' })
    const settings = resolvePdfSettings({
      ...defaults,
      frontMatterPages: [{ id: 'x', kind: 'custom', title: '插页', content: '插页内容', enabled: true, showHeader: false, showFooter: false, textBoxes: [] }],
      pageOrder: ['page:x'],
    })
    await buildPdfBook({
      book: bookFixture(),
      settings,
      assets: assetMaps(),
      pageImages: new Map([['x', imageAsset('page-x', 'page-x.png', 1200, 1697)]]),
      compile: async (input) => {
        captured.push(input)
        return new TextEncoder().encode('%PDF-1.7 fake')
      },
    })
    expect(captured[0].assets.map(asset => asset.path)).toContain('/assets/page-x.png')
    expect(captured[0].main).toContain('#image("/assets/page-x.png", width: 100%, height: 100%, fit: "cover")')
  })

  it('deduplicates colliding asset file names and maps formulas by key', async () => {
    const formula = imageAsset('f1', 'formula.png', 200, 60)
    const book = bookFixture()
    book.chapters = [
      chapter(
        'only',
        '',
        '唯一章',
        docJson(
          { type: 'image', attrs: { src: 'asset://a' } },
          { type: 'formula', attrs: { latex: 'x^2', displayMode: true } },
          { type: 'image', attrs: { src: 'asset://b' } },
        ),
      ),
    ]
    book.rootChapters = book.chapters
    book.volumes = []

    const captured: TypstCompileInput[] = []
    await buildPdfBook({
      book,
      settings: pdfSettings({ includeCover: false }),
      assets: assetMaps({
        images: new Map([
          ['asset://a', imageAsset('a', 'same.png')],
          ['asset://b', imageAsset('b', 'same.png')],
        ]),
        formulas: new Map([[formulaKey('x^2', true), formula]]),
      }),
      compile: async (input) => {
        captured.push(input)
        return new TextEncoder().encode('%PDF-1.7 fake')
      },
    })

    const input = captured[0]
    const paths = input.assets.map((asset) => asset.path).sort()
    expect(paths).toEqual(['/assets/formula.png', '/assets/same-2.png', '/assets/same.png'])
    expect(input.main).not.toContain('margin: 0pt')
    expect(input.chapters[0].source).toContain(
      '#align(center)[#image("/assets/formula.png", width: 150pt, height: 45pt, fit: "contain", alt: "图片")]',
    )
  })

  it('draws the default cover as vector objects, not a canvas image', async () => {
    const captured: TypstCompileInput[] = []
    await buildPdfBook({
      book: bookFixture(),
      settings: pdfSettings({ includeCover: true }),
      assets: assetMaps(),
      compile: async (input) => {
        captured.push(input)
        return new TextEncoder().encode('%PDF-1.7 fake')
      },
    })
    const main = captured[0].main
    expect(main).toContain('margin: 0pt')
    expect(main).toContain(`#block(width: 100%, height: 100%, fill: rgb("${BOOK_TEMPLATES['basic-a4'].cover.background}"))`)
    expect(main).toContain('#align(center + horizon)')
    expect(main).toContain(BOOK_TEMPLATES['basic-a4'].cover.rule)
    expect(main).toContain('#line(length:')
    expect(captured[0].assets.map((asset) => asset.path)).not.toContain('/assets/cover.png')
  })

  it('cancels before compiling when the signal is aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(
      buildPdfBook({
        book: bookFixture(),
        settings: pdfSettings(),
        assets: assetMaps(),
        signal: controller.signal,
        compile: async () => {
          throw new Error('不应执行到编译')
        },
      }),
    ).rejects.toSatisfy(isCancelError)
  })
})

describe('buildPdfBook 真实 Typst 编译', () => {
  const require = createRequire(import.meta.url)
  const WASM_PATH = require.resolve(
    '@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm',
  )
  const FONT_PATHS = [
    require.resolve('@expo-google-fonts/noto-serif-sc/400Regular/NotoSerifSC_400Regular.ttf'),
    require.resolve('@expo-google-fonts/noto-serif-sc/700Bold/NotoSerifSC_700Bold.ttf'),
    fileURLToPath(new URL('../../../../../assets/fonts/typesetting/NotoSansSC-Bold-Subset.ttf', import.meta.url)),
    fileURLToPath(new URL('../../../../../assets/fonts/typesetting/LXGWWenKai-Regular.ttf', import.meta.url)),
    fileURLToPath(new URL('../../../../../assets/fonts/typesetting/LXGWWenKai-Medium.ttf', import.meta.url)),
    fileURLToPath(new URL('../../../../../assets/fonts/typesetting/SmileySans-Oblique.ttf', import.meta.url)),
    require.resolve('@expo-google-fonts/noto-emoji/400Regular/NotoEmoji_400Regular.ttf'),
    require.resolve('@expo-google-fonts/noto-sans-mono/400Regular/NotoSansMono_400Regular.ttf'),
  ]

  let compilerPromise: Promise<TypstCompiler> | null = null

  function testCompiler(): Promise<TypstCompiler> {
    if (!compilerPromise) {
      compilerPromise = (async () => {
        const { createTypstCompiler, loadFonts } = await import('@myriaddreamin/typst.ts')
        const compiler = createTypstCompiler()
        await compiler.init({
          beforeBuild: [
            loadFonts(
              FONT_PATHS.map((path) => new Uint8Array(readFileSync(path))),
              { assets: false },
            ),
          ],
          getModule: () => new Uint8Array(readFileSync(WASM_PATH)),
        })
        return compiler
      })()
    }
    return compilerPromise
  }

  async function compileForTest(input: TypstCompileInput): Promise<Uint8Array> {
    const compiler = await testCompiler()
    compiler.addSource('/main.typ', input.main)
    for (const chapterFile of input.chapters) compiler.addSource(chapterFile.path, chapterFile.source)
    for (const asset of input.assets) compiler.mapShadow(asset.path, asset.bytes)
    const result = await compiler.compile({
      mainFilePath: '/main.typ',
      format: CompileFormatEnum.pdf,
      diagnostics: 'unix',
    })
    if (!result.result) {
      throw new Error(`Typst 编译失败：\n${(result.diagnostics || []).join('\n')}`)
    }
    return result.result
  }

  it('places custom preliminary pages, including a blank page, before the TOC', async () => {
    const defaults = createDefaultWorkExportSettings({ title: '样书' })
    const settings = resolvePdfSettings({ ...defaults, frontMatterPages: [
      { id: 'a', kind: 'custom', title: '自定义前页', content: '出版说明测试内容', enabled: true, showHeader: false, showFooter: false },
      { id: 'b', kind: 'blank', title: '', content: '', enabled: true, showHeader: false, showFooter: false },
      { id: 'c', kind: 'custom', title: '不应出现', content: '', enabled: false, showHeader: false, showFooter: false },
      { id: 'd', kind: 'synopsis', title: '自选简介', content: '简介内容', enabled: true, showHeader: false, showFooter: false },
    ] })
    const bytes = await buildPdfBook({ book: bookFixture(), settings, assets: assetMaps(),
      cover: imageAsset('cover', 'cover.png', 800, 1200), includeSynopsis: false, compile: compileForTest })
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const pdf = await getDocument({ data: bytes }).promise
    try {
      const extracted = []
      for (let i = 1; i <= 5; i++) extracted.push((await (await pdf.getPage(i)).getTextContent()).items.map(item => 'str' in item ? item.str : '').join(''))
      expect(extracted[0]).toContain('出版说明测试内容')
      expect(extracted[1]).toBe('')
      expect(extracted[2]).toContain('自选简介')
      expect(extracted[3]).toContain('目录')
      expect(extracted.join('')).not.toContain('不应出现')
    } finally { await pdf.cleanup?.() }
  }, 20_000)

  it('interleaves a custom page at its position in the chapter order', async () => {
    const defaults = createDefaultWorkExportSettings({ title: '样书' })
    const settings = resolvePdfSettings({
      ...defaults,
      pageOrder: ['cover', 'chapter:c0', 'page:x', 'chapter:c1', 'chapter:c2'],
      frontMatterPages: [{ id: 'x', kind: 'custom', title: '插页', content: '插页内容', enabled: true, showHeader: false, showFooter: false }],
    })
    const bytes = await buildPdfBook({ book: bookFixture(), settings, assets: assetMaps(),
      cover: imageAsset('cover', 'cover.png', 800, 1200), includeSynopsis: false, compile: compileForTest })
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const pdf = await getDocument({ data: bytes }).promise
    const texts: string[] = []
    for (let index = 1; index <= pdf.numPages; index += 1) {
      const content = await (await pdf.getPage(index)).getTextContent()
      texts.push(content.items.map(item => 'str' in item ? item.str : '').join(''))
    }
    const root = texts.findIndex(text => text.includes('根章正文'))
    const insert = texts.findIndex(text => text.includes('插页内容'))
    const first = texts.findIndex(text => text.includes('第一章正文'))
    expect(root).toBeGreaterThan(-1)
    expect(insert).toBeGreaterThan(root)
    expect(first).toBeGreaterThan(insert)
  }, 20_000)

  it(
    'produces a real PDF with metadata, bookmarks, fonts and numbered body pages',
    async () => {
      const bytes = await buildPdfBook({
        book: bookFixture(),
        settings: pdfSettings(),
        assets: assetMaps(),
        compile: compileForTest,
      })
      expect(String.fromCharCode(...bytes.subarray(0, 5))).toBe('%PDF-')
      expect(bytes.length).toBeGreaterThan(20_000)

      // pdf-lib：页面数、文档信息与嵌入字体。
      const doc = await PDFDocument.load(bytes, { updateMetadata: false })
      expect(doc.getTitle()).toBe('测试书')
      expect(doc.getAuthor()).toBe('作者甲')
      const fonts = new Set<string>()
      for (const [, object] of doc.context.enumerateIndirectObjects()) {
        if (object instanceof PDFDict && String(object.get(PDFName.of('Type'))) === '/Font') {
          const base = object.get(PDFName.of('BaseFont'))
          if (base) fonts.add(String(base))
        }
      }
      expect([...fonts].some((name) => name.includes('NotoSerifSC'))).toBe(true)

      // PDF.js：书签大纲与正文文本。
      const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
      const pdf = await getDocument({ data: bytes }).promise
      expect(pdf.numPages).toBe(doc.getPageCount())

      const outline = (await pdf.getOutline()) as Array<{
        title: string
        items: Array<{ title: string }>
      }> | null
      expect(outline?.map((node) => node.title)).toEqual([
        '扉页',
        '版权信息',
        '内容简介',
        '目录',
        '根章',
        '第一卷',
      ])
      expect(outline?.[5].items.map((node) => node.title)).toEqual(['第一章', '第二章'])

      const pageText = async (pageNumber: number): Promise<string> => {
        const page = await pdf.getPage(pageNumber)
        const content = await page.getTextContent()
        return content.items
          .map((item) => ('str' in item ? item.str : ''))
          .join('')
          .replace(/\s+/g, '')
      }
      const allText: string[] = []
      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
        allText.push(await pageText(pageNumber))
      }
      const joined = allText.join('\n')
      expect(joined).toContain('测试书')
      expect(joined).toContain('ISBN：9780306406157')
      expect(joined).toContain('目录')
      expect(joined).toContain('第一卷')
      expect(joined).toContain('第一章梗概')
      expect(joined).toContain('图1插图说明')

      // Hidden front-matter bookmarks must not leak into page text or the printed 目录 page.
      expect(allText[1]).not.toContain('扉页')
      expect(allText[4]).toContain('目录')
      expect(allText[4]).not.toContain('版权信息')
      expect(allText[4]).not.toContain('内容简介')

      // 正文第一页（物理第 6 页：封面页/扉页/版权/简介/目录之后）页码从 1 开始。
      expect(allText[5]).toContain('根章正文')
      expect(allText[5]).toContain('1')
      expect(allText[0]).not.toContain('1')
    },
    120_000,
  )


  it.each(Object.keys(BOOK_TEMPLATES) as BookTemplateId[])(
    'exports the same template and user-defined chapter order in all four formats (%s)',
    async (templateId) => {
      const settings = createDefaultWorkExportSettings({ title: '山间的信', author: '林若' })
      settings.templateId = templateId
      const style = BOOK_TEMPLATES[templateId]
      const book = bookFixture()
      book.meta.title = settings.common.title
      book.meta.author = settings.common.author
      book.meta.subtitle = '北坡的来信与手记'
      book.meta.description = ''
      const structure = resolveBookStructure(settings)
      book.options = {
        includeToc: structure.includeToc,
        includeVolumeTitles: structure.includeVolumeTitles,
        includeChapterSynopsis: structure.includeChapterSynopsis,
        preserveVerseLines: structure.preserveVerseLines,
      }
      const [root, first, last] = book.chapters
      book.chapters = [first, root, last]
      first.title = '第一章 雨后的清晨'
      const plain = bookSourceDocument(
        '# 字面标题\n**原样保留**\n![示例](pic.png)\n---', 'sample.txt', structure.preserveVerseLines,
      )
      const verse = style.bodyMode === 'verse'
        ? bookSourceDocument('岸灯照水\n　　短笛穿过薄雾\n\n雨停了', 'sample.txt', true).content as unknown[]
        : []
      const longChapter = style.bodyMode === 'columns'
      first.doc = docJson(
        ...(plain.content as unknown[]),
        paragraph(textNode('第一章正文。晨雾缓缓越过山脊，沿着窗边的雨滴落向小路。')),
        ...verse,
        ...(style.bodyMode === 'marginalia'
          ? [
              { type: 'image', attrs: { src: 'asset://inner', caption: '\u8fb9\u680f\u56fe\u6ce8\u3002\u96e8\u540e\u7684\u6c34\u4f4d\u6cbf\u7740\u523b\u5ea6\u7f13\u7f13\u4e0b\u964d\u3002' } },
              { type: 'pageBreak' },
              { type: 'image', attrs: { src: 'asset://inner', caption: '\u7b2c\u4e8c\u4fa7\u8fb9\u56fe\u6ce8\u3002\u65e7\u6865\u7684\u77f3\u9636\u8fd8\u7559\u7740\u6c34\u75d5\u3002' } },
            ]
          : []),
        ...Array.from({ length: longChapter ? 48 : 16 }, (_, i) => paragraph(textNode(
          `${longChapter ? `记录${String(i).padStart(2, '0')}。` : ''}雨停以后，林间传来鸟鸣。她把未写完的信摊开，页边有一行小字 Pilot 2026，墨迹像山路一样绕过了山丘。她侧耳听了片刻，将灯芯挑亮。`,
        ))),
        ...(longChapter ? [{ type: 'pageBreak' }, paragraph(textNode('手动分页后的正文。'))] : []),
      )
      root.doc = docJson(paragraph(textNode('根章正文。信纸仍留着松木的气味。')))
      first.synopsis = ''
      root.synopsis = ''
      const assets: BookAssets = {
        ...assetMaps(style.bodyMode === 'marginalia' ? {} : { images: new Map() }), all: [], warnings: [],
      }

      const [pdf, docx, epub, html] = await Promise.all([
        buildPdfBook({ book, settings: resolvePdfSettings(settings), assets, includeSynopsis: false, compile: compileForTest }),
        buildDocxBook({ book, settings: resolveDocxSettings(settings), assets }),
        buildEpubBook({ book, settings: resolveEpubSettings(settings), assets }),
        withTestFileReader(() => buildHtmlBook({ book, settings, assets })),
      ])
      const pdfDocument = await PDFDocument.load(pdf)
      const cover = pdfDocument.getPage(0).getSize()
      expect(cover.width).toBeCloseTo(paperSizeMm(style.paper).width * 72 / 25.4, 1)
      expect(cover.height).toBeCloseTo(paperSizeMm(style.paper).height * 72 / 25.4, 1)

      const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
      const task = getDocument({ data: pdf.slice() })
      const reader = await task.promise
      const pdfPages: string[] = []
      const textPositions: Array<{ text: string; x: number; y: number; right: number; page: number }> = []
      for (let page = 1; page <= reader.numPages; page++) {
        const content = await (await reader.getPage(page)).getTextContent()
        pdfPages.push(content.items.map(item => 'str' in item ? item.str : '').join(''))
        for (const item of content.items) {
          if ('str' in item && item.str.trim()) {
            const [, , , , x, y] = item.transform
            textPositions.push({ text: item.str, x, y, right: x + item.width, page })
          }
        }
      }
      const pdfText = pdfPages.join('')
      await task.destroy()

      const word = await JSZip.loadAsync(await docx.arrayBuffer())
      const document = await word.file('word/document.xml')!.async('string')
      if (templateId === 'wonderous-book') {
        expect(document).toContain('w:val="oddPage"')
        expect(document).toContain('<w:titlePg')
        const opening = pdfPages.findIndex(page => page.includes('第一章正文。'))
        expect(opening % 2).toBe(0)
        expect(pdfPages[opening]).not.toContain(book.meta.title)
      }
      if (templateId === 'songting-book') {
        expect(pdfText.replace(/\s/g, '')).toContain('目录')
        expect(document).toContain('目　　录')
      }
      if (templateId === 'neat-book') {
        expect(document).toContain(`w:color="${style.rule.slice(1)}"`)
      }
      if (templateId === 'bookly-modern') {
        expect(document).toContain(`w:fill="${style.accent.slice(1)}"`)
      }
      expect(document).toContain(`w:jc w:val="${style.align}"`)
      const ebook = await JSZip.loadAsync(await epub.arrayBuffer())
      const epubCss = await ebook.file('OEBPS/style.css')!.async('string')
      const spine = await ebook.file('OEBPS/content.opf')!.async('string')
      const chapterFiles = [...spine.matchAll(/<itemref\s+idref="(chapter-\d+)"/g)]
      const ebookText = (await Promise.all(chapterFiles.map(
        ([, id]) => ebook.file(`OEBPS/${id}.xhtml`)!.async('string'),
      ))).join('')
      const htmlText = await html.text()
      expect(htmlText).toContain(epubCss)
      expect(epubCss).toContain(`color: ${style.accent}`)
      expect(epubCss).toContain(`background: ${style.cover.background}`)
      expect(epubCss).toContain(`text-align: ${style.align}`)
      if (style.chapterStyle !== 'plain') {
        expect(ebookText).toContain('class="chapter-label"')
        expect(htmlText).toContain('class="chapter-caption"')
        expect(pdfText).toContain('第 2 章')
        expect(ebookText).toContain('class="chapter-label">第一章</span>')
        expect(htmlText).toContain('class="chapter-caption">雨后的清晨</span>')
      }
      if (style.bodyMode === 'marginalia') {
        const firstLabel = '\u8fb9\u680f\u56fe\u6ce8'
        const secondLabel = '\u7b2c\u4e8c\u4fa7\u8fb9\u56fe\u6ce8'
        const note = textPositions.find(item => item.text.includes(firstLabel))!
        const oppositeNote = textPositions.find(item => item.text.includes(secondLabel))!
        expect(note.page).not.toBe(oppositeNote.page)
        expect(new Set([note.page % 2, oppositeNote.page % 2])).toEqual(new Set([0, 1]))
        expect([note, oppositeNote].filter(item => item.x < cover.width * 0.38)).toHaveLength(1)
        expect([note, oppositeNote].filter(item => item.x > cover.width * 0.62)).toHaveLength(1)
        expect(pdfPages[note.page - 1]).toContain('\u7f13\u7f13\u4e0b\u964d\u3002')
        expect(pdfPages[oppositeNote.page - 1]).toContain('\u77f3\u9636\u8fd8\u7559\u7740\u6c34\u75d5\u3002')
        expect(document).toContain('<w:tblLayout w:type="fixed"/>')
        expect(document).toContain('<w:drawing>')
        expect(document).toContain(firstLabel)
        expect(ebookText).toContain('<figcaption>')
        expect(ebookText).toContain(firstLabel)
        expect(epubCss).toContain('grid-template-columns: 70% minmax(0, 1fr)')
      }
      if (style.bodyMode === 'verse') {
        const line = textPositions.find(item => item.text.includes('岸灯照水'))!
        const indented = textPositions.find(item => item.text.includes('短笛穿过薄雾'))!
        const nextStanza = textPositions.find(item => item.text.includes('雨停了'))!
        expect(indented.x).toBeGreaterThan(line.x + style.bodySizePt)
        expect(line.y - indented.y).toBeGreaterThan(style.bodySizePt)
        expect(indented.y - nextStanza.y).toBeGreaterThan(line.y - indented.y)
        expect(document).toMatch(/岸灯照水.*?<w:br\/>.*?　　短笛穿过薄雾/s)
        expect(ebookText).toContain('岸灯照水<br/>　　短笛穿过薄雾')
        expect(epubCss).toContain('white-space: pre-wrap')
      }
      if (longChapter) {
        const recordLabel = /^记录\s*\d{2}/u
        const records = textPositions.filter(item => recordLabel.test(item.text))
        expect(records).toHaveLength(48)
        expect(records.map(item => item.text.match(recordLabel)![0].replace(/\s+/g, ''))).toEqual(
          Array.from({ length: 48 }, (_, i) => `记录${String(i).padStart(2, '0')}`),
        )
        const opening = records.filter(item => item.page === records[0].page)
        expect(opening.some(item => item.x < cover.width * 0.2)).toBe(true)
        expect(opening.some(item => item.x > cover.width * 0.5)).toBe(true)
        expect(records.at(-1)!.page).toBeGreaterThan(records[0].page)
        const afterBreak = textPositions.find(item => item.text.includes('手动分页后的正文'))!
        expect(afterBreak.page).toBeGreaterThan(records.at(-1)!.page)
        const continuousSection = document.indexOf('w:val="continuous"')
        const twoColumns = document.indexOf('w:num="2"')
        expect(continuousSection).toBeLessThan(twoColumns)
        expect(epubCss).toContain('@media (min-width: 48em), print')
        expect(epubCss).toContain('column-count: 2')
      }
      for (const output of [pdfText, document, ebookText, htmlText]) {
        const positions = ['第一章正文。', '根章正文。', '第二章正文。'].map(line => output.indexOf(line))
        expect(positions[0]).toBeGreaterThanOrEqual(0)
        expect(positions[1]).toBeGreaterThan(positions[0])
        expect(positions[2]).toBeGreaterThan(positions[1])
        expect(output).not.toContain('内容简介')
        const text = output.replace(/\s/g, '')
        expect(text).toContain('#字面标题')
        expect(text).toContain('**原样保留**')
        expect(text).toContain('![示例](pic.png)')
        expect(text).toContain('---')
      }
    },
    120_000,
  )
})
