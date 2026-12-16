import type {
  CardBackground, CardFontId, CardPadding, CardRatio, CardRatioId, CardSettings,
} from './card-types'

/**
 * Card themes.
 *
 * The palettes and style presets are ported from Joka (MIT,
 * github.com/joeseesun/joka) so the card studio ships the same range of looks
 * instead of a handful of invented ones. Only what this renderer can draw is
 * kept: palette, panel/frame/grid/bars/band/spine decoration and a font
 * pairing. Joka's mesh, silk and scene textures are approximated with
 * gradients; its vertical typesetting is not reproduced.
 */

export interface CardThemeLayout {
  /** Content sits on a raised surface card instead of straight on the page. */
  panel: 'none' | 'card'
  panelRadius: number
  frame: 'none' | 'hairline' | 'double' | 'hard'
  /** Accent band across the top of the panel (or page when there is no panel). */
  band: 'none' | 'top'
  /** Full-bleed letterbox bars, cinema style. */
  bars: 'none' | 'cinema'
  spine: 'none' | 'left'
  grid: 'none' | 'dots' | 'lines' | 'columns'
  marks: 'none' | 'corners'
  chrome: 'none' | 'window'
  /** A signature motif that makes the theme instantly recognisable. */
  signature: CardSignature
}

export type CardSignature =
  | 'none' | 'museum' | 'crosshair' | 'spotlight' | 'neon'
  | 'spine' | 'seal' | 'rules' | 'dots' | 'ticket'
  | 'glass' | 'soft' | 'note' | 'solid' | 'gold'
  | 'date' | 'masthead' | 'hardshadow' | 'film'
  | 'galleryCard' | 'swissGrid'

export interface CardTheme {
  id: string
  name: string
  dark: boolean
  /** Page fill: a solid colour or a CSS gradient. */
  bg: string
  ink: string
  muted: string
  accent: string
  surface: string
  border: string
  headingFont: CardFontId
  bodyFont: CardFontId
  layout: CardThemeLayout
}

const NO_LAYOUT: CardThemeLayout = {
  panel: 'none', panelRadius: 0, frame: 'none', band: 'none', bars: 'none',
  spine: 'none', grid: 'none', marks: 'none', chrome: 'none', signature: 'none',
}

function layout(patch: Partial<CardThemeLayout>): CardThemeLayout {
  return { ...NO_LAYOUT, ...patch }
}

interface ThemeSpec {
  id: string
  name: string
  bg: string
  bg2?: string
  surface?: string
  ink: string
  soft: string
  accent: string
  rule: string
  dark?: boolean
  /** Body face; headings default to the same face unless `heading` overrides it. */
  font?: Exclude<CardFontId, 'auto'>
  /** Display face for titles and section headings. */
  heading?: Exclude<CardFontId, 'auto'>
  signature?: CardSignature
  layout?: Partial<CardThemeLayout>
}

