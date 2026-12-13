import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react'
import type { ChapterSummary } from '../../types/models'
import { BOOK_TEMPLATES } from '../novels/work-export/book-templates'
import { orderedBookItems } from '../novels/work-export/book-structure'
import type { BookTemplateId, WorkExportFormat, WorkExportSettings } from '../novels/work-export/types'

export type TypesetFormat = WorkExportFormat
const previews = import.meta.glob<string>('./template-previews/*.webp', { eager: true, query: '?url', import: 'default' })

export function TypesetSettings({ settings, chapters, disabled, patch, onDesign }: {
  settings: WorkExportSettings
  chapters: ChapterSummary[]
  disabled: boolean
  patch: (update: (settings: WorkExportSettings) => WorkExportSettings) => void
  onDesign: (key: string) => void
}) {
  const { t } = useTranslation('novels')
  const items = orderedBookItems(settings, chapters)
  const move = (index: number, delta: number) => {
    const keys = items.map(item => item.key)
    const currentKey = items[index]?.key
    const from = keys.indexOf(currentKey)
    const target = from + delta
    if (from < 0 || target < 0 || target >= keys.length) return
    ;[keys[from], keys[target]] = [keys[target], keys[from]]
    patch(current => ({ ...current, pageOrder: keys, content: { ...current.content, chapterOrder: keys.filter(key => key.startsWith('chapter:')).map(key => key.slice(8)) } }))
  }

  // Inserting from an order row keeps the new page exactly where the plus sits,
  // instead of appending it after every existing page.
  const addPage = (afterKey?: string) => {
    const id = crypto.randomUUID()
    const page = {
      id, kind: 'custom' as const, title: '自定义页', content: '自定义页\n在此输入正文', enabled: true, showHeader: false, showFooter: false,
      textBoxes: [
        { id: `${id}-title`, text: '自定义页', x: 15, y: 22, width: 70, fontFamily: 'Noto Serif SC', fontSize: 26, color: '#20252a', fontWeight: 700 as const, align: 'center' as const, lineHeight: 1.3 },
        { id: `${id}-body`, text: '在此输入正文', x: 15, y: 36, width: 70, fontFamily: 'Noto Serif SC', fontSize: 16, color: '#20252a', fontWeight: 400 as const, align: 'left' as const, lineHeight: 1.5 },
      ],
    }
    patch(current => {
      const keys = orderedBookItems(current, chapters).map(item => item.key)
      const anchor = afterKey ? keys.indexOf(afterKey) : -1
      keys.splice(anchor >= 0 ? anchor + 1 : keys.length, 0, `page:${id}`)
      return {
        ...current,
        frontMatterPages: [...current.frontMatterPages, page],
        pageOrder: keys,
        content: { ...current.content, chapterOrder: keys.filter(key => key.startsWith('chapter:')).map(key => key.slice(8)) },
      }
    })
    onDesign(`page:${id}`)
  }

  const removePage = (key: string) => {
    if (!key.startsWith('page:')) return
    const id = key.slice(5)
    patch(current => ({
      ...current,
      frontMatterPages: current.frontMatterPages.filter(page => page.id !== id),
      pageOrder: current.pageOrder.filter(item => item !== key),
    }))
  }

  return <aside className="typesetSettingsPane typesetBookSidebar">
    <section className="typesetTemplates">
      <h2>主题</h2>
      <div className="typesetTemplateGrid">
        {(Object.keys(BOOK_TEMPLATES) as BookTemplateId[]).map(id => <button className="typesetTemplateCard" key={id} type="button" aria-pressed={settings.templateId === id} disabled={disabled} onClick={() => patch(current => ({ ...current, templateId: id }))}>
          <img className="typesetTemplateSample" src={previews[`./template-previews/${id}.webp`]} alt="" width="384" height="256" />
          <span className="typesetTemplateName"><strong>{t(`typeset.templates.${id}.name`)}</strong></span>
          <span className="typesetTemplateDescription">{t(`typeset.templates.${id}.description`)}</span>
        </button>)}
      </div>
    </section>

    <section className="typesetSidebarSection">
      <h2>自定义页面</h2>
      <button type="button" className="lbBtn" disabled={disabled} onClick={() => addPage()}><Plus size={14} /> 添加自定义页</button>
      <p className="typesetFieldHint">封面与已有页面在下方排序列表里点标题即可编辑。</p>
    </section>

    <section className="typesetSidebarSection">
      <h2>内容排序</h2>
      <p className="typesetFieldHint">所有页面和章节一起排序，导出按这里的顺序输出。</p>
      <ol className="typesetOrderList">
        {items.map((item, index) => <li className="typesetOrderRow" key={item.key}>
          <span className="typesetOrderIndex">{index + 1}</span>
          {item.kind === 'chapter'
            ? <span className="typesetOrderTitle" title={item.title}>{item.title}</span>
            : <button type="button" className="typesetOrderTitle typesetOrderTitleButton" title={`编辑 ${item.title}`} aria-label={`编辑 ${item.title}`} disabled={disabled} onClick={() => onDesign(item.key)}>{item.title}</button>}
          <span className="typesetOrderActions">
            <button type="button" aria-label={`上移 ${item.title}`} disabled={disabled || index === 0} onClick={() => move(index, -1)}><ArrowUp size={14} /></button>
            <button type="button" aria-label={`下移 ${item.title}`} disabled={disabled || index === items.length - 1} onClick={() => move(index, 1)}><ArrowDown size={14} /></button>
            <button type="button" className="typesetOrderAdd" aria-label={`在 ${item.title} 后添加自定义页`} title="在此处添加自定义页" disabled={disabled} onClick={() => addPage(item.key)}><Plus size={14} /></button>
            {item.kind === 'page' ? <button type="button" className="typesetOrderDelete" aria-label={`删除 ${item.title}`} title="删除页面" disabled={disabled} onClick={() => removePage(item.key)}><Trash2 size={14} /></button> : null}
          </span>
        </li>)}
      </ol>
    </section>
  </aside>
}
