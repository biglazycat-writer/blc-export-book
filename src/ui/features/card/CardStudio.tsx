import {
  useCallback, useDeferredValue, useEffect, useMemo, useRef, useState,
  type ReactNode,
} from 'react'
import { Check, ChevronLeft, ChevronRight, Download, FileText, Loader2, RefreshCw } from 'lucide-react'
import type { ResourceEntry } from 'blc-plugin-sdk'
import { getSDK, getSession, workspaceTarget } from '../../bridge/sdk'
import { listResources, readResource } from '../../bridge/export-api'
import { docToMarkdown } from '../../lib/content-model'
import { parseCardMarkdown } from './card-markdown'
import { CARD_FONT_OPTIONS, CARD_RATIOS, CARD_THEMES, cardRatio, cardTheme } from './card-themes'
import { ensureCardFonts } from './card-fonts'
import { layoutCard } from './card-layout'
import { renderCardCanvases, renderCardPage } from './card-renderer'
import { exportCard } from './card-export'
import { loadCardImages } from './card-images'
import {
  createCardSettings, loadCardSettings, saveCardSettings,
} from './card-settings'
import type { CardFontId, CardFormat, CardSettings } from './card-types'
import { drawThemeThumbnail } from './card-thumbnail'
import type { Measure } from './card-typography'
import './card.css'

type Source =
  | { kind: 'file'; path: string }
  | { kind: 'doc'; documentId: string; editorId?: string }
  | { kind: 'paste' }

interface CardViewState {
  mode?: string
  filePath?: string
  browsePath?: string
  documentId?: string
  editorId?: string
}

const FONT_OPTIONS = CARD_FONT_OPTIONS

const FORMAT_OPTIONS: Array<{ id: CardFormat; label: string }> = [
  { id: 'png', label: 'PNG' },
  { id: 'webp', label: 'WebP' },
  { id: 'jpeg', label: 'JPEG' },
]

const SAMPLE = `# 把长文排成一张卡片

写作的人常有一种错觉：文章写完了，传播就开始了。

但读者面对的从来不是你的文章，而是一块屏幕、一段通勤时间、一次犹豫要不要点开的瞬间。

==所以，给长文一个可以带走的形态。==

## 三件事值得先做

- 把标题当成**封面**来写，而不是索引
- 每 300 字留一个可以独立成立的句子
- 结尾给一个动作，而不是一句总结

> 卡片不是摘要，是邀请。

---

长文负责深度，卡片负责让人愿意开始。`

/** Settings are stored per article so two cards never share a look by accident. */
function sourceScope(source: Source): string {
  if (source.kind === 'file') return `card:file:${source.path}`
  if (source.kind === 'doc') return `card:doc:${source.documentId}`
  return 'card:adhoc'
}

function initialSource(state: CardViewState | null): Source {
  if (state?.filePath) return { kind: 'file', path: state.filePath }
  if (state?.documentId) return { kind: 'doc', documentId: state.documentId, ...(state.editorId ? { editorId: state.editorId } : {}) }
  return { kind: 'paste' }
}

/* ------------------------------------------------------------------ */
/* Small controls                                                      */
/* ------------------------------------------------------------------ */

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="cardField">
      <span className="cardFieldLabel">{label}</span>
      {children}
      {hint ? <em className="cardHint">{hint}</em> : null}
    </label>
  )
}

function Slider(props: {
  value: number
  min: number
  max: number
  step: number
  onChange: (value: number) => void
  format: (value: number) => string
}) {
  return (
    <span className="cardSlider">
      <input
        type="range"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        onChange={event => props.onChange(Number(event.currentTarget.value))}
      />
      <span>{props.format(props.value)}</span>
    </span>
  )
}

function Segmented<T extends string>(props: {
  value: T
  options: Array<{ id: T; label: string }>
  onChange: (value: T) => void
}) {
  return (
    <span className="cardSegmented">
      {props.options.map(option => (
        <button
          key={option.id}
          type="button"
          className={option.id === props.value ? 'isActive' : ''}
          onClick={() => props.onChange(option.id)}
        >
          {option.label}
        </button>
      ))}
    </span>
  )
}

