import type { TypstCompiler } from '@myriaddreamin/typst.ts'
import { createPdfCompiler, renderTypstPdf, TYPST_FONTS, TYPST_MODULE } from '../../../../typst-engine'
import type { TypstWorkerRequest, TypstWorkerResponse } from './typst-runtime'

class FontLoadError extends Error {
  constructor(readonly status: number) { super('Could not load the PDF font') }
}

async function fetchBytes(url: string): Promise<Uint8Array> {
  const response = await fetch(url)
  if (!response.ok) throw new FontLoadError(response.status)
  return new Uint8Array(await response.arrayBuffer())
}

let compilerPromise: Promise<TypstCompiler> | null = null
let compilerKey = ''

async function getCompiler(assetBase: string, family: string): Promise<TypstCompiler> {
  const key = `${assetBase}\n${family}`
  if (!compilerPromise || compilerKey !== key) {
    compilerKey = key
    compilerPromise = (async () => {
      const fonts = await Promise.all(TYPST_FONTS.map(name => fetchBytes(new URL(name, assetBase).href)))
      return createPdfCompiler(new URL(TYPST_MODULE, assetBase).href, fonts)
    })().catch((error) => {
      compilerPromise = null
      compilerKey = ''
      throw error
    })
  }
  return compilerPromise
}

self.onmessage = async (event: MessageEvent<TypstWorkerRequest>) => {
  try {
    const { input, assetBase, family } = event.data
    const compiler = await getCompiler(assetBase, family)
    const result = await renderTypstPdf(compiler, input)
    if ('bytes' in result) self.postMessage(result, { transfer: [result.bytes.buffer] })
    else self.postMessage(result)
  } catch (error) {
    const result: TypstWorkerResponse = error instanceof FontLoadError
      ? { error: 'font', status: error.status }
      : { error: 'crash', detail: error instanceof Error ? error.message : String(error) }
    self.postMessage(result)
  }
}
