// @vitest-environment jsdom
import '../novels/test-i18n'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const navigation = vi.hoisted(() => ({ openAppPage: vi.fn() }))
vi.mock('../../bridge/sdk', () => ({ getSDK: () => ({ onSave: () => () => {}, setState: async () => {} }), getSession: () => ({ state: {} }) }))
vi.mock('../../bridge/persistent-settings', async () => {
  const local = await import('../novels/work-export/settings')
  return { loadPersistedSettings: async (key: string, defaults: any) => local.loadWorkExportSettings(key, defaults), savePersistedSettings: async (key: string, value: any) => { local.saveWorkExportSettings(key, value, value.common.title) } }
})

const mocks = vi.hoisted(() => ({
  loadWorkExportManuscript: vi.fn(),
  getNovel: vi.fn(),
  listVolumes: vi.fn(),
  listChapterSummaries: vi.fn(),
  loadWorkExportBook: vi.fn(),
  prepareWorkExportAssets: vi.fn(),
  rebuildWorkBook: vi.fn(),
  renderWorkExportBlob: vi.fn(),
  renderWorkExportPdfBytes: vi.fn(),
  workExportFilename: vi.fn(),
  saveExportFile: vi.fn(),
}))

vi.mock('../../bridge/export-api', () => ({
  exportApi: {
    loadWorkExportManuscript: mocks.loadWorkExportManuscript,
    getNovel: mocks.getNovel,
    listVolumes: mocks.listVolumes,
    listChapterSummaries: mocks.listChapterSummaries,
  },
}))
vi.mock('../../lib/save-export', () => ({ saveExportFile: mocks.saveExportFile }))
vi.mock('../../lib/app-navigation', () => ({ openAppPage: navigation.openAppPage }))

vi.mock('./TypesetPreview', () => ({ TypesetPreview: () => <div data-testid="typeset-preview" /> }))
vi.mock('../novels/work-export/run-export', () => ({
  loadWorkExportBook: mocks.loadWorkExportBook,
  prepareWorkExportAssets: mocks.prepareWorkExportAssets,
  rebuildWorkBook: mocks.rebuildWorkBook,
  renderWorkExportBlob: mocks.renderWorkExportBlob,
  renderWorkExportPdfBytes: mocks.renderWorkExportPdfBytes,
  workExportFilename: mocks.workExportFilename,
}))

import { TypesetPage } from './TypesetPage'

const CHAPTERS = [
  { id: 'ch-1', title: '第一章 起因', synopsis: '开篇', word_count: 1200, volume_id: 'v-1' },
  { id: 'ch-2', title: '第二章 转折', synopsis: '', word_count: 900, volume_id: 'v-1' },
]

