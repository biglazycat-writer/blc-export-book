import type { CardSettings, LaidBlock, LaidLine, LaidPage, LaidTable } from './card-types'
import {
  CARD_MONO_STACK, baseBodySize, cardGeometry, isTextOnlyTheme, paintCardBackground, resolveCardBackground,
  resolveCardFont, type CardGeometry, type CardTheme,
} from './card-themes'
import { gapBetween } from './card-layout'
import { fontString, tokenWidth, type Measure } from './card-typography'

export interface RenderOptions {
  index: number
  total: number
  title: string
  /** Decoded images keyed by their Markdown `src`. */
  images: Map<string, CanvasImageSource>
}

/** Page number info handed to theme chrome that prints its own number. */
export interface PageNumberInfo {
  index: number
  total: number
  enabled: boolean
}

export function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number): void {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2))
  ctx.beginPath()
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, width, height, r)
    return
  }
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + width - r, y)
  ctx.quadraticCurveTo(x + width, y, x + width, y + r)
  ctx.lineTo(x + width, y + height - r)
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height)
  ctx.lineTo(x + r, y + height)
  ctx.quadraticCurveTo(x, y + height, x, y + height - r)
  ctx.lineTo(x, y + r)
  ctx.quadraticCurveTo(x, y, x + r, y)
  ctx.closePath()
}

export function drawRunText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  baseline: number,
  font: string,
  color: string,
  letterSpacing: number,
): number {
  ctx.font = font
  ctx.fillStyle = color
  if (letterSpacing === 0) {
    ctx.fillText(text, x, baseline)
    return x + ctx.measureText(text).width
  }
  let cursor = x
  for (const char of text) {
    ctx.fillText(char, cursor, baseline)
    cursor += ctx.measureText(char).width + letterSpacing
  }
  return cursor
}

interface LineRenderContext {
  measure: Measure
  theme: CardTheme
  settings: CardSettings
  accent: string
}

function drawLine(
  ctx: CanvasRenderingContext2D,
  line: LaidLine,
  originX: number,
  originY: number,
  context: LineRenderContext,
): void {
  const baseline = originY + line.baseline
  let x = originX + line.x

  if (line.marker) {
    const markerFont = fontString(line.markerSize ?? line.size, 400, false, line.markerFamily ?? line.family)
    drawRunText(ctx, line.marker, x - (line.markerWidth ?? 0), baseline, markerFont, line.markerColor ?? line.color, 0)
  }

  for (const token of line.tokens) {
    if (!token.text) continue
    const run = token.run
    const size = run.code ? line.size * 0.94 : line.size
    const weight = run.bold ? 700 : line.weight
    const family = run.code ? CARD_MONO_STACK : line.family
    const font = fontString(size, weight, Boolean(run.italic), family)
    const color = run.link ? context.accent : line.color
    const width = tokenWidth(token, context.measure, font, line.letterSpacing)

    if (run.highlight && context.settings.highlight !== 'none' && !token.space) {
      drawHighlight(ctx, x, baseline, width, size, context.settings.highlight, context.accent)
    }
    if (run.code && !token.space) {
      ctx.fillStyle = context.theme.surface
      roundRect(ctx, x - size * 0.12, baseline - size * 0.86, width + size * 0.24, size * 1.12, size * 0.18)
      ctx.fill()
    }

    drawRunText(ctx, token.text, x, baseline, font, color, line.letterSpacing)

    if (run.strike && !token.space) {
      ctx.strokeStyle = color
      ctx.lineWidth = Math.max(1, size * 0.07)
      ctx.beginPath()
      ctx.moveTo(x, baseline - size * 0.3)
      ctx.lineTo(x + width, baseline - size * 0.3)
      ctx.stroke()
    }
    x += width
  }
}

function drawHighlight(
  ctx: CanvasRenderingContext2D,
  x: number,
  baseline: number,
  width: number,
  size: number,
  style: CardSettings['highlight'],
  accent: string,
): void {
  const top = baseline - size * 0.82
  const height = size * 1.02
  if (style === 'pill') {
    ctx.fillStyle = accent
    ctx.globalAlpha = 0.18
    roundRect(ctx, x - size * 0.1, top, width + size * 0.2, height, height / 2)
    ctx.fill()
    ctx.globalAlpha = 1
    return
  }
  if (style === 'marker') {
    ctx.fillStyle = accent
    ctx.globalAlpha = 0.3
    ctx.fillRect(x - size * 0.06, baseline - size * 0.28, width + size * 0.12, size * 0.42)
    ctx.globalAlpha = 1
    return
  }
  ctx.strokeStyle = accent
  ctx.lineWidth = Math.max(2, size * 0.09)
  ctx.beginPath()
  ctx.moveTo(x, baseline + size * 0.16)
  ctx.lineTo(x + width, baseline + size * 0.16)
  ctx.stroke()
}

function drawTable(
  ctx: CanvasRenderingContext2D,
  table: LaidTable,
  originX: number,
  originY: number,
  block: LaidBlock,
  theme: CardTheme,
  context: LineRenderContext,
): void {
  const totalWidth = table.columnWidths.reduce((sum, width) => sum + width, 0)
  const totalHeight = table.headerHeight + table.rowHeights.reduce((sum, height) => sum + height, 0)

  if (table.header) {
    ctx.fillStyle = theme.surface
    ctx.fillRect(originX, originY, totalWidth, table.headerHeight)
  }

  ctx.strokeStyle = block.borderColor ?? theme.border
  ctx.lineWidth = Math.max(1, block.borderWidth ?? 1)

  let y = originY + table.headerHeight
  ctx.beginPath()
  ctx.moveTo(originX, y)
  ctx.lineTo(originX + totalWidth, y)
  ctx.stroke()
  for (const height of table.rowHeights) {
    y += height
    ctx.beginPath()
    ctx.moveTo(originX, y)
    ctx.lineTo(originX + totalWidth, y)
    ctx.stroke()
  }

  let x = originX
  for (let index = 0; index < table.columnWidths.length - 1; index++) {
    x += table.columnWidths[index]!
    ctx.beginPath()
    ctx.moveTo(x, originY)
    ctx.lineTo(x, originY + totalHeight)
    ctx.stroke()
  }

  ctx.strokeRect(originX + 0.5, originY + 0.5, totalWidth - 1, totalHeight - 1)

  const cells = [...(table.header ?? []), ...table.rows.flat()]
  for (const cell of cells) {
    for (const line of cell.lines) drawLine(ctx, line, originX, originY, context)
  }
}

