import {
  AlignCenter, AlignLeft, AlignRight, ArrowLeft, Copy, LayoutGrid, Layers,
  Magnet, Minus, Plus, Ruler, Trash2, Type, Upload, User,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { BOOK_COVER_BACKGROUNDS } from '../novels/work-export/cover-backgrounds'
import { BOOK_TEMPLATES } from '../novels/work-export/book-templates'
import { paperSizeMm } from '../novels/work-export/presets'
import type { BookTemplateId, CoverTextBox, WorkExportSettings } from '../novels/work-export/types'
import { parseMarkdown, type MarkdownRun } from '../novels/work-export/markdown'

type Role = 'title' | 'subtitle' | 'author' | 'body' | 'blank'
type Handle = 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se'
type Interaction = {
  mode: 'move' | 'resize'
  handle?: Handle
  id: string
  px: number
  py: number
  w: number
  h: number
  box: CoverTextBox
}

const FONTS = [
  { value: 'Noto Serif SC', label: '思源宋体' },
  { value: 'Noto Sans SC', label: '思源黑体' },
  { value: 'LXGW WenKai', label: '霞鹜文楷' },
  { value: 'Smiley Sans', label: '得意黑' },
]
const COLORS = ['#20252a', '#5b5347', '#8c1c13', '#1f4e5f', '#c9a227', '#ffffff']
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

function NumberField({ value, min, max, step = 1, onChange }: {
  value: number
  min: number
  max: number
  step?: number
  onChange: (value: number) => void
}) {
  const [draft, setDraft] = useState(String(value))
  useEffect(() => setDraft(String(value)), [value])
  const commit = () => {
    const parsed = Number(draft)
    if (!draft.trim() || !Number.isFinite(parsed)) {
      setDraft(String(value))
      return
    }
    const next = clamp(parsed, min, max)
    setDraft(String(next))
    if (next !== value) onChange(next)
  }
  return <input
    type="number"
    min={min}
    max={max}
    step={step}
    value={draft}
    onChange={event => {
      const raw = event.currentTarget.value
      setDraft(raw)
      const parsed = Number(raw)
      if (raw.trim() && Number.isFinite(parsed) && parsed >= min && parsed <= max) onChange(parsed)
    }}
    onBlur={commit}
    onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }}
  />
}

function MarkdownRuns({ runs }: { runs: MarkdownRun[] }) {
  return <>{runs.map((run, index) => {
    let node: ReactNode = run.text
    if (run.code) node = <code className="dzMdCode">{node}</code>
    if (run.italic) node = <em>{node}</em>
    if (run.bold) node = <strong>{node}</strong>
    if (run.strike) node = <s>{node}</s>
    return <span key={index}>{node}</span>
  })}</>
}

function MarkdownBody({ text }: { text: string }) {
  const blocks = parseMarkdown(text)
  if (blocks.length === 0) return <span className="dzMdEmpty">空文本框</span>
  return <div className="dzMarkdown">{blocks.map((block, index) => {
    if (block.type === 'hr') return <div className="dzMdHr" key={index} />
    if (block.type === 'heading') return <div className={`dzMdHeading dzMdH${block.level}`} key={index}><MarkdownRuns runs={block.runs} /></div>
    if (block.type === 'bullet' || block.type === 'ordered') return <div className="dzMdList" key={index}><span className="dzMdMarker">{block.type === 'bullet' ? '•' : `${block.start ?? 1}.`}</span><span className="dzMdListText"><MarkdownRuns runs={block.runs} /></span></div>
    if (block.type === 'quote') return <div className="dzMdQuote" key={index}><MarkdownRuns runs={block.runs} /></div>
    return <div className="dzMdParagraph" key={index}><MarkdownRuns runs={block.runs} /></div>
  })}</div>
}

