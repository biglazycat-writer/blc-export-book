import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlignCenter, AlignLeft, AlignRight, ArrowDownToLine, ArrowUpToLine, Check, ChevronDown, ChevronUp,
  ClipboardPaste, Copy, Download, Grid3X3, Image as ImageIcon, Layers, Loader2, Plus, Ruler, Scissors,
  Square, Trash2, Type, Upload,
} from 'lucide-react'
import type { ResourceEntry } from 'blc-plugin-sdk'
import { getSDK, getSession, workspaceTarget } from '../../bridge/sdk'
import { listResources, readResource } from '../../bridge/export-api'
import { loadCardImage } from './card-images'
import { parseCardMarkdown } from './card-markdown'
import { docToMarkdown } from '../../lib/content-model'
import { saveExportFile } from '../../lib/save-export'
import {
  CARD_FONT_OPTIONS, CARD_RATIOS, CARD_THEMES, baseBodySize, cardGeometry, cardRatio, cardTheme, isTextOnlyTheme,
} from './card-themes'
import { ensureCardFonts } from './card-fonts'
import { createCardSettings, loadCardSettings, saveCardSettings } from './card-settings'
import type { CardFontId, CardFormat, CardSettings } from './card-types'
import { drawThemeThumbnail } from './card-thumbnail'
import {
  cloneElement, createDeck, createImageElement, createRectElement, createSlide, createTextElement,
  clampElement, duplicateElement, duplicateSlide, newId, orientSlide,
  type CardDeck, type CardElement, type CardSlide, type CardTextElement,
} from './slide-types'
import {
  elementRect, hitHandle, hitTest, renderSlide, resizeElement, slidesFromMarkdown, type Handle,
} from './slide-renderer'
import { NO_SNAP_GUIDES, SNAP_GRID_STEP, snapElementMove, type SnapGuides } from './slide-snap'
import { moveElementToNextSlide, moveElementToPrevSlide, type FlowBounds } from './slide-edit'
import {
  diagramImageKey, diagramSourceKey, formulaImageKey, renderDiagramImage, renderFormulaImage, splitInlineMath,
} from './card-media'
import './slide.css'

interface SlideViewState {
  mode?: string
  filePath?: string
  browsePath?: string
  documentId?: string
  editorId?: string
}

type Source =
  | { kind: 'file'; path: string }
  | { kind: 'doc'; documentId: string; editorId?: string }
  | { kind: 'paste' }

const FONT_OPTIONS = CARD_FONT_OPTIONS
const RULER_SIZE = 24
const RULER_GAP = 10

function sourceScope(source: Source): string {
  if (source.kind === 'file') return `card:file:${source.path}`
  if (source.kind === 'doc') return `card:doc:${source.documentId}`
  return 'card:adhoc'
}

function initialSource(state: SlideViewState | null): Source {
  if (state?.filePath) return { kind: 'file', path: state.filePath }
  if (state?.documentId) return { kind: 'doc', documentId: state.documentId, ...(state.editorId ? { editorId: state.editorId } : {}) }
  return { kind: 'paste' }
}

const SAMPLE = `# 把长文排成一张卡片

写作的人常有一种错觉：文章写完了，传播就开始了。

但读者面对的从来不是你的文章，而是一块屏幕、一段通勤时间、一次犹豫要不要点开的瞬间。

==所以，给长文一个可以带走的形态。==

## 三件事值得先做

- 把标题当成**封面**来写，而不是索引
- 每 300 字留一个可以独立成立的句子

> 卡片不是摘要，是邀请。`

/* ------------------------------------------------------------------ */
/* Controls                                                            */
/* ------------------------------------------------------------------ */

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="sdField">
      <span className="sdFieldLabel">{label}</span>
      {children}
      {hint ? <em className="sdHint">{hint}</em> : null}
    </label>
  )
}

function Slider(props: {
  value: number; min: number; max: number; step: number
  onChange: (value: number) => void; format: (value: number) => string
}) {
  return (
    <span className="sdSlider">
      <input type="range" min={props.min} max={props.max} step={props.step} value={props.value}
        onChange={event => props.onChange(Number(event.currentTarget.value))} />
      <span>{props.format(props.value)}</span>
    </span>
  )
}

function Segmented<T extends string>(props: {
  value: T; options: Array<{ id: T; label: React.ReactNode }>; onChange: (value: T) => void
}) {
  return (
    <span className="sdSegmented">
      {props.options.map(option => (
        <button key={option.id} type="button" className={option.id === props.value ? 'isActive' : ''}
          onClick={() => props.onChange(option.id)}>{option.label}</button>
      ))}
    </span>
  )
}

function NumberField({ value, min, max, step = 1, onChange }: {
  value: number; min: number; max: number; step?: number; onChange: (value: number) => void
}) {
  const [draft, setDraft] = useState(String(value))
  useEffect(() => setDraft(String(value)), [value])
  const commit = () => {
    const parsed = Number(draft)
    if (!draft.trim() || !Number.isFinite(parsed)) { setDraft(String(value)); return }
    const next = Math.min(max, Math.max(min, parsed))
    setDraft(String(next))
    if (next !== value) onChange(next)
  }
  return <input type="number" min={min} max={max} step={step} value={draft}
    onChange={event => {
      const raw = event.currentTarget.value
      setDraft(raw)
      const parsed = Number(raw)
      if (raw.trim() && Number.isFinite(parsed) && parsed >= min && parsed <= max) onChange(parsed)
    }}
    onBlur={commit}
    onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} />
}

function ThemeThumb({ themeId }: { themeId: string }) {
  const ref = useRef<HTMLCanvasElement | null>(null)
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const ratio = Math.max(1, window.devicePixelRatio || 1)
    canvas.width = Math.round(52 * ratio)
    canvas.height = Math.round(68 * ratio)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.scale(ratio, ratio)
    drawThemeThumbnail(ctx, cardTheme(themeId), 52, 68)
  }, [themeId])
  return <canvas ref={ref} className="sdThemeThumb" style={{ width: 52, height: 68 }} aria-hidden="true" />
}

/* ------------------------------------------------------------------ */
/* Media helpers                                                       */
/* ------------------------------------------------------------------ */

function collectMediaTasks(
  deck: CardDeck,
  theme: ReturnType<typeof cardTheme>,
): Map<string, () => Promise<HTMLImageElement | null>> {
  const tasks = new Map<string, () => Promise<HTMLImageElement | null>>()
  const add = (key: string, render: () => Promise<HTMLImageElement | null>) => {
    if (!tasks.has(key)) tasks.set(key, render)
  }
  for (const slide of deck.slides) {
    for (const element of slide.elements) {
      if (element.kind === 'formula') {
        const key = formulaImageKey(element.latex, element.display, theme.ink)
        add(key, () => renderFormulaImage(element.latex, element.display, theme.ink))
      } else if (element.kind === 'diagram') {
        const key = diagramImageKey(element.code, theme.dark)
        add(key, () => renderDiagramImage(element.code, theme.dark))
      } else if (element.kind === 'text' && !element.vertical) {
        const ink = element.colorAuto ? theme.ink : element.color
        for (const part of splitInlineMath(element.text)) {
          if (part.kind !== 'math' || !part.latex) continue
          const latex = part.latex
          const key = formulaImageKey(latex, false, ink)
          add(key, () => renderFormulaImage(latex, false, ink))
        }
      } else if (element.kind === 'list') {
        const ink = element.colorAuto ? theme.ink : element.color
        for (const item of element.items) {
          const text = item.runs.map(run => run.text).join('')
          for (const part of splitInlineMath(text)) {
            if (part.kind !== 'math' || !part.latex) continue
            const latex = part.latex
            const key = formulaImageKey(latex, false, ink)
            add(key, () => renderFormulaImage(latex, false, ink))
          }
        }
      }
    }
  }
  return tasks
}

