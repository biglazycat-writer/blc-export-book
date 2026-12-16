/**
 * Poster font faces bundled with the plugin. Canvas text silently falls back to
 * system fonts when a face is still downloading, so every card surface awaits
 * `ensureCardFonts()` before measuring, painting or exporting.
 */
export const CARD_FONT_FACES = [
  '400 16px "Noto Serif SC"', '700 16px "Noto Serif SC"',
  '700 16px "Noto Sans SC"',
  '400 16px "LXGW WenKai"', '500 16px "LXGW WenKai"',
  '400 16px "Smiley Sans"',
  '400 16px "Zhuque Fangsong"',
  '400 16px "PangMen ZhengDao"',
  '400 16px "Alimama DongFangDaKai"',
  '400 16px "MiSans"', '700 16px "MiSans"',
  '400 16px "Noto Sans Mono"',
]

export async function ensureCardFonts(): Promise<void> {
  if (typeof document === 'undefined' || !('fonts' in document)) return
  const fonts = document.fonts
  await Promise.all(CARD_FONT_FACES.map(face => fonts.load(face, '海报字体Aa123').catch(() => null)))
  await fonts.ready.catch(() => null)
}