function drawBlock(
  ctx: CanvasRenderingContext2D,
  block: LaidBlock,
  x: number,
  y: number,
  width: number,
  theme: CardTheme,
  context: LineRenderContext,
  options: RenderOptions,
): void {
  if (block.kind === 'divider') {
    ctx.strokeStyle = block.borderColor ?? theme.border
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(x, y + block.height / 2)
    ctx.lineTo(x + width, y + block.height / 2)
    ctx.stroke()
    return
  }

  if (block.kind === 'image' && block.image) {
    const image = options.images.get(block.image.src)
    if (image) {
      ctx.drawImage(image, x, y, block.image.width, block.image.height)
    } else {
      ctx.fillStyle = theme.surface
      ctx.fillRect(x, y, block.image.width, block.image.height)
    }
    return
  }

  if (block.background) {
    ctx.fillStyle = block.background
    roundRect(ctx, x, y, width, block.height, block.radius ?? 0)
    ctx.fill()
  }
  if (block.borderWidth) {
    ctx.strokeStyle = block.borderColor ?? theme.border
    ctx.lineWidth = block.borderWidth
    roundRect(ctx, x, y, width, block.height, block.radius ?? 0)
    ctx.stroke()
  }
  if (block.bar) {
    ctx.fillStyle = block.borderColor ?? theme.accent
    const barHeight = Math.max(4, block.height - block.insetY * 1.2)
    roundRect(ctx, x, y + block.insetY * 0.6, Math.max(3, block.insetY * 0.22), barHeight, 2)
    ctx.fill()
  }

  if (block.kind === 'table' && block.table) {
    drawTable(ctx, block.table, x, y, block, theme, context)
    return
  }

  for (const line of block.lines) drawLine(ctx, line, x, y, context)
}

/* ------------------------------------------------------------------ */
/* Theme chrome                                                        */
/* ------------------------------------------------------------------ */

export function withAlpha(color: string, alpha: number): string {
  const hex = /^#([0-9a-f]{6})$/i.exec(color)
  if (!hex) return color
  const value = Number.parseInt(hex[1]!, 16)
  return `rgba(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}, ${alpha})`
}

/** Paints the panel, frame, grid, bars, band, spine, marks and label. */
export function drawThemeChrome(
  ctx: CanvasRenderingContext2D,
  page: LaidPage,
  theme: CardTheme,
  geometry: CardGeometry,
  bodySize: number,
  pageNumber?: PageNumberInfo,
): void {
  const preset = theme.layout
  const { panel, content } = geometry

  // The gallery signature paints its own elevated card with a shadow, so skip
  // the plain fill here to avoid drawing the panel twice.
  if (panel && preset.signature !== 'galleryCard') {
    ctx.fillStyle = theme.surface
    roundRect(ctx, panel.x, panel.y, panel.width, panel.height, panel.radius)
    ctx.fill()
  }

  const area = panel
    ? { x: panel.x, y: panel.y, width: panel.width, height: panel.height }
    : { x: 0, y: 0, width: page.width, height: page.height }

  if (preset.grid === 'dots') {
    const step = Math.max(16, Math.round(bodySize * 0.78))
    ctx.fillStyle = withAlpha(theme.border.startsWith('#') ? theme.border : theme.ink, 0.45)
    for (let y = area.y + step; y < area.y + area.height; y += step) {
      for (let x = area.x + step; x < area.x + area.width; x += step) {
        ctx.beginPath()
        ctx.arc(x, y, Math.max(0.8, bodySize * 0.026), 0, Math.PI * 2)
        ctx.fill()
      }
    }
  } else if (preset.grid === 'lines') {
    const step = Math.max(28, Math.round(bodySize * 2))
    ctx.strokeStyle = theme.border
    ctx.lineWidth = 1
    for (let y = area.y + step; y < area.y + area.height; y += step) {
      ctx.beginPath()
      ctx.moveTo(area.x, y)
      ctx.lineTo(area.x + area.width, y)
      ctx.stroke()
    }
  } else if (preset.grid === 'columns') {
    const columns = 6
    const step = content.width / columns
    ctx.strokeStyle = withAlpha(theme.border.startsWith('#') ? theme.border : theme.accent, 0.7)
    ctx.lineWidth = 1
    for (let index = 1; index < columns; index++) {
      const x = content.x + step * index
      ctx.beginPath()
      ctx.moveTo(x, content.y)
      ctx.lineTo(x, content.y + content.height)
      ctx.stroke()
    }
  }

  if (preset.spine === 'left') {
    const target = panel ?? { x: 0, y: 0, width: page.width, height: page.height }
    const width = Math.max(14, Math.round(bodySize * 0.9))
    const gradient = ctx.createLinearGradient(target.x, 0, target.x + width, 0)
    gradient.addColorStop(0, 'rgba(0, 0, 0, 0.16)')
    gradient.addColorStop(0.55, 'rgba(0, 0, 0, 0.05)')
    gradient.addColorStop(1, 'rgba(0, 0, 0, 0)')
    ctx.fillStyle = gradient
    ctx.fillRect(target.x, target.y, width, target.height)
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.12)'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(target.x + width, target.y)
    ctx.lineTo(target.x + width, target.y + target.height)
    ctx.stroke()
  }

  if (preset.bars === 'cinema') {
    ctx.fillStyle = '#07070a'
    ctx.fillRect(0, 0, page.width, geometry.barHeight)
    ctx.fillRect(0, page.height - geometry.barHeight, page.width, geometry.barHeight)
  }

  if (preset.band === 'top' && geometry.bandHeight > 0) {
    const target = panel ?? { x: 0, y: 0, width: page.width, height: page.height }
    ctx.save()
    if (panel) {
      roundRect(ctx, panel.x, panel.y, panel.width, panel.height, panel.radius)
      ctx.clip()
    }
    ctx.fillStyle = theme.accent
    ctx.fillRect(target.x, target.y, target.width, geometry.bandHeight)
    ctx.restore()
  }

  if (preset.chrome === 'window' && panel) {
    const radius = Math.max(3, bodySize * 0.11)
    const gap = radius * 3.2
    const startX = panel.x + gap
    const startY = panel.y + gap * 0.85
    const colors = ['#ff5f57', '#febc2e', '#28c840']
    colors.forEach((color, index) => {
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.arc(startX + index * gap, startY, radius, 0, Math.PI * 2)
      ctx.fill()
    })
  }

  if (preset.frame !== 'none') {
    // The old-book frame leaves a deeper bottom band so the centered folio
    // and footer sit inside the rule instead of touching it. Cap the inset so
    // the rule never leaves the page on wide, compact cards.
    const gap = Math.round(theme.id === 'bookpage'
      ? Math.min(bodySize * 1.25, geometry.pagePadding - 12)
      : bodySize * 0.95)
    const x = content.x - gap
    const y = content.y - gap
    const width = content.width + gap * 2
    const height = content.height + gap * 2
    ctx.strokeStyle = theme.border
    if (preset.frame === 'hard') {
      ctx.lineWidth = Math.max(4, bodySize * 0.18)
      ctx.strokeRect(x, y, width, height)
    } else {
      ctx.lineWidth = 1
      ctx.strokeRect(x + 0.5, y + 0.5, width, height)
      if (preset.frame === 'double') {
        const inner = Math.max(4, Math.round(bodySize * 0.16))
        ctx.strokeRect(x + inner + 0.5, y + inner + 0.5, width - inner * 2, height - inner * 2)
      }
    }
  }

  if (preset.marks === 'corners' && preset.signature !== 'swissGrid') {
    const arm = Math.max(6, bodySize * 0.28)
    const gap = Math.round(bodySize * 0.95)
    const left = content.x - gap
    const right = content.x + content.width + gap
    const top = content.y - gap
    const bottom = content.y + content.height + gap
    ctx.strokeStyle = theme.accent
    ctx.lineWidth = Math.max(1, bodySize * 0.035)
    for (const [x, y] of [[left, top], [right, top], [left, bottom], [right, bottom]] as const) {
      ctx.beginPath()
      ctx.moveTo(x - arm, y)
      ctx.lineTo(x + arm, y)
      ctx.moveTo(x, y - arm)
      ctx.lineTo(x, y + arm)
      ctx.stroke()
    }
  }

  drawSignature(ctx, theme, area, content, bodySize, pageNumber)

}


