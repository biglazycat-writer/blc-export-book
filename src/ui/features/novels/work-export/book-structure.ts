import type { BookChapter, BookVolume, WorkBookModel, WorkExportSettings } from './types'
import type { ChapterSummary } from '../../../types/models'
import { applyChapterOrder } from './manuscript'

type BookSection =
  | { kind: 'volume'; volume: BookVolume }
  | { kind: 'chapter'; chapter: BookChapter; index: number }

export function orderedKeys(pageKeys: string[], chapterKeys: string[], order: string[] = []): string[] {
  const valid = new Set([...pageKeys, ...chapterKeys])
  return [...new Set([...order, ...pageKeys, ...chapterKeys])].filter(key => valid.has(key))
}

export function pagePlacement<T extends { id: string }>(pages: T[], chapterIds: string[], order: string[] = []) {
  const front: T[] = []
  const before = new Map<string, T[]>()
  const end: T[] = []
  const byKey = new Map(pages.map(page => [`page:${page.id}`, page]))
  const chapters = new Set(chapterIds.map(id => `chapter:${id}`))
  const keys = orderedKeys(pages.map(page => `page:${page.id}`), chapterIds.map(id => `chapter:${id}`), order)
  let started = false
  let pending: T[] = []
  for (const key of new Set(keys)) {
    if (chapters.has(key)) {
      if (pending.length) before.set(key.slice(8), pending)
      pending = []
      started = true
    }
    const page = byKey.get(key)
    if (page) { (started ? pending : front).push(page); byKey.delete(key) }
  }
  front.push(...byKey.values())
  end.push(...pending)
  return { front, before, end }
}

export interface OrderedBookItem { key: string; title: string; kind: 'cover' | 'page' | 'chapter' | 'toc' }

export function orderedBookItems(settings: WorkExportSettings, chapters: Pick<ChapterSummary, 'id' | 'title'>[]): OrderedBookItem[] {
  const pageItems = settings.frontMatterPages.filter(page => page.enabled).map(page => ({ key: `page:${page.id}`, title: page.title || '自定义页', kind: 'page' as const }))
  const orderedChapters = applyChapterOrder(chapters, settings.content.chapterOrder)
  const chapterItems = orderedChapters.map(chapter => ({ key: `chapter:${chapter.id}`, title: chapter.title || '未命名章节', kind: 'chapter' as const }))
  const defaults = [...pageItems, ...chapterItems]
  const items = new Map(defaults.map(item => [item.key, item]))
  const ordered: OrderedBookItem[] = []
  for (const key of settings.pageOrder) {
    const item = items.get(key)
    if (item) { ordered.push(item); items.delete(key) }
  }
  for (const item of items.values()) {
    if (item.kind === 'page') {
      const index = ordered.findIndex(row => row.kind === 'chapter')
      if (index >= 0) { ordered.splice(index, 0, item); continue }
    }
    ordered.push(item)
  }
  return ordered
}

/** Emit each volume before its first chapter while respecting the chosen chapter order. */
export function* bookSections(book: WorkBookModel): Generator<BookSection> {
  const volumes = new Map(book.volumes.map(volume => [volume.path, volume]))
  const emitted = new Set<string>()
  for (const [index, chapter] of book.chapters.entries()) {
    if (book.options.includeVolumeTitles) {
      const firstVolumes: BookVolume[] = []
      for (let volume = volumes.get(chapter.volumePath); volume && !emitted.has(volume.path); volume = volumes.get(volume.parentPath)) {
        emitted.add(volume.path)
        firstVolumes.push(volume)
      }
      for (const volume of firstVolumes.reverse()) yield { kind: 'volume', volume }
    }
    yield { kind: 'chapter', chapter, index }
  }
}
