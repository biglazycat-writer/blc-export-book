import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { PDFDocument, PDFDict, PDFName } from 'pdf-lib'
import { buildTypstBookSource, typstContentWidthPt } from './typst-source'
import { buildWorkBook } from './manuscript'
import { createDefaultWorkExportSettings } from './presets'
import { resolvePdfSettings } from './book-templates'
import { createPageHeader } from './page-band'
import type { WorkExportManuscript } from '../../../types/models'
import type { PdfExportSettings } from './types'

/**
 * These tests compile the real export source with the real Typst compiler the
 * app ships, then measure the printed pages. A paragraph that prints on top of
 * the one before it, or a line spacing that doubles the setting, is invisible
 * to any assertion about the source.
 */

const require_ = createRequire(import.meta.url)
const font = (rel: string) => new Uint8Array(readFileSync(require_.resolve(rel)))
const projectFile = (rel: string) => new Uint8Array(readFileSync(new URL(`../../../../../${rel}`, import.meta.url)))

const BODY_SIZE = 10.5
const LINE_SPACING = 1.7
/** Baseline-to-baseline distance the settings ask for. */
const PITCH = BODY_SIZE * LINE_SPACING

async function compilePdf(
  main: string,
  chapters: readonly { path: string; source: string }[],
  shadows: readonly { path: string; bytes: Uint8Array }[] = [],
): Promise<Uint8Array> {
  const { createTypstCompiler, loadFonts } = await import('@myriaddreamin/typst.ts')
  const { CompileFormatEnum } = await import('@myriaddreamin/typst.ts/compiler')
  const wasm = new Uint8Array(
    readFileSync(
      require_.resolve('@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm'),
    ),
  )
  const compiler = createTypstCompiler()
  await compiler.init({
    beforeBuild: [
      // The same faces the app loads; a face missing here prints tofu and the
      // assertions below would pass against a broken export.
      loadFonts(
        [
          font('@expo-google-fonts/noto-serif-sc/400Regular/NotoSerifSC_400Regular.ttf'),
          font('@expo-google-fonts/noto-serif-sc/700Bold/NotoSerifSC_700Bold.ttf'),
          projectFile('assets/fonts/typesetting/NotoSansSC-Bold-Subset.ttf'),
          projectFile('assets/fonts/typesetting/LXGWWenKai-Regular.ttf'),
          projectFile('assets/fonts/typesetting/LXGWWenKai-Medium.ttf'),
          projectFile('assets/fonts/typesetting/SmileySans-Oblique.ttf'),
          font('@expo-google-fonts/noto-emoji/400Regular/NotoEmoji_400Regular.ttf'),
          font('@expo-google-fonts/noto-sans-mono/400Regular/NotoSansMono_400Regular.ttf'),
        ],
        { assets: false },
      ),
    ],
    getModule: () => wasm,
  })
  compiler.addSource('/main.typ', main)
  for (const chapter of chapters) compiler.addSource(chapter.path, chapter.source)
  for (const asset of shadows) compiler.mapShadow(asset.path, asset.bytes)
  const result = await compiler.compile({
    mainFilePath: '/main.typ',
    format: CompileFormatEnum.pdf,
    diagnostics: 'unix',
  })
  if (!result.result) throw new Error('typst 编译失败: ' + JSON.stringify(result.diagnostics))
  return result.result
}

type TextLine = {
  page: number
  /** Baseline position, PDF user space (y grows upwards). */
  baseline: number
  top: number
  bottom: number
  x0: number
  x1: number
  text: string
}

/**
 * One entry per printed line. Glyph boxes are approximated from the font size:
 * Typst sets a line box of 0.73em, 0.61em above the baseline and 0.12em below.
 */
