import '../test-i18n'
import { it, expect, vi } from 'vitest'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createCanvas, Image, GlobalFonts, loadImage } from '@napi-rs/canvas'
import { BOOK_COVER_BACKGROUNDS } from './cover-backgrounds'
import { createRequire } from 'node:module'
import { createIllustratedCover } from './illustrated-cover'
import type { BookMetadata, BookTemplateId } from './types'

it('renders all bundled backgrounds with editable metadata', async () => {
  const require = createRequire(import.meta.url)
  GlobalFonts.registerFromPath(require.resolve('@expo-google-fonts/noto-serif-sc/400Regular/NotoSerifSC_400Regular.ttf'))
  GlobalFonts.registerFromPath(require.resolve('@expo-google-fonts/noto-serif-sc/700Bold/NotoSerifSC_700Bold.ttf'))
  class LocalImage extends Image {
    set src(value: string) {
      expect(value).toMatch(/^data:image\/webp;base64,/)
      super.src = Buffer.from(value.slice(value.indexOf(',') + 1), 'base64')
    }
  }
  vi.stubGlobal('document', { createElement: () => createCanvas(1, 1) })
  vi.stubGlobal('Image', LocalImage)
  try {
    const templates: BookTemplateId[] = ['basic-a4', 'songting-book', 'neat-book', 'wonderous-book', 'bookly-modern', 'tufte-book', 'memoir-verse', 'charged-ieee']
    const meta = { title: '微信公众号', subtitle: '从零开始的选题、写作与运营', author: '大懒猫', publisher: '出版社', publicationDate: '2026-12-13' } as BookMetadata
    const output = 'D:/blc-workspace/generated-images/rendered-covers'
    mkdirSync(output, { recursive: true })
    for (const id of templates) {
      const asset = await createIllustratedCover(meta, id)
      expect(asset?.width).toBe(1200)
      expect(asset!.bytes.length).toBeGreaterThan(10000)
      const source = BOOK_COVER_BACKGROUNDS[id]
      const background = await loadImage(Buffer.from(source.slice(source.indexOf(',') + 1), 'base64'))
      const rendered = await loadImage(Buffer.from(asset!.bytes))
      const canvas = createCanvas(rendered.width, rendered.height)
      const ctx = canvas.getContext('2d')
      const y = Math.floor(rendered.height * .75)
      ctx.drawImage(rendered, 0, 0)
      const actual = ctx.getImageData(0, y, rendered.width, 8).data
      ctx.drawImage(background, 0, 0, rendered.width, rendered.height)
      expect(actual).toEqual(ctx.getImageData(0, y, rendered.width, 8).data)
      writeFileSync(`${output}/${id}.png`, asset!.bytes)
    }
  } finally {
    vi.unstubAllGlobals()
  }
})
