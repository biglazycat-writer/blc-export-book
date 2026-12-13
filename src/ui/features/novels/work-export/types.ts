import type { WorkExportFormat } from '../../../types/models'

export type { WorkExportFormat }

export type BookTemplateId =
  | 'basic-a4' | 'songting-book' | 'neat-book' | 'wonderous-book' | 'bookly-modern'
  | 'tufte-book' | 'memoir-verse' | 'charged-ieee'

export type WorkExportPaper = 'a6' | 'a5' | 'a4' | 'b5' | '16k'

export interface WorkExportMargins {
  top: number
  right: number
  bottom: number
  left: number
}

/** PDF margins are mirrored for print: inside is the binding side. */
export interface PdfMargins {
  top: number
  inside: number
  bottom: number
  outside: number
}

export interface WorkExportCommonSettings {
  title: string
  subtitle: string
  author: string
  language: string
  publisher: string
  isbn: string
  publicationDate: string
  description: string
  rights: string
  keywords: string
  filename: string
}

export interface WorkExportContentSettings {
  scopeType: 'all' | 'chapters'
  chapterIds: string[]
  /**
   * 手工调整过的文章顺序（章节 id 列表）。空数组表示使用默认顺序——后端返回的
   * 创建时间序。列表之外的章节按稿件原顺序排在末尾。
   */
  chapterOrder: string[]
}

export type PageRuleStyle = 'none' | 'solid' | 'dashed' | 'double'
export type PageBandSlot = 'left' | 'center' | 'right'
export type PageNumberFormat = 'x' | 'x-of-y' | 'page-x' | 'page-x-of-y'

/** 页眉与页脚共用的三段式布局。`{title}` 等占位符在渲染时替换。 */
export interface PageBandSettings {
  enabled: boolean
  left: string
  center: string
  right: string
  separator: PageRuleStyle
  /** 封面、扉页、版权页、目录等前置页不显示这条边栏。 */
  hideOnFrontMatter: boolean
}

export interface PageHeaderSettings extends PageBandSettings {}

export interface PageFooterSettings extends PageBandSettings {
  pageNumberPosition: PageBandSlot
  pageNumberFormat: PageNumberFormat
}

/** 封面素材保存在本次排版会话与本地设置里。 */
export interface WorkExportBrandingSettings {
  /** 旧版兼容字段；新界面使用 cover.backgroundDataUrl。 */
  coverDataUrl: string
  coverName: string
}

export type CoverTextAlign = 'left' | 'center' | 'right'

/** 封面画布中的一个可拖动文本框，坐标均为画布百分比。 */
export interface CoverTextBox {
  id: string
  text: string
  x: number
  y: number
  width: number
  fontFamily: string
  fontSize: number
  color: string
  fontWeight: 400 | 500 | 600 | 700
  align: CoverTextAlign
  lineHeight: number
}

export interface WorkExportCoverDesign {
  enabled: boolean
  materialId?: BookTemplateId
  backgroundDataUrl: string
  backgroundName: string
  backgroundColor: string
  textBoxes: CoverTextBox[]
}

export type FrontMatterPageKind = 'title' | 'copyright' | 'synopsis' | 'author' | 'custom' | 'blank'

/** 用户可自由添加、排序的正文前页面。 */
export interface FrontMatterPage {
  id: string
  kind: FrontMatterPageKind
  title: string
  content: string
  enabled: boolean
  showHeader: boolean
  showFooter: boolean
  textBoxes?: CoverTextBox[]
  /** Page design surface: every page can carry a background and positioned text. */
  backgroundColor?: string
  backgroundDataUrl?: string
  backgroundName?: string
  materialId?: BookTemplateId
}

export interface EpubExportSettings {
  templateId: BookTemplateId
  pageOrder?: string[]
  paragraphIndent: 0 | 2
  chapterPageBreak: boolean
  coverDesign?: WorkExportCoverDesign
  frontMatterPages?: FrontMatterPage[]
  includeCover: boolean
  includeTitlePage: boolean
  includeCopyright: boolean
  includeSynopsisPage: boolean
}