async function textLines(pdf: Uint8Array): Promise<TextLine[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const loading = pdfjs.getDocument({
    data: pdf.slice(),
    useSystemFonts: false,
    disableFontFace: true,
  })
  const document = await loading.promise
  const lines: TextLine[] = []
  for (let index = 1; index <= document.numPages; index += 1) {
    const page = await document.getPage(index)
    const content = await page.getTextContent()
    const rows = new Map<number, TextLine>()
    for (const item of content.items) {
      if (!('str' in item) || !item.str.trim()) continue
      const transform = item.transform as number[]
      const size = Math.abs(transform[3]) || item.height
      const x = transform[4]
      const baseline = Math.round(transform[5] * 10) / 10
      const row = rows.get(baseline)
      rows.set(baseline, {
        page: index,
        baseline,
        top: Math.max(row?.top ?? Number.NEGATIVE_INFINITY, baseline + size * 0.61),
        bottom: Math.min(row?.bottom ?? Number.POSITIVE_INFINITY, baseline - size * 0.12),
        x0: Math.min(row?.x0 ?? Number.POSITIVE_INFINITY, x),
        x1: Math.max(row?.x1 ?? 0, x + item.width),
        text: (row?.text ?? '') + item.str,
      })
    }
    lines.push(...[...rows.values()].sort((a, b) => b.baseline - a.baseline))
  }
  await loading.destroy()
  return lines
}

async function textItems(pdf: Uint8Array): Promise<{ text: string; x0: number; x1: number }[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const loading = pdfjs.getDocument({ data: pdf.slice(), useSystemFonts: false, disableFontFace: true })
  const document = await loading.promise
  const items: { text: string; x0: number; x1: number }[] = []
  for (let index = 1; index <= document.numPages; index += 1) {
    const page = await document.getPage(index)
    const content = await page.getTextContent()
    for (const item of content.items) {
      if (!('str' in item) || !item.str.trim()) continue
      const x = (item.transform as number[])[4]
      items.push({ text: item.str, x0: x, x1: x + item.width })
    }
  }
  await loading.destroy()
  return items
}

/** Every text run with its page and baseline, without merging rows. */
async function positionedItems(
  pdf: Uint8Array,
): Promise<{ page: number; text: string; x0: number; x1: number; baseline: number }[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const loading = pdfjs.getDocument({ data: pdf.slice(), useSystemFonts: false, disableFontFace: true })
  const document = await loading.promise
  const items: { page: number; text: string; x0: number; x1: number; baseline: number }[] = []
  for (let index = 1; index <= document.numPages; index += 1) {
    const content = await (await document.getPage(index)).getTextContent()
    for (const item of content.items) {
      if (!('str' in item) || !item.str.trim()) continue
      const x = item.transform[4]
      items.push({
        page: index,
        text: item.str,
        x0: x,
        x1: x + item.width,
        baseline: item.transform[5],
      })
    }
  }
  await loading.destroy()
  return items
}

/**
 * Wide horizontal strokes per page — the rules a theme prints under a chapter
 * title or a running header. A rule is a path whose bounding box is wide and
 * flat, so the operator list alone answers whether a page carries one.
 */
async function wideRules(pdf: Uint8Array): Promise<number[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const loading = pdfjs.getDocument({ data: pdf.slice(), useSystemFonts: false, disableFontFace: true })
  const document = await loading.promise
  const counts: number[] = []
  for (let index = 1; index <= document.numPages; index += 1) {
    const page = await document.getPage(index)
    const ops = await page.getOperatorList()
    let count = 0
    for (let i = 0; i < ops.fnArray.length; i += 1) {
      if (ops.fnArray[i] !== pdfjs.OPS.constructPath) continue
      const args = ops.argsArray[i] as unknown[]
      // addOp(constructPath, [op, [pathBuffer], minMax]) — minMax is the path's
      // bounding box, which is all this needs.
      const box = args[2] as number[] | undefined
      if (!box || box.length < 4) continue
      if (Math.abs(box[2] - box[0]) > 200 && Math.abs(box[3] - box[1]) < 1.5) count += 1
    }
    counts.push(count)
  }
  await loading.destroy()
  return counts
}

/** Printed font size of every text run, in document order. */
async function textSizes(pdf: Uint8Array): Promise<{ text: string; size: number }[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const loading = pdfjs.getDocument({
    data: pdf.slice(),
    useSystemFonts: false,
    disableFontFace: true,
  })
  const document = await loading.promise
  const sizes: { text: string; size: number }[] = []
  for (let index = 1; index <= document.numPages; index += 1) {
    const page = await document.getPage(index)
    const content = await page.getTextContent()
    for (const item of content.items) {
      if (!('str' in item) || !item.str.trim()) continue
      sizes.push({ text: item.str, size: item.height })
    }
  }
  await loading.destroy()
  return sizes
}