/** Draws a theme's signature motif: the one detail that makes it recognisable. */
export function drawSignature(
  ctx: CanvasRenderingContext2D,
  theme: CardTheme,
  area: { x: number; y: number; width: number; height: number },
  content: { x: number; y: number; width: number; height: number },
  bodySize: number,
  pageNumber?: PageNumberInfo,
): void {
  const sig = theme.layout.signature
  if (sig === 'none') return
  const { x, y, width, height } = area
  const cx = x + width / 2

  ctx.save()
  switch (sig) {
    case 'museum': {
      // A hairline frame with a small solid square: the gallery catalog mark.
      ctx.strokeStyle = theme.border
      ctx.lineWidth = 1
      ctx.strokeRect(x + 0.5, y + 0.5, width - 1, height - 1)
      const mark = Math.max(16, bodySize * 0.95)
      ctx.fillStyle = theme.accent
      ctx.fillRect(content.x, y + bodySize * 0.5, mark, mark)
      ctx.fillStyle = theme.ink
      ctx.globalAlpha = 0.25
      ctx.fillRect(content.x + mark * 0.2, y + bodySize * 0.5 + mark * 0.2, mark * 0.6, mark * 0.6)
      ctx.globalAlpha = 1
      break
    }
    case 'crosshair': {
      // International-style registration cross and a red index tab.
      ctx.strokeStyle = theme.accent
      ctx.lineWidth = Math.max(2, bodySize * 0.08)
      const arm = bodySize * 1.1
      const px = content.x + arm
      const py = content.y - bodySize * 0.9
      ctx.beginPath()
      ctx.moveTo(px - arm, py); ctx.lineTo(px + arm, py)
      ctx.moveTo(px, py - arm); ctx.lineTo(px, py + arm)
      ctx.stroke()
      ctx.fillStyle = theme.accent
      ctx.fillRect(x + width - bodySize * 1.6, y, bodySize * 1.6, bodySize * 0.34)
      break
    }
    case 'spotlight': {
      // Soft cone of light from the top centre.
      const grad = ctx.createRadialGradient(cx, y, bodySize, cx, y, height * 0.9)
      grad.addColorStop(0, 'rgba(226,168,86,0.16)')
      grad.addColorStop(1, 'rgba(226,168,86,0)')
      ctx.fillStyle = grad
      ctx.fillRect(x, y, width, height)
      break
    }
    case 'neon': {
      // Acid band that bleeds into a thin rule below.
      ctx.fillStyle = theme.accent
      ctx.fillRect(x, y, width, Math.max(8, bodySize * 0.28))
      ctx.globalAlpha = 0.35
      ctx.fillRect(x, y + bodySize * 0.28, width, 3)
      ctx.globalAlpha = 0.12
      ctx.fillRect(x + width * 0.7, y, width * 0.3, height)
      ctx.globalAlpha = 0.35
      ctx.globalAlpha = 1
      break
    }
    case 'spine': {
      // Deep book-spine shading with a gold foil rule.
      const w = Math.max(22, bodySize * 1.5)
      const grad = ctx.createLinearGradient(x, 0, x + w, 0)
      grad.addColorStop(0, 'rgba(60,42,24,0.42)')
      grad.addColorStop(0.5, 'rgba(60,42,24,0.12)')
      grad.addColorStop(1, 'rgba(60,42,24,0)')
      ctx.fillStyle = grad
      ctx.fillRect(x, y, w, height)
      ctx.strokeStyle = 'rgba(158,59,36,0.7)'
      ctx.lineWidth = Math.max(1, bodySize * 0.04)
      ctx.beginPath(); ctx.moveTo(x + w, y); ctx.lineTo(x + w, y + height); ctx.stroke()
      // Two foil bands like a bound book's spine.
      ctx.fillStyle = 'rgba(158,59,36,0.5)'
      ctx.fillRect(x, y + height * 0.16, w * 0.7, Math.max(2, bodySize * 0.08))
      ctx.fillRect(x, y + height * 0.84, w * 0.7, Math.max(2, bodySize * 0.08))
      break
    }
    case 'seal': {
      // Vermilion seal square in the lower corner.
      const size = Math.max(24, bodySize * 1.7)
      ctx.strokeStyle = theme.accent
      ctx.lineWidth = Math.max(2, bodySize * 0.12)
      ctx.strokeRect(x + width - size - bodySize, y + height - size - bodySize, size, size)
      ctx.globalAlpha = 0.5
      ctx.fillStyle = theme.accent
      ctx.font = fontString(size * 0.5, 700, false, '"Noto Serif SC", serif')
      ctx.fillText('印', x + width - size - bodySize + size * 0.16, y + height - bodySize - size * 0.2)
      ctx.globalAlpha = 1
      break
    }
    case 'rules': {
      // Vertical rules are drawn by the text renderer between the actual columns.
      break
    }
    case 'dots': {
      // Architectural dot grid across the page.
      const step = Math.max(20, bodySize * 1.15)
      ctx.fillStyle = withAlpha(theme.accent.startsWith('#') ? theme.accent : '#2F5D8A', 0.22)
      for (let py = y + step; py < y + height; py += step) {
        for (let px = x + step; px < x + width; px += step) {
          ctx.beginPath(); ctx.arc(px, py, Math.max(1, bodySize * 0.045), 0, Math.PI * 2); ctx.fill()
        }
      }
      ctx.fillStyle = theme.accent
      ctx.globalAlpha = 0.8
      ctx.fillRect(x, y + bodySize * 1.1, Math.max(3, bodySize * 0.12), height * 0.62)
      ctx.globalAlpha = 1
      break
    }
    case 'ticket': {
      // Perforated tear edge down the right side.
      ctx.fillStyle = theme.bg.startsWith('#') ? theme.bg : '#23252A'
      const r = Math.max(6, bodySize * 0.3)
      for (let py = y + r * 2; py < y + height; py += r * 3) {
        ctx.beginPath(); ctx.arc(x + width, py, r, 0, Math.PI * 2); ctx.fill()
      }
      break
    }
    case 'glass': {
      // The night aurora is a clean dark pane: the frosted highlight lines read
      // as stray marks on it, so only the two light glass themes get them.
      if (theme.id === 'aurora-night') break
      // Frosted panel with a bright top edge.
      ctx.strokeStyle = 'rgba(255,255,255,0.6)'
      ctx.lineWidth = Math.max(1, bodySize * 0.05)
      ctx.beginPath(); ctx.moveTo(x + bodySize, y + 2); ctx.lineTo(x + width - bodySize, y + 2); ctx.stroke()
      ctx.fillStyle = 'rgba(255,255,255,0.18)'
      ctx.fillRect(x + bodySize * 1.2, y + bodySize * 1.2, width * 0.22, Math.max(3, bodySize * 0.12))
      break
    }
    case 'soft': {
      // Warm silk wash at the bottom.
      const grad = ctx.createLinearGradient(0, y + height * 0.5, 0, y + height)
      grad.addColorStop(0, 'rgba(232,197,229,0)')
      grad.addColorStop(1, 'rgba(232,197,229,0.4)')
      ctx.fillStyle = grad
      ctx.fillRect(x, y + height * 0.5, width, height * 0.5)
      break
    }
    case 'note': {
      // Yellow memo strip across the top edge.
      ctx.fillStyle = theme.accent
      ctx.fillRect(x + width * 0.1, y, width * 0.8, Math.max(5, bodySize * 0.16))
      break
    }
    case 'solid': {
      // A single high-contrast corner wedge.
      ctx.fillStyle = theme.accent
      ctx.globalAlpha = 0.9
      const w = bodySize * 2.4
      ctx.beginPath(); ctx.moveTo(x + width, y); ctx.lineTo(x + width - w, y); ctx.lineTo(x + width, y + w); ctx.closePath(); ctx.fill()
      ctx.globalAlpha = 0.6
      ctx.strokeStyle = theme.accent
      ctx.lineWidth = Math.max(1, bodySize * 0.05)
      ctx.beginPath(); ctx.moveTo(x + width * 0.55, y + height); ctx.lineTo(x + width, y + height * 0.55); ctx.stroke()
      ctx.globalAlpha = 1
      break
    }
    case 'gold': {
      // Vermilion lacquer card: one hairline gold frame with heavier corner
      // brackets, an opening quote at the top-left and the page number at the
      // top-right. No nested frames or corner diamonds.
      const inset = bodySize * 1.35
      const left = x + inset
      const top = y + inset
      const right = x + width - inset
      const bottom = y + height - inset
      ctx.strokeStyle = withAlpha(theme.accent, 0.42)
      ctx.lineWidth = 1
      ctx.strokeRect(left + 0.5, top + 0.5, right - left - 1, bottom - top - 1)

      const arm = bodySize * 1.05
      ctx.strokeStyle = withAlpha(theme.accent, 0.92)
      ctx.lineWidth = Math.max(1.5, bodySize * 0.055)
      for (const [cx, cy, sx, sy] of [
        [left, top, 1, 1], [right, top, -1, 1],
        [left, bottom, 1, -1], [right, bottom, -1, -1],
      ] as const) {
        ctx.beginPath()
        ctx.moveTo(cx + sx * arm, cy)
        ctx.lineTo(cx, cy)
        ctx.lineTo(cx, cy + sy * arm)
        ctx.stroke()
      }

      // Oversized opening quotation mark above the first line of copy.
      ctx.fillStyle = withAlpha(theme.accent, 0.92)
      ctx.font = fontString(bodySize * 2.2, 700, false, '"Noto Serif SC", serif')
      ctx.textAlign = 'left'
      ctx.fillText('“', content.x - bodySize * 0.12, content.y - bodySize * 0.62)
      break
    }
    case 'date': {
      // Oversized ghost page numeral behind the header; follows the actual
      // page so page 2 reads 02 instead of a frozen 01.
      if (pageNumber && !pageNumber.enabled) break
      const label = String((pageNumber?.index ?? 0) + 1).padStart(2, '0')
      ctx.fillStyle = withAlpha(theme.accent, 0.12)
      ctx.font = fontString(bodySize * 6, 700, false, '"Noto Serif SC", serif')
      ctx.textAlign = 'right'
      ctx.fillText(label, x + width - bodySize, y + bodySize * 5)
      ctx.textAlign = 'start'
      break
    }
    case 'masthead': {
      // A bold editorial colour band with a thin rule beneath.
      ctx.fillStyle = theme.accent
      ctx.fillRect(x, y, width * 0.36, Math.max(8, bodySize * 0.5))
      ctx.strokeStyle = theme.accent
      ctx.lineWidth = 1
      ctx.beginPath(); ctx.moveTo(x, y + bodySize * 0.8); ctx.lineTo(x + width, y + bodySize * 0.8); ctx.stroke()
      break
    }
    case 'hardshadow': {
      // Offset neon outline, not a filled slab: a filled slab would cover the
      // page when there is no raised panel behind it.
      ctx.strokeStyle = theme.accent
      ctx.lineWidth = Math.max(2, bodySize * 0.12)
      const off = bodySize * 0.4
      ctx.strokeRect(x + off, y + off, width - off * 2, height - off * 2)
      break
    }
    case 'film': {
      // Sprocket holes at top and bottom.
      ctx.fillStyle = 'rgba(255,255,255,0.12)'
      const s = Math.max(8, bodySize * 0.36)
      for (let px = x + s; px < x + width - s; px += s * 2.4) {
        roundRect(ctx, px, y + s * 0.5, s, s * 0.6, s * 0.15); ctx.fill()
        roundRect(ctx, px, y + height - s * 1.1, s, s * 0.6, s * 0.15); ctx.fill()
      }
      ctx.strokeStyle = 'rgba(229,169,59,0.5)'
      ctx.lineWidth = 1
      ctx.strokeRect(x + s * 0.7, y + s * 1.6, width - s * 1.4, height - s * 3.2)
      break
    }
    case 'galleryCard': {
      // White-cube gallery poster: a raised white card with a soft shadow,
      // an inner mat hairline and a terracotta artwork disc bleeding off the
      // top-right corner.
      const radius = theme.layout.panelRadius
      ctx.save()
      ctx.shadowColor = 'rgba(20, 20, 19, 0.18)'
      ctx.shadowBlur = bodySize * 0.9
      ctx.shadowOffsetY = bodySize * 0.28
      ctx.fillStyle = theme.surface
      roundRect(ctx, x, y, width, height, radius)
      ctx.fill()
      ctx.restore()

      ctx.save()
      roundRect(ctx, x, y, width, height, radius)
      ctx.clip()
      const discR = width * 0.2
      const discX = x + width * 0.94
      const discY = y + height * 0.11
      ctx.fillStyle = withAlpha(theme.accent, 0.12)
      ctx.beginPath()
      ctx.arc(discX, discY, discR, 0, Math.PI * 2)
      ctx.fill()
      ctx.strokeStyle = withAlpha(theme.accent, 0.32)
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.arc(discX, discY, discR, 0, Math.PI * 2)
      ctx.stroke()
      ctx.restore()

      ctx.strokeStyle = theme.border
      ctx.lineWidth = 1.5
      roundRect(ctx, x, y, width, height, radius)
      ctx.stroke()
      // Inner passe-partout hairline.
      const mat = bodySize * 0.72
      ctx.strokeStyle = withAlpha(theme.ink, 0.1)
      ctx.lineWidth = 1
      roundRect(ctx, x + mat, y + mat, width - mat * 2, height - mat * 2, Math.max(2, radius - mat * 0.4))
      ctx.stroke()
      break
    }
    case 'swissGrid': {
      // International-style poster grid: faint column rules, a red margin
      // spine and heavy rules top and bottom. The page progress line grows
      // along the top rule.
      const top = y + (content.y - y) * 0.48
      const bottom = y + height - (top - y)
      ctx.strokeStyle = withAlpha(theme.ink, 0.08)
      ctx.lineWidth = 1
      for (let column = 1; column < 4; column++) {
        const gx = content.x + (content.width * column) / 4
        ctx.beginPath()
        ctx.moveTo(gx, content.y)
        ctx.lineTo(gx, content.y + content.height)
        ctx.stroke()
      }
      const spineX = content.x - bodySize * 1.25
      const spineW = Math.max(8, bodySize * 0.42)
      ctx.fillStyle = theme.accent
      ctx.fillRect(spineX, top, spineW, bottom - top)
      ctx.strokeStyle = theme.border
      ctx.lineWidth = 1.5
      for (const row of [top, bottom]) {
        ctx.beginPath()
        ctx.moveTo(content.x, row)
        ctx.lineTo(content.x + content.width, row)
        ctx.stroke()
      }
      break
    }
  }
  ctx.restore()
}