const SPECS: ThemeSpec[] = [
  // --- 极简画廊 ---
  {
    id: 'gallery', name: '白盒画廊',
    signature: 'galleryCard',
    bg: '#F7F6F2', surface: '#FFFFFF', ink: '#141413', soft: '#52524E', accent: '#C94A29', rule: '#E7E4DC',
    font: 'serif', heading: 'zhuque', layout: { panel: 'card', panelRadius: 18 },
  },
  {
    id: 'swiss', name: '瑞士红标',
    signature: 'swissGrid',
    bg: '#F2F0EB', ink: '#111111', soft: '#444444', accent: '#E12D1B', rule: '#D8D4CA',
    font: 'misans',
  },
  {
    id: 'obsidian', name: '暗场追光',
    signature: 'spotlight',
    bg: '#0E0F12', bg2: '#17191F', ink: '#F3F2EE', soft: '#A7A9B0', accent: '#E2A856', rule: '#262933',
    dark: true, font: 'misans', heading: 'zhuque',
  },
  {
    id: 'monolith', name: '黑幕荧字',
    signature: 'neon',
    bg: '#0A0A0B', ink: '#FAFAFA', soft: '#A1A1AA', accent: '#D9F93B', rule: '#27272A',
    dark: true, font: 'display', layout: { band: 'top' },
  },

  // --- 书摘纸感 ---
  {
    id: 'bookpage', name: '旧书书脊',
    signature: 'spine',
    bg: '#FBF7EE', ink: '#211E1A', soft: '#5E564C', accent: '#9E3B24', rule: '#E6DEC9',
    font: 'serif', heading: 'zhuque', layout: { spine: 'left', frame: 'hairline' },
  },
  {
    id: 'tategaki', name: '朱丝线装',
    signature: 'rules',
    bg: '#F7F3E9', ink: '#1E1B18', soft: '#5A5247', accent: '#A93226', rule: '#DFD6C3',
    font: 'wenkai',
  },
  {
    id: 'notebook', name: '蓝图点阵',
    signature: 'dots',
    bg: '#F8F7F2', ink: '#1E242B', soft: '#525E6B', accent: '#2F5D8A', rule: '#DCE2E8',
    font: 'misans', heading: 'display', layout: { grid: 'dots' },
  },

  // --- 弥散流光 ---
  {
    id: 'aurora-dawn', name: '暖雾玻璃',
    signature: 'glass',
    bg: 'linear-gradient(155deg, #F9D5C5 0%, #F4EAE6 46%, #E9D8FD 100%)',
    surface: 'rgba(255,255,255,0.92)', ink: '#19181A', soft: '#57535E', accent: '#C24E3A', rule: 'rgba(25,24,26,0.08)',
    font: 'misans', heading: 'pangmen', layout: { panel: 'card', panelRadius: 26 },
  },
  {
    id: 'aurora-mist', name: '霜蓝玻璃',
    signature: 'glass',
    bg: 'linear-gradient(150deg, #C7E0FF 0%, #E8EFF7 48%, #CCFBF1 100%)',
    surface: 'rgba(255,255,255,0.93)', ink: '#111827', soft: '#475569', accent: '#2563EB', rule: 'rgba(15,23,42,0.08)',
    font: 'misans', heading: 'zhuque', layout: { panel: 'card', panelRadius: 26 },
  },
  {
    id: 'aurora-night', name: '暗夜紫光',
    signature: 'glass',
    bg: 'linear-gradient(150deg, #312E81 0%, #0B0D14 52%, #4C1D95 100%)',
    surface: 'rgba(20,23,34,0.86)', ink: '#F8FAFC', soft: '#CBD5E1', accent: '#818CF8', rule: 'rgba(255,255,255,0.11)',
    dark: true, font: 'misans', heading: 'display', layout: { panel: 'card', panelRadius: 26 },
  },

  // --- 社交爆款 ---
  {
    id: 'klein', name: '蓝域黄标',
    signature: 'solid',
    bg: 'linear-gradient(160deg, #002FA7 0%, #002282 100%)',
    ink: '#F8FAFF', soft: '#C7D6FF', accent: '#FDE047', rule: 'rgba(255,255,255,0.2)',
    dark: true, font: 'misans', heading: 'pangmen',
  },
  {
    id: 'vermilion', name: '朱漆描金',
    signature: 'gold',
    bg: 'linear-gradient(160deg, #8C2318 0%, #6E1810 100%)',
    ink: '#FAF3E8', soft: '#E5CBB8', accent: '#E2B86B', rule: 'rgba(226,184,107,0.28)',
    dark: true, font: 'serif', heading: 'dakai',
  },
  {
    id: 'calendar', name: '红顶日历',
    signature: 'date',
    bg: '#EBE6DC', surface: '#FDFBF7', ink: '#181715', soft: '#55524C', accent: '#B93822', rule: '#E3DDD1',
    font: 'serif', heading: 'pangmen', layout: { panel: 'card', panelRadius: 2, band: 'top' },
  },
  {
    id: 'magazine-cover', name: '刊头封面',
    signature: 'masthead',
    bg: '#EAE6DF', surface: '#FFFFFF', ink: '#121213', soft: '#4B4B50', accent: '#C81E2B', rule: '#E3E0D8',
    font: 'misans', heading: 'pangmen', layout: { panel: 'card', band: 'top' },
  },
  {
    id: 'acid-zine', name: '荧光酸刊',
    signature: 'hardshadow',
    bg: '#14151A', surface: '#14151A', ink: '#F4F4F6', soft: '#C5C8D4', accent: '#C6FF3D', rule: '#C6FF3D',
    dark: true, font: 'display', layout: { panel: 'card', panelRadius: 0, band: 'top' },
  },

  // --- 暗调电影 ---
  {
    id: 'cinema', name: '胶片黑幕',
    signature: 'film',
    bg: 'linear-gradient(180deg, #131315 0%, #1D1B1A 100%)',
    ink: '#F2EDE2', soft: '#B7B0A4', accent: '#E5A93B', rule: '#2D2A27',
    dark: true, font: 'serif', heading: 'zhuque', layout: { bars: 'cinema' },
  },
]