/** Base font names embedded per page, in document order. */
async function fontNames(pdf: Uint8Array): Promise<string[][]> {
  const document = await PDFDocument.load(pdf, { updateMetadata: false })
  return document.getPages().map((page) => {
    const fonts = page.node.Resources()?.lookup(PDFName.of('Font'))
    if (!(fonts instanceof PDFDict)) return []
    const names: string[] = []
    for (const [, ref] of fonts.entries()) {
      const font = document.context.lookup(ref)
      if (font instanceof PDFDict) names.push(String(font.lookup(PDFName.of('BaseFont'))))
    }
    return names
  })
}

/** Pairs of lines whose glyph boxes intersect. */
function overlappingLines(lines: readonly TextLine[]): string[] {
  const found: string[] = []
  for (let index = 1; index < lines.length; index += 1) {
    const previous = lines[index - 1]
    const current = lines[index]
    if (previous.page !== current.page) continue
    // 0.3pt of slack absorbs the approximation in the glyph boxes.
    if (current.top > previous.bottom + 0.3) {
      found.push(
        `第${current.page}页 "${previous.text.slice(0, 16)}" 与 "${current.text.slice(0, 16)}" ` +
          `重叠 ${(current.top - previous.bottom).toFixed(1)}pt`,
      )
    }
  }
  return found
}

const wrapper = (content: readonly unknown[]) =>
  JSON.stringify({ type: 'biglazycat_editor_content', version: 3, doc: { type: 'doc', content } })
const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const heading = (text: string, level: number) => ({
  type: 'heading',
  attrs: { level },
  content: [{ type: 'text', text }],
})

/**
 * Consecutive one-line paragraphs: the shape a poem takes, and the shape that
 * printed on top of itself while paragraph spacing was 0pt.
 */
const POEM = [
  '曰：三阳交泰产群生，仙石胞含日月精。',
  '借卵化猴完大道，假他名姓配丹成。',
  '内观不识因无相，外合明知作有形。',
  '历代人人皆属此，称王称圣任纵横。',
].map(paragraph)

/** One of each block the renderer can emit, each followed by a paragraph. */
const EVERY_BLOCK: unknown[] = [
  paragraph('普通段落，后面紧跟一个标题。'),
  heading('二级标题', 2),
  paragraph('标题后的第一段。'),
  paragraph('紧接的第二段，只有一行。'),
  heading('三级标题', 3),
  paragraph('短段。'),
  { type: 'blockquote', content: [paragraph('引文第一行。'), paragraph('引文第二行。')] },
  paragraph('引文之后的段落。'),
  {
    type: 'bulletList',
    content: [
      { type: 'listItem', content: [paragraph('列表项一')] },
      { type: 'listItem', content: [paragraph('列表项二')] },
    ],
  },
  paragraph('列表之后的段落。'),
  { type: 'codeBlock', content: [{ type: 'text', text: 'const a = 1\nconst b = 2' }] },
  paragraph('代码块之后的段落。'),
  {
    type: 'table',
    content: [
      {
        type: 'tableRow',
        content: [
          { type: 'tableHeader', content: [paragraph('表头一')] },
          { type: 'tableHeader', content: [paragraph('表头二')] },
        ],
      },
      {
        type: 'tableRow',
        content: [
          { type: 'tableCell', content: [paragraph('单元格一')] },
          { type: 'tableCell', content: [paragraph('单元格二')] },
        ],
      },
    ],
  },
  paragraph('表格之后的段落。'),
  { type: 'horizontalRule' },
  paragraph('分隔线之后的段落。'),
  paragraph('很长的一段，用来确认两端对齐与换行不会把文字推出页面边界。'.repeat(6)),
  ...POEM,
]

