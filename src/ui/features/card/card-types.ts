/**
 * Card export domain model.
 *
 * Cards are a separate pipeline from book export: they never reuse
 * `WorkExportSettings`, the page list, or the book renderer. Everything here is
 * self-contained so the two features can evolve independently.
 */

export type CardRatioId =
  | '3:4' | '4:5' | '1:1' | '9:16' | '16:9'
  | '3:2' | '4:3' | '5:2' | '2.35:1' | 'og' | 'auto'

export interface CardRatio {
  id: CardRatioId
  label: string
  /** Platforms this size is meant for, shown in the size picker. */
  hint: string
  /** Base canvas width in CSS pixels. Export scales this by 1x or 2x. */
  width: number
  /** Base canvas height; `null` means the page grows with its content. */
  height: number | null
}

export type CardFormat = 'png' | 'webp' | 'jpeg'
export type CardPadding = 'compact' | 'normal' | 'airy'
export type CardAlign = 'left' | 'center'
export type CardPagination = 'auto' | 'manual'
export type CardHighlight = 'pill' | 'marker' | 'underline' | 'none'
export type CardFontId = 'auto' | 'serif' | 'wenkai' | 'display' | 'sans' | 'zhuque' | 'pangmen' | 'dakai' | 'misans'

export interface CardBackground {
  mode: 'theme' | 'solid' | 'gradient'
  color?: string
  from?: string
  to?: string
  angle?: number
}

export interface CardAuthor {
  name: string
  handle: string
  seal: string
}

export interface CardSettings {
  ratio: CardRatioId
  themeId: string
  fontId: CardFontId
  /** Multiplier applied on top of the theme's base body size. */
  fontScale: number
  lineHeight: number
  /** In em units. Negative values tighten CJK text. */
  letterSpacing: number
  align: CardAlign
  padding: CardPadding
  background: CardBackground
  highlight: CardHighlight
  author: CardAuthor
  showFooter: boolean
  showPageNumber: boolean
  pagination: CardPagination
  exportScale: 1 | 2
  format: CardFormat
  /** WebP/JPEG quality in 0..1. */
  quality: number
}

/* ------------------------------------------------------------------ */
/* Parsed document                                                     */
/* ------------------------------------------------------------------ */

export interface CardRun {
  text: string
  bold?: boolean
  italic?: boolean
  code?: boolean
  strike?: boolean
  highlight?: boolean
  link?: boolean
  /** LaTeX source when the run is an inline formula. */
  math?: string
}

export type CardCalloutTone = 'tip' | 'note' | 'warn'

export type CardBlock =
  | { kind: 'heading'; level: 1 | 2 | 3; runs: CardRun[] }
  | { kind: 'paragraph'; runs: CardRun[] }
  | { kind: 'quote'; runs: CardRun[] }
  | { kind: 'callout'; tone: CardCalloutTone; title: string; runs: CardRun[] }
  | { kind: 'list'; ordered: boolean; start: number; depth: number; checked?: boolean; runs: CardRun[] }
  | { kind: 'code'; lang: string; lines: string[] }
  | { kind: 'math'; latex: string }
  | { kind: 'table'; headers: CardRun[][]; align: Array<'left' | 'center' | 'right'>; rows: CardRun[][][] }
  | { kind: 'image'; src: string; alt: string }
  | { kind: 'divider' }
  | { kind: 'pagebreak' }

export interface CardDocument {
  blocks: CardBlock[]
  /** First heading or leading paragraph text, used as the export file name. */
  title: string
}

/* ------------------------------------------------------------------ */
/* Layout                                                              */
/* ------------------------------------------------------------------ */

export interface CardToken {
  text: string
  space: boolean
  run: CardRun
}

export interface CardLine {
  tokens: CardToken[]
  width: number
  /** Left offset inside the block content box. */
  indent: number
}

export type LaidBlockKind = CardBlock['kind']

export interface LaidBlock {
  kind: LaidBlockKind
  /** Gap above/below the block, in px. */
  gapBefore: number
  gapAfter: number
  /** Total height including padding but excluding gaps. */
  height: number
  /** Horizontal inset for content inside the block (callout/quote/code). */
  inset: number
  /** Vertical inset for content inside the block. */
  insetY: number
  lines: LaidLine[]
  background?: string
  borderColor?: string
  borderWidth?: number
  /** Draw a vertical accent bar on the left edge. */
  bar?: boolean
  radius?: number
  /** `code` blocks are painted as a surface with mono type. */
  code?: boolean
  /** Table geometry; only present for `table` blocks. */
  table?: LaidTable
  /** Image source for `image` blocks. */
  image?: { src: string; width: number; height: number }
}

export interface LaidLine {
  tokens: CardToken[]
  width: number
  /** Left position relative to the owning block's outer box. */
  x: number
  /** Top position relative to the owning block's outer box. */
  y: number
  height: number
  /** Distance from the line top to the text baseline. */
  baseline: number
  family: string
  size: number
  weight: number
  italic: boolean
  color: string
  /** Optional bullet/number drawn before the line. */
  marker?: string
  markerFamily?: string
  markerSize?: number
  markerColor?: string
  markerWidth?: number
  letterSpacing: number
}

export interface LaidCell {
  lines: LaidLine[]
  x: number
  width: number
  align: 'left' | 'center' | 'right'
}

export interface LaidTable {
  columns: number
  columnWidths: number[]
  header?: LaidCell[]
  rows: LaidCell[][]
  rowHeights: number[]
  headerHeight: number
  cellPaddingX: number
  cellPaddingY: number
}

export interface LaidPage {
  width: number
  height: number
  blocks: LaidBlock[]
}

export interface CardLayoutResult {
  pages: LaidPage[]
  width: number
  height: number
  /** Blocks that did not fit and were dropped (only possible on fixed pages). */
  overflow: boolean
}
