import { describe, expect, it } from 'vitest'
import { cardExportFilename } from './card-export'
import { createCardSettings, normalizeCardSettings } from './card-settings'
import type { CardSettings } from './card-types'

function settings(overrides: Partial<CardSettings> = {}): CardSettings {
  return { ...createCardSettings('bookpage'), ...overrides }
}

describe('card export naming', () => {
  it('uses the ratio label and format for a single page', () => {
    expect(cardExportFilename(settings({ format: 'png' }), '把长文排成一张卡片', 1))
      .toBe('把长文排成一张卡片-3x4.png')
    expect(cardExportFilename(settings({ format: 'jpeg', ratio: '1:1' }), '标题', 1))
      .toBe('标题-1x1.jpg')
    expect(cardExportFilename(settings({ format: 'webp', ratio: 'og' }), '标题', 1))
      .toBe('标题-OG.webp')
  })

  it('packs multiple pages into a zip', () => {
    expect(cardExportFilename(settings({ format: 'png', ratio: '4:5' }), '长文', 4))
      .toBe('长文-4x5.zip')
  })

  it('sanitises the title', () => {
    expect(cardExportFilename(settings(), 'a/b:c*d', 1)).toBe('a b c d-3x4.png')
  })
})

describe('card settings normalisation', () => {
  const base = createCardSettings('bookpage')

  it('keeps valid values', () => {
    const value = normalizeCardSettings({
      ratio: '1:1', themeId: 'obsidian', fontId: 'serif', fontScale: 1.2,
      lineHeight: 1.9, letterSpacing: 0.02, align: 'center', padding: 'airy',
      highlight: 'pill', format: 'webp', exportScale: 1, pagination: 'manual',
    }, base)
    expect(value.ratio).toBe('1:1')
    expect(value.themeId).toBe('obsidian')
    expect(value.fontId).toBe('serif')
    expect(value.align).toBe('center')
    expect(value.exportScale).toBe(1)
    expect(value.pagination).toBe('manual')
  })

  it('falls back for unknown values', () => {
    const value = normalizeCardSettings({
      ratio: '9:99', themeId: 'nope', fontId: 'comic', align: 'justify',
      padding: 'huge', highlight: 'glow', format: 'gif', pagination: 'never',
    }, base)
    expect(value.ratio).toBe(base.ratio)
    expect(value.themeId).toBe(base.themeId)
    expect(value.fontId).toBe(base.fontId)
    expect(value.align).toBe('left')
    expect(value.padding).toBe(base.padding)
    expect(value.highlight).toBe(base.highlight)
    expect(value.format).toBe('png')
    expect(value.pagination).toBe('auto')
  })

  it('clamps numeric ranges', () => {
    const value = normalizeCardSettings({ fontScale: 9, lineHeight: 0.1, letterSpacing: 5, quality: 3 }, base)
    expect(value.fontScale).toBe(1.5)
    expect(value.lineHeight).toBe(1.3)
    expect(value.letterSpacing).toBe(0.12)
    expect(value.quality).toBe(1)
  })

  it('always uses a 2x export scale unless 1 is explicit', () => {
    expect(normalizeCardSettings({ exportScale: 3 }, base).exportScale).toBe(2)
    expect(normalizeCardSettings({ exportScale: 1 }, base).exportScale).toBe(1)
  })

  it('rejects malformed colours and falls back to the theme', () => {
    const value = normalizeCardSettings({ background: { mode: 'solid', color: 'red' } }, base)
    expect(value.background.mode).toBe('solid')
    expect(value.background.color).toBe('#f7f2e8')
    expect(normalizeCardSettings({ background: { mode: 'gradient', from: 'nope' } }, base).background.from)
      .toBe('#1a2440')
  })

  it('caps the seal at two characters', () => {
    expect(normalizeCardSettings({ author: { name: '甲', handle: '@jia', seal: '印章文字' } }, base).author.seal)
      .toBe('印章')
  })

  it('survives a null payload', () => {
    const value = normalizeCardSettings(null, base)
    expect(value.ratio).toBe(base.ratio)
    expect(value.author.name).toBe('')
  })
})
