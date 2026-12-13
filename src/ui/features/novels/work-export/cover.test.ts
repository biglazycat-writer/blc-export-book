import '../test-i18n'
import { describe, expect, it, beforeAll } from 'vitest'
import { loadImage, createCanvas } from '@napi-rs/canvas'
import { BOOK_TEMPLATES } from './book-templates'
import { createDefaultCover } from './cover'

const meta = {
  title: '技术教程',
  subtitle: '基于 Typst 的排版指南',
  author: '大懒猫',
  publisher: '',
  isbn: '',
  publicationDate: '2026-12-13',
  description: '',
  rights: '',
  keywords: '',
  language: 'zh-CN',
  filename: '技术教程',
}

/** 把封面 PNG 解码成像素，方便统计某块区域的深色像素数。 */
async function pixels(bytes: Uint8Array) {
  const image = await loadImage(Buffer.from(bytes))
  const canvas = createCanvas(image.width, image.height)
  const ctx = canvas.getContext('2d')
  ctx.drawImage(image, 0, 0)
  return { width: image.width, height: image.height, data: ctx.getImageData(0, 0, image.width, image.height).data }
}

/** 一块区域内「非白」像素的数量与比例。 */
function inkRatio(
  data: Uint8ClampedArray,
  width: number,
  box: { x: number; y: number; w: number; h: number },
) {
  let ink = 0
  for (let y = box.y; y < box.y + box.h; y += 1) {
    for (let x = box.x; x < box.x + box.w; x += 1) {
      const i = (y * width + x) * 4
      if (data[i] < 245 || data[i + 1] < 245 || data[i + 2] < 245) ink += 1
    }
  }
  return ink / (box.w * box.h)
}

beforeAll(() => {
  // createDefaultCover 走 document.createElement('canvas')；测试环境没有 DOM，
  // 这里把 @napi-rs/canvas 的等价实现挂上去。
  globalThis.document = { createElement: () => createCanvas(1, 1) } as unknown as Document
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node' }, configurable: true })
})

describe('textbook cover asset', () => {
  it('keeps only the title, subtitle and author in the text fallback', async () => {
    const asset = createDefaultCover(meta as never, BOOK_TEMPLATES['neat-book'])
    expect(asset).not.toBeNull()
    const { width, height, data } = await pixels(asset!.bytes)
    expect(width).toBe(1200)
    expect(height).toBe(1697)
    expect(inkRatio(data, width, { x: 100, y: 280, w: 700, h: 500 })).toBeGreaterThan(0.01)
    expect(inkRatio(data, width, { x: 100, y: 1360, w: 700, h: 125 })).toBeGreaterThan(0)
    const withImprint = createDefaultCover({ ...meta, publisher: '不应出现在封面的出版社', publicationDate: '2025-01-01' }, BOOK_TEMPLATES['neat-book'])
    expect(Buffer.compare(Buffer.from(asset!.bytes), Buffer.from(withImprint!.bytes))).toBe(0)
  })
})
