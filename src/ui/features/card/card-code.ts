import { common, createLowlight } from 'lowlight'

/** Syntax highlighting for fenced code blocks on the card canvas. */

export interface CodeToken {
  text: string
  /** Space-separated highlight classes such as `hljs-keyword`. */
  className?: string
}

const highlighter = createLowlight(common)

const ALIASES: Record<string, string> = {
  js: 'javascript',
  jsx: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  py: 'python',
  rb: 'ruby',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  yml: 'yaml',
  md: 'markdown',
  rs: 'rust',
  jsonc: 'json',
  html: 'xml',
  vue: 'xml',
  text: 'plaintext',
  txt: 'plaintext',
}

interface HastNode {
  type: string
  value?: string
  properties?: { className?: string | string[] }
  children?: HastNode[]
}

function classList(node: HastNode): string[] {
  const value = node.properties?.className
  if (Array.isArray(value)) return value.map(String)
  if (typeof value === 'string') return value.split(/\s+/).filter(Boolean)
  return []
}

function walk(node: HastNode, classes: string[], out: CodeToken[]): void {
  if (node.type === 'text') {
    const text = node.value ?? ''
    if (!text) return
    const className = classes.join(' ')
    const last = out.at(-1)
    if (last && (last.className ?? '') === className) last.text += text
    else out.push(className ? { text, className } : { text })
    return
  }
  const own = node.type === 'element' ? classList(node) : []
  const next = own.length ? [...classes, ...own] : classes
  for (const child of node.children ?? []) walk(child, next, out)
}

export function highlightCode(code: string, lang: string): CodeToken[] {
  const source = code || ''
  const key = (lang || '').trim().toLowerCase()
  try {
    if (key && highlighter.registered(key)) {
      const out: CodeToken[] = []
      walk(highlighter.highlight(key, source) as unknown as HastNode, [], out)
      if (out.length) return out
    }
    const mapped = ALIASES[key]
    if (mapped && highlighter.registered(mapped)) {
      const out: CodeToken[] = []
      walk(highlighter.highlight(mapped, source) as unknown as HastNode, [], out)
      if (out.length) return out
    }
    if (source.trim()) {
      const out: CodeToken[] = []
      walk(highlighter.highlightAuto(source) as unknown as HastNode, [], out)
      if (out.length) return out
    }
  } catch {
    // Unknown language or parser failure: show plain source.
  }
  return source ? [{ text: source }] : []
}