export interface DocxExportSettings {
  templateId: BookTemplateId
  pageOrder?: string[]
  paper: WorkExportPaper
  marginsMm: WorkExportMargins
  bodyFont: string
  bodySizePt: number
  lineSpacing: number
  firstLineIndentChars: 0 | 2
  coverDesign?: WorkExportCoverDesign
  frontMatterPages?: FrontMatterPage[]
  includeCover: boolean
  includeTitlePage: boolean
  includeCopyright: boolean
  includeToc: boolean
  header: PageHeaderSettings
  footer: PageFooterSettings
  chapterPageBreak: boolean
  includeSynopsis: boolean
}

export interface PdfExportSettings {
  templateId: BookTemplateId
  pageOrder?: string[]
  paper: WorkExportPaper
  marginsMm: PdfMargins
  gutterMm: number
  bodyFont: string
  bodySizePt: number
  lineSpacing: number
  firstLineIndentChars: 0 | 2
  justify: boolean
  coverDesign?: WorkExportCoverDesign
  frontMatterPages?: FrontMatterPage[]
  includeCover: boolean
  includeTitlePage: boolean
  includeCopyright: boolean
  includeToc: boolean
  header: PageHeaderSettings
  footer: PageFooterSettings
  chapterStart: 'next' | 'recto'
  watermark: string
}

export interface WorkExportSettings {
  lastFormat: WorkExportFormat
  templateId: BookTemplateId
  common: WorkExportCommonSettings
  content: WorkExportContentSettings
  branding: WorkExportBrandingSettings
  cover: WorkExportCoverDesign
  frontMatterPages: FrontMatterPage[]
  pageOrder: string[]
}

/** Stored settings migration input: every section may be a partial object. */
export interface WorkExportSettingsPatch {
  lastFormat?: WorkExportFormat
  templateId?: BookTemplateId
  common?: Partial<WorkExportCommonSettings>
  content?: Partial<WorkExportContentSettings>
  branding?: Partial<WorkExportBrandingSettings>
  cover?: Partial<WorkExportCoverDesign>
  frontMatterPages?: FrontMatterPage[]
  pageOrder?: string[]
}

export interface WorkExportCover {
  /** Data URL as chosen by the user. Never written to localStorage. */
  dataUrl: string
  name: string
  width: number
  height: number
  warning?: string
}

export interface BookMetadata {
  title: string
  subtitle: string
  author: string
  language: string
  publisher: string
  isbn: string
  publicationDate: string
  description: string
  rights: string
  keywords: string[]
}

export interface BookContentOptions {
  includeVolumeTitles: boolean
  includeChapterSynopsis: boolean
  includeToc: boolean
  preserveVerseLines?: boolean
}

export interface BookChapter {
  id: string
  volumePath: string
  volumeTitle: string
  title: string
  synopsis: string
  doc: Record<string, unknown>
  wordCount: number
  updatedAt: string
  empty: boolean
}

export interface BookVolume {
  path: string
  parentPath: string
  title: string
  depth: number
  chapters: BookChapter[]
}

export interface WorkBookModel {
  standalone?: boolean
  meta: BookMetadata
  options: BookContentOptions
  chapters: BookChapter[]
  volumes: BookVolume[]
  /** Root-path chapters are not assigned to any volume. */
  rootChapters: BookChapter[]
  wordCount: number
}

export interface ExportAsset {
  id: string
  fileName: string
  mime: string
  bytes: Uint8Array
  width: number
  height: number
}

export type BookAssetTarget = 'docx' | 'epub' | 'pdf' | 'html'

export interface BookAssets {
  /** Original `src` → normalized asset. */
  images: Map<string, ExportAsset>
  /** Mermaid source text → PNG asset. */
  mermaid: Map<string, ExportAsset>
  /** Formula cache key → PNG asset. */
  formulas: Map<string, ExportAsset>
  /** Every asset that must be written into the package, without duplicates. */
  all: ExportAsset[]
  warnings: string[]
}

export type WorkExportStage = 'reading' | 'assets' | 'chapters' | 'compile' | 'save'

export interface WorkExportProgressUpdate {
  stage: WorkExportStage
  percent: number
  message: string
}

export type WorkExportProgressReporter = (update: WorkExportProgressUpdate) => void
