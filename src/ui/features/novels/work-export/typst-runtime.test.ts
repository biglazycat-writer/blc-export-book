import { expect, it, vi } from 'vitest'
import { compileInBackend } from './typst-backend'
import { compileTypstPdf, type TypstWorkerResponse } from './typst-runtime'

vi.mock('./typst-backend', () => ({ compileInBackend: vi.fn() }))

it('retries a crashed PDF compiler in the backend and starts a fresh worker for the next PDF', async () => {
  const prepared = { main: '正文', chapters: [], assets: [] }
  const backendPdf = Uint8Array.of(1)
  const workerPdf = Uint8Array.of(2)
  const responses: TypstWorkerResponse[] = [
    { error: 'crash', detail: 'Maximum call stack size exceeded' },
    { bytes: workerPdf },
    { error: 'compile', detail: 'unknown font' },
  ]
  const workers: TestWorker[] = []
  class TestWorker extends EventTarget {
    terminate = vi.fn()
    constructor() {
      super()
      workers.push(this)
    }
    postMessage() {
      const data = responses.shift()
      queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data })))
    }
  }
  vi.stubGlobal('Worker', TestWorker)
  vi.stubGlobal('document', { baseURI: 'https://example.test/book/index.html' })
  vi.mocked(compileInBackend).mockResolvedValue(backendPdf)
  try {
    await expect(compileTypstPdf(prepared)).resolves.toBe(backendPdf)
    expect(workers[0].terminate).toHaveBeenCalledOnce()
    expect(compileInBackend).toHaveBeenCalledWith(prepared, undefined)
    await expect(compileTypstPdf(prepared)).resolves.toBe(workerPdf)
    expect(workers.length).toBe(2)
    await expect(compileTypstPdf(prepared)).rejects.toThrow('unknown font')
    expect(compileInBackend).toHaveBeenCalledOnce()
  } finally {
    vi.unstubAllGlobals()
  }
})
