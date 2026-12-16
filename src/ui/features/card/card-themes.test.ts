import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  CARD_FONT_OPTIONS, CARD_FONT_STACKS, CARD_PADDING, CARD_RATIOS, CARD_THEMES, baseBodySize,
  cardGeometry, cardRatio, cardTheme,
} from './card-themes'
import { createCardSettings } from './card-settings'
import type { CardSettings } from './card-types'

function settings(overrides: Partial<CardSettings> = {}): CardSettings {
  return { ...createCardSettings('bookpage'), ...overrides }
}

describe('card theme catalogue', () => {
  it('ships the curated theme set', () => {
    expect(CARD_THEMES.length).toBe(16)
    expect(new Set(CARD_THEMES.map(theme => theme.id)).size).toBe(16)
    expect(new Set(CARD_THEMES.map(theme => theme.name)).size).toBe(16)
  })


  it('keeps every palette complete', () => {
    for (const theme of CARD_THEMES) {
      expect(theme.name.length).toBeGreaterThan(0)
      expect(theme.bg.length).toBeGreaterThan(0)
      expect(theme.ink).toMatch(/^#|^rgba/)
      expect(theme.accent).toMatch(/^#|^rgba/)
      expect(theme.border.length).toBeGreaterThan(0)
    }
  })

  it('gives every theme a distinct signature motif', () => {
    const signatures = CARD_THEMES.map(theme => theme.layout.signature)
    expect(signatures.every(sig => sig !== 'none')).toBe(true)
    expect(new Set(signatures).size).toBeGreaterThanOrEqual(14)
  })

  it('uses only layout values the renderer understands', () => {
    for (const theme of CARD_THEMES) {
      expect(['none', 'card']).toContain(theme.layout.panel)
      expect(['none', 'hairline', 'double', 'hard']).toContain(theme.layout.frame)
      expect(['none', 'top']).toContain(theme.layout.band)
      expect(['none', 'cinema']).toContain(theme.layout.bars)
      expect(['none', 'left']).toContain(theme.layout.spine)
      expect(['none', 'dots', 'lines', 'columns']).toContain(theme.layout.grid)
      expect(['none', 'corners']).toContain(theme.layout.marks)
      expect(['none', 'window']).toContain(theme.layout.chrome)
    }
  })

  it('falls back to a real theme for an unknown id', () => {
    expect(cardTheme('does-not-exist').id).toBe(CARD_THEMES[0]!.id)
  })

  it('pairs poster heading and body faces from the bundled font set', () => {
    const stacks = Object.keys(CARD_FONT_STACKS)
    for (const theme of CARD_THEMES) {
      expect(stacks).toContain(theme.headingFont)
      expect(stacks).toContain(theme.bodyFont)
    }
    expect(cardTheme('gallery').headingFont).toBe('zhuque')
    expect(cardTheme('gallery').bodyFont).toBe('serif')
    expect(cardTheme('vermilion').headingFont).toBe('dakai')
    expect(cardTheme('acid-zine').headingFont).toBe('display')
    expect(cardTheme('tategaki').bodyFont).toBe('wenkai')
    for (const id of ['zhuque', 'pangmen', 'dakai', 'misans']) {
      expect(CARD_FONT_OPTIONS.some(option => option.id === id)).toBe(true)
    }
  })

  it('bundles every poster face into the plugin assets and stylesheet', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/ui/app.css'), 'utf8')
    const files = [
      'ZhuqueFangsong-Regular.woff2',
      'PangMenZhengDao-Regular.woff2',
      'AlimamaDongFangDaKai-Regular.woff2',
      'MiSans-Regular.woff2',
      'MiSans-Bold.woff2',
    ]
    for (const file of files) {
      expect(css).toContain(file)
      expect(existsSync(resolve(process.cwd(), 'assets/fonts', file))).toBe(true)
      expect(existsSync(resolve(process.cwd(), 'src/ui/public/runtime/fonts', file))).toBe(true)
    }
    for (const family of ['Zhuque Fangsong', 'PangMen ZhengDao', 'Alimama DongFangDaKai', 'MiSans']) {
      expect(css).toContain(`font-family:'${family}'`)
    }
  })

  it('offers the wide ratio set', () => {
    expect(CARD_RATIOS.map(ratio => ratio.id)).toEqual([
      '3:4', '4:5', '1:1', '9:16', '16:9', '3:2', '4:3', '5:2', '2.35:1', 'og', 'auto',
    ])
    expect(cardRatio('og').width).toBe(1200)
  })

  it('explains which platform every size is for', () => {
    for (const ratio of CARD_RATIOS) {
      expect(ratio.hint.length).toBeGreaterThan(0)
      expect(ratio.width).toBeGreaterThan(0)
    }
    expect(cardRatio('3:4').hint).toContain('小红书')
    expect(cardRatio('2.35:1').hint).toContain('公众号')
    expect(cardRatio('og').hint).toContain('链接预览')
    expect(cardRatio('auto').height).toBeNull()
  })
})

describe('card geometry', () => {
  const width = 1080
  const height = 1440
  const bodySize = baseBodySize(width)
  const footer = bodySize * 2.1

  it('keeps the content box inside the page for every theme', () => {
    for (const theme of CARD_THEMES) {
      const geometry = cardGeometry(theme, settings(), width, height, footer)
      expect(geometry.content.width).toBeGreaterThan(0)
      expect(geometry.content.height).toBeGreaterThan(0)
      expect(geometry.content.x).toBeGreaterThanOrEqual(0)
      expect(geometry.content.y).toBeGreaterThanOrEqual(0)
      expect(geometry.content.x + geometry.content.width).toBeLessThanOrEqual(width)
      expect(geometry.content.y + geometry.content.height).toBeLessThanOrEqual(height)
    }
  })

  it('insets panel themes further than plain themes', () => {
    const plain = cardGeometry(cardTheme('obsidian'), settings(), width, height, footer)
    const panel = cardGeometry(cardTheme('aurora-dawn'), settings(), width, height, footer)
    expect(plain.panel).toBeNull()
    expect(panel.panel).not.toBeNull()
    expect(panel.content.x).toBeGreaterThan(plain.content.x)
    expect(panel.content.width).toBeLessThan(plain.content.width)
  })

  it('reserves room for bars, bands, labels and the footer', () => {
    const base = cardGeometry(cardTheme('obsidian'), settings(), width, height, footer)
    const cinema = cardGeometry(cardTheme('cinema'), settings(), width, height, footer)
    const banded = cardGeometry(cardTheme('monolith'), settings(), width, height, footer)
    const labelled = cardGeometry(cardTheme('gallery'), settings(), width, height, footer)

    expect(cinema.barHeight).toBeGreaterThan(0)
    expect(cinema.content.y).toBeGreaterThanOrEqual(base.content.y + cinema.barHeight)
    expect(cinema.content.height).toBeLessThan(base.content.height - cinema.barHeight)

    expect(banded.bandHeight).toBeGreaterThan(0)
    expect(banded.content.y).toBeGreaterThan(base.content.y)

    const gallery = cardGeometry(cardTheme('gallery'), settings(), width, height, footer)
    expect(gallery.panel).not.toBeNull()
    expect(gallery.content.x - gallery.panel!.x).toBeGreaterThanOrEqual(90)
    expect(gallery.content.y - gallery.panel!.y).toBeGreaterThanOrEqual(90)
    expect(gallery.panel!.x + gallery.panel!.width - gallery.content.x - gallery.content.width).toBeGreaterThanOrEqual(90)
    expect(gallery.panel!.y + gallery.panel!.height - gallery.footerTop - footer).toBeGreaterThanOrEqual(90)
  })

  it('grows the padding with the preset', () => {
    const theme = cardTheme('obsidian')
    const compact = cardGeometry(theme, settings({ padding: 'compact' }), width, height, footer)
    const airy = cardGeometry(theme, settings({ padding: 'airy' }), width, height, footer)
    expect(airy.content.width).toBeLessThan(compact.content.width)
    expect(CARD_PADDING.airy).toBeGreaterThan(CARD_PADDING.compact)
  })

  it('ends the content box above the footer', () => {
    const geometry = cardGeometry(cardTheme('bookpage'), settings(), width, height, footer)
    expect(geometry.footerTop).toBeCloseTo(geometry.content.y + geometry.content.height, 6)
    expect(geometry.footerTop + footer).toBeLessThanOrEqual(height)
  })
})