export const CARD_THEMES: CardTheme[] = SPECS.map(spec => {
  const font = spec.font ?? 'serif'
  return {
    id: spec.id,
    name: spec.name,
    dark: Boolean(spec.dark),
    bg: spec.bg2 ? `linear-gradient(160deg, ${spec.bg} 0%, ${spec.bg2} 100%)` : spec.bg,
    ink: spec.ink,
    muted: spec.soft,
    accent: spec.accent,
    surface: spec.surface ?? spec.bg,
    border: spec.rule,
    headingFont: spec.heading ?? font,
    bodyFont: font,
    layout: layout({ ...spec.layout, signature: spec.signature ?? 'none' }),
  }
})

export function cardTheme(id: string): CardTheme {
  return CARD_THEMES.find(theme => theme.id === id) ?? CARD_THEMES[0]!
}

export const CARD_RATIOS: CardRatio[] = [
  { id: '3:4', label: '3:4', hint: '小红书 / 微信 竖版主图', width: 1080, height: 1440 },
  { id: '4:5', label: '4:5', hint: '小红书 / Instagram 信息流', width: 1080, height: 1350 },
  { id: '1:1', label: '1:1', hint: '朋友圈 / 微博 方图', width: 1080, height: 1080 },
  { id: '9:16', label: '9:16', hint: '抖音 / 视频号 全屏', width: 1080, height: 1920 },
  { id: '16:9', label: '16:9', hint: '公众号正文配图 / B 站封面', width: 1920, height: 1080 },
  { id: '3:2', label: '3:2', hint: '摄影配图 / 相机横图', width: 1500, height: 1000 },
  { id: '4:3', label: '4:3', hint: '幻灯片 / 课程封面', width: 1440, height: 1080 },
  { id: '5:2', label: '5:2', hint: '公众号头图 / 网页横幅', width: 1600, height: 640 },
  { id: '2.35:1', label: '2.35:1', hint: '公众号首图 / 电影宽幅', width: 1800, height: 766 },
  { id: 'og', label: 'OG', hint: '链接预览 / 社交卡片', width: 1200, height: 630 },
  { id: 'auto', label: '长图', hint: '长文长图 / 不截断', width: 1080, height: null },
]

export function cardRatio(id: CardRatioId): CardRatio {
  return CARD_RATIOS.find(ratio => ratio.id === id) ?? CARD_RATIOS[0]!
}

/** Outer page padding in base px (the canvas is 1080 wide at 1x). */
export const CARD_PADDING: Record<CardPadding, number> = {
  compact: 68,
  normal: 92,
  airy: 120,
}

