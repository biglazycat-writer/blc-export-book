/**
 * Free-form slide model for the card studio.
 *
 * A slide owns its own look and its own elements. Unlike the automatic
 * Markdown pipeline, nothing is re-paginated here: what you place on a slide
 * is exactly what is exported.
 */

import type { CardFontId, CardRun, CardSettings } from './card-types'

export type CardElementKind = 'text' | 'image' | 'rect' | 'code' | 'formula' | 'diagram' | 'table' | 'list'

export interface CardElementBase {
  id: string
  /** Position and size in 0..100 percent of the slide. */
  x: number
  y: number
  width: number
  height: number
  rotation: number
  opacity: number
  locked: boolean
}

export interface CardTextElement extends CardElementBase {
  kind: 'text'
  text: string
  fontId: CardFontId
  fontSize: number
  lineHeight: number
  letterSpacing: number
  color: string
  /** When true, paint with the current slide theme's ink instead of `color`. */
  colorAuto: boolean
  align: 'left' | 'center' | 'right'
  bold: boolean
  italic: boolean
  /** Optional background pill behind the text. */
  background: string
  /** Right-to-left vertical typesetting for classical Chinese layouts. */
  vertical: boolean
  /** Article hierarchy used by poster treatments, independent of manual bold. */
  posterRole?: 'title' | 'section' | 'emphasis'
}

export interface CardImageElement extends CardElementBase {
  kind: 'image'
  /** Data URL, or a workspace image identifier. */
  src: string
  alt: string
  fit: 'cover' | 'contain'
  radius: number
}

export interface CardCodeElement extends CardElementBase {
  kind: 'code'
  code: string
  lang: string
}

export interface CardFormulaElement extends CardElementBase {
  kind: 'formula'
  latex: string
  display: boolean
}

export interface CardDiagramElement extends CardElementBase {
  kind: 'diagram'
  /** Mermaid source. */
  code: string
}

export interface CardTableElement extends CardElementBase {
  kind: 'table'
  headers: CardRun[][]
  rows: CardRun[][][]
  align: Array<'left' | 'center' | 'right'>
}

export interface CardListItem {
  runs: CardRun[]
  ordered: boolean
  /** Number for ordered items; bullet items ignore it. */
  start: number
  /** Nesting depth, 0-based. */
  depth: number
  checked?: boolean
}

export interface CardListElement extends CardElementBase {
  kind: 'list'
  items: CardListItem[]
  fontId: CardFontId
  fontSize: number
  lineHeight: number
  letterSpacing: number
  color: string
  colorAuto: boolean
}

export interface CardRectElement extends CardElementBase {
  kind: 'rect'
  fill: string
  stroke: string
  strokeWidth: number
  radius: number
}

export type CardElement =
  | CardTextElement
  | CardImageElement
  | CardRectElement
  | CardCodeElement
  | CardFormulaElement
  | CardDiagramElement
  | CardTableElement
  | CardListElement

export interface CardSlide {
  id: string
  name: string
  /**
   * Per-slide content overrides. Look (theme/ratio/background/format) lives on
   * the deck and applies to every slide, just like Joka: changing the theme
   * restyles the whole deck while each page keeps its own elements.
   */
  elements: CardElement[]
}

export interface CardDeck {
  id: string
  title: string
  /** Shared look for all slides. */
  settings: CardSettings
  slides: CardSlide[]
  activeSlide: number
}

let counter = 0
export function newId(prefix = 'el'): string {
  counter += 1
  return `${prefix}-${Date.now().toString(36)}-${counter.toString(36)}`
}

export function createTextElement(patch: Partial<CardTextElement> = {}): CardTextElement {
  return {
    id: newId('text'), kind: 'text',
    x: 12, y: 14, width: 76, height: 18, rotation: 0, opacity: 1, locked: false,
    text: '双击编辑文字', fontId: 'auto', fontSize: 34, lineHeight: 1.5,
    letterSpacing: 0, color: '#20252a', colorAuto: true, align: 'left', bold: false, italic: false,
    background: 'transparent',
    ...patch,
    vertical: patch.vertical ?? false,
  }
}

export function createImageElement(src: string, patch: Partial<CardImageElement> = {}): CardImageElement {
  return {
    id: newId('image'), kind: 'image',
    x: 12, y: 30, width: 76, height: 40, rotation: 0, opacity: 1, locked: false,
    src, alt: '', fit: 'cover', radius: 0,
    ...patch,
  }
}