function manuscriptOf(
  content: readonly unknown[],
  withVolume: boolean,
  title = '西游记',
  chapterTitle = '第一回　灵根育孕源流出',
): WorkExportManuscript {
  return {
    novel_id: 'novel-1',
    title,
    synopsis: '',
    workspace_kind: 'writing',
    word_count: 100,
    volumes: withVolume
      ? [{ path: 'v1', parent_path: '', title: '第一卷', chapter_count: 2, word_count: 100 }]
      : [],
    chapters: [
      {
        id: 'c1',
        volume_path: withVolume ? 'v1' : '',
        title: chapterTitle,
        synopsis: '',
        content: wrapper(content),
        word_count: 50,
        created_at: '',
        updated_at: '2026-10-20T00:00:00Z',
      },
      {
        id: 'c2',
        volume_path: withVolume ? 'v1' : '',
        title: '第二回　悟彻菩提真妙理',
        synopsis: '',
        content: wrapper(POEM),
        word_count: 50,
        created_at: '',
        updated_at: '2026-10-20T00:00:00Z',
      },
    ],
  }
}

async function renderPdf(
  content: readonly unknown[],
  withVolume = false,
  title = '西游记',
  pdf: Partial<PdfExportSettings> = {},
  images: {
    imageSrc?: (src: string) => { path: string; width: number; height: number } | null
    shadows?: { path: string; bytes: Uint8Array }[]
    chapterTitle?: string
  } = {},
): Promise<Uint8Array> {
  const settings = createDefaultWorkExportSettings({ title })
  const book = buildWorkBook({
    manuscript: manuscriptOf(content, withVolume, title, images.chapterTitle),
    common: settings.common,
    content: settings.content,
  })
  const pdfSettings: PdfExportSettings = {
    // Resolve the template's own paper and margins before applying overrides.
    ...resolvePdfSettings({ ...settings, templateId: pdf.templateId ?? settings.templateId }),
    paper: 'a5',
    marginsMm: { top: 20, bottom: 20, inside: 19, outside: 19 },
    bodySizePt: BODY_SIZE,
    lineSpacing: LINE_SPACING,
    header: createPageHeader(true, { center: '{title}', separator: 'none' }),
    includeCover: false,
    ...pdf,
  }
  const source = await buildTypstBookSource({
    book,
    settings: pdfSettings,
    contentWidthPt: typstContentWidthPt(pdfSettings),
    imageSrc: images.imageSrc ?? (() => null),
    mermaidSrc: () => null,
    formulaSrc: () => null,
  })
  return compilePdf(source.main, source.chapters, images.shadows)
}

async function renderLines(content: readonly unknown[], withVolume = false): Promise<TextLine[]> {
  return textLines(await renderPdf(content, withVolume))
}