/**
 * Prints the page number in a form that belongs to the theme: each theme has
 * its own placement, weight and framing instead of one shared bottom-right
 * "01 / 05" line. Drawn over the page after the copy so margins never hide it.
 */
export function drawThemePageNumber(
  ctx: CanvasRenderingContext2D,
  theme: CardTheme,
  geometry: CardGeometry,
  bodySize: number,
  page: { width: number; height: number },
  info: PageNumberInfo,
): void {
  if (!info.enabled) return
  // The calendar's ghost numeral is a watermark behind the copy; it is drawn
  // by drawSignature so text always stays readable on top of it.
  if (theme.id === 'calendar') return
  if (isTextOnlyTheme(theme)) return
  if (info.total <= 1) return

  const { content, panel } = geometry
  const pad2 = (value: number) => String(value).padStart(2, '0')
  const pageNo = info.index + 1
  const progress = Math.min(1, Math.max(0, pageNo / info.total))
  const current = pad2(pageNo)
  const accent = theme.accent
  const serif = '"Noto Serif SC", "Songti SC", serif'
  const sans = 'system-ui, "PingFang SC", sans-serif'
  const mono = CARD_MONO_STACK
  const display = resolveCardFont('auto', theme, 'heading')
  const right = content.x + content.width
  const centerX = page.width / 2
  const footerCenter = geometry.footerTop + bodySize * 1.05

  ctx.save()
  switch (theme.id) {
    case 'gallery': {
      // Row of tiny museum squares at the bottom centre; the current one is red.
      if (info.total <= 12) {
        const size = bodySize * 0.34
        const gap = bodySize * 0.78
        const startX = centerX - ((info.total - 1) * gap) / 2
        const y = geometry.footerTop + bodySize * 1.05
        for (let index = 0; index < info.total; index++) {
          const x = startX + index * gap
          if (index === info.index) {
            ctx.fillStyle = accent
            ctx.fillRect(x - size / 2, y - size / 2, size, size)
          } else {
            ctx.strokeStyle = withAlpha(theme.ink, 0.28)
            ctx.lineWidth = 1.5
            ctx.strokeRect(x - size / 2, y - size / 2, size, size)
          }
        }
      } else {
        const fs = bodySize * 0.62
        ctx.font = fontString(fs, 600, false, sans)
        ctx.fillStyle = accent
        ctx.textAlign = 'center'
        ctx.fillText(String(pageNo), centerX, footerCenter)
        ctx.textAlign = 'left'
      }
      break
    }
    case 'swiss': {
      // Top red rule grows with reading progress from the margin spine;
      // full width on the last page.
      const y = content.y * 0.48
      const height = Math.max(3, bodySize * 0.15)
      const startX = content.x - bodySize * 1.25
      const span = content.x + content.width - startX
      ctx.fillStyle = accent
      ctx.fillRect(startX, y - height / 2, span * progress, height)
      break
    }
    case 'obsidian': {
      // Gold progress ring with the page numeral at its centre.
      const radius = bodySize * 1.05
      const cx = centerX
      const cy = geometry.footerTop + bodySize * 1.1
      ctx.strokeStyle = 'rgba(255,255,255,0.14)'
      ctx.lineWidth = Math.max(2, bodySize * 0.08)
      ctx.beginPath()
      ctx.arc(cx, cy, radius, 0, Math.PI * 2)
      ctx.stroke()
      ctx.strokeStyle = accent
      ctx.beginPath()
      ctx.arc(cx, cy, radius, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress)
      ctx.stroke()
      const fs = bodySize * 0.86
      ctx.font = fontString(fs, 700, false, sans)
      ctx.fillStyle = accent
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(String(pageNo), cx, cy + fs * 0.04)
      ctx.textBaseline = 'alphabetic'
      ctx.textAlign = 'left'
      break
    }
    case 'monolith': {
      // Giant lime numeral plus a vertical neon progress bar at the right edge.
      const fs = bodySize * 2.1
      const baseline = page.height - geometry.pagePadding * 0.3
      ctx.font = fontString(fs, 800, false, display)
      ctx.textAlign = 'right'
      ctx.fillStyle = accent
      ctx.fillText(String(pageNo), right, baseline)
      ctx.textAlign = 'left'
      const barX = page.width - geometry.pagePadding * 0.4
      const top = content.y
      const bottom = content.y + content.height
      const barW = Math.max(3, bodySize * 0.13)
      const span = bottom - top
      ctx.fillStyle = withAlpha('#FFFFFF', 0.12)
      ctx.fillRect(barX, top, barW, span)
      ctx.fillStyle = accent
      ctx.fillRect(barX, bottom - span * progress, barW, span * progress)
      break
    }
    case 'bookpage': {
      // Letterpress-style centered folio with hairline rules on both sides.
      const fs = bodySize * 0.64
      const baseline = geometry.footerTop + bodySize * 0.86
      const label = String(pageNo)
      ctx.font = fontString(fs, 400, false, display)
      ctx.fillStyle = withAlpha(theme.ink, 0.72)
      ctx.textAlign = 'center'
      ctx.fillText(label, centerX, baseline)
      const textWidth = ctx.measureText(label).width
      const ruleY = baseline - fs * 0.32
      const innerGap = textWidth / 2 + bodySize * 0.72
      const ruleLength = bodySize * 1.15
      ctx.strokeStyle = withAlpha(accent, 0.55)
      ctx.lineWidth = Math.max(1, bodySize * 0.028)
      ctx.beginPath()
      ctx.moveTo(centerX - innerGap - ruleLength, ruleY)
      ctx.lineTo(centerX - innerGap, ruleY)
      ctx.moveTo(centerX + innerGap, ruleY)
      ctx.lineTo(centerX + innerGap + ruleLength, ruleY)
      ctx.stroke()
      // A tiny diamond closes each rule, echoing the spine's foil bands.
      const d = Math.max(2, bodySize * 0.085)
      ctx.fillStyle = withAlpha(accent, 0.72)
      for (const x of [centerX - innerGap, centerX + innerGap]) {
        ctx.beginPath()
        ctx.moveTo(x, ruleY - d)
        ctx.lineTo(x + d, ruleY)
        ctx.lineTo(x, ruleY + d)
        ctx.lineTo(x - d, ruleY)
        ctx.closePath()
        ctx.fill()
      }
      ctx.textAlign = 'left'
      break
    }
    case 'notebook': {
      // Blueprint tag in the top-right margin with just the page numeral.
      const fs = bodySize * 0.52
      const text = `P.${pageNo}`
      ctx.font = fontString(fs, 600, false, mono)
      const width = ctx.measureText(text).width
      const boxH = bodySize * 1.15
      const boxW = width + bodySize * 0.9
      const x = right - boxW
      const y = content.y - bodySize * 1.52
      ctx.fillStyle = theme.surface
      roundRect(ctx, x, y, boxW, boxH, bodySize * 0.18)
      ctx.fill()
      ctx.strokeStyle = accent
      ctx.lineWidth = 1.5
      ctx.stroke()
      ctx.fillStyle = accent
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(text, x + boxW / 2, y + boxH / 2 + fs * 0.04)
      ctx.textBaseline = 'alphabetic'
      ctx.textAlign = 'left'
      break
    }
    case 'aurora-dawn': {
      // Carousel-style glass segments at the bottom; the current segment grows.
      if (info.total <= 12) {
        const gap = bodySize * 0.26
        const smallW = bodySize * 0.48
        const currentW = bodySize * 1.05
        const totalW = (info.total - 1) * smallW + currentW + (info.total - 1) * gap
        let x = centerX - totalW / 2
        const y = geometry.footerTop + bodySize * 1.05
        const h = Math.max(5, bodySize * 0.2)
        for (let index = 0; index < info.total; index++) {
          const w = index === info.index ? currentW : smallW
          ctx.fillStyle = index === info.index ? accent : 'rgba(25,24,26,0.18)'
          roundRect(ctx, x, y - h / 2, w, h, h / 2)
          ctx.fill()
          x += w + gap
        }
      } else {
        const fs = bodySize * 0.62
        ctx.font = fontString(fs, 600, false, sans)
        ctx.fillStyle = accent
        ctx.textAlign = 'center'
        ctx.fillText(String(pageNo), centerX, footerCenter)
        ctx.textAlign = 'left'
      }
      break
    }
    case 'aurora-mist': {
      // Circular badge in the top-right corner: just the numeral, no total.
      const d = bodySize * 1.4
      const cx = panel ? panel.x + panel.width - bodySize * 0.85 : right
      const cy = panel ? panel.y + bodySize * 0.85 : content.y * 0.5
      ctx.fillStyle = 'rgba(255,255,255,0.78)'
      ctx.beginPath()
      ctx.arc(cx, cy, d / 2, 0, Math.PI * 2)
      ctx.fill()
      ctx.strokeStyle = withAlpha(accent, 0.7)
      ctx.lineWidth = 1.5
      ctx.stroke()
      ctx.font = fontString(bodySize * 0.78, 700, false, sans)
      ctx.fillStyle = theme.ink
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(String(pageNo), cx, cy + bodySize * 0.04)
      ctx.textBaseline = 'alphabetic'
      ctx.textAlign = 'left'
      break
    }
    case 'aurora-night': {
      // Dot rail: the current page is a glowing accent dot.
      if (info.total <= 12) {
        const gap = bodySize * 0.62
        const startX = centerX - ((info.total - 1) * gap) / 2
        const dotsY = geometry.footerTop + bodySize * 1.05
        for (let index = 0; index < info.total; index++) {
          const active = index === info.index
          ctx.beginPath()
          ctx.arc(startX + index * gap, dotsY, bodySize * (active ? 0.2 : 0.13), 0, Math.PI * 2)
          ctx.fillStyle = active ? accent : 'rgba(255,255,255,0.3)'
          ctx.fill()
        }
      } else {
        const fs = bodySize * 0.62
        ctx.font = fontString(fs, 600, false, sans)
        ctx.fillStyle = accent
        ctx.textAlign = 'center'
        ctx.fillText(String(pageNo), centerX, footerCenter)
        ctx.textAlign = 'left'
      }
      break
    }
    case 'klein': {
      // Oversized yellow page numeral in the top-right margin, no total.
      const fs = bodySize * 2
      const baseline = content.y - bodySize * 0.28
      ctx.font = fontString(fs, 800, false, display)
      ctx.fillStyle = accent
      ctx.textAlign = 'right'
      ctx.fillText(String(pageNo), right, baseline)
      ctx.textAlign = 'left'
      break
    }
    case 'vermilion': {
      // Gold counter tucked inside the top-right of the frame (reference style).
      const inset = bodySize * 1.35
      const fs = bodySize * 0.58
      ctx.font = fontString(fs, 500, false, sans)
      ctx.fillStyle = withAlpha(accent, 0.85)
      ctx.textAlign = 'right'
      ctx.fillText(`${current} / ${pad2(info.total)}`, page.width - inset - bodySize * 0.65, inset + bodySize * 1.2)
      ctx.textAlign = 'left'
      break
    }
    case 'magazine-cover': {
      // White issue number inside the red band, top-right.
      const fs = bodySize * 0.54
      ctx.font = fontString(fs, 700, false, display)
      ctx.fillStyle = '#FFFFFF'
      ctx.textAlign = 'right'
      const bandTop = panel ? panel.y : 0
      const bandRight = panel ? panel.x + panel.width : page.width
      ctx.fillText(`NO.${current}`, bandRight - bodySize * 1.2, bandTop + geometry.bandHeight / 2 + fs * 0.36)
      ctx.textAlign = 'left'
      break
    }
    case 'acid-zine': {
      // Neon-outlined black sticker in the bottom margin with the page numeral.
      const fs = bodySize * 0.62
      const text = current
      ctx.font = fontString(fs, 700, false, mono)
      const width = ctx.measureText(text).width
      const boxH = bodySize * 1.15
      const boxW = width + bodySize * 0.95
      const x = right - boxW
      const y = geometry.footerTop + bodySize * 0.5
      ctx.fillStyle = '#0E0F12'
      ctx.fillRect(x, y, boxW, boxH)
      ctx.strokeStyle = accent
      ctx.lineWidth = Math.max(2, bodySize * 0.07)
      ctx.strokeRect(x, y, boxW, boxH)
      ctx.fillStyle = accent
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(text, x + boxW / 2, y + boxH / 2 + fs * 0.03)
      ctx.textBaseline = 'alphabetic'
      ctx.textAlign = 'left'
      break
    }
    case 'cinema': {
      // Film frames in the lower letterbox bar; the current frame is lit gold.
      if (info.total <= 12) {
        const frameW = bodySize * 0.55
        const frameH = bodySize * 0.26
        const gap = bodySize * 0.22
        const totalW = info.total * frameW + (info.total - 1) * gap
        const startX = centerX - totalW / 2
        const barHeight = geometry.barHeight || Math.round(page.height * 0.032)
        const y = page.height - barHeight / 2 - frameH / 2
        for (let index = 0; index < info.total; index++) {
          const x = startX + index * (frameW + gap)
          ctx.fillStyle = index === info.index ? accent : 'rgba(255,255,255,0.35)'
          roundRect(ctx, x, y, frameW, frameH, frameH * 0.15)
          ctx.fill()
        }
      } else {
        const fs = bodySize * 0.55
        const barHeight = geometry.barHeight || Math.round(page.height * 0.032)
        ctx.font = fontString(fs, 500, false, mono)
        ctx.fillStyle = accent
        ctx.textAlign = 'center'
        ctx.fillText(String(pageNo), centerX, page.height - barHeight / 2 + fs * 0.36)
        ctx.textAlign = 'left'
      }
      break
    }
  }
  ctx.restore()
}

