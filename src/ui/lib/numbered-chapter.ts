/** Match numbered titles written with different digit widths and spacing. */
export function numberedChapterKey(title: string): string | null {
  const match = /^第\s*([0-9]+)\s*([章节回])\s*(.*)$/u.exec(title.normalize('NFKC').trim())
  if (!match) return null
  const number = match[1].replace(/^0+(?=\d)/, '')
  const caption = match[3].replace(/^[\s、.:：·-]+/u, '').replace(/\s+/g, '')
  return [match[2], number, caption].join(':')
}