describe('pdf prose layout', () => {
  it('never prints consecutive paragraphs on top of each other', async () => {
    const lines = await renderLines(POEM)
    expect(lines.length).toBeGreaterThan(4)
    expect(overlappingLines(lines)).toEqual([])
  }, 180_000)

  it('separates paragraphs by at least one line pitch and no more', async () => {
    const lines = await renderLines(POEM)
    // Both chapters carry the poem; the first four lines are the first chapter.
    const poem = lines.filter((line) => /三阳|借卵|内观|历代/.test(line.text)).slice(0, 4)
    expect(poem.length).toBe(4)
    const pitches = poem.slice(1).map((line, index) => poem[index].baseline - line.baseline)
    // A paragraph break may not be tighter than a line break (that is what
    // printed on top of itself) nor looser than 1.4 lines (that is what the
    // line-spacing multiplier used as a leading produced).
    for (const pitch of pitches) {
      expect(pitch).toBeGreaterThanOrEqual(PITCH - 0.2)
      expect(pitch).toBeLessThanOrEqual(PITCH * 1.4)
    }
    // Every break is the same: a poem must not breathe unevenly.
    expect(Math.max(...pitches) - Math.min(...pitches)).toBeLessThan(1)
  }, 180_000)

  it('sets running text at the requested line spacing', async () => {
    const lines = await renderLines([paragraph('很长的一段，用来确认行距。'.repeat(30))])
    const body = lines.filter((line) => line.text.includes('很长的一段'))
    expect(body.length).toBeGreaterThan(2)
    const pitches = body.slice(1).map((line, index) => body[index].baseline - line.baseline)
    for (const pitch of pitches) expect(pitch).toBeCloseTo(PITCH, 0)
  }, 180_000)

  it('keeps every block off its neighbour, with and without volumes', async () => {
    for (const withVolume of [false, true]) {
      const lines = await renderLines(EVERY_BLOCK, withVolume)
      expect(overlappingLines(lines)).toEqual([])
    }
  }, 240_000)

  it('wraps a long database url inside the table and keeps the running header packed above its rule', async () => {
    const url = 'jdbc:postgresql://172.16.0.1:5432/supervision_uacs?currentSchema=business_data,base_data,public&stringtype=unspecified'
    const title = '飞行服务与监管部署说明'
    const pdf = await renderPdf([
      paragraph('两个独立 database 与独立业务用户，跨库互不可连。'),
      {
        type: 'table',
        content: [
          { type: 'tableRow', content: ['系统', 'JDBC URL', '用户'].map((cell) => ({ type: 'tableHeader', content: [paragraph(cell)] })) },
          { type: 'tableRow', content: ['一网通飞', url, '甲'].map((cell) => ({ type: 'tableCell', content: [paragraph(cell)] })) },
        ],
      },
    ], false, title, {
      includeTitlePage: false,
      includeCopyright: false,
      includeToc: false,
    })
    const lines = await textLines(pdf)
    // A5 is 419.53pt wide and the outside margin is 16mm, so ink past this
    // point has left the text block.
    const overflowing = lines.filter((line) => line.x1 > 380)
    expect(overflowing.map((line) => `${line.text.slice(0, 24)} @${line.x1.toFixed(1)}`)).toEqual([])
    const items = await textItems(pdf)
    const user = items.find((item) => item.text === '用户')
    const leaked = items.filter((item) => /jdbc|Schema|supervision|stringtype|public/.test(item.text) && item.x1 > (user?.x0 ?? 0) - 1)
    expect(leaked.map((item) => `${item.text.slice(0, 32)} ${item.x0.toFixed(0)}-${item.x1.toFixed(0)} user@${user?.x0.toFixed(0)}`)).toEqual([])
    const header = lines.find((line) => line.text.includes(title) && line.text.length < title.length + 4)
    expect(header).toBeTruthy()
    expect((header?.x1 ?? 0) - (header?.x0 ?? 0)).toBeLessThan(160)
  }, 180_000)

  it('keeps every line inside the page', async () => {
    const lines = await renderLines(EVERY_BLOCK)
    // A5 is 419.53pt wide; nothing may reach the trimmed edge.
    const overflowing = lines.filter((line) => line.x1 > 419.53 - 10 || line.x0 < 10)
    expect(overflowing.map((line) => `${line.text.slice(0, 16)} @${line.x1.toFixed(1)}`)).toEqual(
      [],
    )
  }, 180_000)

  it('prints icons with an emoji face instead of a missing-glyph box', async () => {
    const pdf = await renderPdf([
      heading('⛔ 开场：费曼学习法的最后一步', 2),
      paragraph('🚀 一句话讲清楚：装 Node → 配模型密钥。'),
    ])
    const pages = await fontNames(pdf)
    expect(pages.flat().some((name) => name.includes('NotoEmoji'))).toBe(true)
  }, 180_000)

  it('prints code in a monospace face', async () => {
    const pdf = await renderPdf([
      { type: 'codeBlock', attrs: { language: 'bash' }, content: [{ type: 'text', text: 'npm run dev' }] },
    ])
    const pages = await fontNames(pdf)
    expect(pages.flat().some((name) => name.includes('NotoSansMono'))).toBe(true)
  }, 180_000)

  it('keeps code close to body size', async () => {
    // Typst shrinks a raw element to 0.8em on its own; the show rule has to
    // compensate or code prints at 70% of the body and reads like a footnote.
    const pdf = await renderPdf([
      { type: 'codeBlock', attrs: { language: 'bash' }, content: [{ type: 'text', text: 'npm run dev' }] },
    ])
    const sizes = await textSizes(pdf)
    const code = sizes.filter((entry) => /npm|dev/.test(entry.text))
    expect(code.length).toBeGreaterThan(0)
    for (const entry of code) {
      expect(entry.size).toBeGreaterThan(BODY_SIZE * 0.82)
      expect(entry.size).toBeLessThan(BODY_SIZE)
    }
  }, 180_000)
})

