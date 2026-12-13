import '../test-i18n'
import { describe, expect, it } from 'vitest'
import {
  createDefaultWorkExportSettings,
  isValidIsbn,
  isValidPublicationDate,
  parseKeywords,
  validateWorkExportSettings,
} from './presets'
import { mergeWorkExportSettings } from './settings'
import { BOOK_TEMPLATES, resolveBookStructure, resolveDocxSettings, resolveEpubSettings, resolvePdfSettings } from './book-templates'
import type { BookTemplateId } from './types'

describe('book template defaults', () => {
  it('creates EPUB defaults for a collection and PDF defaults for standalone content', () => {
    const collection = createDefaultWorkExportSettings({ title: '书', author: '作者', today: '2026-10-20' })
    expect(collection.lastFormat).toBe('epub')
    expect(collection.common.rights).toBe('')
    expect(collection.common.publicationDate).toBe('2026-10-20')

    const standalone = createDefaultWorkExportSettings({ title: '文章', standalone: true })
    expect(standalone.lastFormat).toBe('pdf')
  })

  it.each(Object.keys(BOOK_TEMPLATES) as BookTemplateId[])('resolves the same book design for PDF, Word and reading CSS (%s)', templateId => {
    const defaults = createDefaultWorkExportSettings({ title: '书' })
    const settings = mergeWorkExportSettings({ lastFormat: 'docx', templateId }, defaults)
    const pdf = resolvePdfSettings(settings)
    const docx = resolveDocxSettings(settings)
    const epub = resolveEpubSettings(settings)
    const style = BOOK_TEMPLATES[templateId]

    expect(settings.lastFormat).toBe('docx')
    expect(pdf.templateId).toBe(templateId)
    expect(docx.templateId).toBe(templateId)
    expect(epub.templateId).toBe(templateId)
    expect(pdf.paper).toBe(style.paper)
    expect(docx.paper).toBe(style.paper)
    expect(pdf.bodyFont).toBe(docx.bodyFont)
    expect(pdf.bodySizePt).toBe(docx.bodySizePt)
    expect(pdf.lineSpacing).toBe(docx.lineSpacing)
    expect(docx.marginsMm.left).toBe(pdf.marginsMm.inside)
    expect(docx.firstLineIndentChars).toBe(epub.paragraphIndent)
    expect(pdf.firstLineIndentChars).toBe(epub.paragraphIndent)
    expect([pdf.includeCover, docx.includeCover, epub.includeCover]).toEqual([false, false, false])
    expect(pdf.frontMatterPages?.[0]?.title).toBe('封面')
    expect([pdf.includeTitlePage, docx.includeTitlePage, epub.includeTitlePage]).toEqual([false, false, false])
    expect(pdf.includeToc).toBe(true)
    expect(pdf.header).toEqual(style.runningHeader)
    expect(docx.footer.pageNumberPosition).toBe(style.folioPosition)
    expect(resolveBookStructure(settings, true)).toMatchObject({ includeCover: false, includeToc: false, includeTitlePage: false })
    expect(resolveBookStructure({ ...settings, templateId: 'charged-ieee' }).includeChapterSynopsis).toBe(true)
    expect(resolveBookStructure({ ...settings, templateId: 'tufte-book' }).includeChapterSynopsis).toBe(false)
    expect(resolveBookStructure(settings).includeCopyright).toBe(false)
    settings.common.publisher = '出版机构'
    expect(resolveBookStructure(settings).frontMatterPages.map(page => page.title)).toEqual(['封面'])
    expect(resolveBookStructure(settings).includeCopyright).toBe(false)
  })

  it('uses the default template when settings have no valid selection', () => {
    const defaults = createDefaultWorkExportSettings({ title: '书' })
    const stored = JSON.parse('{"templateId":"unknown"}')
    expect(mergeWorkExportSettings(stored, defaults).templateId).toBe('basic-a4')
  })
})

describe('publication validation', () => {
  it('checks ISBN-10 and ISBN-13 check digits', () => {
    expect(isValidIsbn('9780306406157')).toBe(true)
    expect(isValidIsbn('978-0-306-40615-7')).toBe(true)
    expect(isValidIsbn('0306406152')).toBe(true)
    expect(isValidIsbn('9780306406158')).toBe(false)
    expect(isValidIsbn('123')).toBe(false)
  })

  it('accepts real dates only', () => {
    expect(isValidPublicationDate('2024-02-29')).toBe(true)
    expect(isValidPublicationDate('2023-02-29')).toBe(false)
    expect(isValidPublicationDate('2024-2-9')).toBe(false)
  })

  it('blocks export for a blank title or bad ISBN and warns about a missing author', () => {
    const result = validateWorkExportSettings(
      {
        title: '   ',
        subtitle: '',
        author: '',
        language: 'zh-CN',
        publisher: '',
        isbn: '9780306406158',
        publicationDate: '2026-10-20',
        description: '',
        rights: '',
        keywords: '一,二',
        filename: '',
      },
      2,
    )
    expect(result.errors.title).toBeTruthy()
    expect(result.errors.isbn).toBeTruthy()
    expect(result.warnings.length).toBe(1)
  })

  it('splits keywords on Chinese and ASCII separators', () => {
    expect(parseKeywords('科幻，长篇; 连载、测试')).toEqual(['科幻', '长篇', '连载', '测试'])
  })
})
