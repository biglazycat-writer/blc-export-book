import JSZip from 'jszip'
import { saveExportFile } from '../../lib/save-export'
import { cardFileStem } from './card-markdown'
import { cardRatio } from './card-themes'
import type { CardFormat, CardSettings } from './card-types'

const MIME: Record<CardFormat, string> = {
  png: 'image/png',
  webp: 'image/webp',
  jpeg: 'image/jpeg',
}

const EXTENSION: Record<CardFormat, string> = {
  png: '.png',
  webp: '.webp',
  jpeg: '.jpg',
}

/** Falls back to PNG when the engine cannot encode the requested format. */
export function supportsCanvasFormat(canvas: HTMLCanvasElement, format: CardFormat): boolean {
  if (format === 'png') return true
  try {
    return canvas.toDataURL(MIME[format]).startsWith(`data:${MIME[format]}`)
  } catch {
    return false
  }
}

export function canvasToBlob(canvas: HTMLCanvasElement, format: CardFormat, quality: number): Promise<Blob> {
  const mime = MIME[format]
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      blob => (blob ? resolve(blob) : reject(new Error('图片编码失败'))),
      mime,
      format === 'png' ? undefined : quality,
    )
  })
}

export interface CardExportInput {
  canvases: HTMLCanvasElement[]
  settings: CardSettings
  title: string
  onProgress?: (written: number, total: number) => void
}

export function cardExportFilename(settings: CardSettings, title: string, pageCount: number): string {
  const stem = cardFileStem(title)
  const ratio = cardRatio(settings.ratio).label.replace(':', 'x')
  const format = settings.format
  if (pageCount > 1) return `${stem}-${ratio}.zip`
  return `${stem}-${ratio}${EXTENSION[format]}`
}

/** Renders the blobs, packing multi-page cards into a ZIP. */
export async function buildCardExportBlob(input: CardExportInput): Promise<Blob> {
  const { canvases, settings, title } = input
  const format = canvases.length && supportsCanvasFormat(canvases[0]!, settings.format) ? settings.format : 'png'
  if (canvases.length === 1) {
    return canvasToBlob(canvases[0]!, format, settings.quality)
  }
  const stem = cardFileStem(title)
  const ratio = cardRatio(settings.ratio).label.replace(':', 'x')
  const zip = new JSZip()
  const folder = zip.folder(stem) ?? zip
  for (let index = 0; index < canvases.length; index++) {
    const blob = await canvasToBlob(canvases[index]!, format, settings.quality)
    folder.file(`${stem}-${ratio}-${String(index + 1).padStart(2, '0')}${EXTENSION[format]}`, blob)
  }
  return zip.generateAsync({ type: 'blob', compression: 'STORE' })
}

export async function exportCard(input: CardExportInput): Promise<{ cancelled: boolean; path?: string }> {
  const filename = cardExportFilename(input.settings, input.title, input.canvases.length)
  return saveExportFile(
    filename,
    () => buildCardExportBlob(input),
    (written, total) => input.onProgress?.(written, total),
    'card',
  )
}