/* ------------------------------------------------------------------ */
/* Studio                                                              */
/* ------------------------------------------------------------------ */

export function SlideStudio() {
  const session = getSession()
  const state = (session.state ?? null) as SlideViewState | null
  const [source, setSource] = useState<Source>(() => initialSource(state))
  const [markdown, setMarkdown] = useState('')
  const [deck, setDeck] = useState<CardDeck | null>(null)
  const [selectedId, setSelectedId] = useState('')
  const [editingId, setEditingId] = useState('')
  const [banner, setBanner] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [showRulers, setShowRulers] = useState(true)
  const [showGuides, setShowGuides] = useState(true)
  const [browsing, setBrowsing] = useState<string | null>(state?.browsePath ?? null)
  const [entries, setEntries] = useState<ResourceEntry[]>([])
  const [exporting, setExporting] = useState(false)
  const [snapGuides, setSnapGuides] = useState<SnapGuides>(NO_SNAP_GUIDES)
  const [clipboard, setClipboard] = useState<{ element: CardElement; fromSlideId: string } | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; elementId: string | null } | null>(null)

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const imageCache = useRef<Map<string, HTMLImageElement>>(new Map())
  const failedImages = useRef<Set<string>>(new Set())
  const failedMedia = useRef<Set<string>>(new Set())
  const [mediaTick, setMediaTick] = useState(0)

  const slide: CardSlide | null = deck?.slides[deck.activeSlide] ?? null
  const look = deck?.settings ?? createCardSettings()
  const ratio = cardRatio(look.ratio)
  const pageWidth = ratio.width
  const pageHeight = ratio.height ?? 1440
  const slideImages = useMemo(
    () => new Map([...imageCache.current].map(([src, image]) => [src, image as CanvasImageSource])),
    // mediaTick advances after every image/media cache update; deck changes cover resizes.
    [mediaTick, deck],
  )

  /** Content box of the active theme, used when reflowing blocks between slides. */
  const contentBounds = useMemo<FlowBounds>(() => {
    const theme = cardTheme(look.themeId)
    const bodySize = baseBodySize(pageWidth) * look.fontScale
    const footerHeight = look.showFooter && !isTextOnlyTheme(theme) ? bodySize * 2.1 : 0
    const geometry = cardGeometry(theme, look, pageWidth, pageHeight, footerHeight)
    return {
      top: (geometry.content.y / pageHeight) * 100,
      bottom: ((geometry.content.y + geometry.content.height) / pageHeight) * 100,
    }
  }, [look, pageWidth, pageHeight])

  /* Load source text. */
  useEffect(() => {
    let alive = true
    if (source.kind === 'paste') { setMarkdown(SAMPLE); return () => { alive = false } }
    setBusy(true)
    void (async () => {
      try {
        const content = source.kind === 'file' ? await readResource(source.path) : ''
        if (source.kind === 'doc') {
          const snapshot = await getSDK().documents.snapshot({
            ...workspaceTarget(), documentId: source.documentId, editorId: source.editorId ?? '',
          })
          const text = snapshot.format === 'markdown'
            ? snapshot.content
            : docToMarkdown(JSON.parse(snapshot.content) as Record<string, unknown>)
          if (alive) setMarkdown(text)
        } else if (alive) setMarkdown(content)
      } catch (error) {
        if (alive) setBanner({ kind: 'error', text: `读取文章失败：${error instanceof Error ? error.message : String(error)}` })
      } finally {
        if (alive) setBusy(false)
      }
    })()
    return () => { alive = false }
  }, [source])

  /* Browse workspace. */
  useEffect(() => {
    if (browsing === null) return
    let alive = true
    void listResources(browsing).then(list => { if (alive) setEntries(list) }).catch(() => {})
    return () => { alive = false }
  }, [browsing])

  /* Initial deck from settings, refreshed when the source changes. */
  useEffect(() => {
    let alive = true
    void loadCardSettings(sourceScope(source)).then(settings => {
      if (!alive) return
      setDeck(createDeck('分享卡片', settings))
      setSelectedId('')
    })
    return () => { alive = false }
  }, [source])

  /**
   * Loads images and renders Mermaid diagrams referenced by the Markdown
   * before laying out slides, so image/diagram boxes use their real aspect
   * ratio and never grow over the blocks that follow them.
   */
  const preloadMarkdownMedia = useCallback(async (text: string, theme: ReturnType<typeof cardTheme>) => {
    const sizes = new Map<string, { width: number; height: number }>()
    const { blocks } = parseCardMarkdown(text)
    const documentPath = source.kind === 'file'
      ? source.path
      : source.kind === 'doc' && /\.(?:md|markdown)$/i.test(source.documentId)
        ? source.documentId
        : ''
    let workspaceId = ''
    try { workspaceId = workspaceTarget().workspaceId } catch { /* ignore */ }
    const remember = (key: string, image: HTMLImageElement) => {
      const width = image.naturalWidth || image.width
      const height = image.naturalHeight || image.height
      if (width > 0 && height > 0) sizes.set(key, { width, height })
    }
    const jobs: Array<Promise<void>> = []
    for (const block of blocks) {
      if (block.kind === 'image') {
        const src = block.src
        const cached = imageCache.current.get(src)
        if (cached) { remember(src, cached); continue }
        if (failedImages.current.has(src)) continue
        jobs.push((async () => {
          try {
            const image = await loadCardImage(src, documentPath, workspaceId)
            imageCache.current.set(src, image)
            remember(src, image)
          } catch {
            failedImages.current.add(src)
          }
        })())
      } else if (block.kind === 'code' && block.lang.toLowerCase() === 'mermaid') {
        const sourceText = block.lines.join('\n')
        const key = diagramSourceKey(sourceText)
        const cacheKey = diagramImageKey(sourceText, theme.dark)
        const cached = imageCache.current.get(cacheKey)
        if (cached) { remember(key, cached); continue }
        if (failedMedia.current.has(cacheKey)) continue
        jobs.push((async () => {
          const image = await renderDiagramImage(sourceText, theme.dark)
          if (image) {
            imageCache.current.set(cacheKey, image)
            remember(key, image)
          } else {
            failedMedia.current.add(cacheKey)
          }
        })())
      }
    }
    await Promise.all(jobs)
    return sizes
  }, [source])

  /* Import markdown into a fresh, automatically paginated deck. */
  const importIntoDeck = useCallback(async (text: string, base: CardSettings) => {
    await ensureCardFonts()
    const mediaSizes = await preloadMarkdownMedia(text, cardTheme(base.themeId))
    const slides = slidesFromMarkdown(text, base, { mediaSizes })
    setDeck(current => ({
      id: current?.id ?? newId('deck'),
      title: slides[0]?.name || '分享卡片',
      settings: current?.settings ?? { ...base },
      slides,
      activeSlide: 0,
    }))
    setSelectedId('')
    setEditingId('')
    setMediaTick(tick => tick + 1)
    return slides
  }, [preloadMarkdownMedia])

  /* When launched from a file/document, import the article right away. */
  const autoImported = useRef<Source | null>(null)
  useEffect(() => {
    if (!markdown.trim() || !deck || busy || source.kind === 'paste') return
    if (autoImported.current === source) return
    autoImported.current = source
    void importIntoDeck(markdown, deck.settings)
  }, [markdown, deck, busy, source, importIntoDeck])

  const handleImport = useCallback(() => {
    if (!deck || !markdown.trim()) return
    const base = deck.settings
    void importIntoDeck(markdown, base).then(slides => {
      setBanner({ kind: 'ok', text: `已导入为 ${slides.length} 页，可自由调整` })
    })
  }, [deck, markdown, importIntoDeck])

  /* Decode images referenced by image elements. */
  const loadDeckImages = useCallback(async (current: CardDeck) => {
    const sources = new Set<string>()
    for (const item of current.slides) {
      for (const element of item.elements) {
        if (element.kind === 'image' && element.src && !imageCache.current.has(element.src) && !failedImages.current.has(element.src)) {
          sources.add(element.src)
        }
      }
    }
    if (!sources.size) return
    const documentPath = source.kind === 'file'
      ? source.path
      : source.kind === 'doc' && /\.(?:md|markdown)$/i.test(source.documentId)
        ? source.documentId
        : ''
    let workspaceId = ''
    try { workspaceId = workspaceTarget().workspaceId } catch { /* ignore */ }
    await Promise.all([...sources].map(async src => {
      try {
        const image = await loadCardImage(src, documentPath, workspaceId)
        imageCache.current.set(src, image)
      } catch {
        failedImages.current.add(src)
      }
    }))
  }, [source])

  useEffect(() => {
    if (!deck) return
    const needsImage = deck.slides.some(item => item.elements.some(element =>
      element.kind === 'image' && Boolean(element.src) && !imageCache.current.has(element.src) && !failedImages.current.has(element.src)))
    if (!needsImage) return
    let alive = true
    void loadDeckImages(deck).then(() => {
      if (!alive) return
      setDeck(current => current ? { ...current } : current)
      setMediaTick(tick => tick + 1)
    })
    return () => { alive = false }
  }, [deck, loadDeckImages])

  /* Render formulas and Mermaid diagrams to cached bitmaps. */
  useEffect(() => {
    if (!deck) return
    const theme = cardTheme(deck.settings.themeId)
    const tasks = collectMediaTasks(deck, theme)
    const pending = [...tasks].filter(([key]) => !imageCache.current.has(key) && !failedMedia.current.has(key))
    if (!pending.length) return
    let alive = true
    void Promise.all(pending.map(async ([key, render]) => {
      try {
        const image = await render()
        if (image) imageCache.current.set(key, image)
        else failedMedia.current.add(key)
      } catch {
        failedMedia.current.add(key)
      }
    })).then(() => {
      if (!alive) return
      setDeck(current => current ? { ...current } : current)
      setMediaTick(tick => tick + 1)
    })
    return () => { alive = false }
  }, [deck])

  /* Paint the active slide. */
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !slide) return
    canvas.width = pageWidth
    canvas.height = pageHeight
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const images = slideImages
    renderSlide(ctx, slide, look, { selectedId, images, index: deck?.activeSlide ?? 0, total: deck?.slides.length ?? 1 })
  }, [slide, look, selectedId, pageWidth, pageHeight, deck, slideImages])

  /* Repaint once the active theme's faces have finished downloading. */
  useEffect(() => {
    let alive = true
    void ensureCardFonts().then(() => {
      if (alive) setMediaTick(tick => tick + 1)
    })
    return () => { alive = false }
  }, [look.themeId])

  const patchSlide = useCallback((update: (current: CardSlide) => CardSlide) => {
    setDeck(current => {
      if (!current) return current
      const slides = [...current.slides]
      slides[current.activeSlide] = update(slides[current.activeSlide]!)
      return { ...current, slides }
    })
  }, [])

  const patchElement = useCallback((id: string, update: (element: CardElement) => CardElement) => {
    patchSlide(current => ({
      ...current,
      elements: current.elements.map(element => (element.id === id ? clampElement(update(element)) : element)),
    }))
  }, [patchSlide])

  const addElement = useCallback((kind: CardElement['kind']) => {
    const element = kind === 'text' ? createTextElement(look.themeId === 'tategaki' ? { vertical: true, width: 18, height: 60 } : {})
      : kind === 'image' ? createImageElement('')
      : createRectElement()
    patchSlide(current => ({ ...current, elements: [...current.elements, element] }))
    setSelectedId(element.id)
  }, [patchSlide, look.themeId])

  const removeElement = useCallback((id: string) => {
    patchSlide(current => ({ ...current, elements: current.elements.filter(element => element.id !== id) }))
    setSelectedId(current => (current === id ? '' : current))
    setEditingId(current => (current === id ? '' : current))
  }, [patchSlide])

  const removeSelected = useCallback(() => {
    if (!selectedId) return
    removeElement(selectedId)
  }, [selectedId, removeElement])

  const duplicateSelected = useCallback(() => {
    if (!slide) return
    const sourceElement = slide.elements.find(element => element.id === selectedId)
    if (!sourceElement) return
    const copy = duplicateElement(sourceElement)
    patchSlide(current => ({ ...current, elements: [...current.elements, copy] }))
    setSelectedId(copy.id)
  }, [slide, selectedId, patchSlide])

  const copyElement = useCallback((id: string) => {
    if (!deck) return
    const current = deck.slides[deck.activeSlide]
    const element = current?.elements.find(item => item.id === id)
    if (!current || !element) return
    setClipboard({ element: cloneElement(element), fromSlideId: current.id })
  }, [deck])

  const cutElement = useCallback((id: string) => {
    copyElement(id)
    removeElement(id)
  }, [copyElement, removeElement])

  const pasteElement = useCallback(() => {
    if (!clipboard || !deck) return
    const target = deck.slides[deck.activeSlide]
    if (!target) return
    const copy = cloneElement(clipboard.element)
    const offset = clipboard.fromSlideId === target.id ? 3 : 0
    const placed = clampElement({ ...copy, x: copy.x + offset, y: copy.y + offset })
    setDeck(current => {
      if (!current) return current
      const slides = [...current.slides]
      const currentTarget = slides[current.activeSlide]!
      slides[current.activeSlide] = { ...currentTarget, elements: [...currentTarget.elements, placed] }
      return { ...current, slides }
    })
    setSelectedId(placed.id)
    setEditingId('')
  }, [clipboard, deck])

  const moveElementNext = useCallback((id: string) => {
    if (!deck) return
    setDeck(current => (current ? moveElementToNextSlide(current, id, contentBounds) : current))
    setSelectedId('')
    setEditingId('')
    setBanner({ kind: 'ok', text: '已移到下一页，前后内容已自动重排' })
  }, [deck, contentBounds])

  const moveElementPrev = useCallback((id: string) => {
    if (!deck || deck.activeSlide <= 0) return
    setDeck(current => (current ? moveElementToPrevSlide(current, id, contentBounds) : current))
    setSelectedId('')
    setEditingId('')
    setBanner({ kind: 'ok', text: '已移到上一页，前后内容已自动重排' })
  }, [deck, contentBounds])

  const interaction = useRef<{
    mode: 'move' | 'resize'
    handle?: Handle
    id: string
    startX: number
    startY: number
    element: CardElement
  } | null>(null)

  const canvasPoint = useCallback((event: React.PointerEvent | React.MouseEvent) => {
    const rect = canvasRef.current!.getBoundingClientRect()
    return {
      x: ((event.clientX - rect.left) / rect.width) * pageWidth,
      y: ((event.clientY - rect.top) / rect.height) * pageHeight,
    }
  }, [pageWidth, pageHeight])

  const onPointerDown = useCallback((event: React.PointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0 || !slide || editingId) return
    const point = canvasPoint(event)
    const handle = selectedId ? hitHandle(slide, { width: pageWidth, height: pageHeight }, point, selectedId) : null
    if (handle) {
      const element = slide.elements.find(item => item.id === selectedId)!
      interaction.current = { mode: 'resize', handle, id: element.id, startX: point.x, startY: point.y, element: { ...element } }
      try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* synthetic or already-released pointer */ }
      return
    }
    const hit = hitTest(slide, { width: pageWidth, height: pageHeight }, point)
    setSelectedId(hit?.id ?? '')
    if (hit) {
      interaction.current = { mode: 'move', id: hit.id, startX: point.x, startY: point.y, element: { ...hit } }
      try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* synthetic or already-released pointer */ }
    }
  }, [slide, selectedId, editingId, canvasPoint, pageWidth, pageHeight])

  const onPointerMove = useCallback((event: React.PointerEvent<HTMLCanvasElement>) => {
    const active = interaction.current
    if (!active) return
    const point = canvasPoint(event)
    const dx = point.x - active.startX
    const dy = point.y - active.startY
    if (active.mode === 'resize' && active.handle) {
      const resized = resizeElement(active.element, active.handle, dx, dy, { width: pageWidth, height: pageHeight })
      patchElement(active.id, () => resized)
    } else if (slide) {
      const dxPercent = (dx / pageWidth) * 100
      const dyPercent = (dy / pageHeight) * 100
      const snapped = snapElementMove({
        x: active.element.x + dxPercent,
        y: active.element.y + dyPercent,
        width: active.element.width,
        height: active.element.height,
      }, slide, active.id)
      patchElement(active.id, element => ({ ...element, x: snapped.x, y: snapped.y }))
      setSnapGuides(previous => (previous.v === snapped.guides.v && previous.h === snapped.guides.h ? previous : snapped.guides))
    }
  }, [canvasPoint, patchElement, pageWidth, pageHeight, slide])

  const onPointerUp = useCallback((event: React.PointerEvent<HTMLCanvasElement>) => {
    interaction.current = null
    setSnapGuides(NO_SNAP_GUIDES)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }, [])

  const onDoubleClick = useCallback((event: React.MouseEvent<HTMLCanvasElement>) => {
    if (!slide) return
    const hit = hitTest(slide, { width: pageWidth, height: pageHeight }, canvasPoint(event))
    if (hit?.kind === 'text') { setSelectedId(hit.id); setEditingId(hit.id) }
  }, [slide, canvasPoint, pageWidth, pageHeight])

  const onContextMenu = useCallback((event: React.MouseEvent<HTMLCanvasElement>) => {
    event.preventDefault()
    if (!slide || editingId) return
    const hit = hitTest(slide, { width: pageWidth, height: pageHeight }, canvasPoint(event))
    setSelectedId(hit?.id ?? '')
    if (!hit && !clipboard) { setMenu(null); return }
    const menuWidth = 196
    const menuHeight = hit ? 276 : 48
    setMenu({
      x: Math.max(8, Math.min(event.clientX, window.innerWidth - menuWidth - 8)),
      y: Math.max(8, Math.min(event.clientY, window.innerHeight - menuHeight - 8)),
      elementId: hit?.id ?? null,
    })
  }, [slide, editingId, pageWidth, pageHeight, canvasPoint, clipboard])

  /* Dismiss the context menu on outside interaction or Escape. */
  useEffect(() => {
    if (!menu) return
    const close = (event: Event) => {
      if (event.type === 'pointerdown') {
        const target = event.target
        if (target instanceof Node && menuRef.current?.contains(target)) return
      }
      setMenu(null)
    }
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenu(null) }
    window.addEventListener('pointerdown', close, true)
    window.addEventListener('keydown', onKey)
    window.addEventListener('resize', close)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('pointerdown', close, true)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', close)
      window.removeEventListener('blur', close)
    }
  }, [menu])

  const selected = slide?.elements.find(element => element.id === selectedId) ?? null

  const onKeyDown = useCallback((event: React.KeyboardEvent) => {
    if (editingId) return
    const target = event.target as HTMLElement | null
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return
    const meta = event.metaKey || event.ctrlKey
    const key = event.key.toLowerCase()
    if (meta && key === 'c') {
      if (selectedId) { event.preventDefault(); copyElement(selectedId) }
      return
    }
    if (meta && key === 'x') {
      if (selectedId) { event.preventDefault(); cutElement(selectedId) }
      return
    }
    if (meta && key === 'v') {
      if (clipboard) { event.preventDefault(); pasteElement() }
      return
    }
    if ((event.key === 'Delete' || event.key === 'Backspace') && selectedId) {
      event.preventDefault(); removeSelected(); return
    }
    if (meta && key === 'd') {
      event.preventDefault(); duplicateSelected(); return
    }
    if (!selectedId || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return
    event.preventDefault()
    const step = event.shiftKey ? 1 : 0.2
    const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0
    const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0
    patchElement(selectedId, element => ({ ...element, x: element.x + dx, y: element.y + dy }))
  }, [editingId, selectedId, removeSelected, duplicateSelected, patchElement, copyElement, cutElement, clipboard, pasteElement])

  const addSlide = useCallback(() => {
    if (!deck) return
    const created = createSlide({ name: `第 ${deck.slides.length + 1} 页` })
    setDeck(current => current ? {
      ...current, slides: [...current.slides.slice(0, current.activeSlide + 1), created, ...current.slides.slice(current.activeSlide + 1)],
      activeSlide: current.activeSlide + 1,
    } : current)
    setSelectedId('')
  }, [deck])

  const deleteSlide = useCallback((index: number) => {
    if (!deck || deck.slides.length <= 1) return
    setDeck(current => {
      if (!current) return current
      const slides = current.slides.filter((_, i) => i !== index)
      return { ...current, slides, activeSlide: Math.min(current.activeSlide, slides.length - 1) }
    })
    setSelectedId('')
  }, [deck])

  const handleExport = useCallback(async () => {
    if (!deck || exporting) return
    setExporting(true)
    setBanner(null)
    try {
      const theme = cardTheme(deck.settings.themeId)
      await ensureCardFonts()
      await loadDeckImages(deck)
      const tasks = collectMediaTasks(deck, theme)
      await Promise.all([...tasks]
        .filter(([key]) => !imageCache.current.has(key) && !failedMedia.current.has(key))
        .map(async ([key, render]) => {
          try {
            const image = await render()
            if (image) imageCache.current.set(key, image)
            else failedMedia.current.add(key)
          } catch {
            failedMedia.current.add(key)
          }
        }))
      const images = new Map([...imageCache.current].map(([src, image]) => [src, image as CanvasImageSource]))
      const canvases = deck.slides.map((item, slideIndex) => {
        const r = cardRatio(deck.settings.ratio)
        const canvas = document.createElement('canvas')
        canvas.width = r.width * deck.settings.exportScale
        canvas.height = (r.height ?? 1440) * deck.settings.exportScale
        const ctx = canvas.getContext('2d')!
        ctx.scale(deck.settings.exportScale, deck.settings.exportScale)
        renderSlide(ctx, item, deck.settings, { images, index: slideIndex, total: deck.slides.length })
        return { canvas, item }
      })
      const single = canvases.length === 1
      const blob = await (async () => {
        const format: CardFormat = deck.settings.format
        const mime = format === 'png' ? 'image/png' : format === 'webp' ? 'image/webp' : 'image/jpeg'
        const ext = format === 'jpeg' ? 'jpg' : format
        if (single) {
          return new Promise<Blob>((resolve, reject) =>
            canvases[0]!.canvas.toBlob(b => (b ? resolve(b) : reject(new Error('编码失败'))), mime, format === 'png' ? undefined : deck.settings.quality))
        }
        const JSZip = (await import('jszip')).default
        const zip = new JSZip()
        for (const [index, entry] of canvases.entries()) {
          const imageBlob = await new Promise<Blob>((resolve, reject) =>
            entry.canvas.toBlob(b => (b ? resolve(b) : reject(new Error('编码失败'))), mime, deck.settings.quality))
          zip.file(`${deck.title}-${String(index + 1).padStart(2, '0')}.${ext}`, imageBlob)
        }
        return zip.generateAsync({ type: 'blob', compression: 'STORE' })
      })()
      const filename = single ? `${deck.title}.${deck.settings.format === 'jpeg' ? 'jpg' : deck.settings.format}` : `${deck.title}.zip`
      const result = await saveExportFile(filename, async () => blob, () => {}, 'card')
      if (!result.cancelled) setBanner({ kind: 'ok', text: result.path ? `已导出到 ${result.path}` : '导出完成' })
    } catch (error) {
      setBanner({ kind: 'error', text: `导出失败：${error instanceof Error ? error.message : String(error)}` })
    } finally {
      setExporting(false)
    }
  }, [deck, exporting, loadDeckImages])

  const selectSlide = useCallback((index: number) => {
    if (!deck) return
    setDeck(current => (current ? { ...current, activeSlide: index } : current))
    setSelectedId('')
    setEditingId('')
    setMenu(null)
  }, [deck])

  const patchDeckSettings = useCallback((update: (settings: CardSettings) => CardSettings) => {
    setDeck(current => {
      if (!current) return current
      const settings = update(current.settings)
      const vertical = settings.themeId === 'tategaki'
      const changedDirection = vertical !== (current.settings.themeId === 'tategaki')
      return { ...current, settings, slides: changedDirection ? current.slides.map(slide => orientSlide(slide, vertical)) : current.slides }
    })
  }, [])

  const displayWidth = Math.round(pageWidth * 0.68 * zoom)
  const displayHeight = Math.round(displayWidth * pageHeight / pageWidth)
  const rulerOffset = showRulers ? RULER_SIZE + RULER_GAP : 0
  const rulerTicks = Array.from({ length: Math.floor(100 / SNAP_GRID_STEP) + 1 }, (_, index) => index * SNAP_GRID_STEP)
  const gridStyle: React.CSSProperties = {
    backgroundImage: [
      'linear-gradient(to right, var(--sd-grid-minor) 1px, transparent 1px)',
      'linear-gradient(to bottom, var(--sd-grid-minor) 1px, transparent 1px)',
      'linear-gradient(to right, var(--sd-grid-major) 1px, transparent 1px)',
      'linear-gradient(to bottom, var(--sd-grid-major) 1px, transparent 1px)',
    ].join(', '),
    backgroundSize: [
      `${(displayWidth * SNAP_GRID_STEP) / 100}px 100%`,
      `100% ${(displayHeight * SNAP_GRID_STEP) / 100}px`,
      `${displayWidth / 10}px 100%`,
      `100% ${displayHeight / 10}px`,
    ].join(', '),
  }

  return (
    <div className="sdStudio" tabIndex={0} onKeyDown={onKeyDown}>
      <header className="sdHeader">
        <div className="sdTitle"><strong>{deck?.title || '分享卡片'}</strong><span>{deck?.slides.length ?? 0} 页 · 自由画布</span></div>
        <div className="sdTools">
          <button type="button" onClick={() => addElement('text')} title="添加文字"><Type size={15} />文字</button>
          <button type="button" onClick={() => addElement('rect')} title="添加形状"><Square size={15} />形状</button>
          <button type="button" onClick={handleImport} disabled={!deck}>导入 Markdown</button>
          <span className="sdZoom">
            <button type="button" onClick={() => setZoom(value => Math.max(0.5, value - 0.1))}>−</button>
            <span>{Math.round(zoom * 100)}%</span>
            <button type="button" onClick={() => setZoom(value => Math.min(1.6, value + 0.1))}>+</button>
          </span>
          <button type="button" className={showRulers ? 'isOn' : ''} aria-pressed={showRulers}
            onClick={() => setShowRulers(value => !value)} title="显示/隐藏刻度尺">
            <Ruler size={15} />标尺
          </button>
          <button type="button" className={showGuides ? 'isOn' : ''} aria-pressed={showGuides}
            onClick={() => setShowGuides(value => !value)} title="显示/隐藏参考网格">
            <Grid3X3 size={15} />参考线
          </button>
          <button type="button" className="sdExport" onClick={() => void handleExport()} disabled={exporting || !deck}>
            {exporting ? <Loader2 size={15} className="sdSpin" /> : <Download size={15} />}导出
          </button>
        </div>
      </header>

      {banner ? <div className={`sdBanner sdBanner-${banner.kind}`}>{banner.text}</div> : null}

      <div className="sdBody">
        <aside className="sdPages">
          <div className="sdPaneHead"><span>页面</span><button type="button" onClick={addSlide} title="新增页面"><Plus size={14} /></button></div>
          {deck?.slides.map((item, index) => (
            <div className={`sdPageItem${index === deck.activeSlide ? ' isActive' : ''}`} key={item.id}>
              <button type="button" className="sdPageThumb" onClick={() => selectSlide(index)}>
                <SlideThumb
                  slide={item}
                  look={deck!.settings}
                  index={index}
                  total={deck!.slides.length}
                  images={slideImages}
                  tick={mediaTick}
                />
                <span>{index + 1}</span>
              </button>
              <div className="sdPageActions">
                <button type="button" title="上移" disabled={index === 0} onClick={() => setDeck(current => {
                  if (!current) return current
                  const slides = [...current.slides]; [slides[index - 1], slides[index]] = [slides[index]!, slides[index - 1]!]
                  return { ...current, slides, activeSlide: index - 1 }
                })}><ChevronUp size={12} /></button>
                <button type="button" title="下移" disabled={index === deck.slides.length - 1} onClick={() => setDeck(current => {
                  if (!current) return current
                  const slides = [...current.slides]; [slides[index + 1], slides[index]] = [slides[index]!, slides[index + 1]!]
                  return { ...current, slides, activeSlide: index + 1 }
                })}><ChevronDown size={12} /></button>
                <button type="button" title="复制" onClick={() => setDeck(current => {
                  if (!current) return current
                  const slides = [...current.slides]; slides.splice(index + 1, 0, duplicateSlide(item))
                  return { ...current, slides }
                })}><Copy size={12} /></button>
                <button type="button" title="删除" disabled={deck.slides.length <= 1} onClick={() => deleteSlide(index)}><Trash2 size={12} /></button>
              </div>
            </div>
          ))}
        </aside>

        <section className="sdStage">
          <div className="sdStageInner">
          <div className="sdCanvasFrame" style={{ width: displayWidth + rulerOffset, height: displayHeight + rulerOffset }}>
            {showRulers ? (
              <>
                <div className="sdRuler sdRulerTop" style={{ left: rulerOffset, top: 0, width: displayWidth, height: RULER_SIZE }}>
                  {rulerTicks.map(pct => (
                    <span
                      key={pct}
                      className={`sdTick sdTickTop${pct % 10 === 0 ? ' isMajor' : ''}${pct === 0 ? ' isStart' : pct === 100 ? ' isEnd' : ''}`}
                      style={{ left: `${pct}%` }}
                    >
                      {pct % 10 === 0 ? <em>{pct}</em> : null}
                    </span>
                  ))}
                </div>
                <div className="sdRuler sdRulerLeft" style={{ left: 0, top: rulerOffset, width: RULER_SIZE, height: displayHeight }}>
                  {rulerTicks.map(pct => (
                    <span
                      key={pct}
                      className={`sdTick sdTickLeft${pct % 10 === 0 ? ' isMajor' : ''}${pct === 0 ? ' isStart' : pct === 100 ? ' isEnd' : ''}`}
                      style={{ top: `${pct}%` }}
                    >
                      {pct % 10 === 0 ? <em>{pct}</em> : null}
                    </span>
                  ))}
                </div>
              </>
            ) : null}
            <div className="sdCanvasWrap" style={{ left: rulerOffset, top: rulerOffset, width: displayWidth, height: displayHeight }}>
              <canvas
                ref={canvasRef}
                className="sdCanvas"
                style={{ width: displayWidth, height: displayHeight }}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
                onDoubleClick={onDoubleClick}
                onContextMenu={onContextMenu}
                aria-label="卡片画布"
              />
              {showGuides ? <div className="sdGuides" aria-hidden="true" style={gridStyle} /> : null}
              {snapGuides.v !== null ? <span className="sdSnapLine sdSnapV" style={{ left: `${snapGuides.v}%` }} aria-hidden="true" /> : null}
              {snapGuides.h !== null ? <span className="sdSnapLine sdSnapH" style={{ top: `${snapGuides.h}%` }} aria-hidden="true" /> : null}
              {editingId && selected?.kind === 'text' ? (
                <textarea
                  className="sdInlineEditor"
                  autoFocus
                  value={selected.text}
                  style={(() => {
                    const r = elementRect(selected, { width: pageWidth, height: pageHeight })
                    return {
                      left: (r.x / pageWidth) * displayWidth,
                      top: (r.y / pageHeight) * displayHeight,
                      width: (r.width / pageWidth) * displayWidth,
                      height: (r.height / pageHeight) * displayHeight,
                      fontSize: selected.fontSize * (displayWidth / pageWidth),
                      color: selected.color,
                      textAlign: selected.align,
                      lineHeight: selected.lineHeight,
                    }
                  })()}
                  onChange={event => { const text = event.currentTarget.value; patchElement(editingId, el => ({ ...el, text })) }}
                  onBlur={() => setEditingId('')}
                  onKeyDown={event => { if (event.key === 'Escape') setEditingId('') }}
                />
              ) : null}
            </div>
          </div>
          <p className="sdHint">拖动元素自动吸附网格与相邻元素 · 右键可移到下一页或复制粘贴 · 拖手柄缩放 · 双击文字编辑 · 方向键微调 · Delete 删除</p>
          </div>
        </section>

        <aside className="sdPanel">
          {selected ? (
            <>
              <div className="sdPaneHead"><span>元素 · {selected.kind === 'text' ? '文字'
                : selected.kind === 'image' ? '图片'
                  : selected.kind === 'code' ? '代码'
                    : selected.kind === 'formula' ? '公式'
                      : selected.kind === 'diagram' ? '图表'
                        : selected.kind === 'table' ? '表格'
                          : selected.kind === 'list' ? '列表' : '形状'}</span>
                <button type="button" onClick={removeSelected} title="删除元素"><Trash2 size={14} /></button></div>
              <Field label="位置 X"><NumberField value={Math.round(selected.x * 10) / 10} min={0} max={100 - selected.width} step={0.1}
                onChange={x => patchElement(selected.id, element => ({ ...element, x }))} /></Field>
              <Field label="位置 Y"><NumberField value={Math.round(selected.y * 10) / 10} min={0} max={100 - selected.height} step={0.1}
                onChange={y => patchElement(selected.id, element => ({ ...element, y }))} /></Field>
              <Field label="宽度"><Slider value={selected.width} min={4} max={100} step={0.5} format={v => `${Math.round(v)}%`}
                onChange={width => patchElement(selected.id, element => {
                  if (element.kind !== 'image' && element.kind !== 'diagram') return { ...element, width }
                  const ratio = (element.width * pageWidth) / Math.max(1, element.height * pageHeight)
                  return { ...element, width, height: (((width / 100) * pageWidth) / ratio) / pageHeight * 100 }
                })} /></Field>
              <Field label="高度"><Slider value={selected.height} min={1} max={100} step={0.5} format={v => `${Math.round(v)}%`}
                onChange={height => patchElement(selected.id, element => {
                  if (element.kind !== 'image' && element.kind !== 'diagram') return { ...element, height }
                  const ratio = (element.width * pageWidth) / Math.max(1, element.height * pageHeight)
                  return { ...element, height, width: (((height / 100) * pageHeight) * ratio) / pageWidth * 100 }
                })} /></Field>
              <Field label="透明度"><Slider value={selected.opacity} min={0.1} max={1} step={0.05} format={v => `${Math.round(v * 100)}%`}
                onChange={opacity => patchElement(selected.id, element => ({ ...element, opacity }))} /></Field>
              <button type="button" className="sdDuplicate" onClick={duplicateSelected}><Copy size={13} />复制元素</button>

              {selected.kind === 'text' ? (
                <>
                  <Field label="文字"><textarea className="sdTextarea" rows={4} value={selected.text}
                    onChange={event => { const text = event.currentTarget.value; patchElement(selected.id, el => ({ ...el, text })) }} /></Field>
                  <Field label="字体">
                    <select className="lbSelect" value={selected.fontId}
                      onChange={event => { const fontId = event.currentTarget.value as CardFontId; patchElement(selected.id, el => ({ ...el, fontId })) }}>
                      {FONT_OPTIONS.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
                    </select>
                  </Field>
                  <Field label="字号"><Slider value={selected.fontSize} min={12} max={160} step={1} format={v => `${v}px`}
                    onChange={fontSize => patchElement(selected.id, el => ({ ...el, fontSize }))} /></Field>
                  <Field label="行高"><Slider value={selected.lineHeight} min={1} max={2.6} step={0.02} format={v => v.toFixed(2)}
                    onChange={lineHeight => patchElement(selected.id, el => ({ ...el, lineHeight }))} /></Field>
                  <Field label="字距"><Slider value={selected.letterSpacing} min={-0.02} max={0.2} step={0.005} format={v => `${(v * 1000).toFixed(0)}‰`}
                    onChange={letterSpacing => patchElement(selected.id, el => ({ ...el, letterSpacing }))} /></Field>
                  <Field label="颜色" hint="跟随主题后，切换主题文字颜色会自动适配深/浅底。">
                    <Segmented
                      value={selected.colorAuto ? 'auto' : 'custom'}
                      options={[{ id: 'auto' as const, label: '跟随主题' }, { id: 'custom' as const, label: '自定义' }]}
                      onChange={mode => patchElement(selected.id, el => ({ ...el, colorAuto: mode === 'auto' }))}
                    />
                    {!selected.colorAuto ? (
                      <input type="color" value={selected.color} className="sdColor"
                        onChange={event => { const color = event.currentTarget.value; patchElement(selected.id, el => ({ ...el, color, colorAuto: false })) }} />
                    ) : null}
                  </Field>
                  <Field label="对齐">
                    <Segmented value={selected.align} options={[
                      { id: 'left' as const, label: <AlignLeft size={14} /> },
                      { id: 'center' as const, label: <AlignCenter size={14} /> },
                      { id: 'right' as const, label: <AlignRight size={14} /> },
                    ]} onChange={align => patchElement(selected.id, el => (el.kind === 'text' ? { ...el, align } : el))} />
                  </Field>
                </>
              ) : null}
              {selected.kind === 'image' ? (
                <>
                  <Field label="图片">
                    <button type="button" className="sdUpload" onClick={() => {
                      const input = document.createElement('input')
                      input.type = 'file'
                      input.accept = 'image/*'
                      input.onchange = () => {
                        const file = input.files?.[0]
                        if (!file) return
                        const reader = new FileReader()
                        reader.onload = () => {
                          const src = String(reader.result)
                          const image = new Image()
                          image.onload = () => {
                            imageCache.current.set(src, image)
                            const naturalWidth = image.naturalWidth || image.width
                            const naturalHeight = image.naturalHeight || image.height
                            patchElement(selected.id, el => {
                              if (el.kind !== 'image') return { ...el, src, alt: file.name }
                              const ratio = naturalWidth > 0 && naturalHeight > 0 ? naturalWidth / naturalHeight : 0
                              const height = ratio > 0
                                ? (((el.width / 100) * pageWidth) / ratio) / pageHeight * 100
                                : el.height
                              return clampElement({ ...el, src, alt: file.name, height })
                            })
                            setMediaTick(tick => tick + 1)
                          }
                          image.src = src
                        }
                        reader.readAsDataURL(file)
                      }
                      input.click()
                    }}><Upload size={13} />选择图片</button>
                  </Field>
                  <Field label="填充">
                    <Segmented value={selected.fit} options={[{ id: 'cover' as const, label: '铺满' }, { id: 'contain' as const, label: '适应' }]}
                      onChange={fit => patchElement(selected.id, el => ({ ...el, fit }))} />
                  </Field>
                  <Field label="圆角"><Slider value={selected.radius} min={0} max={50} step={1} format={v => `${v}%`}
                    onChange={radius => patchElement(selected.id, el => ({ ...el, radius }))} /></Field>
                </>
              ) : null}
              {selected.kind === 'rect' ? (
                <>
                  <Field label="填充色"><input type="color" value={selected.fill} className="sdColor"
                    onChange={event => { const fill = event.currentTarget.value; patchElement(selected.id, el => ({ ...el, fill })) }} /></Field>
                  <Field label="圆角"><Slider value={selected.radius} min={0} max={50} step={1} format={v => `${v}%`}
                    onChange={radius => patchElement(selected.id, el => ({ ...el, radius }))} /></Field>
                </>
              ) : null}
              {selected.kind === 'code' ? (
                <>
                  <Field label="代码"><textarea className="sdTextarea" rows={7} value={selected.code}
                    onChange={event => { const code = event.currentTarget.value; patchElement(selected.id, el => ({ ...el, code })) }} /></Field>
                  <Field label="语言"><input type="text" value={selected.lang} placeholder="ts / python / bash…"
                    onChange={event => { const lang = event.currentTarget.value; patchElement(selected.id, el => ({ ...el, lang })) }} /></Field>
                </>
              ) : null}
              {selected.kind === 'formula' ? (
                <>
                  <Field label="LaTeX 公式"><textarea className="sdTextarea" rows={4} value={selected.latex}
                    onChange={event => { const latex = event.currentTarget.value; patchElement(selected.id, el => ({ ...el, latex })) }} /></Field>
                  <Field label="显示方式">
                    <Segmented value={selected.display ? 'block' : 'inline'}
                      options={[{ id: 'block' as const, label: '块级' }, { id: 'inline' as const, label: '行内' }]}
                      onChange={mode => patchElement(selected.id, el => ({ ...el, display: mode === 'block' }))} />
                  </Field>
                </>
              ) : null}
              {selected.kind === 'diagram' ? (
                <Field label="Mermaid 图表"><textarea className="sdTextarea" rows={7} value={selected.code}
                  onChange={event => { const code = event.currentTarget.value; patchElement(selected.id, el => ({ ...el, code })) }} /></Field>
              ) : null}
              {selected.kind === 'list' ? (
                <>
                  <Field label="列表项" hint="每行一项；保留原来的层级、编号与勾选状态。">
                    <textarea className="sdTextarea" rows={Math.min(8, Math.max(3, selected.items.length))}
                      value={selected.items.map(item => item.runs.map(run => run.text).join('')).join('\n')}
                      onChange={event => {
                        const lines = event.currentTarget.value.split('\n')
                        patchElement(selected.id, el => {
                          if (el.kind !== 'list') return el
                          const items = lines.map((line, index) => {
                            const previous = el.items[index]
                            return previous
                              ? { ...previous, runs: [{ text: line }] }
                              : { runs: [{ text: line }], ordered: false, start: 1, depth: 0 }
                          })
                          return { ...el, items }
                        })
                      }} />
                  </Field>
                  <Field label="字号"><Slider value={selected.fontSize} min={12} max={120} step={1} format={v => `${v}px`}
                    onChange={fontSize => patchElement(selected.id, el => ({ ...el, fontSize }))} /></Field>
                  <Field label="行高"><Slider value={selected.lineHeight} min={1.1} max={2.2} step={0.02} format={v => v.toFixed(2)}
                    onChange={lineHeight => patchElement(selected.id, el => ({ ...el, lineHeight }))} /></Field>
                </>
              ) : null}
            </>
          ) : (
            <>
              <div className="sdPaneHead"><span>页面样式</span></div>
              <Field label="尺寸" hint="每页可单独选，导出按各页尺寸。">
                <div className="sdRatioList">
                  {CARD_RATIOS.map(item => (
                    <button key={item.id} type="button" className={`sdRatioItem${item.id === look.ratio ? ' isActive' : ''}`}
                      onClick={() => patchDeckSettings(settings => ({ ...settings, ratio: item.id }))}>
                      <span>{item.label}</span><em>{item.hint}</em>
                    </button>
                  ))}
                </div>
              </Field>
              <Field label="主题">
                <div className="sdThemeGrid">
                  {CARD_THEMES.map(item => (
                    <button key={item.id} type="button" className={`sdThemeChip${item.id === look.themeId ? ' isActive' : ''}`}
                      onClick={() => patchDeckSettings(settings => ({ ...settings, themeId: item.id }))}>
                      <ThemeThumb themeId={item.id} />
                      <span className="sdThemeMeta"><strong>{item.name}</strong></span>
                      {item.id === look.themeId ? <span className="sdCheck"><Check size={11} /></span> : null}
                    </button>
                  ))}
                </div>
              </Field>
              <Field label="背景">
                <Segmented value={look.background.mode ?? 'theme'}
                  options={[{ id: 'theme' as const, label: '主题' }, { id: 'solid' as const, label: '纯色' }, { id: 'gradient' as const, label: '渐变' }]}
                  onChange={mode => patchDeckSettings(settings => ({
                    ...settings,
                    background: mode === 'solid' ? { mode, color: settings.background.color ?? '#f7f2e8' }
                      : mode === 'gradient' ? { mode, from: settings.background.from ?? '#1a2440', to: settings.background.to ?? '#2b3a5f', angle: 160 }
                      : { mode: 'theme' },
                  }))} />
                {look.background.mode === 'solid' ? (
                  <input type="color" className="sdColor" value={look.background.color ?? '#ffffff'}
                    onChange={event => { const color = event.currentTarget.value; patchDeckSettings(s => ({ ...s, background: { mode: 'solid', color } })) }} />
                ) : null}
              </Field>
              <Field label="格式">
                <Segmented value={look.format ?? 'png'}
                  options={[{ id: 'png' as const, label: 'PNG' }, { id: 'webp' as const, label: 'WebP' }, { id: 'jpeg' as const, label: 'JPEG' }]}
                  onChange={format => patchDeckSettings(s => ({ ...s, format }))} />
              </Field>
              <Field label="清晰度">
                <Segmented value={look.exportScale === 2 ? '2' : '1'}
                  options={[{ id: '1' as const, label: '1x' }, { id: '2' as const, label: '2x' }]}
                  onChange={value => patchDeckSettings(s => ({ ...s, exportScale: value === '2' ? 2 : 1 }))} />
              </Field>
              <p className="sdHint">点画布上的元素即可单独调整；未选中时改的是本页样式。</p>
            </>
          )}
        </aside>
      </div>

      {menu ? (
        <div
          ref={menuRef}
          className="sdMenu"
          role="menu"
          style={{ left: menu.x, top: menu.y }}
          onContextMenu={event => event.preventDefault()}
        >
          {menu.elementId ? (
            <>
              <button type="button" role="menuitem" onClick={() => { const id = menu.elementId; setMenu(null); if (id) moveElementNext(id) }}>
                <ArrowDownToLine size={14} />移到下一页
              </button>
              <button type="button" role="menuitem" disabled={!deck || deck.activeSlide <= 0}
                onClick={() => { const id = menu.elementId; setMenu(null); if (id) moveElementPrev(id) }}>
                <ArrowUpToLine size={14} />移到上一页
              </button>
              <span className="sdMenuSep" />
              <button type="button" role="menuitem" onClick={() => { const id = menu.elementId; setMenu(null); if (id) copyElement(id) }}>
                <Copy size={14} />复制<kbd>Ctrl C</kbd>
              </button>
              <button type="button" role="menuitem" onClick={() => { const id = menu.elementId; setMenu(null); if (id) cutElement(id) }}>
                <Scissors size={14} />剪切<kbd>Ctrl X</kbd>
              </button>
              {clipboard ? (
                <button type="button" role="menuitem" onClick={() => { setMenu(null); pasteElement() }}>
                  <ClipboardPaste size={14} />粘贴<kbd>Ctrl V</kbd>
                </button>
              ) : null}
              <span className="sdMenuSep" />
              <button type="button" role="menuitem" className="isDanger" onClick={() => { const id = menu.elementId; setMenu(null); if (id) removeElement(id) }}>
                <Trash2 size={14} />删除<kbd>Del</kbd>
              </button>
            </>
          ) : (
            <button type="button" role="menuitem" onClick={() => { setMenu(null); pasteElement() }}>
              <ClipboardPaste size={14} />粘贴到本页<kbd>Ctrl V</kbd>
            </button>
          )}
        </div>
      ) : null}
    </div>
  )
}

function SlideThumb({ slide, look, index, total, images, tick }: {
  slide: CardSlide
  look: CardSettings
  index: number
  total: number
  images?: Map<string, CanvasImageSource>
  tick?: number
}) {
  const ref = useRef<HTMLCanvasElement | null>(null)
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const ratio = cardRatio(look.ratio)
    const w = 74
    const h = Math.round(w * (ratio.height ?? 1440) / ratio.width)
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.scale(w / ratio.width, w / ratio.width)
    renderSlide(ctx, slide, look, { index, total, images })
  }, [slide, look, index, total, images, tick])
  return <canvas ref={ref} className="sdThumbCanvas" aria-hidden="true" />
}