export const CARD_FONT_STACKS: Record<Exclude<CardFontId, 'auto'>, { label: string; stack: string }> = {
  serif: { label: '思源宋体', stack: '"Noto Serif SC", "Songti SC", "SimSun", serif' },
  wenkai: { label: '霞鹜文楷', stack: '"LXGW WenKai", "Kaiti SC", "KaiTi", serif' },
  display: { label: '得意黑', stack: '"Smiley Sans", "Noto Sans SC", "PingFang SC", sans-serif' },
  sans: { label: '黑体', stack: '"PingFang SC", "Microsoft YaHei", "Noto Sans SC", "Helvetica Neue", sans-serif' },
  zhuque: { label: '朱雀仿宋', stack: '"Zhuque Fangsong", "Noto Serif SC", "Songti SC", serif' },
  pangmen: { label: '庞门正道标题体', stack: '"PangMen ZhengDao", "Noto Sans SC", "PingFang SC", sans-serif' },
  dakai: { label: '阿里妈妈东方大楷', stack: '"Alimama DongFangDaKai", "LXGW WenKai", "Kaiti SC", serif' },
  misans: { label: 'MiSans', stack: '"MiSans", "Noto Sans SC", "PingFang SC", sans-serif' },
}

export const CARD_MONO_STACK = '"Noto Sans Mono", ui-monospace, SFMono-Regular, Consolas, monospace'

/** Selectable card fonts: theme-following plus every bundled face. */
export const CARD_FONT_OPTIONS: Array<{ id: CardFontId; label: string }> = [
  { id: 'auto', label: '跟随主题' },
  ...(['pangmen', 'dakai', 'zhuque', 'misans', 'display', 'wenkai', 'serif', 'sans'] as const)
    .map(id => ({ id, label: CARD_FONT_STACKS[id].label })),
]

export function resolveCardFont(fontId: CardFontId, theme: CardTheme, role: 'body' | 'heading'): string {
  const id = fontId === 'auto' ? (role === 'heading' ? theme.headingFont : theme.bodyFont) : fontId
  const key = (id === 'auto' ? 'sans' : id) as Exclude<CardFontId, 'auto'>
  return CARD_FONT_STACKS[key]?.stack ?? CARD_FONT_STACKS.sans.stack
}

/** Base body size before `fontScale`; wide canvases need larger type. */
export function baseBodySize(width: number): number {
  return Math.round(width * 0.0345)
}

export function resolveCardBackground(settings: CardSettings, theme: CardTheme): CardBackground {
  const background = settings.background
  if (background.mode === 'solid' && background.color) return background
  if (background.mode === 'gradient' && background.from && background.to) return background
  return { mode: 'theme' }
}

/* ------------------------------------------------------------------ */
/* Geometry                                                            */
/* ------------------------------------------------------------------ */

export interface CardRect { x: number; y: number; width: number; height: number }

export interface CardGeometry {
  pagePadding: number
  panel: (CardRect & { radius: number }) | null
  barHeight: number
  bandHeight: number
  /** Where body blocks are laid out. */
  content: CardRect
  /** Bottom edge of the content box; the footer is drawn below it. */
  footerTop: number
}

/**
 * Vertical-ruled themes show the Markdown copy alone. A folio box, author
 * footer or outer frame would fight the columns instead of framing them.
 */
export function isTextOnlyTheme(theme: CardTheme): boolean {
  return theme.id === 'tategaki'
}

/**
 * Resolves the usable content box for a theme. Layout and rendering both call
 * this, so measurement and painting can never disagree.
 */