describe('book theme layout', () => {
  const PT_PER_MM = 72 / 25.4
  /** A valid 1×1 PNG; Typst scales it to the size reported by `imageSrc`. */
  const PIXEL_PNG = Uint8Array.from(
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    ),
  )

  it.each(['neat-book', 'bookly-modern'] as const)('fits both long running headers on one line in %s', async templateId => {
    const bookTitle = '河岸调查与沿线村落在不同季节的变化和长期趋势记录汇编'
    const chapterTitle = '第一章 沿岸步道、旧渡口与枯水季水位标记的连续观察记录'
    const settings = createDefaultWorkExportSettings({ title: bookTitle })
    const resolved = resolvePdfSettings({ ...settings, templateId })
    const pdf = await renderPdf(
      [heading(chapterTitle, 1), paragraph('本章记录了河湾和旧渡口的变化。')],
      false,
      bookTitle,
      {
        templateId,
        paper: resolved.paper,
        marginsMm: resolved.marginsMm,
        includeCover: false,
      },
      { chapterTitle: '文稿文件名.md' },
    )
    const items = await positionedItems(pdf)
    const size = (await PDFDocument.load(pdf)).getPage(0).getSize()
    const running = items.filter(
      item => item.baseline > size.height - resolved.marginsMm.top * PT_PER_MM,
    )
    const openingPage = running[0]?.page
    const headerItems = running.filter(item => item.page === openingPage).sort((a, b) => a.x0 - b.x0)
    const header = headerItems.map(item => item.text).join('').replace(/\s+/g, '')
    expect(header).toBe(`${bookTitle}${chapterTitle}`.replace(/\s+/g, ''))
    const baselines = headerItems.map(item => item.baseline)
    expect(Math.max(...baselines) - Math.min(...baselines)).toBeLessThan(3)
    expect(headerItems[0].x0).toBeGreaterThanOrEqual(resolved.marginsMm.inside * PT_PER_MM - 1)
    expect(headerItems.at(-1)!.x1).toBeLessThanOrEqual(size.width - resolved.marginsMm.outside * PT_PER_MM + 1)
    expect(items.map(item => item.text).join('')).not.toContain('文稿文件名.md')
  }, 240_000)

  it('fills both columns on every page of the two-column body', async () => {
    const settings = createDefaultWorkExportSettings({ title: '沿河调查' })
    const resolved = resolvePdfSettings({ ...settings, templateId: 'charged-ieee' })
    const records = Array.from({ length: 140 }, (_, index) => paragraph(
      `记录${String(index).padStart(2, '0')}：河流从山谷里缓慢流出，沿岸的步道在晨雾中显出轮廓，水位标记被一次次冲刷。`,
    ))
    const pdf = await renderPdf(records, false, '沿河调查', {
      templateId: 'charged-ieee',
      paper: resolved.paper,
      marginsMm: resolved.marginsMm,
    })
    const items = await positionedItems(pdf)
    const size = (await PDFDocument.load(pdf)).getPage(0).getSize()
    const top = size.height - resolved.marginsMm.top * PT_PER_MM
    const bottom = resolved.marginsMm.bottom * PT_PER_MM
    const bodyItems = items.filter((item) => item.baseline < top && item.baseline > bottom)
    const recordPages = [...new Set(
      bodyItems.filter((item) => /记录\s*\d{2}/u.test(item.text)).map((item) => item.page),
    )]
    expect(recordPages.length).toBeGreaterThan(2)
    // The final page of a chapter may end mid-column; every page before it
    // must show text on both sides of the gutter.
    for (const page of recordPages.slice(0, -1)) {
      const pageItems = bodyItems.filter((item) => item.page === page)
      expect(pageItems.some((item) => (item.x0 + item.x1) / 2 < size.width / 2)).toBe(true)
      expect(pageItems.some((item) => (item.x0 + item.x1) / 2 > size.width / 2)).toBe(true)
    }
  }, 240_000)

  it('places Tufte margin notes in alternating outer margins', async () => {
    const settings = createDefaultWorkExportSettings({ title: '河岸手记' })
    const resolved = resolvePdfSettings({ ...settings, templateId: 'tufte-book' })
    const body = (count: number, label: string) => Array.from({ length: count }, () =>
      paragraph(`${label}河流从山谷里缓慢流出，沿岸的步道在晨雾中显出轮廓，水位标记被一次次冲刷。`),
    )
    const content = [
      ...body(16, '上游。'),
      { type: 'image', attrs: { src: 'pic', alt: '河岸', caption: '边注一：沿岸步道与水位标记。' } },
      { type: 'pageBreak' },
      ...body(30, '中游。'),
      { type: 'image', attrs: { src: 'pic', alt: '河湾', caption: '边注二：旧渡口的石阶。' } },
      ...body(30, '下游。'),
    ]
    const pdf = await renderPdf(content, false, '河岸手记', {
      templateId: 'tufte-book',
      paper: resolved.paper,
      marginsMm: resolved.marginsMm,
    }, {
      imageSrc: (src) => (src === 'pic' ? { path: '/assets/pic.png', width: 640, height: 400 } : null),
      shadows: [{ path: '/assets/pic.png', bytes: PIXEL_PNG }],
    })
    const items = await positionedItems(pdf)
    const size = (await PDFDocument.load(pdf)).getPage(0).getSize()
    const notes = items.filter((item) => /边注[一二]/u.test(item.text))
    expect(notes).toHaveLength(2)
    expect(notes[0].page).not.toBe(notes[1].page)
    for (const note of notes) {
      if (note.page % 2 === 0) expect(note.x0).toBeLessThan(size.width * 0.38)
      else expect(note.x0).toBeGreaterThan(size.width * 0.62)
    }
    const prose = items.find((item) => item.text.includes('上游。'))
    expect(prose).toBeTruthy()
    expect(prose!.x0).toBeLessThan(size.width * 0.4)
  }, 240_000)

  // 双栏资料 prints a rule under every chapter title. The contents title is a
  // bookmark-only heading at the same level, so it collected that rule too and
  // a stray line appeared between 目录 and the first entry.
  it('keeps the chapter rule off the contents page', async () => {
    const pdf = await renderPdf([paragraph('正文。')], true, '西游记', {
      templateId: 'charged-ieee',
      includeCover: false,
      includeTitlePage: false,
      includeCopyright: false,
      includeSynopsis: false,
    })
    const lines = await textLines(pdf)
    const contents = lines.find((line) => line.text.includes('目录'))
    expect(contents).toBeTruthy()
    const rules = await wideRules(pdf)
    expect(rules[contents!.page - 1]).toBe(0)
    // The chapters themselves still carry it.
    expect(rules.some((count) => count > 0)).toBe(true)
  }, 180_000)

  it('embeds each theme face in the exported PDF', async () => {
    const settings = createDefaultWorkExportSettings({ title: '河岸' })
    for (const [templateId, expected] of [
      ['tufte-book', 'LXGWWenKai'],
      ['memoir-verse', 'LXGWWenKai'],
      ['charged-ieee', 'NotoSansSC'],
      ['bookly-modern', 'SmileySans'],
    ] as const) {
      const resolved = resolvePdfSettings({ ...settings, templateId })
      const pdf = await renderPdf([heading('河岸', 2), paragraph('正文。')], false, '河岸', {
        templateId,
        paper: resolved.paper,
        marginsMm: resolved.marginsMm,
        includeCover: false,
      })
      const pages = await fontNames(pdf)
      expect(pages.flat().some((name) => name.includes(expected))).toBe(true)
    }
  }, 300_000)

  it('keeps the editorial folio tag on the right on every page', async () => {
    const settings = createDefaultWorkExportSettings({ title: '山间的信' })
    const resolved = resolvePdfSettings({ ...settings, templateId: 'bookly-modern' })
    const content = Array.from({ length: 60 }, (_, index) => paragraph(
      `第${index + 1}段：雨停以后，林间传来鸟鸣，她把未写完的信摊开在窗边。`,
    ))
    const pdf = await renderPdf(content, false, '山间的信', {
      templateId: 'bookly-modern',
      paper: resolved.paper,
      marginsMm: resolved.marginsMm,
      includeCover: false,
    })
    const items = await positionedItems(pdf)
    const size = (await PDFDocument.load(pdf)).getPage(0).getSize()
    const folios = items.filter((item) =>
      // `positionedItems` keeps the PDF baseline, so the footer sits near 0.
      item.baseline < 60 && /^\d+$/u.test(item.text.trim()),
    )
    expect(folios.length).toBeGreaterThan(2)
    for (const folio of folios) expect(folio.x0).toBeGreaterThan(size.width * 0.6)
  }, 240_000)
})
