import { nt } from '../nt'
import { BOOK_BODY_FONT, DEFAULT_BOOK_TEMPLATE } from './book-templates'
import type { CoverTextBox, WorkExportCommonSettings, WorkExportPaper, WorkExportSettings } from './types'

export interface PaperSizeMm {
  width: number
  height: number
}

const PAPER_SIZES: Record<WorkExportPaper, PaperSizeMm> = {
  a6: { width: 105, height: 148 },
  a5: { width: 148, height: 210 },
  a4: { width: 210, height: 297 },
  b5: { width: 176, height: 250 },
  '16k': { width: 185, height: 260 },
}

export function paperSizeMm(paper: WorkExportPaper): PaperSizeMm {
  return PAPER_SIZES[paper] ?? PAPER_SIZES.a4
}

export function todayISODate(now = new Date()): string {
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export interface WorkExportDefaultsInput {
  title: string
  synopsis?: string
  author?: string
  standalone?: boolean
  today?: string
}

export function createDefaultWorkExportSettings(input: WorkExportDefaultsInput): WorkExportSettings {
  const title = input.title.trim() || nt('unnamed.content')
  const author = (input.author || '').trim()
  const publicationDate = input.today || todayISODate()
  const coverBoxes: CoverTextBox[] = [
    { id: 'title', text: title, x: 12, y: 36, width: 76, fontFamily: 'Noto Serif SC', fontSize: 36, color: '#20252a', fontWeight: 700, align: 'center', lineHeight: 1.25 },
    { id: 'subtitle', text: '', x: 15, y: 48, width: 70, fontFamily: 'Noto Serif SC', fontSize: 18, color: '#5d6369', fontWeight: 400, align: 'center', lineHeight: 1.35 },
    { id: 'author', text: author, x: 15, y: 78, width: 70, fontFamily: 'Noto Sans SC', fontSize: 16, color: '#20252a', fontWeight: 500, align: 'center', lineHeight: 1.3 },
  ]
  return {
    lastFormat: input.standalone ? 'pdf' : 'epub',
    templateId: DEFAULT_BOOK_TEMPLATE,
    common: {
      title,
      subtitle: '',
      author,
      language: 'zh-CN',
      publisher: '',
      isbn: '',
      publicationDate,
      description: input.synopsis || '',
      rights: '',
      keywords: '',
      filename: title,
    },
    content: {
      scopeType: 'all',
      chapterIds: [],
      chapterOrder: [],
    },
    branding: {
      coverDataUrl: '',
      coverName: '',
    },
    // Kept for settings compatibility; the cover is now an ordinary page.
    cover: {
      enabled: false,
      backgroundDataUrl: '',
      backgroundName: '',
      backgroundColor: '#ffffff',
      textBoxes: coverBoxes,
    },
    frontMatterPages: [{
      id: 'cover', kind: 'custom', title: '封面', content: [title, '', author].filter(Boolean).join('\n'),
      enabled: true, showHeader: false, showFooter: false,
      textBoxes: coverBoxes, backgroundColor: '#ffffff', backgroundDataUrl: '', backgroundName: '',
    }],
    pageOrder: ['page:cover'],
  }
}

export function pdfBodyFontName(value: string | undefined): string {
  return value?.trim() || BOOK_BODY_FONT
}

export function parseKeywords(raw: string): string[] {
  return String(raw || '')
    .split(/[,，;；、]/)
    .map((item) => item.trim())
    .filter(Boolean)
}

export function isValidPublicationDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim())
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (year < 1000 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) return false
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

export function normalizeIsbn(raw: string): string {
  return String(raw || '')
    .replace(/[\s-]/g, '')
    .toUpperCase()
}

/** ISBN-10 checksum allows X as the check digit; ISBN-13 uses a weighted sum. */
export function isValidIsbn(raw: string): boolean {
  const isbn = normalizeIsbn(raw)
  if (!isbn) return false
  if (isbn.length === 10) {
    if (!/^\d{9}[\dX]$/.test(isbn)) return false
    let sum = 0
    for (let i = 0; i < 10; i += 1) {
      const value = isbn[i] === 'X' ? 10 : Number(isbn[i])
      sum += value * (10 - i)
    }
    return sum % 11 === 0
  }
  if (isbn.length === 13) {
    if (!/^\d{13}$/.test(isbn)) return false
    let sum = 0
    for (let i = 0; i < 12; i += 1) sum += Number(isbn[i]) * (i % 2 === 0 ? 1 : 3)
    return (10 - (sum % 10)) % 10 === Number(isbn[12])
  }
  return false
}

export type WorkExportValidation = {
  errors: Partial<Record<'title' | 'author' | 'isbn' | 'publicationDate' | 'keywords' | 'chapters', string>>
  warnings: string[]
}

export function validateWorkExportSettings(
  common: WorkExportCommonSettings,
  chapterCount: number,
): WorkExportValidation {
  const errors: WorkExportValidation['errors'] = {}
  const warnings: string[] = []
  const title = common.title.trim()
  if (!title) errors.title = nt('validation.titleRequired')
  else if (Array.from(title).length > 120) errors.title = nt('validation.titleTooLong')
  if (Array.from(common.author.trim()).length > 80) errors.author = nt('validation.authorTooLong')
  if (common.isbn.trim() && !isValidIsbn(common.isbn)) errors.isbn = nt('validation.isbnInvalid')
  if (!isValidPublicationDate(common.publicationDate)) errors.publicationDate = nt('validation.dateInvalid')
  const keywords = parseKeywords(common.keywords)
  if (keywords.some((item) => Array.from(item).length > 40)) errors.keywords = nt('validation.keywordTooLong')
  if (chapterCount < 1) errors.chapters = nt('validation.chaptersRequired')
  if (!common.author.trim()) warnings.push(nt('validation.authorMissing'))
  return { errors, warnings }
}

export function estimatePageCount(wordCount: number, charsPerPage: number): number {
  if (!Number.isFinite(wordCount) || wordCount <= 0) return 0
  return Math.max(1, Math.ceil(wordCount / Math.max(120, charsPerPage)))
}
