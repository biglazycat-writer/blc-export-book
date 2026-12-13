import { isBookTemplateId } from './book-templates'
import { createDefaultWorkExportSettings, type WorkExportDefaultsInput } from './presets'
import type {
  WorkExportBrandingSettings,
  WorkExportCommonSettings,
  CoverTextBox,
  WorkExportContentSettings,
  WorkExportCoverDesign,
  WorkExportFormat,
  FrontMatterPage,
  WorkExportSettings,
  WorkExportSettingsPatch,
} from './types'

export const WORK_EXPORT_SETTINGS_KEY = 'blc.workExportSettings.v1'
export const WORK_EXPORT_AUTHOR_KEY = 'blc.workExportAuthor'
export const MAX_STORED_WORK_EXPORTS = 50

interface StoredEntry {
  updatedAt: number
  /**
   * The collection title at the time these settings were saved. A collection is
   * renamed on disk, so the stored book title may simply be out of date; this
   * record is what tells an untouched default apart from a title the user typed.
   */
  sourceTitle?: string
  settings: WorkExportSettings
}

interface StoredShape {
  version: 1
  entries: Record<string, StoredEntry>
}

function getStorage(storage?: Storage): Storage | null {
  if (storage) return storage
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

function readShape(storage?: Storage): StoredShape {
  const target = getStorage(storage)
  if (!target) return { version: 1, entries: {} }
  try {
    const raw = target.getItem(WORK_EXPORT_SETTINGS_KEY)
    if (!raw) return { version: 1, entries: {} }
    const parsed = JSON.parse(raw) as Partial<StoredShape>
    if (!parsed || parsed.version !== 1 || !parsed.entries || typeof parsed.entries !== 'object') {
      return { version: 1, entries: {} }
    }
    return { version: 1, entries: parsed.entries }
  } catch {
    return { version: 1, entries: {} }
  }
}

function text(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback
}

function validFormat(value: unknown, fallback: WorkExportFormat): WorkExportFormat {
  return value === 'epub' || value === 'docx' || value === 'pdf' || value === 'html' ? value : fallback
}

function mergeCommon(
  value: Partial<WorkExportCommonSettings> | undefined,
  defaults: WorkExportCommonSettings,
): WorkExportCommonSettings {
  const source = value || {}
  return {
    title: text(source.title, defaults.title),
    subtitle: text(source.subtitle, defaults.subtitle),
    author: text(source.author, defaults.author),
    language: text(source.language, defaults.language),
    publisher: text(source.publisher, defaults.publisher),
    isbn: text(source.isbn, defaults.isbn),
    publicationDate: text(source.publicationDate, defaults.publicationDate),
    description: text(source.description, defaults.description),
    rights: text(source.rights, defaults.rights),
    keywords: text(source.keywords, defaults.keywords),
    filename: text(source.filename, defaults.filename),
  }
}

function mergeContent(value: Partial<WorkExportContentSettings> | undefined): WorkExportContentSettings {
  const source = value || {}
  return {
    scopeType: source.scopeType === 'chapters' ? 'chapters' : 'all',
    chapterIds: Array.isArray(source.chapterIds)
      ? source.chapterIds.filter((id): id is string => typeof id === 'string')
      : [],
    chapterOrder: Array.isArray(source.chapterOrder)
      ? source.chapterOrder.filter((id): id is string => typeof id === 'string')
      : [],
  }
}

function mergeBranding(
  value: Partial<WorkExportBrandingSettings> | undefined,
  defaults: WorkExportBrandingSettings,
): WorkExportBrandingSettings {
  const source = value || {}
  return {
    coverDataUrl: text(source.coverDataUrl, defaults.coverDataUrl),
    coverName: text(source.coverName, defaults.coverName),
  }
}

function mergeCover(
  value: Partial<WorkExportCoverDesign> | undefined,
  defaults: WorkExportCoverDesign,
  legacy: WorkExportBrandingSettings,
): WorkExportCoverDesign {
  const source = value || {}
  const textBoxes = Array.isArray(source.textBoxes) ? source.textBoxes : defaults.textBoxes
  const validBoxes: CoverTextBox[] = textBoxes.filter((box): box is CoverTextBox =>
    Boolean(box && typeof box.id === 'string' && typeof box.text === 'string'),
  ).map(box => ({
    ...box,
    x: clampNumber(box.x, 0, 100, 10),
    y: clampNumber(box.y, 0, 100, 10),
    width: clampNumber(box.width, 5, 100, 80),
    fontSize: clampNumber(box.fontSize, 6, 160, 24),
    lineHeight: clampNumber(box.lineHeight, 0.8, 3, 1.3),
    fontFamily: text(box.fontFamily, 'Noto Serif SC'),
    color: text(box.color, '#20252a'),
    fontWeight: box.fontWeight === 400 || box.fontWeight === 500 || box.fontWeight === 600 || box.fontWeight === 700 ? box.fontWeight : 400,
    align: box.align === 'left' || box.align === 'right' ? box.align : 'center',
  }))
  const oldImage = legacy.coverDataUrl || ''
  return {
    enabled: source.enabled === true || (source.enabled !== false && defaults.enabled),
    ...(isBookTemplateId(source.materialId) ? { materialId: source.materialId } : {}),
    backgroundDataUrl: text(source.backgroundDataUrl, oldImage),
    backgroundName: text(source.backgroundName, legacy.coverName || ''),
    backgroundColor: text(source.backgroundColor, defaults.backgroundColor),
    textBoxes: validBoxes,
  }
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const number = typeof value === 'number' && Number.isFinite(value) ? value : fallback
  return Math.min(max, Math.max(min, number))
}

function mergeFrontMatterPages(value: unknown): FrontMatterPage[] {
  if (!Array.isArray(value)) return []
  const kinds = new Set(['title', 'copyright', 'synopsis', 'author', 'custom', 'blank'])
  return value.filter((page): page is FrontMatterPage => Boolean(
    page && typeof page === 'object' && typeof page.id === 'string' && kinds.has(page.kind),
  )).map(page => ({
    id: page.id,
    kind: page.kind,
    title: text(page.title, ''),
    content: text(page.content, ''),
    enabled: page.enabled !== false,
    showHeader: Boolean(page.showHeader),
    showFooter: Boolean(page.showFooter),
    textBoxes: Array.isArray(page.textBoxes) ? page.textBoxes.filter((box): box is CoverTextBox => Boolean(box && typeof box.id === 'string' && typeof box.text === 'string')).map(box => ({
      ...box,
      x: clampNumber(box.x, 0, 100, 10), y: clampNumber(box.y, 0, 100, 10), width: clampNumber(box.width, 5, 100, 80),
      fontSize: clampNumber(box.fontSize, 6, 160, 24), lineHeight: clampNumber(box.lineHeight, 0.8, 3, 1.3),
      fontFamily: text(box.fontFamily, 'Noto Serif SC'), color: text(box.color, '#20252a'),
      fontWeight: box.fontWeight === 400 || box.fontWeight === 500 || box.fontWeight === 600 || box.fontWeight === 700 ? box.fontWeight : 400,
      align: box.align === 'left' || box.align === 'right' ? box.align : 'center',
    })) : undefined,
    backgroundColor: text(page.backgroundColor, ''),
    backgroundDataUrl: text(page.backgroundDataUrl, ''),
    backgroundName: text(page.backgroundName, ''),
    ...(isBookTemplateId(page.materialId) ? { materialId: page.materialId } : {}),
  }))
}

export function mergeWorkExportSettings(
  stored: WorkExportSettingsPatch | undefined,
  defaults: WorkExportSettings,
): WorkExportSettings {
  const common = mergeCommon(stored?.common, defaults.common)
  const legacy = mergeBranding(stored?.branding, defaults.branding)
  const cover = mergeCover(stored?.cover, {
    ...defaults.cover,
    textBoxes: legacy.coverDataUrl ? [] : defaults.cover.textBoxes.map(box => ({
      ...box, text: box.id === 'title' ? common.title : box.id === 'subtitle' ? common.subtitle : common.author,
    })),
  }, legacy)
  const legacyFrontMatter = Boolean(stored && !stored.frontMatterPages && !stored.cover)
  const legacyPages = [
    ...(legacyFrontMatter && (common.publisher.trim() || common.isbn.trim() || common.rights.trim()) ? [{
      id: 'legacy-copyright', kind: 'copyright' as const, title: '版权与出版说明',
      content: [common.publisher, common.publicationDate, common.isbn ? `ISBN ${common.isbn}` : '', common.rights].filter(Boolean).join('\n'),
    }] : []),
    ...(legacyFrontMatter && common.description.trim() ? [{ id: 'legacy-synopsis', kind: 'synopsis' as const, title: '内容简介', content: common.description }] : []),
  ]
  const basePages = stored?.frontMatterPages ?? (stored && stored.cover ? legacyPages : [...defaults.frontMatterPages, ...legacyPages])
  let frontMatterPages = mergeFrontMatterPages(basePages)
  // Older settings kept the cover outside the page list. Fold it in once, so
  // the cover becomes an ordinary page and can be reordered or deleted.
  if (cover.enabled && !frontMatterPages.some(page => page.id === 'cover')) {
    frontMatterPages = [{
      id: 'cover', kind: 'custom', title: '封面',
      content: cover.textBoxes.map(box => box.text).filter(Boolean).join('\n') || common.title,
      enabled: true, showHeader: false, showFooter: false,
      textBoxes: cover.textBoxes, backgroundColor: cover.backgroundColor,
      backgroundDataUrl: cover.backgroundDataUrl, backgroundName: cover.backgroundName,
      materialId: cover.materialId,
    }, ...frontMatterPages]
  }
  const storedOrder = Array.isArray(stored?.pageOrder) ? stored.pageOrder.filter(id => typeof id === 'string' && id !== 'cover') : []
  const pageKeys = frontMatterPages.filter(page => page.enabled).map(page => `page:${page.id}`)
  const pageOrder = [...new Set([
    ...storedOrder.filter(key => pageKeys.includes(key) || key.startsWith('chapter:')),
    ...pageKeys.filter(key => !storedOrder.includes(key)),
  ])]
  return {
    lastFormat: validFormat(stored?.lastFormat, defaults.lastFormat),
    templateId: isBookTemplateId(stored?.templateId) ? stored.templateId : defaults.templateId,
    common,
    content: mergeContent(stored?.content),
    branding: legacy,
    // The cover is a page now; the legacy design object stays disabled.
    cover: { ...cover, enabled: false },
    frontMatterPages,
    pageOrder,
  }
}

/** Drop chapter ids that no longer exist; a fully stale custom scope falls back to all. */
export function filterStaleChapterSelection(
  settings: WorkExportSettings,
  availableChapterIds: Iterable<string>,
): WorkExportSettings {
  const available = new Set(availableChapterIds)
  const selected = settings.content.chapterIds.filter((id) => available.has(id))
  const ordered = settings.content.chapterOrder.filter((id) => available.has(id))
  if (settings.content.scopeType === 'chapters' && selected.length === 0) {
    return { ...settings, content: { ...settings.content, scopeType: 'all', chapterIds: [], chapterOrder: ordered } }
  }
  if (selected.length === settings.content.chapterIds.length && ordered.length === settings.content.chapterOrder.length) {
    return settings
  }
  return { ...settings, content: { ...settings.content, chapterIds: selected, chapterOrder: ordered } }
}

export function loadWorkExportSettings(
  novelId: string,
  defaultsInput: WorkExportDefaultsInput,
  storage?: Storage,
): WorkExportSettings {
  const defaults = createDefaultWorkExportSettings(defaultsInput)
  const entry = readShape(storage).entries[novelId]
  const merged = mergeWorkExportSettings(entry?.settings, defaults)
  if (!entry) return merged
  const currentTitle = defaults.common.title
  // Entries written before the source title was recorded only carry the book
  // title they saved, so that is the best available hint of the old default.
  const storedTitle = typeof entry.settings.common?.title === 'string'
    ? entry.settings.common.title.trim()
    : ''
  const sourceTitle = (entry.sourceTitle || storedTitle).trim()
  // The title and the default file name belong to the collection, whose only
  // name is its folder. They follow a rename unless the user typed a different
  // value into the export dialog, which must survive the rename.
  const followRename = (value: string) => value.trim() === sourceTitle ? currentTitle : value
  return {
    ...merged,
    common: {
      ...merged.common,
      title: followRename(merged.common.title),
      filename: followRename(merged.common.filename),
    },
  }
}

export function saveWorkExportSettings(
  novelId: string,
  settings: WorkExportSettings,
  sourceTitle: string,
  storage?: Storage,
): boolean {
  const target = getStorage(storage)
  if (!target) return false
  const shape = readShape(storage)
  shape.entries[novelId] = { updatedAt: Date.now(), sourceTitle: sourceTitle.trim(), settings }
  const kept = Object.entries(shape.entries)
    .sort(([, left], [, right]) => right.updatedAt - left.updatedAt)
    .slice(0, MAX_STORED_WORK_EXPORTS)
  shape.entries = Object.fromEntries(kept)
  try {
    target.setItem(WORK_EXPORT_SETTINGS_KEY, JSON.stringify(shape))
    return true
  } catch {
    return false
  }
}

export function getLastWorkExportAuthor(storage?: Storage): string {
  const target = getStorage(storage)
  if (!target) return ''
  try {
    return (target.getItem(WORK_EXPORT_AUTHOR_KEY) || '').trim()
  } catch {
    return ''
  }
}

export function setLastWorkExportAuthor(author: string, storage?: Storage): void {
  const target = getStorage(storage)
  if (!target) return
  try {
    target.setItem(WORK_EXPORT_AUTHOR_KEY, author.trim())
  } catch {
    // A full quota must not break an export.
  }
}
