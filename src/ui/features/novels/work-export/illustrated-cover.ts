import { BOOK_TEMPLATES, bookFontStack } from './book-templates'
import { BOOK_COVER_BACKGROUNDS } from './cover-backgrounds'
import { createDefaultCover } from './cover'
import { parseDataUrl } from './assets'
import { paperSizeMm } from './presets'
import type { BookMetadata, BookTemplateId, ExportAsset } from './types'

const designs: Record<BookTemplateId, { x: number; y: number; width: number; color: string; size: number }> = {
  'basic-a4': { x: .10, y: .075, width: .80, color: '#222521', size: 96 },
  'songting-book': { x: .08, y: .08, width: .60, color: '#32271c', size: 88 },
  'neat-book': { x: .12, y: .07, width: .76, color: '#143c3d', size: 96 },
  'wonderous-book': { x: .10, y: .10, width: .74, color: '#fff2d6', size: 96 },
  'bookly-modern': { x: .08, y: .055, width: .74, color: '#211e1b', size: 84 },
  'tufte-book': { x: .21, y: .32, width: .49, color: '#3e3326', size: 78 },
  'memoir-verse': { x: .10, y: .09, width: .68, color: '#512e29', size: 94 },
  'charged-ieee': { x: .07, y: .09, width: .42, color: '#112c50', size: 66 },
}

/** Wrap every character without truncating metadata, shrinking to fit its reserved area. */
function balancedTitleLines(text: string, maxChars: number): string[] {
  const chars = Array.from(text.trim())
  if (chars.length <= maxChars || /[A-Za-z0-9\s]/.test(text)) return [text]
  const rows = Math.ceil(chars.length / maxChars)
  const base = Math.floor(chars.length / rows)
  const extra = chars.length % rows
  let offset = 0
  return Array.from({ length: rows }, (_, index) => {
    const count = base + (index < extra ? 1 : 0)
    const line = chars.slice(offset, offset + count).join('')
    offset += count
    return line
  })
}

function fitText(ctx: CanvasRenderingContext2D, text: string, width: number, maxHeight: number, size: number, font: string, weight: number) {
  let lines: string[] = []
  do {
    ctx.font = `${weight} ${size}px ${font}`
    lines = []
    for (const paragraph of text.trim().split(/\r?\n/)) {
      let line = ''
      for (const char of paragraph) {
        if (line && ctx.measureText(line + char).width > width) {
          lines.push(line)
          line = ''
        }
        line += char
      }
      if (line) lines.push(line)
    }
    if (lines.length * size * 1.3 <= maxHeight || size <= 8) break
    size -= 2
  } while (true)
  return { lines, size }
}

export async function createIllustratedCover(meta: BookMetadata, templateId: BookTemplateId): Promise<ExportAsset | null> {
  const layout = BOOK_TEMPLATES[templateId]
  if (typeof document === 'undefined' || typeof Image === 'undefined') return createDefaultCover(meta, layout)
  const source = BOOK_COVER_BACKGROUNDS[templateId]
  if (!source) return createDefaultCover(meta, layout)
  const canvas = document.createElement('canvas')
  const paper = paperSizeMm(layout.paper)
  canvas.width = 1200
  canvas.height = Math.round(1200 * paper.height / paper.width)
  const ctx = canvas.getContext('2d')
  if (!ctx) return createDefaultCover(meta, layout)
  if (document.fonts) {
    await Promise.all([
      document.fonts.load(`700 96px ${bookFontStack(layout.fonts.heading)}`),
      document.fonts.load(`400 34px ${bookFontStack(layout.fonts.body)}`),
    ])
    await document.fonts.ready
  }
  const image = new Image()
  const loaded = await new Promise<boolean>(resolve => {
    let settled = false
    const finish = (ok: boolean) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      image.onload = null
      image.onerror = null
      resolve(ok)
    }
    image.onload = () => finish(true)
    image.onerror = () => finish(false)
    const timer = setTimeout(() => finish(false), 5000)
    image.src = source
    // JSDOM and limited Canvas implementations do not load image data URIs.
    if (image.complete && image.naturalWidth > 0) finish(true)
    else if (typeof window === 'undefined') finish(false)
  })
  if (!loaded) return createDefaultCover(meta, layout)
  // Preserve all artwork when adapting the original illustration to each paper ratio.
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
  const design = designs[templateId]
  const x = canvas.width * design.x
  const width = canvas.width * design.width
  let y = canvas.height * design.y
  ctx.textBaseline = 'top'
  ctx.fillStyle = design.color
  const fields = [
    { text: meta.title, size: design.size, height: .085, weight: 700, font: layout.fonts.heading },
    { text: meta.subtitle, size: 34, height: .052, weight: 400, font: layout.fonts.body },
    { text: meta.author, size: 31, height: .038, weight: 400, font: layout.fonts.body },
  ]
  for (const field of fields) {
    if (!field.text.trim()) continue
    const font = bookFontStack(field.font)
    const fitted = fitText(ctx, field.text, width, canvas.height * field.height, field.size, font, field.weight)
    ctx.font = `${field.weight} ${fitted.size}px ${font}`
    for (const line of fitted.lines) {
      ctx.fillText(line, x, y)
      y += fitted.size * 1.3
    }
    y += canvas.height * .009
  }
  const parsed = parseDataUrl(canvas.toDataURL('image/png'))
  return parsed ? { id: 'cover', fileName: 'cover.png', mime: 'image/png', bytes: parsed.bytes, width: canvas.width, height: canvas.height } : null
}