export function cardGeometry(
  theme: CardTheme,
  settings: CardSettings,
  width: number,
  height: number,
  footerHeight: number,
): CardGeometry {
  const base = CARD_PADDING[settings.padding]
  const preset = theme.layout
  // Gallery uses a generous museum-card margin. Its content must never hug
  // the card edge; this is intentionally separate from compact social cards.
  const isGallery = theme.id === 'gallery'
  const pagePadding = isGallery
    ? Math.round(Math.min(width, height) * 0.052)
    : preset.panel === 'card' ? Math.round(base * 0.55) : base

  const panel = preset.panel === 'card'
    ? {
      x: pagePadding,
      y: pagePadding,
      width: Math.max(0, width - pagePadding * 2),
      height: Math.max(0, height - pagePadding * 2),
      radius: preset.panelRadius,
    }
    : null

  const innerPad = panel
    ? isGallery ? Math.round(base * Math.min(width, height) / 1080) : Math.round(base * 0.78)
    : 0
  let x = panel ? panel.x + innerPad : pagePadding
  let y = panel ? panel.y + innerPad : pagePadding
  const boxWidth = panel ? panel.width - innerPad * 2 : width - pagePadding * 2
  let boxHeight = panel ? panel.height - innerPad * 2 : height - pagePadding * 2

  // Keep the letterbox slim: a thick bar used to eat into the body copy.
  const barHeight = preset.bars === 'cinema' ? Math.round(height * 0.032) : 0
  if (barHeight) { y += barHeight; boxHeight -= barHeight * 2 }

  const bandHeight = preset.band === 'top' ? Math.round(base * 0.3) : 0
  if (bandHeight) { y += bandHeight; boxHeight -= bandHeight }

  // Vermilion reserves a little air above the copy for its opening quote.
  const quoteInset = theme.id === 'vermilion' ? Math.round(baseBodySize(width) * 2.5) : 0
  if (quoteInset) { y += quoteInset; boxHeight -= quoteInset }

  boxHeight -= footerHeight

  return {
    pagePadding,
    panel,
    barHeight,
    bandHeight,
    content: { x, y, width: Math.max(0, boxWidth), height: Math.max(0, boxHeight) },
    footerTop: y + Math.max(0, boxHeight),
  }
}

/** Applies a background to a canvas context, filling `width` x `height`. */
export function paintCardBackground(
  ctx: CanvasRenderingContext2D,
  background: CardBackground,
  theme: CardTheme,
  width: number,
  height: number,
): void {
  if (background.mode === 'solid' && background.color) {
    ctx.fillStyle = background.color
    ctx.fillRect(0, 0, width, height)
    return
  }
  if (background.mode === 'gradient' && background.from && background.to) {
    const angle = ((background.angle ?? 160) * Math.PI) / 180
    const half = Math.abs(Math.sin(angle)) * height / 2 + Math.abs(Math.cos(angle)) * width / 2
    const cx = width / 2
    const cy = height / 2
    const dx = Math.sin(angle) * half
    const dy = -Math.cos(angle) * half
    const gradient = ctx.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy)
    gradient.addColorStop(0, background.from)
    gradient.addColorStop(1, background.to)
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, width, height)
    return
  }
  const match = /^linear-gradient\(([^,]+),(.*)\)$/s.exec(theme.bg)
  if (match) {
    const angle = Number.parseFloat(match[1]!) || 160
    const stops = match[2]!.split(/,(?![^()]*\))/).map(stop => stop.trim()).filter(Boolean)
    const rad = (angle * Math.PI) / 180
    const half = Math.abs(Math.sin(rad)) * height / 2 + Math.abs(Math.cos(rad)) * width / 2
    const gradient = ctx.createLinearGradient(
      width / 2 - Math.sin(rad) * half, height / 2 + Math.cos(rad) * half,
      width / 2 + Math.sin(rad) * half, height / 2 - Math.cos(rad) * half,
    )
    stops.forEach((stop, index) => {
      const parts = stop.split(/\s+/)
      gradient.addColorStop(stops.length === 1 ? 0 : index / (stops.length - 1), parts[0]!)
    })
    ctx.fillStyle = gradient
  } else {
    ctx.fillStyle = theme.bg
  }
  ctx.fillRect(0, 0, width, height)
}
