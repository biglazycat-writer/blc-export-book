import { waitForTask } from 'blc-plugin-sdk'
import { getSDK } from '../../../bridge/sdk'
import {
  PDF_CHUNK_SIZE, PDF_COMPILE_COMMAND, type PdfCompileRequest, type TypstCompileInput, type TypstInputIndex,
} from '../../../../pdf-protocol'
import { bytesToBase64 } from './assets'
import { throwIfAborted } from './progress'

async function invoke<T>(request: PdfCompileRequest, signal?: AbortSignal): Promise<T> {
  throwIfAborted(signal)
  const sdk = getSDK()
  const task = await sdk.commands.invoke(PDF_COMPILE_COMMAND, request)
  try {
    const finished = await waitForTask(sdk.tasks, task.id, { timeoutMs: 600_000, pollIntervalMs: 30, signal })
    return finished.result as T
  } catch (error) {
    if (signal?.aborted) await sdk.tasks.cancel(task.id).catch(() => {})
    throwIfAborted(signal)
    throw error
  }
}

function compilePayload(input: TypstCompileInput): Blob {
  const index: TypstInputIndex = {
    main: input.main,
    chapters: input.chapters,
    assets: input.assets.map(asset => ({ path: asset.path, size: asset.bytes.byteLength })),
  }
  const json = new Blob([JSON.stringify(index)])
  const header = new ArrayBuffer(4)
  new DataView(header).setUint32(0, json.size, true)
  return new Blob([header, json, ...input.assets.map(asset => new Uint8Array(asset.bytes))])
}

export async function compileInBackend(input: TypstCompileInput, signal?: AbortSignal): Promise<Uint8Array> {
  throwIfAborted(signal)
  const payload = compilePayload(input)
  const { id } = await invoke<{ id: string }>({ action: 'begin', size: payload.size })
  try {
    for (let offset = 0; offset < payload.size; offset += PDF_CHUNK_SIZE) {
      throwIfAborted(signal)
      const bytes = new Uint8Array(await payload.slice(offset, offset + PDF_CHUNK_SIZE).arrayBuffer())
      const reply = await invoke<{ offset: number }>({ action: 'append', id, offset, data: bytesToBase64(bytes) }, signal)
      if (reply.offset !== offset + bytes.length) throw new Error('PDF 编译输入传输校验失败')
    }
    const { size } = await invoke<{ size: number }>({ action: 'render', id }, signal)
    const pdf = new Uint8Array(size)
    for (let offset = 0; offset < size; offset += PDF_CHUNK_SIZE) {
      const { data, nextOffset } = await invoke<{ data: string; nextOffset: number }>({ action: 'read', id, offset }, signal)
      const decoded = atob(data)
      if (nextOffset !== Math.min(size, offset + PDF_CHUNK_SIZE) || nextOffset - offset !== decoded.length) {
        throw new Error('PDF 编译输出传输校验失败')
      }
      for (let index = 0; index < decoded.length; index++) pdf[offset + index] = decoded.charCodeAt(index)
    }
    throwIfAborted(signal)
    return pdf
  } finally {
    await invoke({ action: 'discard', id }).catch(() => {})
  }
}
