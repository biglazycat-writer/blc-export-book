import { storedDocFromRaw } from './content-model'

export function isPlainTextSource(path: string): boolean {
  return /\.txt$/i.test(path)
}

export function bookSourceDocument(raw: string, path: string, preserveVerseLines = false): Record<string, unknown> {
  if (!isPlainTextSource(path)) return storedDocFromRaw(raw)

  let lines = raw.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/)
  if (lines[0] === '---') {
    const end = lines.indexOf('---', 1)
    if (end > 0) {
      const properties = lines.slice(1, end).join('\n')
      // Text files created by the workspace can carry its resource metadata.
      if (/^id:/m.test(properties) && /^revision:/m.test(properties) && /^created_at:/m.test(properties)) {
        lines = lines.slice(end + 1)
      }
    }
  }
  if (preserveVerseLines) {
    const stanzas = lines.join('\n').split(/\n(?:[^\S\n]*\n)+/u)
      .map(stanza => stanza.split('\n').filter(line => line.trim()))
      .filter(stanza => stanza.length > 0)
    return {
      type: 'doc',
      content: stanzas.map(stanza => ({
        type: 'paragraph',
        attrs: { textAlign: 'left' },
        content: stanza.flatMap((text, index) => [
          ...(index > 0 ? [{ type: 'hardBreak' }] : []),
          { type: 'text', text },
        ]),
      })),
    }
  }
  return {
    type: 'doc',
    content: lines.filter(line => line.trim()).map(text => ({
      type: 'paragraph',
      content: [{ type: 'text', text }],
    })),
  }
}