export function CustomPageDesigner({ settings, pageKey, onBack, onBackgroundFile, patch }: {
  settings: WorkExportSettings
  pageKey: string
  onBack: () => void
  onBackgroundFile: (pageId: string, file: File | undefined) => void
  patch: (update: (settings: WorkExportSettings) => WorkExportSettings) => void
}) {
  const pageId = pageKey.startsWith('page:') ? pageKey.slice(5) : pageKey
  const page = settings.frontMatterPages.find(item => item.id === pageId)
  const paper = paperSizeMm(BOOK_TEMPLATES[settings.templateId].paper)
  const aspect = paper.width / paper.height
  const [selectedId, setSelectedId] = useState('')
  const [editingId, setEditingId] = useState('')
  const [zoom, setZoom] = useState(1)
  const [showGrid, setShowGrid] = useState(true)
  const [showRulers, setShowRulers] = useState(true)
  const [snap, setSnap] = useState(true)
  const [interaction, setInteraction] = useState<Interaction | null>(null)
  const canvasRef = useRef<HTMLDivElement | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)

  const boxes = page?.textBoxes ?? []
  const selectedBox = boxes.find(box => box.id === selectedId) ?? null
  const background = page?.backgroundDataUrl || (page?.materialId ? BOOK_COVER_BACKGROUNDS[page.materialId] : '')
  const canvasWidth = Math.round(510 * zoom)
  const canvasHeight = Math.round(canvasWidth / aspect)
  const rulerOffset = showRulers ? 20 : 0
  const snapValue = (value: number) => snap ? Math.round(value) : Math.round(value * 10) / 10

  type Page = WorkExportSettings['frontMatterPages'][number]
  const updatePage = (update: (page: Page) => Partial<Page>) => patch(current => ({
    ...current,
    frontMatterPages: current.frontMatterPages.map(item => item.id === pageId ? { ...item, ...update(item) } : item),
  }))
  const setBoxes = (next: CoverTextBox[]) => updatePage(item => ({
    textBoxes: next,
    content: next.map(box => box.text).filter(Boolean).join('\n'),
  }))
  const updateBox = (id: string, update: (box: CoverTextBox) => Partial<CoverTextBox>) => updatePage(item => ({
    textBoxes: (item.textBoxes ?? []).map(box => box.id === id ? { ...box, ...update(box) } : box),
  }))
  const removeBox = (id: string) => {
    setBoxes(boxes.filter(box => box.id !== id))
    setSelectedId('')
  }
  const duplicateBox = (box: CoverTextBox) => {
    const id = `text-${Date.now()}`
    setBoxes([...boxes, { ...box, id, x: clamp(box.x + 3, 0, 100 - box.width), y: clamp(box.y + 3, 0, 96) }])
    setSelectedId(id)
  }
  const addBox = (role: Role, dropX = 50, dropY = 42) => {
    const presets: Record<Role, { text: string; width: number; fontSize: number; fontWeight: CoverTextBox['fontWeight']; align: CoverTextBox['align'] }> = {
      title: { text: settings.common.title || '书名', width: 72, fontSize: 34, fontWeight: 700, align: 'center' },
      subtitle: { text: settings.common.subtitle || '副标题', width: 64, fontSize: 18, fontWeight: 400, align: 'center' },
      author: { text: settings.common.author || '作者', width: 50, fontSize: 16, fontWeight: 400, align: 'center' },
      body: { text: '正文内容', width: 74, fontSize: 14, fontWeight: 400, align: 'left' },
      blank: { text: '双击编辑文字', width: 56, fontSize: 16, fontWeight: 400, align: 'left' },
    }
    const preset = presets[role]
    const id = `${role}-${Date.now()}`
    setBoxes([...boxes, {
      id, text: preset.text, x: snapValue(clamp(dropX - preset.width / 2, 2, 98 - preset.width)), y: snapValue(clamp(dropY, 2, 92)),
      width: preset.width, fontFamily: 'Noto Serif SC', fontSize: preset.fontSize, color: '#20252a',
      fontWeight: preset.fontWeight, align: preset.align, lineHeight: 1.35,
    }])
    setSelectedId(id)
  }

  useEffect(() => {
    if (!interaction) return
    const move = (event: PointerEvent) => {
      const dx = (event.clientX - interaction.px) / interaction.w * 100
      const dy = (event.clientY - interaction.py) / interaction.h * 100
      const start = interaction.box
      updateBox(start.id, () => {
        if (interaction.mode === 'move') {
          return {
            x: snapValue(clamp(start.x + dx, 0, 100 - start.width)),
            y: snapValue(clamp(start.y + dy, 0, 98)),
          }
        }
        let x = start.x
        let width = start.width
        if (interaction.handle?.includes('e')) width = start.width + dx
        if (interaction.handle?.includes('w')) { width = start.width - dx; x = start.x + dx }
        width = clamp(width, 6, 100)
        x = clamp(x, 0, 100 - width)
        // Height is content-driven: every handle changes the measure, so narrow
        // boxes wrap to one glyph per line while the height grows naturally.
        return {
          x: snapValue(x),
          width: snapValue(width),
        }
      })
    }
    const stop = () => setInteraction(null)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop, { once: true })
    window.addEventListener('pointercancel', stop, { once: true })
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
    }
  }, [interaction])

  if (!page) return <div className="dzShell"><header className="dzHeader"><button type="button" className="dzBack" onClick={onBack}><ArrowLeft size={15} /> 返回版本预览</button></header><div className="dzStage"><p className="dzHint">页面不存在或已删除。</p></div></div>

  const startMove = (event: ReactPointerEvent, box: CoverTextBox) => {
    const rect = canvasRef.current?.getBoundingClientRect()
    if (!rect) return
    event.stopPropagation()
    canvasRef.current?.focus()
    setSelectedId(box.id)
    setInteraction({ mode: 'move', id: box.id, px: event.clientX, py: event.clientY, w: rect.width, h: rect.height, box })
  }
  const startResize = (event: ReactPointerEvent, box: CoverTextBox, handle: Handle) => {
    const rect = canvasRef.current?.getBoundingClientRect()
    if (!rect) return
    event.stopPropagation()
    canvasRef.current?.focus()
    setSelectedId(box.id)
    setInteraction({ mode: 'resize', handle, id: box.id, px: event.clientX, py: event.clientY, w: rect.width, h: rect.height, box })
  }
  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (!selectedBox) return
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault()
      removeBox(selectedBox.id)
      return
    }
    if (event.key === 'Escape') { setSelectedId(''); return }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'd') {
      event.preventDefault()
      duplicateBox(selectedBox)
      return
    }
    const step = event.shiftKey ? 2 : 0.5
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }
    const delta = moves[event.key]
    if (!delta) return
    event.preventDefault()
    updateBox(selectedBox.id, box => ({
      x: clamp(box.x + delta[0], 0, 100 - box.width),
      y: clamp(box.y + delta[1], 0, 98),
    }))
  }

  const ticks = Array.from({ length: 41 }, (_, index) => index)
  const showCenterGuide = selectedBox ? Math.abs(selectedBox.x + selectedBox.width / 2 - 50) < 1.2 : false

  return <div className="dzShell">
    <header className="dzHeader">
      <button type="button" className="dzBack" onClick={onBack}><ArrowLeft size={15} /> 返回版本预览</button>
      <div className="dzTitle">
        <strong>{page.title || '页面设计'}</strong>
        <span>{paper.width} × {paper.height} mm · {Math.round(zoom * 100)}%</span>
      </div>
      <div className="dzHeaderTools">
        <div className="dzToolGroup" role="group" aria-label="缩放">
          <button type="button" aria-label="缩小" onClick={() => setZoom(value => clamp(Number((value - 0.1).toFixed(2)), 0.6, 1.6))}><Minus size={14} /></button>
          <button type="button" className="dzZoomValue" onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
          <button type="button" aria-label="放大" onClick={() => setZoom(value => clamp(Number((value + 0.1).toFixed(2)), 0.6, 1.6))}><Plus size={14} /></button>
        </div>
        <div className="dzToolGroup" role="group" aria-label="画布工具">
          <button type="button" aria-pressed={showRulers} className={showRulers ? 'is-active' : ''} title="标尺" onClick={() => setShowRulers(value => !value)}><Ruler size={14} /></button>
          <button type="button" aria-pressed={showGrid} className={showGrid ? 'is-active' : ''} title="网格" onClick={() => setShowGrid(value => !value)}><LayoutGrid size={14} /></button>
          <button type="button" aria-pressed={snap} className={snap ? 'is-active' : ''} title="吸附" onClick={() => setSnap(value => !value)}><Magnet size={14} /></button>
        </div>
      </div>
    </header>

    <div className="dzBody">
      <aside className="dzLibrary">
        <h2>组件库</h2>
        <p>拖到画布上，或点击添加。</p>
        {([
          ['title', '书名', '主标题', Type],
          ['subtitle', '副标题', '说明文字', Type],
          ['author', '作者', '署名', User],
          ['body', '正文', '段落文本', AlignLeft],
          ['blank', '文本框', '自由文字', Plus],
        ] as const).map(([role, label, hint, Icon]) => (
          <button
            key={role}
            type="button"
            className="dzLibraryItem"
            aria-label={role === 'blank' ? '添加文本框' : `添加${label}`}
            draggable
            onDragStart={event => {
              event.dataTransfer.effectAllowed = 'copy'
              event.dataTransfer.setData('application/x-cover-role', role)
              event.dataTransfer.setData('text/plain', role)
            }}
            onClick={() => addBox(role)}
          >
            <span className="dzLibraryIcon"><Icon size={16} /></span>
            <span><strong>{label}</strong><em>{hint}</em></span>
          </button>
        ))}
        <div className="dzLibrarySection">
          <h2>页面底图</h2>
          <button type="button" className="dzWideButton" onClick={() => fileRef.current?.click()}><Upload size={14} /> 上传图片</button>
          <div className="dzMaterialGrid">
            {(Object.keys(BOOK_COVER_BACKGROUNDS) as BookTemplateId[]).map(id => (
              <button key={id} type="button" className={`dzMaterial${page.materialId === id ? ' is-active' : ''}`} aria-label={`页面素材 ${id}`} onClick={() => updatePage(() => ({ materialId: id, backgroundDataUrl: '' }))}>
                <img src={BOOK_COVER_BACKGROUNDS[id]} alt="" />
              </button>
            ))}
          </div>
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={event => { onBackgroundFile(page.id, event.currentTarget.files?.[0]); event.currentTarget.value = '' }} />
        </div>
      </aside>

      <section className="dzStage">
        <div className="dzBoard" style={{ width: canvasWidth + rulerOffset, height: canvasHeight + rulerOffset }}>
          {showRulers ? <>
            <div className="dzRuler dzRulerTop" style={{ left: rulerOffset, width: canvasWidth }}>
              {ticks.map(index => <span key={index} className={index % 4 === 0 ? 'is-major' : ''} style={{ left: `${index * 2.5}%` }}>{index % 4 === 0 ? Math.round(paper.width * index / 40) : ''}</span>)}
            </div>
            <div className="dzRuler dzRulerLeft" style={{ top: rulerOffset, height: canvasHeight }}>
              {ticks.map(index => <span key={index} className={index % 4 === 0 ? 'is-major' : ''} style={{ top: `${index * 2.5}%` }}>{index % 4 === 0 ? Math.round(paper.height * index / 40) : ''}</span>)}
            </div>
          </> : null}
          <div
            ref={canvasRef}
            className="dzCanvas"
            tabIndex={0}
            style={{
              width: canvasWidth, height: canvasHeight, marginLeft: rulerOffset, marginTop: rulerOffset,
              backgroundColor: page.backgroundColor || '#ffffff',
              backgroundImage: background ? `url("${background}")` : undefined,
            }}
            onDragOver={event => { event.preventDefault(); event.dataTransfer.dropEffect = 'copy' }}
            onDrop={event => {
              event.preventDefault()
              const role = (event.dataTransfer.getData('application/x-cover-role') || event.dataTransfer.getData('text/plain')) as Role
              const rect = event.currentTarget.getBoundingClientRect()
              if (!role || !rect.width || !rect.height) return
              addBox(role, (event.clientX - rect.left) / rect.width * 100, (event.clientY - rect.top) / rect.height * 100)
            }}
            onPointerDown={() => setSelectedId('')}
            onKeyDown={onKeyDown}
          >
            {showGrid ? <div className="dzGrid" /> : null}
            {showCenterGuide ? <div className="dzGuide dzGuideV" /> : null}
            {boxes.map(box => {
              const selected = selectedBox?.id === box.id
              return <div
                key={box.id}
                className={`dzBox${selected ? ' is-selected' : ''}`}
                style={{
                  left: `${box.x}%`, top: `${box.y}%`, width: `${box.width}%`,
                  color: box.color, fontFamily: box.fontFamily, fontSize: `${(box.fontSize / 420 * 100).toFixed(3)}cqw`,
                  fontWeight: box.fontWeight, textAlign: box.align, lineHeight: box.lineHeight,
                }}
                onPointerDown={event => { if (editingId !== box.id) startMove(event, box) }}
                onDoubleClick={event => { event.stopPropagation(); setSelectedId(box.id); setEditingId(box.id) }}
              >
                <div className="dzBoxText" style={{ visibility: editingId === box.id ? 'hidden' : 'visible' }}><MarkdownBody text={box.text} /></div>
                {editingId === box.id ? <textarea
                  className="dzBoxEditor"
                  autoFocus
                  value={box.text}
                  onChange={event => { const value = event.currentTarget.value; updateBox(box.id, () => ({ text: value })) }}
                  onPointerDown={event => event.stopPropagation()}
                  onDoubleClick={event => event.stopPropagation()}
                  onBlur={() => setEditingId('')}
                  onKeyDown={event => {
                    event.stopPropagation()
                    if (event.key === 'Escape') { setEditingId(''); event.currentTarget.blur() }
                  }}
                /> : null}
                {selected && editingId !== box.id ? <>
                  <span className="dzHandle dzHandleE" onPointerDown={event => startResize(event, box, 'e')} />
                  <span className="dzHandle dzHandleW" onPointerDown={event => startResize(event, box, 'w')} />
                  <span className="dzHandle dzHandleNE" onPointerDown={event => startResize(event, box, 'ne')} />
                  <span className="dzHandle dzHandleNW" onPointerDown={event => startResize(event, box, 'nw')} />
                  <span className="dzHandle dzHandleSE" onPointerDown={event => startResize(event, box, 'se')} />
                  <span className="dzHandle dzHandleSW" onPointerDown={event => startResize(event, box, 'sw')} />
                </> : null}
              </div>
            })}
            {boxes.length === 0 ? <p className="dzEmpty">从左侧拖入组件开始设计</p> : null}
          </div>
        </div>
      </section>

      <aside className="dzInspector">
        <h2>属性</h2>
        <label className="dzField">页面名称<input value={page.title} onChange={event => { const title = event.currentTarget.value; updatePage(() => ({ title })) }} /></label>
        {selectedBox ? <>
          <label className="dzField">文字<textarea rows={3} placeholder="支持 Markdown：**加粗**、*斜体*、# 标题、- 列表" value={selectedBox.text} onChange={event => { const value = event.currentTarget.value; updateBox(selectedBox.id, () => ({ text: value })) }} /></label>
          <div className="dzFieldRow">
            <label className="dzField">字体<select className="dzSelect" value={selectedBox.fontFamily} onChange={event => { const fontFamily = event.currentTarget.value; updateBox(selectedBox.id, () => ({ fontFamily })) }}>{FONTS.map(font => <option key={font.value} value={font.value}>{font.label}</option>)}</select></label>
            <label className="dzField dzFieldNarrow">字号<NumberField value={selectedBox.fontSize} min={6} max={160} onChange={fontSize => updateBox(selectedBox.id, () => ({ fontSize }))} /></label>
          </div>
          <div className="dzField">颜色
            <div className="dzSwatches">
              {COLORS.map(color => <button key={color} type="button" aria-label={`颜色 ${color}`} className={`dzSwatch${selectedBox.color.toLowerCase() === color ? ' is-active' : ''}`} style={{ background: color }} onClick={() => updateBox(selectedBox.id, () => ({ color }))} />)}
              <label className="dzSwatch dzSwatchCustom" title="自定义颜色"><input type="color" value={selectedBox.color} onChange={event => { const color = event.currentTarget.value; updateBox(selectedBox.id, () => ({ color })) }} /></label>
            </div>
          </div>
          <div className="dzField">对齐
            <div className="dzSegmented">
              {([['left', AlignLeft], ['center', AlignCenter], ['right', AlignRight]] as const).map(([align, Icon]) => <button key={align} type="button" aria-label={`对齐 ${align}`} aria-pressed={selectedBox.align === align} className={selectedBox.align === align ? 'is-active' : ''} onClick={() => updateBox(selectedBox.id, () => ({ align }))}><Icon size={14} /></button>)}
            </div>
          </div>
          <div className="dzField">字重
            <div className="dzSegmented">
              {([[400, '常规'], [500, '中等'], [700, '粗体']] as const).map(([weight, label]) => <button key={weight} type="button" aria-pressed={selectedBox.fontWeight === weight} className={selectedBox.fontWeight === weight ? 'is-active' : ''} onClick={() => updateBox(selectedBox.id, () => ({ fontWeight: weight }))}>{label}</button>)}
            </div>
          </div>
          <div className="dzFieldRow">
            <label className="dzField">X<NumberField value={selectedBox.x} min={0} max={100 - selectedBox.width} step={0.5} onChange={x => updateBox(selectedBox.id, () => ({ x }))} /></label>
            <label className="dzField">Y<NumberField value={selectedBox.y} min={0} max={98} step={0.5} onChange={y => updateBox(selectedBox.id, () => ({ y }))} /></label>
          </div>
          <label className="dzField dzWidthField">宽度
            <span className="dzWidthRow">
              <input type="range" min={6} max={100} step={1} value={selectedBox.width} onChange={event => { const width = clamp(Number(event.currentTarget.value), 6, 100); updateBox(selectedBox.id, () => ({ width })) }} />
              <span>{Math.round(selectedBox.width)}%</span>
            </span>
          </label>
          <p className="dzFieldHint">调窄会自动换行；宽度接近一个字时就是竖排效果。</p>
          <div className="dzActionRow">
            <button type="button" title="复制" onClick={() => duplicateBox(selectedBox)}><Copy size={14} /> 复制</button>
            <button type="button" title="置顶" onClick={() => setBoxes([...boxes.filter(box => box.id !== selectedBox.id), selectedBox])}><Layers size={14} /> 置顶</button>
            <button type="button" title="置底" onClick={() => setBoxes([selectedBox, ...boxes.filter(box => box.id !== selectedBox.id)])}><Layers size={14} /> 置底</button>
            <button type="button" className="is-danger" title="删除" onClick={() => removeBox(selectedBox.id)}><Trash2 size={14} /> 删除</button>
          </div>
        </> : <>
          <p className="dzHint">选择画布上的元素后可调整字体、颜色与位置。</p>
          <div className="dzField">页面底色
            <div className="dzSwatches">
              {['#f4efe6', '#ffffff', '#20252a', '#8c1c13'].map(color => <button key={color} type="button" aria-label={`底色 ${color}`} className={`dzSwatch${page.backgroundColor === color ? ' is-active' : ''}`} style={{ background: color }} onClick={() => updatePage(() => ({ backgroundColor: color }))} />)}
              <label className="dzSwatch dzSwatchCustom"><input type="color" value={page.backgroundColor || '#ffffff'} onChange={event => { const backgroundColor = event.currentTarget.value; updatePage(() => ({ backgroundColor })) }} /></label>
            </div>
          </div>
          <button type="button" className="dzDangerButton" onClick={() => { patch(current => ({ ...current, frontMatterPages: current.frontMatterPages.filter(item => item.id !== page.id), pageOrder: current.pageOrder.filter(key => key !== `page:${page.id}`) })); onBack() }}><Trash2 size={14} /> 删除此页</button>
        </>}
        <div className="dzTips">
          <h3>快捷操作</h3>
          <p>双击文字直接编辑 · 拖动移动 · 手柄缩放 · 方向键微调 · Delete 删除 · ⌘/Ctrl+D 复制</p>
        </div>
      </aside>
    </div>
  </div>
}
