import { randomUUID } from 'node:crypto'
import { Worker } from 'node:worker_threads'
import type { Invocation, PluginContext } from 'blc-plugin-sdk'
import { PDF_CHUNK_SIZE, PDF_COMPILE_COMMAND, type PdfCompileRequest, type TypstPdfResult } from './pdf-protocol.js'

interface PdfJob {
  owner: string
  size: number
  offset: number
  chunks: Uint8Array[]
  expires: number
  worker?: Worker
  result?: Uint8Array
}

const IDLE_MS = 120_000
const MAX_BYTES = 1024 * 1024 * 1024

export function registerPdfCompiler(ctx: PluginContext) {
  const jobs = new Map<string, PdfJob>()
  async function discard(id: string, job: PdfJob) {
    jobs.delete(id)
    await job.worker?.terminate()
  }
  const timer = setInterval(() => {
    for (const [id, job] of jobs) {
      if (!job.worker && job.expires < Date.now()) jobs.delete(id)
    }
  }, 30_000)
  timer.unref()

  ctx.commands.register(PDF_COMPILE_COMMAND, async (request: PdfCompileRequest, invocation: Invocation) => {
    const { signal, sessionId, windowId } = invocation
    signal.throwIfAborted()
    const owner = sessionId || windowId || ''
    if (request.action === 'begin') {
      if (jobs.size >= 4) throw new Error('请等待其他 PDF 编译完成')
      if (!Number.isSafeInteger(request.size) || request.size <= 4 || request.size > MAX_BYTES) {
        throw new Error('PDF 编译数据大小无效或超过 1 GiB')
      }
      const id = randomUUID()
      jobs.set(id, { owner, size: request.size, offset: 0, chunks: [], expires: Date.now() + IDLE_MS })
      return { id }
    }
    const job = jobs.get(request.id)
    if (!job || job.owner !== owner) throw new Error('PDF 编译任务已过期')
    job.expires = Date.now() + IDLE_MS
    switch (request.action) {
      case 'append': {
        const { data, offset } = request
        if (job.worker || job.result || offset !== job.offset) throw new Error('PDF 编译分块顺序不正确')
        if (typeof data !== 'string' || !data || data.length > PDF_CHUNK_SIZE * 4 / 3
          || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data)) {
          throw new Error('PDF 编译分块无效')
        }
        const bytes = Buffer.from(data, 'base64')
        if (job.offset + bytes.length > job.size) throw new Error('PDF 编译数据超过声明大小')
        job.chunks.push(bytes)
        job.offset += bytes.length
        return { offset: job.offset }
      }
      case 'render': {
        if (job.worker || job.result || job.offset !== job.size) throw new Error('PDF 编译数据尚未准备完成')
        const input = new Uint8Array(job.size)
        let cursor = 0
        for (const chunk of job.chunks) {
          input.set(chunk, cursor)
          cursor += chunk.length
        }
        const worker = new Worker(new URL('./pdf-compiler-worker.js', import.meta.url), {
          workerData: input,
          transferList: [input.buffer],
          resourceLimits: { stackSizeMb: 16 },
          execArgv: [],
        })
        job.chunks = []
        job.worker = worker
        const abort = () => { void worker.terminate() }
        signal.addEventListener('abort', abort, { once: true })
        try {
          const result = await new Promise<TypstPdfResult>((resolve, reject) => {
            worker.once('message', resolve)
            worker.once('error', reject)
            worker.once('exit', () => reject(new Error('后台 PDF 编译线程已退出')))
          })
          signal.throwIfAborted()
          if (!('bytes' in result)) throw new Error(result.error === 'compile' && result.detail
            ? result.detail : '编译器未生成有效的 PDF')
          job.result = result.bytes
          job.expires = Date.now() + IDLE_MS
          return { size: result.bytes.length }
        } catch (error) {
          jobs.delete(request.id)
          throw error
        } finally {
          signal.removeEventListener('abort', abort)
          job.worker = undefined
          await worker.terminate()
        }
      }
      case 'read': {
        const { offset } = request
        const bytes = job.result
        if (!bytes || !Number.isSafeInteger(offset) || offset < 0 || offset >= bytes.length) {
          throw new Error('PDF 编译结果读取位置无效')
        }
        const end = Math.min(bytes.length, offset + PDF_CHUNK_SIZE)
        const data = Buffer.from(bytes.buffer, bytes.byteOffset + offset, end - offset).toString('base64')
        return { data, nextOffset: end }
      }
      case 'discard':
        await discard(request.id, job)
        return null
      default:
        throw new Error('未知的 PDF 编译操作')
    }
  })
  return async () => {
    clearInterval(timer)
    await Promise.all([...jobs].map(([id, job]) => discard(id, job)))
  }
}
