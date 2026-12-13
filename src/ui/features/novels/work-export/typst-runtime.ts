import { nt } from '../nt'
import type { TypstCompileInput, TypstPdfResult } from '../../../../pdf-protocol'
import { throwIfAborted, WorkExportCancelledError } from './progress'
import { compileInBackend } from './typst-backend'

export type { TypstCompileInput, TypstShadowAsset } from '../../../../pdf-protocol'

export type TypstWorkerRequest = { input: TypstCompileInput; assetBase: string; family: string }
export type TypstWorkerResponse =
  | TypstPdfResult
  | { error: 'font'; status: number }
  | { error: 'crash'; detail?: string }

class TypstWorkerCrash extends Error {}

let worker: Worker | null = null
let queue: Promise<void> = Promise.resolve()

function compileError(detail?: string): Error {
  return new Error(detail ? nt('export.errorCompileFailedDetail', { detail }) : nt('export.errorCompileFailed'))
}

function compileInWorker(request: TypstWorkerRequest, signal?: AbortSignal): Promise<Uint8Array> {
  throwIfAborted(signal)
  const compiler = worker ??= new Worker(new URL('./typst-worker.ts', import.meta.url), { type: 'module' })
  return new Promise((resolve, reject) => {
    function cleanup() {
      compiler.removeEventListener('message', receive)
      compiler.removeEventListener('error', fail)
      compiler.removeEventListener('messageerror', fail)
      signal?.removeEventListener('abort', abort)
    }
    function stop(error: Error) {
      cleanup()
      compiler.terminate()
      worker = null
      reject(error)
    }
    function fail(event: Event) {
      stop(new TypstWorkerCrash(event instanceof ErrorEvent ? event.message : undefined))
    }
    function abort() { stop(new WorkExportCancelledError()) }
    function receive({ data }: MessageEvent<TypstWorkerResponse>) {
      if ('error' in data && data.error === 'crash') {
        stop(new TypstWorkerCrash(data.detail))
        return
      }
      cleanup()
      if ('bytes' in data) resolve(data.bytes)
      else if (data.error === 'font') reject(new Error(nt('export.errorLoadFont', { status: data.status })))
      else if (data.error === 'invalid') reject(new Error(nt('export.errorInvalidPdf')))
      else reject(compileError(data.detail))
    }
    compiler.addEventListener('message', receive)
    compiler.addEventListener('error', fail)
    compiler.addEventListener('messageerror', fail)
    signal?.addEventListener('abort', abort, { once: true })
    try {
      // Keep image assets in the page for previews and subsequent exports.
      compiler.postMessage(request)
    } catch (error) {
      stop(new TypstWorkerCrash(error instanceof Error ? error.message : String(error)))
    }
  })
}

/** Reuse one stateful compiler and process each job off the page's UI thread. */
export function compileTypstPdf(
  input: TypstCompileInput,
  family = 'Noto Serif SC',
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const assetBase = new URL('./runtime/typesetting/', document.baseURI).href
  const run = queue.then(async () => {
    try {
      return await compileInWorker({ input, assetBase, family }, signal)
    } catch (error) {
      if (!(error instanceof TypstWorkerCrash)) throw error
      // The desktop plugin's Node worker has a larger stack than the WebView worker.
      try {
        return await compileInBackend(input, signal)
      } catch (retryError) {
        throwIfAborted(signal)
        throw compileError(retryError instanceof Error ? retryError.message : String(retryError))
      }
    }
  })
  queue = run.then(() => undefined, () => undefined)
  return run
}