export function createRectElement(patch: Partial<CardRectElement> = {}): CardRectElement {
  return {
    id: newId('rect'), kind: 'rect',
    x: 20, y: 40, width: 60, height: 18, rotation: 0, opacity: 1, locked: false,
    fill: '#e2a856', stroke: 'transparent', strokeWidth: 0, radius: 0,
    ...patch,
  }
}

export function createCodeElement(code: string, patch: Partial<CardCodeElement> = {}): CardCodeElement {
  return {
    id: newId('code'), kind: 'code',
    x: 12, y: 30, width: 76, height: 24, rotation: 0, opacity: 1, locked: false,
    code, lang: '',
    ...patch,
  }
}

export function createFormulaElement(latex: string, patch: Partial<CardFormulaElement> = {}): CardFormulaElement {
  return {
    id: newId('formula'), kind: 'formula',
    x: 12, y: 30, width: 76, height: 12, rotation: 0, opacity: 1, locked: false,
    latex, display: true,
    ...patch,
  }
}

export function createDiagramElement(code: string, patch: Partial<CardDiagramElement> = {}): CardDiagramElement {
  return {
    id: newId('diagram'), kind: 'diagram',
    x: 12, y: 30, width: 76, height: 28, rotation: 0, opacity: 1, locked: false,
    code,
    ...patch,
  }
}

export function createTableElement(
  headers: CardRun[][],
  rows: CardRun[][][],
  patch: Partial<CardTableElement> = {},
): CardTableElement {
  return {
    id: newId('table'), kind: 'table',
    x: 12, y: 30, width: 76, height: 18, rotation: 0, opacity: 1, locked: false,
    headers, rows, align: headers.map(() => 'left'),
    ...patch,
  }
}

export function createListElement(
  items: CardListItem[],
  patch: Partial<CardListElement> = {},
): CardListElement {
  return {
    id: newId('list'), kind: 'list',
    x: 12, y: 30, width: 76, height: 20, rotation: 0, opacity: 1, locked: false,
    items: items.map(item => ({ ...item, runs: item.runs.map(run => ({ ...run })) })),
    fontId: 'auto', fontSize: 34, lineHeight: 1.55, letterSpacing: 0,
    color: '#20252a', colorAuto: true,
    ...patch,
  }
}

export function createSlide(patch: Partial<CardSlide> = {}): CardSlide {
  return { id: newId('slide'), name: '新页面', elements: [], ...patch }
}

export function createDeck(title: string, settings: CardSettings): CardDeck {
  return {
    id: newId('deck'), title,
    settings: { ...settings },
    slides: [createSlide({ name: '第 1 页' })],
    activeSlide: 0,
  }
}

/** Percent coordinates clamped so an element always stays reachable. */
export function clampElement(element: CardElement): CardElement {
  const width = Math.min(100, Math.max(4, element.width))
  const height = Math.min(100, Math.max(1, element.height))
  return {
    ...element,
    width,
    height,
    x: Math.min(100 - width, Math.max(0, element.x)),
    y: Math.min(100 - height, Math.max(0, element.y)),
  }
}

export function duplicateElement(element: CardElement): CardElement {
  return {
    ...element,
    id: newId(element.kind),
    x: Math.min(94, element.x + 3),
    y: Math.min(94, element.y + 3),
  }
}

/** Deep copy with a fresh id, used by copy/paste across slides. */
export function cloneElement(element: CardElement): CardElement {
  return {
    ...(JSON.parse(JSON.stringify(element)) as CardElement),
    id: newId(element.kind),
  }
}

/** Turn horizontal reading bands into right-to-left vertical reading bands. */
export function orientSlide(slide: CardSlide, vertical: boolean): CardSlide {
  return {
    ...slide,
    elements: slide.elements.map(element => {
      const { x, y, width, height } = element
      const box = vertical
        ? { x: 100 - y - height, y: x, width: height, height: width }
        : { x: y, y: 100 - x - width, width: height, height: width }
      return element.kind === 'text' ? { ...element, ...box, vertical } : { ...element, ...box }
    }),
  }
}

export function duplicateSlide(slide: CardSlide): CardSlide {
  return {
    ...slide,
    id: newId('slide'),
    name: `${slide.name} 副本`,
    elements: slide.elements.map(element => ({ ...element, id: newId(element.kind) })),
  }
}
