import { createTypstCompiler, loadFonts, type TypstCompiler } from '@myriaddreamin/typst.ts'
import type { TypstCompileInput, TypstPdfResult } from './pdf-protocol.js'

export const TYPST_MODULE = 'typst_ts_web_compiler_bg.wasm'
export const TYPST_FONTS = [
  'NotoSerifSC_400Regular.ttf', 'NotoSerifSC_700Bold.ttf', 'NotoSansSC-Bold-Subset.ttf',
  'LXGWWenKai-Regular.ttf', 'LXGWWenKai-Medium.ttf', 'SmileySans-Oblique.ttf',
  'NotoEmoji_400Regular.ttf', 'NotoSansMono_400Regular.ttf',
]

export async function createPdfCompiler(module: string | Uint8Array, fonts: Uint8Array[]) {
  const compiler = createTypstCompiler()
  await compiler.init({
    beforeBuild: [loadFonts(fonts, { assets: false })],
    getModule: () => module,
  })
  return compiler
}

export async function renderTypstPdf(compiler: TypstCompiler, input: TypstCompileInput): Promise<TypstPdfResult> {
  compiler.addSource('/main.typ', input.main)
  for (const chapter of input.chapters) compiler.addSource(chapter.path, chapter.source)
  // resetShadow in this engine version breaks later mapShadow calls.
  for (const asset of input.assets) compiler.mapShadow(asset.path, asset.bytes)
  const result = await compiler.runWithWorld({ mainFilePath: '/main.typ' }, world => world.pdf({ diagnostics: 'unix' }))
  const bytes = result.result
  if (!bytes || bytes.length < 5) {
    const diagnostics = Array.isArray(result.diagnostics) ? result.diagnostics.map(String).filter(Boolean) : []
    return { error: 'compile', detail: diagnostics.slice(0, 3).join('\n') }
  }
  if (String.fromCharCode(...bytes.subarray(0, 5)) !== '%PDF-') return { error: 'invalid' }
  return { bytes: new Uint8Array(bytes) }
}