export function drawFooter(
  ctx: CanvasRenderingContext2D,
  settings: CardSettings,
  theme: CardTheme,
  geometry: CardGeometry,
  bodySize: number,
  _options: RenderOptions,
): void {
  if (isTextOnlyTheme(theme)) return
  const size = bodySize * 0.58
  const baseline = geometry.footerTop + size * 1.5
  const name = settings.author.name.trim()
  const handle = settings.author.handle.trim()
  const label = [name, handle].filter(Boolean).join('  ·  ')
  const font = fontString(size, 500, false, 'system-ui, sans-serif')

  if (label) {
    drawRunText(ctx, label, geometry.content.x, baseline, font, theme.muted, 0)
  }

  const rightEdge = geometry.content.x + geometry.content.width

  const seal = settings.author.seal.trim()
  if (seal) {
    const boxSize = size * 2.1
    const boxX = rightEdge - boxSize
    const boxY = baseline - boxSize + size * 0.45
    ctx.fillStyle = '#b2372f'
    roundRect(ctx, boxX, boxY, boxSize, boxSize, boxSize * 0.16)
    ctx.fill()
    ctx.fillStyle = '#fff'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = fontString(boxSize * 0.52, 700, false, theme.headingFont === 'serif' ? '"Noto Serif SC", serif' : 'system-ui, sans-serif')
    ctx.fillText(seal.slice(0, 2), boxX + boxSize / 2, boxY + boxSize / 2 + boxSize * 0.02)
    ctx.textAlign = 'start'
    ctx.textBaseline = 'alphabetic'
  }
}