function Toggle(props: { checked: boolean; onChange: (value: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      className={`cardToggle${props.checked ? ' isOn' : ''}`}
      role="switch"
      aria-checked={props.checked}
      onClick={() => props.onChange(!props.checked)}
    >
      <span className="cardToggleTrack"><span className="cardToggleKnob" /></span>
      <span>{props.label}</span>
    </button>
  )
}

/** Miniature theme preview, rendered once per theme with its real decor. */
function ThemeThumb({ themeId }: { themeId: string }) {
  const ref = useRef<HTMLCanvasElement | null>(null)
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const theme = cardTheme(themeId)
    const ratio = Math.max(1, window.devicePixelRatio || 1)
    const width = 52
    const height = 68
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.scale(ratio, ratio)
    drawThemeThumbnail(ctx, theme, width, height)
  }, [themeId])
  return <canvas ref={ref} className="cardThemeThumb" style={{ width: 52, height: 68 }} aria-hidden="true" />
}

/* ------------------------------------------------------------------ */
/* Studio                                                              */
/* ------------------------------------------------------------------ */

export function CardStudio() {
  const session = getSession()
  const state = (session.state ?? null) as CardViewState | null

  const [source, setSource] = useState<Source>(() => initialSource(state))
  const [markdown, setMarkdown] = useState('')
  const [loading, setLoading] = useState(false)
  const [banner, setBanner] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)

  const [settings, setSettings] = useState<CardSettings>(() => createCardSettings())
  const [ready, setReady] = useState(false)
  const [fontsReady, setFontsReady] = useState(false)
  const [page, setPage] = useState(0)
  const [exporting, setExporting] = useState(false)
  const [progress, setProgress] = useState(0)

  const [browsing, setBrowsing] = useState<string | null>(state?.browsePath ?? null)
  const [entries, setEntries] = useState<ResourceEntry[]>([])
  const [browseBusy, setBrowseBusy] = useState(false)

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const measureRef = useRef<{ canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null>(null)

  const theme = cardTheme(settings.themeId)
  const currentRatio = cardRatio(settings.ratio)
  const deferredMarkdown = useDeferredValue(markdown)
  const doc = useMemo(() => parseCardMarkdown(deferredMarkdown), [deferredMarkdown])

  const measure = useCallback((): Measure => {
    if (!measureRef.current) {
      const canvas = document.createElement('canvas')
      canvas.width = 8
      canvas.height = 8
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('无法创建测量画布')
      measureRef.current = { canvas, ctx }
    }
    const { ctx } = measureRef.current
    return (text, font) => {
      ctx.font = font
      return ctx.measureText(text).width
    }
  }, [])

  /* Fonts must be ready before any text is measured. */
  useEffect(() => {
    let alive = true
    const run = async () => {
      await ensureCardFonts()
      if (alive) setFontsReady(true)
    }
    void run()
    return () => { alive = false }
  }, [])

  /* Load the article body. */
  useEffect(() => {
    let alive = true
    if (source.kind === 'paste') {
      setMarkdown(current => current || SAMPLE)
      return () => { alive = false }
    }
    setLoading(true)
    setBanner(null)
    const run = async () => {
      try {
        if (source.kind === 'file') {
          const content = await readResource(source.path)
          if (alive) setMarkdown(content)
        } else {
          const snapshot = await getSDK().documents.snapshot({
            ...workspaceTarget(),
            documentId: source.documentId,
            editorId: source.editorId ?? '',
          })
          const content = snapshot.format === 'markdown'
            ? snapshot.content
            : docToMarkdown(JSON.parse(snapshot.content) as Record<string, unknown>)
          if (alive) setMarkdown(content)
        }
      } catch (error) {
        if (alive) setBanner({ kind: 'error', text: `读取文章失败：${error instanceof Error ? error.message : String(error)}` })
      } finally {
        if (alive) setLoading(false)
      }
    }
    void run()
    return () => { alive = false }
  }, [source])

  /* Load per-source settings. */
  useEffect(() => {
    let alive = true
    setReady(false)
    void loadCardSettings(sourceScope(source)).then(value => {
      if (!alive) return
      setSettings(value)
      setReady(true)
    })
    return () => { alive = false }
  }, [source])

  /* Persist settings after the user stops fiddling. */
  useEffect(() => {
    if (!ready) return
    const timer = setTimeout(() => { void saveCardSettings(sourceScope(source), settings) }, 600)
    return () => clearTimeout(timer)
  }, [settings, ready, source])

  const imageKey = useMemo(
    () => doc.blocks.filter(block => block.kind === 'image').map(block => block.src).join('|'),
    [doc],
  )
  const [images, setImages] = useState<Map<string, { image: HTMLImageElement; width: number; height: number }>>(new Map())

  useEffect(() => {
    let alive = true
    const sources = imageKey ? imageKey.split('|') : []
    const path = source.kind === 'file' ? source.path : ''
    void loadCardImages(sources, path).then(result => { if (alive) setImages(result) })
    return () => { alive = false }
  }, [imageKey, source])

  const layout = useMemo(() => {
    if (!fontsReady) return null
    const sizes = new Map([...images].map(([src, item]) => [src, { width: item.width, height: item.height }]))
    return layoutCard({ doc, settings, theme, measure: measure(), imageSizes: sizes })
  }, [doc, settings, theme, images, fontsReady, measure])

  useEffect(() => {
    if (!layout) return
    if (page > layout.pages.length - 1) setPage(Math.max(0, layout.pages.length - 1))
  }, [layout, page])

  const imageMap = useMemo(
    () => new Map([...images].map(([src, item]) => [src, item.image as CanvasImageSource])),
    [images],
  )

  useEffect(() => {
    const canvas = canvasRef.current
    const current = layout?.pages[page]
    if (!canvas || !current) return
    canvas.width = current.width
    canvas.height = current.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    renderCardPage(ctx, current, settings, theme, {
      index: page, total: layout.pages.length, title: doc.title, images: imageMap,
    })
  }, [layout, page, settings, theme, imageMap, doc.title])

  /* Browse workspace articles. */
  useEffect(() => {
    if (browsing === null) return
    let alive = true
    setBrowseBusy(true)
    listResources(browsing)
      .then(list => { if (alive) setEntries(list) })
      .catch(error => { if (alive) setBanner({ kind: 'error', text: String(error instanceof Error ? error.message : error) }) })
      .finally(() => { if (alive) setBrowseBusy(false) })
    return () => { alive = false }
  }, [browsing])

  const patch = useCallback((update: Partial<CardSettings>) => {
    setSettings(current => ({ ...current, ...update }))
  }, [])

  const handleExport = useCallback(async () => {
    if (!layout || exporting) return
    setExporting(true)
    setProgress(0)
    setBanner(null)
    try {
      const canvases = renderCardCanvases(
        layout.pages, settings, theme, doc.title, imageMap,
        (width, height) => {
          const canvas = document.createElement('canvas')
          canvas.width = width
          canvas.height = height
          return canvas
        },
      )
      const result = await exportCard({
        canvases,
        settings,
        title: doc.title,
        onProgress: (written, total) => setProgress(total ? written / total : 0),
      })
      if (!result.cancelled) {
        setBanner({ kind: 'ok', text: result.path ? `已导出到 ${result.path}` : '导出完成' })
        void getSDK().ui.notify('卡片已导出')
      }
    } catch (error) {
      setBanner({ kind: 'error', text: `导出失败：${error instanceof Error ? error.message : String(error)}` })
    } finally {
      setExporting(false)
      setProgress(0)
    }
  }, [layout, exporting, settings, theme, doc.title, imageMap])

  const pageCount = layout?.pages.length ?? 0
  const characters = markdown.replace(/\s/g, '').length
  const blocks = doc.blocks.length

  const sourceLabel = source.kind === 'file'
    ? source.path.replaceAll('\\', '/').split('/').pop() || source.path
    : source.kind === 'doc' ? '当前文稿' : '临时卡片'

  return (
    <div className="cardStudio">
      <header className="cardStudioHeader">
        <div className="cardStudioTitle">
          <strong>{doc.title || '分享卡片'}</strong>
          <span>{pageCount > 1 ? `${pageCount} 张` : '单张'} · {characters} 字</span>
        </div>
        <div className="cardStudioSize">
          <strong>{currentRatio.label}</strong>
          <span>{currentRatio.width} × {currentRatio.height ?? '自适应'}</span>
          <em>{currentRatio.hint}</em>
        </div>
        <button
          type="button"
          className="lbBtn lbBtnPrimary cardExportBtn"
          disabled={!layout || exporting || loading}
          onClick={() => void handleExport()}
        >
          {exporting ? <Loader2 size={15} className="cardSpin" /> : <Download size={15} />}
          {exporting ? '导出中' : '导出卡片'}
        </button>
      </header>

      {banner ? (
        <div className={`cardBanner cardBanner-${banner.kind}`} role={banner.kind === 'error' ? 'alert' : 'status'}>
          {banner.text}
        </div>
      ) : null}

      <div className="cardStudioBody">
        <aside className="cardPane cardPaneSource">
          <div className="cardPaneHead">
            <span>正文</span>
            <button type="button" className="cardLinkBtn" onClick={() => setBrowsing(browsing === null ? '' : null)}>
              选择文章
            </button>
          </div>

          {browsing !== null ? (
            <div className="cardPicker">
              <div className="cardPickerBar">
                <button type="button" disabled={!browsing} onClick={() => setBrowsing(browsing.split('/').slice(0, -1).join('/'))}>上一级</button>
                <span>{browsing || '工作区'}</span>
                <button type="button" onClick={() => setBrowsing(null)}>收起</button>
              </div>
              {browseBusy ? <p className="cardHint">正在读取…</p> : (
                <div className="cardPickerList">
                  {entries.filter(entry => entry.IsDir && !entry.Name.startsWith('.')).map(entry => (
                    <button key={entry.Rel} type="button" onClick={() => setBrowsing(entry.Rel)}>
                      <span>文件夹</span><strong>{entry.Title || entry.Name}</strong>
                    </button>
                  ))}
                  {entries.filter(entry => !entry.IsDir && /\.(md|markdown|txt)$/i.test(entry.Rel)).map(entry => (
                    <button
                      key={entry.Rel}
                      type="button"
                      className="isFile"
                      onClick={() => { setSource({ kind: 'file', path: entry.Rel }); setBrowsing(null) }}
                    >
                      <span>文章</span><strong>{entry.Title || entry.Name}</strong>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : null}

          <div className="cardSourceMeta">
            <FileText size={13} />
            <span>{sourceLabel}</span>
            {source.kind !== 'paste' ? (
              <button
                type="button"
                className="cardLinkBtn"
                onClick={() => setSource(current => ({ ...current }))}
                title="重新读取"
              >
                <RefreshCw size={12} />
              </button>
            ) : null}
          </div>

          <textarea
            className="cardEditor"
            value={markdown}
            spellCheck={false}
            placeholder="粘贴或输入 Markdown。用 === 手动分页。"
            onChange={event => {
              // Keep the source key stable while typing so the article keeps its
              // saved look; only the body text changes.
              const value = event.currentTarget.value
              setMarkdown(value)
            }}
          />
          <p className="cardHint">支持标题、列表、引用、代码块、表格、提示块、图片与 ==高亮==；`===` 单独一行手动分页。</p>
          <p className="cardHint">{blocks} 个内容块</p>
        </aside>

        <section className="cardPane cardPanePreview">
          <div className="cardStage">
            {loading ? <p className="cardStageHint"><Loader2 size={16} className="cardSpin" /> 正在读取文章…</p>
              : layout ? <canvas ref={canvasRef} className="cardCanvas" aria-label="卡片预览" />
                : <p className="cardStageHint">正在准备字体…</p>}
          </div>
          {pageCount > 1 ? (
            <div className="cardPager">
              <button type="button" aria-label="上一页" disabled={page <= 0} onClick={() => setPage(value => Math.max(0, value - 1))}><ChevronLeft size={16} /></button>
              <span>{page + 1} / {pageCount}</span>
              <button type="button" aria-label="下一页" disabled={page >= pageCount - 1} onClick={() => setPage(value => Math.min(pageCount - 1, value + 1))}><ChevronRight size={16} /></button>
            </div>
          ) : null}
          {layout?.overflow ? <p className="cardWarn">有内容超出一页，已按固定尺寸裁切。可改为「自动分页」。</p> : null}
        </section>

        <aside className="cardPane cardPaneSettings">
          <div className="cardPaneHead"><span>样式</span></div>

          <Field label="尺寸" hint="按发布平台选，导出像素已按平台常用规格设定。">
            <div className="cardRatioList">
              {CARD_RATIOS.map(ratio => (
                <button
                  key={ratio.id}
                  type="button"
                  className={`cardRatioItem${ratio.id === settings.ratio ? ' isActive' : ''}`}
                  onClick={() => patch({ ratio: ratio.id })}
                >
                  <span className="cardRatioName">{ratio.label}</span>
                  <span className="cardRatioSize">{ratio.width} × {ratio.height ?? '自适应'}</span>
                  <span className="cardRatioHint">{ratio.hint}</span>
                </button>
              ))}
            </div>
          </Field>

          <Field label="主题">
            <div className="cardThemeGrid">
              {CARD_THEMES.map(item => (
                <button
                  key={item.id}
                  type="button"
                  className={`cardThemeChip${item.id === settings.themeId ? ' isActive' : ''}`}
                  onClick={() => patch({ themeId: item.id })}
                  title={item.name}
                >
                  <span className="cardThemePreview" style={{ borderColor: item.border }}>
                    <ThemeThumb themeId={item.id} />
                  </span>
                  <span className="cardThemeMeta">
                    <strong>{item.name}</strong>
                    
                  </span>
                  {item.id === settings.themeId ? <span className="cardThemeCheck"><Check size={12} /></span> : null}
                </button>
              ))}
            </div>
          </Field>

          <Field label="字体">
            <select className="lbSelect" value={settings.fontId} onChange={event => patch({ fontId: event.currentTarget.value as CardFontId })}>
              {FONT_OPTIONS.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
            </select>
          </Field>

          <Field label="字号">
            <Slider
              value={settings.fontScale} min={0.72} max={1.5} step={0.02}
              onChange={value => patch({ fontScale: value })}
              format={value => `${Math.round(value * 100)}%`}
            />
          </Field>

          <Field label="行高">
            <Slider
              value={settings.lineHeight} min={1.3} max={2.4} step={0.02}
              onChange={value => patch({ lineHeight: value })}
              format={value => value.toFixed(2)}
            />
          </Field>

          <Field label="字距">
            <Slider
              value={settings.letterSpacing} min={-0.02} max={0.12} step={0.005}
              onChange={value => patch({ letterSpacing: value })}
              format={value => `${(value * 1000).toFixed(0)}‰`}
            />
          </Field>

          <Field label="对齐">
            <Segmented
              value={settings.align}
              options={[{ id: 'left', label: '左对齐' }, { id: 'center', label: '居中' }]}
              onChange={value => patch({ align: value })}
            />
          </Field>

          <Field label="留白">
            <Segmented
              value={settings.padding}
              options={[{ id: 'compact', label: '紧凑' }, { id: 'normal', label: '标准' }, { id: 'airy', label: '宽松' }]}
              onChange={value => patch({ padding: value })}
            />
          </Field>

          <Field label="高亮">
            <Segmented
              value={settings.highlight}
              options={[
                { id: 'marker', label: '荧光' }, { id: 'pill', label: '胶囊' },
                { id: 'underline', label: '下划线' }, { id: 'none', label: '无' },
              ]}
              onChange={value => patch({ highlight: value })}
            />
          </Field>

          <Field label="背景">
            <Segmented
              value={settings.background.mode}
              options={[{ id: 'theme', label: '跟随主题' }, { id: 'solid', label: '纯色' }, { id: 'gradient', label: '渐变' }]}
              onChange={mode => patch({
                background: mode === 'solid'
                  ? { mode, color: settings.background.color ?? '#f7f2e8' }
                  : mode === 'gradient'
                    ? { mode, from: settings.background.from ?? '#1a2440', to: settings.background.to ?? '#2b3a5f', angle: 160 }
                    : { mode: 'theme' },
              })}
            />
            {settings.background.mode === 'solid' ? (
              <span className="cardColorRow">
                <input
                  type="color"
                  value={settings.background.color ?? '#f7f2e8'}
                  onChange={event => { const color = event.currentTarget.value; patch({ background: { mode: 'solid', color } }) }}
                />
                <code>{settings.background.color ?? '#f7f2e8'}</code>
              </span>
            ) : null}
            {settings.background.mode === 'gradient' ? (
              <span className="cardColorRow">
                <input
                  type="color"
                  value={settings.background.from ?? '#1a2440'}
                  onChange={event => { const from = event.currentTarget.value; patch({ background: { ...settings.background, from } }) }}
                />
                <input
                  type="color"
                  value={settings.background.to ?? '#2b3a5f'}
                  onChange={event => { const to = event.currentTarget.value; patch({ background: { ...settings.background, to } }) }}
                />
                <code>{(settings.background.from ?? '').toUpperCase()} → {(settings.background.to ?? '').toUpperCase()}</code>
              </span>
            ) : null}
          </Field>

          <Field label="署名">
            <input
              className="lbInput" placeholder="作者名" value={settings.author.name}
              onChange={event => { const name = event.currentTarget.value; patch({ author: { ...settings.author, name } }) }}
            />
          </Field>
          <Field label="账号 / 主页">
            <input
              className="lbInput" placeholder="@handle" value={settings.author.handle}
              onChange={event => { const handle = event.currentTarget.value; patch({ author: { ...settings.author, handle } }) }}
            />
          </Field>
          <Field label="印章" hint="最多两个字，留空则不画。">
            <input
              className="lbInput" maxLength={2} placeholder="印" value={settings.author.seal}
              onChange={event => { const seal = event.currentTarget.value; patch({ author: { ...settings.author, seal } }) }}
            />
          </Field>

          <Field label="页脚">
            <span className="cardToggleRow">
              <Toggle checked={settings.showFooter} label="署名" onChange={value => patch({ showFooter: value })} />
              <Toggle checked={settings.showPageNumber} label="页码" onChange={value => patch({ showPageNumber: value })} />
            </span>
          </Field>

          <Field label="分页">
            <Segmented
              value={settings.pagination}
              options={[{ id: 'auto', label: '自动' }, { id: 'manual', label: '仅 ===' }]}
              onChange={value => patch({ pagination: value })}
            />
          </Field>

          <Field label="格式">
            <Segmented
              value={settings.format}
              options={FORMAT_OPTIONS}
              onChange={value => patch({ format: value })}
            />
          </Field>

          <Field label="清晰度">
            <Segmented
              value={settings.exportScale === 2 ? '2' : '1'}
              options={[{ id: '1', label: '1x' }, { id: '2', label: '2x' }]}
              onChange={value => patch({ exportScale: value === '2' ? 2 : 1 })}
            />
          </Field>

          {settings.format !== 'png' ? (
            <Field label="质量">
              <Slider
                value={settings.quality} min={0.6} max={1} step={0.02}
                onChange={value => patch({ quality: value })}
                format={value => `${Math.round(value * 100)}%`}
              />
            </Field>
          ) : null}

          <p className="cardHint">
            {pageCount > 1 ? '多页会打包成 ZIP 导出。' : '单页直接导出图片。'}
            {progress > 0 ? ` 已写入 ${Math.round(progress * 100)}%` : ''}
          </p>
        </aside>
      </div>
    </div>
  )
}
