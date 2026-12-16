import { waitForTask, type Json } from 'blc-plugin-sdk';
import { getSDK } from '../bridge/sdk';
async function invoke<T>(command: string, args: Json, pollIntervalMs?: number): Promise<T> {
  const sdk = getSDK();
  const task = await sdk.commands.invoke(command, args);
  return (await waitForTask(sdk.tasks, task.id, { timeoutMs: 600_000, pollIntervalMs })).result as T;
}
export type SaveKind = 'book' | 'card'

export async function saveExportFile(
  filename: string,
  render: () => Promise<Blob>,
  onWrite: (written: number, total: number) => void,
  kind: SaveKind = 'book',
): Promise<{ path?: string; cancelled: boolean }> {
  const started = await invoke<{ id?: string; cancelled: boolean }>('save.begin', { filename, kind });
  if (started.cancelled) return { cancelled: true };
  if (!started.id) throw new Error('没有收到有效的保存位置');
  const { id } = started;
  const keepAlive = setInterval(() => {
    void invoke('save.keepAlive', { id }).catch(() => {});
  }, 30_000);
  try {
    const blob = await render();
    onWrite(0, blob.size);
    await invoke('save.prepare', { id, size: blob.size });
    for(let offset=0;offset<blob.size;offset+=192*1024) {
      const bytes=new Uint8Array(await blob.slice(offset,offset+192*1024).arrayBuffer());
      let binary='';for(let index=0;index<bytes.length;index+=8192)binary+=String.fromCharCode(...bytes.subarray(index,index+8192));
      const reply=await invoke<{offset:number}>('save.chunk',{id,offset,data:btoa(binary)}, 30);
      if(reply.offset!==offset+bytes.length)throw new Error('文件传输校验失败');
      onWrite(reply.offset, blob.size);
    }
    return await invoke('save.finish',{id});
  } catch(error) {
    await invoke('save.abort', { id }).catch(() => {});
    throw error;
  } finally {
    clearInterval(keepAlive);
  }
}