/** Paints one card page into a context already sized to the page. */
export function renderCardPage(
  ctx: CanvasRenderingContext2D,
  page: LaidPage,
  settings: CardSettings,
  theme: CardTheme,
  options: RenderOptions,
): void {
  const bodySize = baseBodySize(page.width) * settings.fontScale
  const footerHeight = settings.showFooter && !isTextOnlyTheme(theme) ? bodySize * 2.1 : 0
  const geometry = cardGeometry(theme, settings, page.width, page.height, footerHeight)

  ctx.save()
  paintCardBackground(ctx, resolveCardBackground(settings, theme), theme, page.width, page.height)

  const measure: Measure = (text, font) => {
    ctx.font = font
    return ctx.measureText(text).width
  }
  const lineContext: LineRenderContext = { measure, theme, settings, accent: theme.accent }

  drawThemeChrome(ctx, page, theme, geometry, bodySize, {
    index: options.index,
    total: options.total,
    enabled: settings.showPageNumber,
  })

  // Use the exact same collapsed-gap rule as the layout engine. Adding
  // `after + before` here used to push blocks lower than the paginator
  // predicted, which could shove a line into the footer or the next block.
  let y = geometry.content.y
  let previous: LaidBlock | null = null
  for (const block of page.blocks) {
    y += gapBetween(previous, block)
    drawBlock(ctx, block, geometry.content.x, y, geometry.content.width, theme, lineContext, options)
    y += block.height
    previous = block
  }

  drawThemePageNumber(ctx, theme, geometry, bodySize, page, {
    index: options.index,
    total: options.total,
    enabled: settings.showPageNumber,
  })

  if (settings.showFooter) {
    drawFooter(ctx, settings, theme, geometry, bodySize, options)
  }
  ctx.restore()
}

/** Renders every page into fresh canvases at the requested export scale. */
export function renderCardCanvases(
  pages: LaidPage[],
  settings: CardSettings,
  theme: CardTheme,
  title: string,
  images: Map<string, CanvasImageSource>,
  createCanvas: (width: number, height: number) => HTMLCanvasElement,
): HTMLCanvasElement[] {
  const scale = settings.exportScale
  return pages.map((page, index) => {
    const canvas = createCanvas(Math.round(page.width * scale), Math.round(page.height * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('无法创建画布上下文')
    ctx.scale(scale, scale)
    renderCardPage(ctx, page, settings, theme, { index, total: pages.length, title, images })
    return canvas
  })
}