beforeEach(() => {
  window.localStorage.clear()
  mocks.getNovel.mockResolvedValue({
    id: 'novel-1',
    title: '测试合集',
    synopsis: '简介',
    workspace_kind: 'collection',
  })
  mocks.listVolumes.mockResolvedValue([{ id: 'v-1', title: '第一卷' }])
  mocks.listChapterSummaries.mockResolvedValue(CHAPTERS)
  mocks.loadWorkExportManuscript.mockImplementation(async (_novelId, scope) => ({
    novel_id: 'novel-1', title: scope.folder_path ?? '测试合集', synopsis: '简介',
    workspace_kind: scope.type === 'chapters' ? 'standalone' : 'collection',
    word_count: 2100,
    volumes: [{ path: 'v-1', parent_path: '', title: '第一卷', chapter_count: 2, word_count: 2100 }],
    chapters: CHAPTERS.filter(chapter => scope.type !== 'chapters' || scope.chapter_ids.includes(chapter.id))
      .map(chapter => ({ ...chapter, volume_path: 'v-1', content: '正文', updated_at: '' })),
  }))
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('TypesetPage', () => {
  it('opens a collection as a book and only offers document formats', async () => {
    render(<TypesetPage novelId="novel-1" title="测试合集" active={false} />)

    await waitFor(() => expect(screen.getByRole('heading', { name: '测试合集' })).toBeTruthy())
    expect(screen.getByText('文件夹')).toBeTruthy()
    expect(screen.getByText('流式章节预览')).toBeTruthy()
    expect(screen.getByText('已选 2 章 · 2,100 字')).toBeTruthy()

    expect(screen.getByText('PDF')).toBeTruthy()
    expect(screen.getByText('Word')).toBeTruthy()
    expect(screen.getByText('EPUB')).toBeTruthy()
    expect(screen.getByText('HTML')).toBeTruthy()
    expect(screen.queryByText('PNG 长图')).toBeNull()
    expect(screen.queryByText('PNG 海报')).toBeNull()
  })

  it('loads a single article as the only chapter', async () => {
    mocks.loadWorkExportManuscript.mockResolvedValue({
      novel_id: 'novel-1', title: '长文', synopsis: '', workspace_kind: 'standalone', word_count: 5000,
      volumes: [], chapters: [{ id: '书稿/长文.md', title: '长文', synopsis: '', word_count: 5000, volume_path: '', content: '长文正文', updated_at: '' }],
    })
    render(<TypesetPage filePath="书稿/长文.md" active={false} />)
    await waitFor(() => expect(mocks.loadWorkExportManuscript).toHaveBeenCalledWith('', { type: 'chapters', chapter_ids: ['书稿/长文.md'] }))
    expect(await screen.findByRole('heading', { name: '长文' })).toBeTruthy()
    expect(screen.getByText('单篇')).toBeTruthy()
  })

  it('shows eight templates with a separate preview image for every layout', async () => {
    render(<TypesetPage folderPath="书稿" title="测试合集" active={false} />)
    await screen.findByRole('heading', { name: '书稿' })
    const cards = Array.from(document.querySelectorAll<HTMLButtonElement>('.typesetTemplateCard'))
    const previews = cards.map(card => card.querySelector<HTMLImageElement>('.typesetTemplateSample')?.getAttribute('src'))
    expect(cards).toHaveLength(8)
    expect(previews.every(Boolean)).toBe(true)
    expect(new Set(previews).size).toBe(8)
    for (const template of ['旁注书', '诗文集', '双栏资料']) {
      expect(cards.some(card => card.textContent?.includes(template))).toBe(true)
    }
  })

  it('keeps the selected template when switching all export formats', async () => {
    render(<TypesetPage folderPath="书稿" title="测试合集" />)
    const template = await screen.findByRole('button', { name: /^图文书/ })
    fireEvent.click(template)
    for (const label of ['PDF', 'Word', 'EPUB', 'HTML']) {
      fireEvent.click(screen.getByRole('button', { name: new RegExp('^' + label) }))
      expect(template.getAttribute('aria-pressed')).toBe('true')
      expect(screen.getByRole('button', { name: /^长篇小说/ }).getAttribute('aria-pressed')).toBe('false')
    }
  })

  it('returns to folder selection and keeps book structure even with one chapter', async () => {
    mocks.loadWorkExportManuscript.mockResolvedValueOnce({novel_id:'w',title:'单章书稿',synopsis:'',workspace_kind:'standalone',word_count:1200,volumes:[],chapters:[{...CHAPTERS[0],volume_path:'',content:'正文',updated_at:''}]})
    render(<TypesetPage folderPath="单章书稿" active={false} />)
    await screen.findByRole('heading',{name:'单章书稿'})
    expect(screen.getByText('文件夹')).toBeTruthy()
    expect(screen.getByText('已选 1 章 · 1,200 字')).toBeTruthy()
    expect(screen.queryByText('打开图片设计器')).toBeNull()
    fireEvent.click(screen.getByRole('button',{name:'返回创作区'}))
    expect(navigation.openAppPage).toHaveBeenCalledWith('novels',{novelId:'w',folderPath:'单章书稿',title:'单章书稿'})
  })

  it('reports a missing work instead of rendering an empty studio', async () => {
    render(<TypesetPage active={false} />)
    expect(screen.getByText('没有指定要排版的作品')).toBeTruthy()
  })

  it.each(['', '书稿/第二部'])('opens folder %s as a book without requiring a novel ID', async (folderPath) => {
    render(<TypesetPage folderPath={folderPath} active={false} />)
    await waitFor(() => expect(screen.getByText('已选 2 章 · 2,100 字')).toBeTruthy())
    expect(mocks.loadWorkExportManuscript).toHaveBeenCalledWith('', { type: 'all', folder_path: folderPath })
    expect(mocks.getNovel).not.toHaveBeenCalled()
    expect(screen.getByText('文件夹')).toBeTruthy()
  })

  it('exports HTML through the native save path using HTML assets', async () => {
    mocks.loadWorkExportBook.mockResolvedValue({ manuscript: { chapters: [] }, book: { chapters: [] } })
    mocks.rebuildWorkBook.mockReturnValue({ chapters: [] })
    mocks.prepareWorkExportAssets.mockResolvedValue({ images: new Map(), mermaid: new Map(), formulas: new Map(), all: [], warnings: [] })
    const blob = new Blob(['<!DOCTYPE html>'], { type: 'text/html' })
    mocks.renderWorkExportBlob.mockResolvedValue(blob)
    mocks.workExportFilename.mockReturnValue('第一章.html')
    mocks.saveExportFile.mockImplementationOnce(async (_filename, generate) => {
      expect(await generate()).toBe(blob)
      return { path: '/exports/第一章.html', cancelled: false }
    })
    render(<TypesetPage folderPath="书稿" active={false} />)
    await screen.findByRole('heading', { name: '书稿' })
    fireEvent.click(screen.getByRole('button', { name: /^图文书/ }))
    fireEvent.click(screen.getByRole('button', { name: /^HTML/ }))
    fireEvent.click(screen.getByRole('button', { name: '导出 HTML' }))
    await waitFor(() => expect(mocks.renderWorkExportBlob).toHaveBeenCalled())
    expect(mocks.saveExportFile.mock.calls[0][0]).toBe('第一章.html')
    expect(mocks.prepareWorkExportAssets).toHaveBeenCalledWith(expect.objectContaining({ target: 'html', imageProfile: 'full' }))
    expect(mocks.renderWorkExportBlob).toHaveBeenCalledWith(expect.objectContaining({ format: 'html', settings: expect.objectContaining({ templateId: 'bookly-modern' }) }))
  })

  it('chooses the PDF destination before compiling and shows the actual write stage', async () => {
    const selection = Promise.withResolvers<void>()
    const compilation = Promise.withResolvers<Blob>()
    const save = Promise.withResolvers<void>()
    mocks.loadWorkExportBook.mockResolvedValue({ manuscript: { chapters: [] }, book: { chapters: [] } })
    mocks.rebuildWorkBook.mockReturnValue({ chapters: [] })
    mocks.prepareWorkExportAssets.mockResolvedValue({ images: new Map(), mermaid: new Map(), formulas: new Map(), all: [], warnings: [] })
    mocks.workExportFilename.mockReturnValue('长篇.pdf')
    mocks.renderWorkExportBlob.mockImplementationOnce(({ report }) => {
      report({ stage: 'compile', percent: 75, message: '正在编译 PDF…' })
      return compilation.promise
    })
    mocks.saveExportFile.mockImplementationOnce(async (_filename, generate, onWrite) => {
      await selection.promise
      const blob = await generate()
      onWrite(0, blob.size)
      await save.promise
      return { path: '/exports/长篇.pdf', cancelled: false }
    })

    render(<TypesetPage folderPath="书稿" active={false} />)
    fireEvent.click(await screen.findByRole('button', { name: /^PDF/ }))
    fireEvent.click(screen.getByRole('button', { name: '导出 PDF' }))
    expect(screen.getByText('等待选择保存位置…')).toBeTruthy()
    expect(mocks.saveExportFile.mock.calls[0][0]).toBe('长篇.pdf')
    expect(mocks.prepareWorkExportAssets).not.toHaveBeenCalled()
    expect(mocks.renderWorkExportBlob).not.toHaveBeenCalled()

    await act(async () => selection.resolve())
    expect(screen.getByText('正在编译 PDF…')).toBeTruthy()
    expect(screen.queryByText('等待选择保存位置…')).toBeNull()
    await act(async () => compilation.resolve(new Blob(['%PDF-'], { type: 'application/pdf' })))
    expect(screen.getByText('正在写入文件…')).toBeTruthy()
    await act(async () => save.resolve())
    expect(screen.getByText(/已保存到.*长篇\.pdf/)).toBeTruthy()
  })

  it('skips PDF generation when the native picker is cancelled', async () => {
    mocks.workExportFilename.mockReturnValue('长篇.pdf')
    mocks.saveExportFile.mockResolvedValueOnce({ cancelled: true })
    render(<TypesetPage folderPath="书稿" active={false} />)
    fireEvent.click(await screen.findByRole('button', { name: /^PDF/ }))
    fireEvent.click(screen.getByRole('button', { name: '导出 PDF' }))
    expect(await screen.findByText('已取消保存')).toBeTruthy()
    expect(mocks.renderWorkExportBlob).not.toHaveBeenCalled()
  })

  it('opens a selected chapter at the body and can preview the whole book', async () => {
    mocks.loadWorkExportBook.mockResolvedValue({ manuscript: { chapters: [] }, book: { chapters: [] } })
    mocks.rebuildWorkBook.mockReturnValue({ chapters: [] })
    mocks.prepareWorkExportAssets.mockResolvedValue({ images: new Map(), mermaid: new Map(), formulas: new Map(), all: [], warnings: [] })
    mocks.renderWorkExportPdfBytes.mockResolvedValue(new Uint8Array([0x25, 0x50, 0x44, 0x46]))

    render(<TypesetPage folderPath="书稿" active />)
    fireEvent.click(await screen.findByRole('button', { name: /^PDF/ }))
    expect(screen.getByRole('button', { name: /^基础 A4/ })).toBeTruthy()
    expect(screen.queryByText('结构与内容')).toBeNull()
    expect(screen.queryByLabelText(/跳过空章/)).toBeNull()
    expect(screen.getByText('内容排序')).toBeTruthy()
    expect(screen.getByText('自定义页面')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /^中文书稿/ }))
    expect(screen.queryByText('选择页眉标志')).toBeNull()
    fireEvent.change(screen.getByLabelText('预览章节'), { target: { value: CHAPTERS[1].id } })
    await waitFor(() => expect(mocks.loadWorkExportBook).toHaveBeenLastCalledWith(expect.objectContaining({ previewChapterId: CHAPTERS[1].id })))
    await waitFor(() => expect(mocks.renderWorkExportPdfBytes).toHaveBeenCalled())
    expect(mocks.renderWorkExportPdfBytes).toHaveBeenLastCalledWith(expect.objectContaining({
      chapterPreview: true,
    }))

    fireEvent.click(screen.getByRole('button', { name: '整本预览' }))
    await waitFor(() => expect(mocks.loadWorkExportBook).toHaveBeenLastCalledWith(expect.objectContaining({ previewChapterId: undefined })))
    await waitFor(() => expect(mocks.renderWorkExportPdfBytes).toHaveBeenLastCalledWith(expect.objectContaining({
      chapterPreview: false,
    })))
  })

  it('opens the cover designer from its row title instead of a separate entry', async () => {
    mocks.loadWorkExportBook.mockResolvedValue({ manuscript: { chapters: [] }, book: { chapters: [] } })
    mocks.rebuildWorkBook.mockReturnValue({ chapters: [] })
    mocks.prepareWorkExportAssets.mockResolvedValue({ images: new Map(), mermaid: new Map(), formulas: new Map(), all: [], warnings: [] })
    mocks.renderWorkExportPdfBytes.mockResolvedValue(new Uint8Array([0x25, 0x50, 0x44, 0x46]))

    render(<TypesetPage folderPath="书稿" active />)
    fireEvent.click(await screen.findByRole('button', { name: '编辑 封面' }))
    expect(await screen.findByDisplayValue('封面')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '编辑 封面' })).toBeNull()
  })

  it('edits page text in the inspector without crashing', async () => {
    mocks.loadWorkExportBook.mockResolvedValue({ manuscript: { chapters: [] }, book: { chapters: [] } })
    mocks.rebuildWorkBook.mockReturnValue({ chapters: [] })
    mocks.prepareWorkExportAssets.mockResolvedValue({ images: new Map(), mermaid: new Map(), formulas: new Map(), all: [], warnings: [] })
    mocks.renderWorkExportPdfBytes.mockResolvedValue(new Uint8Array([0x25, 0x50, 0x44, 0x46]))

    render(<TypesetPage folderPath="书稿" active />)
    fireEvent.click(await screen.findByRole('button', { name: '编辑 封面' }))
    const box = document.querySelector('.dzBox')
    expect(box).toBeTruthy()
    fireEvent.pointerDown(box!)
    const text = await screen.findByLabelText('文字')
    fireEvent.change(text, { target: { value: '新的书名' } })
    expect((text as HTMLTextAreaElement).value).toBe('新的书名')
    fireEvent.change(screen.getByLabelText('页面名称'), { target: { value: '扉页' } })
    expect(screen.getByDisplayValue('扉页')).toBeTruthy()

    fireEvent.doubleClick(document.querySelector('.dzBox')!)
    const editor = document.querySelector('.dzBoxEditor') as HTMLTextAreaElement
    expect(editor).toBeTruthy()
    fireEvent.change(editor, { target: { value: '画布改名' } })
    expect(editor.value).toBe('画布改名')
    fireEvent.blur(editor)
    expect(screen.getAllByText('画布改名').length).toBeGreaterThan(0)

    fireEvent.doubleClick(document.querySelector('.dzBox')!)
    const markdownEditor = document.querySelector('.dzBoxEditor') as HTMLTextAreaElement
    fireEvent.change(markdownEditor, { target: { value: '# 标题\n**粗体**' } })
    fireEvent.blur(markdownEditor)
    expect(document.querySelector('.dzMdHeading')?.textContent).toBe('标题')
    expect(document.querySelector('.dzMarkdown strong')?.textContent).toBe('粗体')

    fireEvent.change(screen.getByLabelText(/宽度/), { target: { value: '10' } })
    expect((document.querySelector('.dzBox') as HTMLElement).style.width).toBe('10%')
    expect(screen.getByText('10%')).toBeTruthy()

    const fontSize = screen.getByLabelText('字号') as HTMLInputElement
    fireEvent.change(fontSize, { target: { value: '' } })
    expect(fontSize.value).toBe('')
    fireEvent.change(fontSize, { target: { value: '4' } })
    expect(fontSize.value).toBe('4')
    fireEvent.change(fontSize, { target: { value: '42' } })
    fireEvent.blur(fontSize)
    expect(fontSize.value).toBe('42')
    fireEvent.change(fontSize, { target: { value: '999' } })
    fireEvent.blur(fontSize)
    expect(fontSize.value).toBe('160')
  })

  it('deletes a page from the content order list', async () => {
    mocks.loadWorkExportBook.mockResolvedValue({ manuscript: { chapters: [] }, book: { chapters: [] } })
    mocks.rebuildWorkBook.mockReturnValue({ chapters: [] })
    mocks.prepareWorkExportAssets.mockResolvedValue({ images: new Map(), mermaid: new Map(), formulas: new Map(), all: [], warnings: [] })
    mocks.renderWorkExportPdfBytes.mockResolvedValue(new Uint8Array([0x25, 0x50, 0x44, 0x46]))

    render(<TypesetPage folderPath="书稿" active />)
    fireEvent.click(await screen.findByRole('button', { name: '删除 封面' }))
    expect(screen.queryByRole('button', { name: '编辑 封面' })).toBeNull()
    expect(screen.queryByRole('button', { name: '删除 封面' })).toBeNull()
  })

  it('opens a new custom page in the designer and returns to the preview', async () => {
    mocks.loadWorkExportBook.mockResolvedValue({ manuscript: { chapters: [] }, book: { chapters: [] } })
    mocks.rebuildWorkBook.mockReturnValue({ chapters: [] })
    mocks.prepareWorkExportAssets.mockResolvedValue({ images: new Map(), mermaid: new Map(), formulas: new Map(), all: [], warnings: [] })
    mocks.renderWorkExportPdfBytes.mockResolvedValue(new Uint8Array([0x25, 0x50, 0x44, 0x46]))

    render(<TypesetPage folderPath="书稿" active />)
    fireEvent.click(await screen.findByRole('button', { name: '添加自定义页' }))
    expect(await screen.findByText('返回版本预览')).toBeTruthy()
    expect(screen.getByLabelText('页面名称')).toBeTruthy()
    expect(screen.getByRole('button', { name: '添加文本框' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /返回版本预览/ }))
    expect(await screen.findByText('内容排序')).toBeTruthy()
    expect(screen.getAllByText('自定义页').length).toBeGreaterThan(0)
  })

  it('inserts a custom page after the order row whose plus was clicked', async () => {
    mocks.loadWorkExportBook.mockResolvedValue({ manuscript: { chapters: [] }, book: { chapters: [] } })
    mocks.rebuildWorkBook.mockReturnValue({ chapters: [] })
    mocks.prepareWorkExportAssets.mockResolvedValue({ images: new Map(), mermaid: new Map(), formulas: new Map(), all: [], warnings: [] })
    mocks.renderWorkExportPdfBytes.mockResolvedValue(new Uint8Array([0x25, 0x50, 0x44, 0x46]))

    render(<TypesetPage folderPath="书稿" active />)
    fireEvent.click(await screen.findByRole('button', { name: '在 第一章 起因 后添加自定义页' }))
    expect(await screen.findByText('返回版本预览')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /返回版本预览/ }))
    const rows = Array.from(document.querySelectorAll('.typesetOrderRow .typesetOrderTitle')).map(node => node.textContent)
    const chapterIndex = rows.indexOf('第一章 起因')
    expect(chapterIndex).toBeGreaterThan(-1)
    expect(rows[chapterIndex + 1]).toBe('自定义页')
  })

  it('previews through the PDF-bytes path with reduced pictures', async () => {
    mocks.loadWorkExportBook.mockResolvedValue({ manuscript: { chapters: [] }, book: { chapters: [] } })
    mocks.rebuildWorkBook.mockReturnValue({ chapters: [] })
    mocks.prepareWorkExportAssets.mockResolvedValue({
      images: new Map(),
      mermaid: new Map(),
      formulas: new Map(),
      all: [],
      warnings: [],
    })
    mocks.renderWorkExportPdfBytes.mockResolvedValue(new Uint8Array([0x25, 0x50, 0x44, 0x46]))

    render(<TypesetPage folderPath="书稿" active />)
    fireEvent.click(await screen.findByRole('button', { name: /^PDF/ }))

    await waitFor(() => expect(mocks.renderWorkExportPdfBytes).toHaveBeenCalled(), { timeout: 4000 })
    expect(mocks.prepareWorkExportAssets).toHaveBeenCalledWith(
      expect.objectContaining({ target: 'pdf', imageProfile: 'preview' }),
    )
    expect(mocks.renderWorkExportBlob).not.toHaveBeenCalled()
    expect(mocks.saveExportFile).not.toHaveBeenCalled()
  })
})
