import { renderMermaidSvg, svgIntrinsicSize } from '../../lib/mermaid-render'

/**
 * Async media used by the free-form card canvas: KaTeX formulas and Mermaid
 * diagrams are rasterised once into an `HTMLImageElement` and then drawn like
 * ordinary images. Keys are deterministic so the renderer can look them up
 * synchronously while painting.
 */

export interface InlineMathPart {
  kind: 'text' | 'math'
  text: string
  latex?: string
}

function decodeImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.decoding = 'async'
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('图片解码失败'))
    image.src = src
  })
}

export function formulaImageKey(latex: string, display: boolean, color: string): string {
  return `card-formula:${display ? 'block' : 'inline'}:${color}:${latex.trim()}`
}

export function diagramImageKey(code: string, dark: boolean): string {
  return `card-mermaid:${dark ? 'dark' : 'light'}:${code.trim()}`
}

/** Layout-time size lookup key for a Mermaid source. */
export function diagramSourceKey(code: string): string {
  return `mermaid:${code.trim()}`
}

/**
 * Splits plain text into text and inline-math segments. `$` followed by a
 * space or digit-only currency pairs are left as literal text.
 */
export function splitInlineMath(text: string): InlineMathPart[] {
  const parts: InlineMathPart[] = []
  let buffer = ''
  let index = 0
  const flush = () => {
    if (buffer) { parts.push({ kind: 'text', text: buffer }); buffer = '' }
  }
  while (index < text.length) {
    const char = text[index]!
    if (char === '\\' && index + 1 < text.length) {
      buffer += char + text[index + 1]!
      index += 2
      continue
    }
    if (char === '$' && text[index + 1] !== '$') {
      const next = text[index + 1]
      if (next && !/\s/.test(next)) {
        let cursor = index + 1
        let close = -1
        while (cursor < text.length) {
          const current = text[cursor]!
          if (current === '\\' && cursor + 1 < text.length) { cursor += 2; continue }
          if (current === '\n') break
          if (current === '$') {
            const previous = text[cursor - 1] ?? ''
            if (previous && !/\s/.test(previous) && text[cursor + 1] !== '$') { close = cursor; break }
          }
          cursor += 1
        }
        if (close > index + 1) {
          flush()
          parts.push({ kind: 'math', text: text.slice(index, close + 1), latex: text.slice(index + 1, close) })
          index = close + 1
          continue
        }
      }
    }
    buffer += char
    index += 1
  }
  flush()
  if (!parts.length) parts.push({ kind: 'text', text })
  return parts
}

export function inlineMathFromText(text: string): string[] {
  return splitInlineMath(text).filter(part => part.kind === 'math' && part.latex).map(part => part.latex!)
}

/**
 * Renders LaTeX through KaTeX and rasterises the HTML to a transparent PNG.
 * Reuses the same DOM-screenshot pipeline as the book exporter so formulas
 * look identical across card and book output.
 */
export async function renderFormulaImage(
  latex: string,
  display: boolean,
  color: string,
): Promise<HTMLImageElement | null> {
  if (typeof document === 'undefined') return null
  const source = latex.trim()
  if (!source) return null
  let host: HTMLDivElement | null = null
  try {
    const katex = (await import('katex')).default
    const html = katex.renderToString(source, {
      displayMode: display,
      throwOnError: false,
      strict: false,
      output: 'html',
      trust: false,
    })
    host = document.createElement('div')
    host.style.position = 'fixed'
    host.style.left = '-100000px'
    host.style.top = '0'
    host.style.display = 'inline-block'
    host.style.padding = display ? '8px 10px' : '3px 4px'
    host.style.background = 'transparent'
    host.style.color = color
    host.style.fontSize = display ? '30px' : '20px'
    host.style.lineHeight = '1.2'
    host.innerHTML = html
    document.body.appendChild(host)
    const { domToPng } = await import('modern-screenshot')
    const dataUrl = await domToPng(host, { scale: 2, backgroundColor: null })
    return await decodeImage(dataUrl)
  } catch {
    return null
  } finally {
    host?.remove()
  }
}

/** Renders a Mermaid diagram to a transparent PNG at 2x for crisp canvas output. */
export async function renderDiagramImage(code: string, dark: boolean): Promise<HTMLImageElement | null> {
  if (typeof document === 'undefined') return null
  const source = code.trim()
  if (!source) return null
  try {
    const svg = await renderMermaidSvg(source, dark ? 'dark' : 'light')
    const { width, height } = svgIntrinsicSize(svg)
    const image = await decodeImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`)
    const scale = 2
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(width * scale))
    canvas.height = Math.max(1, Math.round(height * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    return await decodeImage(canvas.toDataURL('image/png'))
  } catch {
    return null
  }
}
