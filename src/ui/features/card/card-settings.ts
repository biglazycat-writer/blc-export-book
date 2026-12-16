import type {
  CardAlign, CardBackground, CardFontId, CardFormat, CardHighlight, CardPadding,
  CardPagination, CardRatioId, CardSettings,
} from './card-types'
import { CARD_THEMES, CARD_RATIOS } from './card-themes'
import { getSDK, workspaceTarget } from '../../bridge/sdk'

export function createCardSettings(themeId = 'bookpage'): CardSettings {
  return {
    ratio: '3:4',
    themeId,
    fontId: 'auto',
    fontScale: 1,
    lineHeight: 1.78,
    letterSpacing: 0.01,
    align: 'left',
    padding: 'normal',
    background: { mode: 'theme' },
    highlight: 'marker',
    author: { name: '', handle: '', seal: '' },
    showFooter: true,
    showPageNumber: true,
    pagination: 'auto',
    exportScale: 2,
    format: 'png',
    quality: 0.92,
  }
}

const RATIO_IDS = new Set<string>(CARD_RATIOS.map(ratio => ratio.id))
const THEME_IDS = new Set(CARD_THEMES.map(theme => theme.id))
const FONT_IDS = new Set<CardFontId>(['auto', 'serif', 'wenkai', 'display', 'sans', 'zhuque', 'pangmen', 'dakai', 'misans'])
const PADDINGS = new Set<CardPadding>(['compact', 'normal', 'airy'])
const FORMATS = new Set<CardFormat>(['png', 'webp', 'jpeg'])
const HIGHLIGHTS = new Set<CardHighlight>(['pill', 'marker', 'underline', 'none'])
const PAGINATIONS = new Set<CardPagination>(['auto', 'manual'])
const HEX = /^#[0-9a-f]{3,8}$/i

function num(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback
}

function text(value: unknown, fallback = '', limit = 80): string {
  return typeof value === 'string' ? value.slice(0, limit) : fallback
}

function color(value: unknown): string | undefined {
  return typeof value === 'string' && HEX.test(value) ? value : undefined
}

function background(value: unknown, base: CardBackground): CardBackground {
  const raw = value as Partial<CardBackground> | null
  if (!raw || typeof raw !== 'object') return base
  const mode = raw.mode === 'solid' || raw.mode === 'gradient' ? raw.mode : 'theme'
  if (mode === 'solid') return { mode, color: color(raw.color) ?? '#f7f2e8' }
  if (mode === 'gradient') {
    return {
      mode,
      from: color(raw.from) ?? '#1a2440',
      to: color(raw.to) ?? '#2b3a5f',
      angle: Math.round(num(raw.angle, 0, 360, 160)),
    }
  }
  return { mode: 'theme' }
}

export function normalizeCardSettings(raw: unknown, base: CardSettings): CardSettings {
  const value = (raw ?? {}) as Partial<CardSettings>
  const author = (value.author ?? {}) as Partial<CardSettings['author']>
  return {
    ratio: RATIO_IDS.has(String(value.ratio)) ? (value.ratio as CardRatioId) : base.ratio,
    themeId: THEME_IDS.has(String(value.themeId)) ? String(value.themeId) : base.themeId,
    fontId: FONT_IDS.has(value.fontId as CardFontId) ? (value.fontId as CardFontId) : base.fontId,
    fontScale: num(value.fontScale, 0.72, 1.5, base.fontScale),
    lineHeight: num(value.lineHeight, 1.3, 2.4, base.lineHeight),
    letterSpacing: num(value.letterSpacing, -0.02, 0.12, base.letterSpacing),
    align: (value.align === 'center' ? 'center' : 'left') satisfies CardAlign,
    padding: PADDINGS.has(value.padding as CardPadding) ? (value.padding as CardPadding) : base.padding,
    background: background(value.background, base.background),
    highlight: HIGHLIGHTS.has(value.highlight as CardHighlight) ? (value.highlight as CardHighlight) : base.highlight,
    author: {
      name: text(author.name, base.author.name),
      handle: text(author.handle, base.author.handle),
      seal: text(author.seal, base.author.seal, 2),
    },
    showFooter: typeof value.showFooter === 'boolean' ? value.showFooter : base.showFooter,
    showPageNumber: typeof value.showPageNumber === 'boolean' ? value.showPageNumber : base.showPageNumber,
    pagination: PAGINATIONS.has(value.pagination as CardPagination) ? (value.pagination as CardPagination) : base.pagination,
    exportScale: value.exportScale === 1 ? 1 : 2,
    format: FORMATS.has(value.format as CardFormat) ? (value.format as CardFormat) : base.format,
    quality: num(value.quality, 0.5, 1, base.quality),
  }
}

export interface CardSourceKey {
  filePath?: string
  documentId?: string
}

export function cardScopeKey(source: CardSourceKey): string {
  if (source.filePath) return `card:file:${source.filePath}`
  if (source.documentId) return `card:doc:${source.documentId}`
  return 'card:adhoc'
}

export async function loadCardSettings(scope: string): Promise<CardSettings> {
  const base = createCardSettings()
  try {
    const stored = await getSDK().storage.get(scope, workspaceTarget().workspaceId)
    return normalizeCardSettings(stored, base)
  } catch {
    return base
  }
}

export async function saveCardSettings(scope: string, settings: CardSettings): Promise<void> {
  try {
    await getSDK().storage.set(scope, settings as unknown as import('blc-plugin-sdk').Json, workspaceTarget().workspaceId)
  } catch {
    // Persistence is a convenience; a failure must never block editing.
  }
}
