import { readImageAsDataURL } from '../../bridge/export-api'
import { workspaceTarget } from '../../bridge/sdk'

export interface LoadedCardImage {
  image: HTMLImageElement
  width: number
  height: number
}

/** Rewrites a Markdown image path into an identifier the host can read. */
export function resolveCardImageSrc(src: string, documentPath: string, workspaceId: string): string | null {
  if (!src) return null
  if (/^data:image\//i.test(src)) return src
  if (/^(?:https?:|blob:|file:)/i.test(src)) return null
  if (/^\/creation-image\//i.test(src)) return src
  if (/^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith('#')) return null
  const local = src.split(/[?#]/)[0]!
  if (!/\.(png|jpe?g|webp|gif|svg|bmp|avif|ico|tiff?)$/i.test(local)) return null
  let decoded: string
  try { decoded = decodeURIComponent(local) } catch { return null }
  const parts = documentPath.replaceAll('\\', '/').split('/').slice(0, -1)
  for (const part of decoded.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') { if (!parts.length) return null; parts.pop(); continue }
    parts.push(part)
  }
  return `/creation-image/${encodeURIComponent(workspaceId)}/${parts.map(encodeURIComponent).join('/')}`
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

/**
 * Resolves one Markdown image reference against the document folder, reads it
 * through the host bridge and decodes it. Editor-opened documents may not
 * expose a file path; pasted images live under the workspace `images/` folder,
 * so leading `../` segments are stripped as a fallback.
 */
export async function loadCardImage(
  src: string,
  documentPath: string,
  workspaceId: string,
): Promise<HTMLImageElement> {
  let resolved = src.startsWith('data:') ? src : resolveCardImageSrc(src, documentPath, workspaceId)
  if (!resolved && !documentPath && !src.startsWith('data:')) {
    const stripped = src.replace(/^(?:\.\.\/)+/, '')
    if (stripped !== src) resolved = resolveCardImageSrc(stripped, '', workspaceId)
  }
  if (!resolved) throw new Error('无法解析图片路径')
  const dataUrl = resolved.startsWith('data:') ? resolved : await readImageAsDataURL(resolved)
  return decodeImage(dataUrl)
}

/**
 * Decodes every image referenced by the document. Failures are skipped so one
 * broken link never blocks the whole card.
 */
export async function loadCardImages(
  sources: string[],
  documentPath: string,
): Promise<Map<string, LoadedCardImage>> {
  const unique = [...new Set(sources)]
  const result = new Map<string, LoadedCardImage>()
  if (!unique.length) return result
  const { workspaceId } = workspaceTarget()
  await Promise.all(unique.map(async src => {
    const resolved = resolveCardImageSrc(src, documentPath, workspaceId)
    if (!resolved) return
    try {
      const dataUrl = resolved.startsWith('data:') ? resolved : await readImageAsDataURL(resolved)
      const image = await decodeImage(dataUrl)
      result.set(src, {
        image,
        width: image.naturalWidth || image.width || 1,
        height: image.naturalHeight || image.height || 1,
      })
    } catch {
      // Leave the source out; the renderer draws a neutral placeholder.
    }
  }))
  return result
}
