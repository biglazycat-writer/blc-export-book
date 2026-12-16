import { type CardTheme, paintCardBackground } from './card-themes'

/**
 * Draws a miniature of a theme for the theme picker. This is not a screenshot
 * of a real card: it is a compact, deterministic mock-up that shows the
 * theme's defining traits (panel, frame, band, grid, spine, bars, ink and
 * accent) at a glance, the way a design tool presents its presets.
 */
export function drawThemeThumbnail(
  ctx: CanvasRenderingContext2D,
  theme: CardTheme,
  width: number,
  height: number,
): void {
  ctx.save()
  paintCardBackground(ctx, { mode: 'theme' }, theme, width, height)

  const preset = theme.layout
  const panelInset = preset.panel === 'card' ? Math.max(3, width * 0.09) : 0
  const area = {
    x: panelInset,
    y: panelInset,
    width: width - panelInset * 2,
    height: height - panelInset * 2,
  }

  // Raised surface card.
  if (preset.panel === 'card') {
    ctx.fillStyle = theme.surface
    const r = Math.min(preset.panelRadius > 8 ? 5 : 2, area.width / 2, area.height / 2)
    ctx.beginPath()
    ctx.roundRect?.(area.x, area.y, area.width, area.height, r)
    ctx.fill()
  }

  // Interior content region, inset from the frame and chrome.
  const pad = Math.max(4, Math.min(width, height) * 0.14)
  let cx = area.x + pad
  let cy = area.y + pad
  let cw = area.width - pad * 2

  // Cinema letterbox.
  if (preset.bars === 'cinema') {
    const bar = Math.max(2, height * 0.1)
    ctx.fillStyle = 'rgba(0,0,0,0.85)'
    ctx.fillRect(0, 0, width, bar)
    ctx.fillRect(0, height - bar, width, bar)
    cy += bar
  }

  // Accent band across the top.
  if (preset.band === 'top') {
    ctx.fillStyle = theme.accent
    const band = Math.max(3, height * 0.09)
    ctx.beginPath()
    ctx.roundRect?.(area.x, area.y, area.width, preset.panelRadius > 8 ? 5 : 2)
    ctx.fill()
    ctx.fillRect(area.x, area.y, area.width, band)
    cy += band * 0.6
  }

  // Style label above the mock text.

  // Grid patterns.
  if (preset.grid === 'dots') {
    ctx.fillStyle = theme.border
    const step = Math.max(5, cw / 9)
    for (let y = area.y + step; y < area.y + area.height - 2; y += step) {
      for (let x = area.x + step; x < area.x + area.width - 2; x += step) {
        ctx.beginPath()
        ctx.arc(x, y, 0.6, 0, Math.PI * 2)
        ctx.fill()
      }
    }
  } else if (preset.grid === 'lines') {
    ctx.strokeStyle = theme.border
    ctx.lineWidth = 0.6
    const step = Math.max(5, cw / 6)
    for (let y = area.y + step; y < area.y + area.height - 2; y += step) {
      ctx.beginPath()
      ctx.moveTo(area.x, y)
      ctx.lineTo(area.x + area.width, y)
      ctx.stroke()
    }
  } else if (preset.grid === 'columns') {
    ctx.strokeStyle = theme.border
    ctx.lineWidth = 0.7
    const columns = 4
    for (let index = 1; index < columns; index++) {
      const x = cx + (cw / columns) * index
      ctx.beginPath()
      ctx.moveTo(x, cy)
      ctx.lineTo(x, cy + height * 0.55)
      ctx.stroke()
    }
  }

  // Book spine shading.
  if (preset.spine === 'left') {
    const spineWidth = Math.max(2, width * 0.07)
    ctx.fillStyle = 'rgba(0,0,0,0.14)'
    ctx.fillRect(area.x, area.y, spineWidth, area.height)
    cx += spineWidth * 0.6
    cw -= spineWidth * 0.4
  }

  // Text mock-up: a bold title line, body lines, and an accent highlight.
  const line = Math.max(1.4, height * 0.055)
  const gap = line * 1.7
  ctx.fillStyle = theme.ink
  ctx.fillRect(cx, cy, cw * 0.78, line)
  ctx.globalAlpha = 0.72
  ctx.fillRect(cx, cy + gap, cw * 0.94, line * 0.68)
  ctx.fillRect(cx, cy + gap * 2, cw * 0.86, line * 0.68)
  ctx.fillRect(cx, cy + gap * 3, cw * 0.58, line * 0.68)
  ctx.globalAlpha = 1
  ctx.fillStyle = theme.accent
  ctx.fillRect(cx, cy + gap * 4, cw * 0.42, line * 0.72)

  // Red seal square for the classical vertical-layout theme.
  if (preset.grid === 'columns') {
    const seal = Math.max(4, width * 0.09)
    ctx.fillStyle = '#b2372f'
    ctx.fillRect(cx + cw - seal, cy + gap * 2, seal, seal)
  }

  // Frame lines.
  if (preset.frame !== 'none') {
    const inset = Math.max(2, pad * 0.42)
    const fx = cx - inset
    const fy = area.y + inset
    const fw = cw + inset * 2
    const fh = area.height - inset * 2
    ctx.strokeStyle = theme.border
    ctx.lineWidth = preset.frame === 'hard' ? 2 : 0.8
    ctx.strokeRect(fx, fy, fw, fh)
    if (preset.frame === 'double') {
      const inner = Math.max(1.5, inset * 0.5)
      ctx.lineWidth = 0.6
      ctx.strokeRect(fx + inner, fy + inner, fw - inner * 2, fh - inner * 2)
    }
  }

  // Single gold hairline frame for the vermilion theme.
  if (preset.signature === 'gold') {
    const inset = Math.max(2, pad * 0.42)
    ctx.strokeStyle = theme.accent
    ctx.lineWidth = 0.8
    ctx.strokeRect(area.x + inset, area.y + inset, area.width - inset * 2, area.height - inset * 2)
  }

  // Neon outline around the panel for the acid-zine theme.
  if (preset.signature === 'hardshadow') {
    const inset = Math.max(1.5, width * 0.035)
    ctx.strokeStyle = theme.accent
    ctx.lineWidth = 0.8
    ctx.strokeRect(area.x + inset, area.y + inset, area.width - inset * 2, area.height - inset * 2)
  }

  if (preset.signature === 'swissGrid') {
    ctx.strokeStyle = theme.border
    ctx.lineWidth = 0.8
    for (const y of [height * 0.08, height * 0.92]) {
      ctx.beginPath()
      ctx.moveTo(cx, y)
      ctx.lineTo(cx + cw, y)
      ctx.stroke()
    }
    ctx.fillStyle = theme.accent
    ctx.fillRect(cx, height * 0.08, cw * 0.22, 1.3)
  }

  // Corner registration marks.
  if (preset.marks === 'corners') {
    ctx.strokeStyle = theme.accent
    ctx.lineWidth = 1
    const arm = Math.max(2, width * 0.05)
    const x1 = cx - pad * 0.4
    const x2 = cx + cw + pad * 0.4
    const y1 = cy - pad * 0.4
    const y2 = cy + gap * 4 + line * 2
    for (const [x, y] of [[x1, y1], [x2, y1], [x1, y2], [x2, y2]] as const) {
      ctx.beginPath()
      ctx.moveTo(x - arm, y)
      ctx.lineTo(x + arm, y)
      ctx.moveTo(x, y - arm)
      ctx.lineTo(x, y + arm)
      ctx.stroke()
    }
  }

  // Window dots for the terminal theme.
  if (preset.chrome === 'window') {
    const r = Math.max(1.2, width * 0.018)
    const step = r * 3.4
    const colors = ['#ff5f57', '#febc2e', '#28c840']
    colors.forEach((color, index) => {
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.arc(area.x + step * (index + 1), area.y + step, r, 0, Math.PI * 2)
      ctx.fill()
    })
  }

  ctx.restore()
}
