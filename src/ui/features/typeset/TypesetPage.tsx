import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Download, Loader2, RefreshCw } from 'lucide-react'
import { exportApi } from '../../bridge/export-api'
import { loadPersistedSettings, savePersistedSettings } from '../../bridge/persistent-settings'
import { getSDK, getSession } from '../../bridge/sdk'
import { openAppPage } from '../../lib/app-navigation'
import i18n from '../../i18n'
import { saveExportFile } from '../../lib/save-export'
import type { ChapterSummary, Volume, WorkExportManuscript } from '../../types/models'
import type { ImageProfile } from '../novels/work-export/assets'
import { renderDesignedPage } from '../novels/work-export/cover'
import {
  createDefaultWorkExportSettings,
  paperSizeMm,
  todayISODate,
  validateWorkExportSettings,
} from '../novels/work-export/presets'
import { createStageReporter, isCancelError, throwIfAborted } from '../novels/work-export/progress'
import {
  loadWorkExportBook,
  prepareWorkExportAssets,
  rebuildWorkBook,
  renderWorkExportBlob,
  renderWorkExportPdfBytes,
  workExportFilename,
  type LoadedWorkExportBook,
} from '../novels/work-export/run-export'
import { applyChapterOrder } from '../novels/work-export/manuscript'
import { buildScopeTree, summarizeSelection } from '../novels/work-export/scope-tree'
import {
  filterStaleChapterSelection,
} from '../novels/work-export/settings'
import type {
  BookAssetTarget,
  BookAssets,
  ExportAsset,
  WorkBookModel,
  WorkExportProgressReporter,
  WorkExportSettings,
} from '../novels/work-export/types'
import { resolvePdfSettings } from '../novels/work-export/book-templates'
import { TypesetPreview, type PreviewPaper } from './TypesetPreview'
import { TypesetSettings, type TypesetFormat } from './TypesetSettings'
import { CustomPageDesigner } from './CustomPageDesigner'
import '../writing/modals/modal.css'
import '../novels/work-export/work-export.css'
import './typeset.css'

interface TypesetPageProps {
  novelId?: string
  folderPath?: string
  /** 单篇文章路径；设置后只把这一篇作为书的唯一章节。 */
  filePath?: string
  title?: string
  /** 主窗口里标签被切走时暂停预览编译；独立窗口不传，默认常驻。 */
  active?: boolean
}

type Banner = { kind: 'error' | 'notice'; text: string } | null

const PREVIEW_DELAY_MS = 700
const COVER_MAX_BYTES = 12 * 1024 * 1024
const IMAGE_TYPES = /^image\/(png|jpeg|webp)$/i

function scopeKey(settings: WorkExportSettings): string {
  if (settings.content.scopeType === 'chapters') {
    return `chapters:${[...settings.content.chapterIds].sort().join(',')}`
  }
  return 'all'
}

function readImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error(i18n.t('typeset.errors.coverReadFailed', { ns: 'novels' })))
    reader.readAsDataURL(file)
  })
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function TypesetPage({ novelId, folderPath, filePath, title, active = true }: TypesetPageProps) {
  const { t } = useTranslation(['novels', 'common'])
  const [source, setSource] = useState<WorkExportManuscript | null>(null)
  const hasSource = Boolean(novelId || folderPath !== undefined || filePath !== undefined)
  const [volumes, setVolumes] = useState<Volume[]>([])
  const [chapters, setChapters] = useState<ChapterSummary[]>([])
  const [settings, setSettings] = useState<WorkExportSettings>(() =>
    createDefaultWorkExportSettings({ title: title || '' }),
  )
  const format = settings.lastFormat
  const [ready, setReady] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [reloadToken, setReloadToken] = useState(0)
  const [designerPageKey, setDesignerPageKey] = useState<string | null>(null)

  const [previewChapterId, setPreviewChapterId] = useState('')
  const [wholePreview, setWholePreview] = useState(false)
  const [preview, setPreview] = useState<{ key: string; bytes: Uint8Array } | { key: string; html: string } | null>(null)
  const [previewBusy, setPreviewBusy] = useState(false)
  const [previewStage, setPreviewStage] = useState('')
  const [previewError, setPreviewError] = useState('')

  const [exporting, setExporting] = useState(false)
  const [canCancel, setCanCancel] = useState(true)
  const [exportPercent, setExportPercent] = useState(0)
  const [exportMessage, setExportMessage] = useState('')
  const [banner, setBanner] = useState<Banner>(null)
  const [warnings, setWarnings] = useState<string[]>([])

  const settingsRef = useRef(settings)
  settingsRef.current = settings
  const readyRef = useRef(false)
  readyRef.current = ready
  const storageKeyRef = useRef('')
  const sourceTitleRef = useRef('')
  const loadedRef = useRef<{ key: string; value: LoadedWorkExportBook } | null>(null)
  const loadPromiseRef = useRef<{ key: string; promise: Promise<LoadedWorkExportBook>; signal?: AbortSignal } | null>(null)
  const assetsRef = useRef(new Map<string, BookAssets>())
  const imageCacheRef = useRef(new Map<string, ExportAsset>())
  const previewSeqRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)

  const tree = useMemo(() => buildScopeTree(volumes, chapters), [volumes, chapters])
  const previewChapters = useMemo(() => {
    const selected = new Set(settings.content.chapterIds)
    const scoped = chapters.filter(chapter => settings.content.scopeType === 'all' || selected.has(chapter.id))
    return applyChapterOrder(scoped, settings.content.chapterOrder)
  }, [chapters, settings.content.scopeType, settings.content.chapterIds, settings.content.chapterOrder])
  const activePreviewChapter = previewChapters.find(chapter => chapter.id === previewChapterId)
    ?? previewChapters.find(chapter => chapter.word_count > 0)
    ?? previewChapters[0]
  const viewedChapterId = wholePreview ? undefined : activePreviewChapter?.id
  const previewKey = JSON.stringify([format, viewedChapterId ?? null, settings.templateId, settings.cover, settings.frontMatterPages, settings.pageOrder, settings.common])
  const visiblePreview = preview?.key === previewKey ? preview : null
  // The rulers and the paper label describe exactly the sheet the preview renders.
  const previewPaper = useMemo<PreviewPaper>(() => {
    const pdf = resolvePdfSettings(settings)
    const size = paperSizeMm(pdf.paper)
    return {
      name: pdf.paper === '16k' ? '16K' : pdf.paper.toUpperCase(),
      widthMm: size.width,
      heightMm: size.height,
      marginsMm: {
        top: pdf.marginsMm.top,
        bottom: pdf.marginsMm.bottom,
        left: pdf.marginsMm.inside,
        right: pdf.marginsMm.outside,
      },
    }
  }, [settings])

  const patch = useCallback((updater: (current: WorkExportSettings) => WorkExportSettings) => {
    setSettings((current) => updater(current))
  }, [])

  const persist = useCallback((value: WorkExportSettings) => {
    if (!storageKeyRef.current) return
    void savePersistedSettings(storageKeyRef.current, value).then(async () => {
      if (settingsRef.current === value) await getSDK().setState(getSession().state || {}, false)
    }).catch(error => setBanner({ kind: 'error', text: `保存排版设置失败：${errorText(error)}` }))
  }, [])

  // Flush the last settings when the workspace tab closes; the debounce below
  // would otherwise be cancelled before it ever writes.
  useEffect(() => () => {
    if (readyRef.current && storageKeyRef.current) {
      void savePersistedSettings(storageKeyRef.current, settingsRef.current).catch(() => {})
    }
  }, [])

  useEffect(() => {
    let alive = true
    if (readyRef.current && storageKeyRef.current) {
      void savePersistedSettings(storageKeyRef.current, settingsRef.current).catch(() => {})
    }
    setReady(false)
    setLoadError('')
    setBanner(null)
    setWarnings([])
    setPreview(null)
    setPreviewChapterId('')
    setWholePreview(false)
    setPreviewError('')
    setPreviewBusy(false)
    loadedRef.current = null
    loadPromiseRef.current = null
    assetsRef.current.clear()
    imageCacheRef.current.clear()
    previewSeqRef.current += 1

    if (!hasSource) {
      setLoadError(t('typeset.errors.noNovel'))
      return () => { alive = false }
    }

    void exportApi.loadWorkExportManuscript(novelId || '', filePath
      ? { type: 'chapters', chapter_ids: [filePath] }
      : { type: 'all', folder_path: folderPath ?? '' })
      .then(async (manuscript) => {
        if (!alive) return
        setSource(manuscript)
        const volumeList: Volume[] = manuscript.volumes.map(volume => ({
          id: volume.path, parent_id: volume.parent_path, novel_id: manuscript.novel_id,
          title: volume.title, synopsis: '', created_at: '', updated_at: '',
        }))
        const chapterList: ChapterSummary[] = manuscript.chapters.map(chapter => ({
          ...chapter, novel_id: manuscript.novel_id, status: '',
        }))
        setVolumes(volumeList)
        setChapters(chapterList)

        const fileTitle = filePath?.replaceAll('\\', '/').split('/').pop()?.replace(/\.(md|markdown|txt)$/i, '')
        const defaults = {
          title: manuscript.title || title || fileTitle || i18n.t('unnamed.content', { ns: 'novels' }),
          synopsis: manuscript.synopsis || '',
          author: '',
          standalone: Boolean(filePath),
          today: todayISODate(),
        }
        const key = filePath ? `file:${filePath}` : `folder:${folderPath ?? ''}`
        let next = await loadPersistedSettings(key, defaults)
        if (!alive) return
        next = filterStaleChapterSelection(next, chapterList.map((item) => item.id))
        if (filePath) next = { ...next, content: { ...next.content, scopeType: 'chapters', chapterIds: [filePath] } }

        storageKeyRef.current = key
        sourceTitleRef.current = defaults.title
        settingsRef.current = next
        setSettings(next)
        setReady(true)
      })
      .catch((error: unknown) => {
        if (alive) setLoadError(errorText(error))
      })

    return () => { alive = false }
    // title is only a fallback for the first load; renaming the tab must not reset edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [novelId, folderPath, filePath, reloadToken])

  // Persist edits after the user stops typing; the page has no explicit save button.
  useEffect(() => {
    return getSDK().onSave(async () => {
      if (readyRef.current && storageKeyRef.current) await savePersistedSettings(storageKeyRef.current, settingsRef.current)
      await getSDK().setState(getSession().state || {}, false)
    })
  }, [])

  useEffect(() => {
    if (!ready || !storageKeyRef.current) return
    void getSDK().setState(getSession().state || {}, true).catch(error => setBanner({ kind: 'error', text: errorText(error) }))
    const timer = window.setTimeout(() => persist(settingsRef.current), 600)
    return () => window.clearTimeout(timer)
  }, [settings, ready, persist])

  const ensureBook = useCallback(async (
    snapshot: WorkExportSettings,
    chapterId?: string,
    signal?: AbortSignal,
  ): Promise<LoadedWorkExportBook> => {
    if (!source) throw new Error(t('typeset.errors.noNovel'))
    const key = JSON.stringify([filePath ?? folderPath ?? novelId, scopeKey(snapshot), chapterId])
    if (loadedRef.current?.key === key) return loadedRef.current.value
    const pending = loadPromiseRef.current
    if (pending?.key === key && !pending.signal?.aborted) return pending.promise

    const promise = loadWorkExportBook({ novelId: novelId || '', manuscript: source, settings: snapshot, previewChapterId: chapterId, signal })
      .then(value => {
        if (loadPromiseRef.current?.promise === promise) loadedRef.current = { key, value }
        return value
      })
      .finally(() => {
        if (loadPromiseRef.current?.promise === promise) loadPromiseRef.current = null
      })
    loadPromiseRef.current = { key, promise, signal }
    return promise
  }, [novelId, folderPath, filePath, source, t])

  const ensureAssets = useCallback(async (
    snapshot: WorkExportSettings,
    target: BookAssetTarget,
    report?: WorkExportProgressReporter,
    imageProfile: ImageProfile = 'full',
    signal?: AbortSignal,
    chapterId?: string,
  ): Promise<{ book: WorkBookModel; assets: BookAssets }> => {
    const loaded = await ensureBook(snapshot, chapterId, signal)
    throwIfAborted(signal)
    const book = rebuildWorkBook(loaded, snapshot, Boolean(chapterId))
    const scope = JSON.stringify([filePath ?? folderPath ?? novelId, scopeKey(snapshot)])
    const profileKey = `${scope}|${target}|${imageProfile}`
    const key = `${profileKey}|${JSON.stringify(chapterId ?? null)}`
    const cached = assetsRef.current.get(key)
    if (cached) return { book, assets: cached }
    const assets = await prepareWorkExportAssets({ book, target, imageProfile, report, signal })
    // Keep only the current scope: the preview and the export use different image
    // profiles, and a stale chapter selection must not pin the pictures it read.
    for (const cachedKey of assetsRef.current.keys()) {
      if (!cachedKey.startsWith(`${scope}|`) || (cachedKey.startsWith(`${profileKey}|`) && cachedKey !== key)) {
        assetsRef.current.delete(cachedKey)
      }
    }
    assetsRef.current.set(key, assets)
    return { book, assets }
  }, [ensureBook, folderPath, filePath, novelId])

  // Designed pages are exported as full-page images so the canvas is what the
  // reader gets; pages without a design fall back to plain text rendering.
  const resolvePageImages = useCallback(async (
    snapshot: WorkExportSettings,
    target: BookAssetTarget,
    imageProfile: ImageProfile = 'full',
  ): Promise<Map<string, ExportAsset>> => {
    const size = paperSizeMm(resolvePdfSettings(snapshot).paper)
    const aspect = size.width / size.height
    const images = new Map<string, ExportAsset>()
    for (const page of snapshot.frontMatterPages) {
      if (!page.enabled) continue
      if (!page.textBoxes?.length && !page.backgroundDataUrl && !page.materialId) continue
      const key = `page|${page.id}|${target}|${imageProfile}|${aspect}|${JSON.stringify([page.backgroundDataUrl, page.materialId, page.backgroundColor, page.textBoxes])}`
      let asset = imageCacheRef.current.get(key)
      if (!asset) {
        asset = await renderDesignedPage({
          backgroundColor: page.backgroundColor,
          backgroundDataUrl: page.backgroundDataUrl,
          materialId: page.materialId,
          textBoxes: page.textBoxes ?? [],
        }, target, imageProfile, aspect, `page-${page.id}`) ?? undefined
        if (asset) imageCacheRef.current.set(key, asset)
      }
      if (asset) images.set(page.id, asset)
    }
    return images
  }, [])

  useEffect(() => {
    if (exporting) {
      // Keep the last rendered page on screen while exporting, and clear the
      // busy flag: the export's own progress belongs to the header, not to the
      // preview placeholder.
      setPreviewBusy(false)
      return
    }
    if (!ready || !active || !hasSource) return
    if (previewChapters.length === 0) {
      setPreview(null)
      setPreviewBusy(false)
      setPreviewError('')
      return
    }
    setPreviewError('')
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      const seq = previewSeqRef.current + 1
      previewSeqRef.current = seq
      const snapshot = settingsRef.current
      const chapterPreview = !wholePreview
      const targetFormat = snapshot.lastFormat
      const isReading = targetFormat === 'epub' || targetFormat === 'html'
      const previewTarget = isReading ? targetFormat : 'pdf'
      setPreviewBusy(true)
      setPreviewError('')
      setPreviewStage(t('typeset.preview.typesetting'))
      void (async () => {
        try {
          const report: WorkExportProgressReporter = update => {
            if (previewSeqRef.current === seq) setPreviewStage(update.message)
          }
          const { book, assets } = await ensureAssets(snapshot, previewTarget, report, 'preview', controller.signal, viewedChapterId)
          const pageImages = chapterPreview ? new Map() : await resolvePageImages(snapshot, previewTarget, 'preview')
          let result: { key: string; bytes: Uint8Array } | { key: string; html: string }
          if (isReading) {
            const { buildHtmlBook } = await import('../novels/work-export/html-book')
            const blob = await buildHtmlBook({ book, settings: snapshot, assets, pageImages, preview: true, chapterPreview, signal: controller.signal })
            result = { key: previewKey, html: await blob.text() }
          } else {
            const bytes = await renderWorkExportPdfBytes({
              book, settings: snapshot, assets, pageImages, chapterPreview, signal: controller.signal, report,
            })
            result = { key: previewKey, bytes }
          }
          if (previewSeqRef.current !== seq) return
          setPreview(result)
          setPreviewError('')
        } catch (error) {
          if (previewSeqRef.current === seq) setPreviewError(errorText(error))
        } finally {
          if (previewSeqRef.current === seq) setPreviewBusy(false)
        }
      })()
    }, PREVIEW_DELAY_MS)
    return () => {
      window.clearTimeout(timer)
      // 让已经在编译的旧预览失效，别让它在新设置之后把旧版面画回来。
      previewSeqRef.current += 1
      controller.abort()
    }
  }, [settings, ready, active, hasSource, exporting, ensureAssets, resolvePageImages, t, wholePreview, viewedChapterId, previewKey, previewChapters.length])

  useEffect(() => () => {
    abortRef.current?.abort()
  }, [])

  const handleFormatChange = (next: TypesetFormat) => {
    setSettings(current => current.lastFormat === next ? current : { ...current, lastFormat: next })
  }

  const handleCoverFile = useCallback(async (pageId: string, file: File | undefined) => {
    if (!file) return
    if (!IMAGE_TYPES.test(file.type)) {
      setBanner({ kind: 'error', text: t('typeset.errors.coverTypeUnsupported') })
      return
    }
    if (file.size > COVER_MAX_BYTES) {
      setBanner({ kind: 'error', text: t('typeset.errors.coverTooLarge') })
      return
    }
    try {
      const dataUrl = await readImageFile(file)
      setSettings((current) => ({
        ...current,
        frontMatterPages: current.frontMatterPages.map(page => page.id === pageId
          ? { ...page, materialId: undefined, backgroundDataUrl: dataUrl, backgroundName: file.name }
          : page),
      }))
      setBanner(null)
    } catch (error) {
      setBanner({ kind: 'error', text: errorText(error) })
    }
  }, [t])

  const handleExport = async () => {
    if (!ready || abortRef.current || !hasSource) return
    const snapshot = settingsRef.current
    const target = snapshot.lastFormat
    const selection = summarizeSelection(
      tree,
      new Set(snapshot.content.chapterIds),
      snapshot.content.scopeType,
    )
    const chapterCount = selection.chapterCount
    const validation = validateWorkExportSettings(snapshot.common, chapterCount)
    const blocked = Object.values(validation.errors)[0]
    if (blocked) {
      setBanner({ kind: 'error', text: blocked })
      return
    }

    const controller = new AbortController()
    abortRef.current = controller
    setExporting(true)
    setCanCancel(false)
    setBanner(null)
    setWarnings([])
    setExportPercent(0)
    setExportMessage(t('export.waitingSave'))
    const report: WorkExportProgressReporter = (update) => {
      setExportPercent(update.percent)
      setExportMessage(update.message)
      setCanCancel(update.stage !== 'save')
    }
    const stage = createStageReporter(report)
    let collectedWarnings: string[] = []

    try {
      const filename = workExportFilename(snapshot, target)
      const saved = await saveExportFile(filename, async () => {
        throwIfAborted(controller.signal)
        setCanCancel(true)
        setExportMessage(t('typeset.export.preparing'))
        const { book, assets } = await ensureAssets(snapshot, target, report, 'full', controller.signal)
        collectedWarnings = assets.warnings
        const pageImages = await resolvePageImages(snapshot, target)
        throwIfAborted(controller.signal)
        return renderWorkExportBlob({
          book, settings: snapshot, assets, pageImages, format: target, signal: controller.signal, report,
        })
      }, (written, total) => stage.step('save', written, total))
      if (saved.cancelled) {
        setBanner({ kind: 'notice', text: t('export.saveCancelled') })
      } else {
        persist(snapshot)
        setWarnings(collectedWarnings)
        setBanner({
          kind: 'notice',
          text: saved.path
            ? t('typeset.export.savedTo', { path: saved.path })
            : t('typeset.export.done'),
        })
      }
    } catch (error) {
      if (isCancelError(error) || controller.signal.aborted) {
        setBanner({ kind: 'notice', text: t('export.cancelled') })
      } else {
        setBanner({ kind: 'error', text: errorText(error) })
      }
    } finally {
      abortRef.current = null
      setExporting(false)
      setCanCancel(true)
      setExportMessage('')
      setExportPercent(0)
    }
  }

  const handleCancel = () => {
    if (canCancel) abortRef.current?.abort()
  }

  if (!hasSource) {
    return (
      <div className="typesetShell">
        <div className="typesetEmptyPane">{loadError || t('typeset.errors.noNovel')}</div>
      </div>
    )
  }

  if (!ready) {
    return (
      <div className="typesetShell">
        <div className="typesetEmptyPane">
          {loadError ? (
            <>
              <p>{loadError}</p>
              <button type="button" className="lbBtn" onClick={() => setReloadToken((value) => value + 1)}>
                <RefreshCw size={14} /> {t('typeset.errors.retry')}
              </button>
            </>
          ) : (
            <>
              <Loader2 size={18} className="typesetSpinner" />
              <span>{t('typeset.loading')}</span>
            </>
          )}
        </div>
      </div>
    )
  }

  const heading = source?.title || settings.common.title
  const selection = summarizeSelection(
    tree,
    new Set(settings.content.chapterIds),
    settings.content.scopeType,
  )
  const selectionLabel = t('export.selectedChapters', {
        value: selection.chapterCount,
        words: selection.wordCount.toLocaleString(),
      })
  const formatName = t(`typeset.formats.${format}`)

  return (
    <div className="typesetShell">
      <header className="typesetHeader">
        <div className="typesetHeading">
          <div className="typesetHeadingLine">
            <button
              type="button"
              className="typesetBack"
              onClick={() => openAppPage('novels', {
                novelId: novelId || source?.novel_id,
                folderPath,
                title: heading,
              })}
            >
              <ArrowLeft size={15} />
              {t('typeset.back')}
            </button>
            <span className="typesetBadge">
              {t(filePath ? 'typeset.badge.article' : 'typeset.badge.book')}
            </span>
            <h1 title={heading}>{heading}</h1>
          </div>
          <span className="typesetMeta">{selectionLabel}</span>
        </div>
        <div className="typesetHeaderActions">
          {banner ? (
            <span className={`typesetBanner is-${banner.kind}`} role="status">{banner.text}</span>
          ) : null}
          <div className="typesetHeaderFormats" role="group" aria-label={t('typeset.templates.format')}>
            {(['pdf', 'docx', 'epub', 'html'] as const).map(value => (
              <button
                key={value}
                type="button"
                className={`typesetFormatChip${format === value ? ' is-active' : ''}`}
                aria-pressed={format === value}
                disabled={exporting}
                onClick={() => handleFormatChange(value)}
              >
                {t(`typeset.formats.${value}`)}
              </button>
            ))}
          </div>
          {exporting ? (
            <>
              <span className="typesetExportProgress">
                <span className="typesetMiniProgress">
                  <i style={{ width: `${exportPercent}%` }} />
                </span>
                <span>{exportMessage || t('export.exportingProgress')}</span>
              </span>
              <button type="button" className="lbBtn" onClick={handleCancel} disabled={!canCancel}>
                {t('typeset.export.cancel')}
              </button>
            </>
          ) : (
            <button
              type="button"
              className="lbBtn primary"
              disabled={!ready}
              onClick={() => void handleExport()}
            >
              <Download size={14} />
              {t('typeset.export.action', { format: formatName })}
            </button>
          )}
        </div>
      </header>

      {warnings.length > 0 ? (
        <div className="typesetWarnings">
          {warnings.slice(0, 3).map((warning, index) => (
            <div key={`${warning}-${index}`}>{warning}</div>
          ))}
        </div>
      ) : null}

      {designerPageKey ? <CustomPageDesigner key={designerPageKey} settings={settings} pageKey={designerPageKey} patch={patch}
        onBackgroundFile={handleCoverFile}
        onBack={() => { setDesignerPageKey(null); setWholePreview(true) }} /> : <div className="typesetMain">
        <TypesetSettings settings={settings} chapters={previewChapters} disabled={exporting} patch={patch} onDesign={setDesignerPageKey} />
        <div className="typesetPreviewStack">
          <div className="typesetChapterControls">
            <label className="typesetChapterPicker">
              <span>{t('typeset.preview.selectChapter')}</span>
              <select
                className="lbSelect"
                value={wholePreview ? '' : activePreviewChapter?.id ?? ''}
                disabled={exporting || previewChapters.length === 0}
                onChange={event => {
                  setPreviewChapterId(event.currentTarget.value)
                  setWholePreview(false)
                }}
              >
                {wholePreview || !activePreviewChapter ? (
                  <option value="" disabled>{t(wholePreview ? 'typeset.preview.fullBook' : 'typeset.preview.empty')}</option>
                ) : null}
                {previewChapters.map(chapter => <option key={chapter.id} value={chapter.id}>{chapter.title}</option>)}
              </select>
            </label>
            <button
              type="button"
              className="lbBtn"
              aria-pressed={wholePreview}
              disabled={exporting || previewChapters.length === 0}
              onClick={() => setWholePreview(value => !value)}
            >
              {t(wholePreview ? 'typeset.preview.backToChapter' : 'typeset.preview.fullBook')}
            </button>
          </div>
          {format === 'html' || format === 'epub' ? (
            <section className="typesetPreviewPane">
              <div className="typesetPreviewBar">
                <span className="typesetPreviewTitle">{t(wholePreview ? 'typeset.preview.fullBook' : 'typeset.templates.readingPreview')}</span>
                {previewBusy ? <span role="status">{previewStage}</span> : null}
              </div>
              {previewError ? (
                <div className="typesetEmptyPane" role="alert">{previewError}</div>
              ) : visiblePreview && 'html' in visiblePreview ? (
                <iframe className="typesetReadingFrame" title={t('typeset.templates.readingPreview')} sandbox="" srcDoc={visiblePreview.html} />
              ) : (
                <div className="typesetEmptyPane">{previewBusy ? previewStage : t('typeset.preview.noPage')}</div>
              )}
            </section>
          ) : (
            <TypesetPreview
              bytes={visiblePreview && 'bytes' in visiblePreview ? visiblePreview.bytes : null}
              busy={previewBusy}
              stage={previewStage}
              error={previewError}
              paper={previewPaper}
              approximate={format === 'docx'}
              wholeBook={wholePreview}
            />
          )}
        </div>
      </div>}
    </div>
  )
}
