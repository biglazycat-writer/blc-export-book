import {describe,it,expect,vi} from 'vitest';
import {configureSDK} from './sdk';
import {readResource,readImageAsDataURL,listImageAssets,loadWorkExportManuscript} from './export-api';
import type {ResourceEntry} from 'blc-plugin-sdk';
const session={context:{workspaceId:'w',workspaceSession:'s',documentId:'draft',editorId:'editor',resource:'文章.md'}};
function setup(api:Record<string,unknown>){configureSDK(api as never,session as never);}
describe('SDK export source',()=>{
 it('loads nested folders with host Unix nanosecond timestamps and tolerates unavailable dates',async()=>{
  const date='2026-11-14T04:30:00.000Z';
  const entry=(Rel:string,ModTimeUnix?:number,IsDir=false,Title?:string)=>({Rel,Name:Rel.split('/').pop(),IsDir,ModTimeUnix,Title}) as ResourceEntry;
  const entries:Record<string,ResourceEntry[]>={
   '作品':[entry('作品/第一章.md',Date.parse(date)*1_000_000,false,'第一章.md'),entry('作品/卷一',0,true)],
   '作品/卷一':[entry('作品/卷一/第二章.md',undefined,false,'我的手记.md'),entry('作品/卷一/第三章.txt',0),entry('作品/卷一/第四章.md',NaN),entry('作品/卷一/第五章.md',Infinity),entry('作品/卷一/第六章.md',Number.MAX_VALUE)],
  };
  const resources=vi.fn(async({path})=>({items:entries[path],total:entries[path].length,nextOffset:entries[path].length}));
  const read=vi.fn(async()=>({content:'正文',offset:0,nextOffset:6,totalBytes:6,hash:'h'}));
  setup({workspace:{resources,read}});
  const manuscript=await loadWorkExportManuscript('w',{type:'all',folder_path:'作品'});
  expect(manuscript.chapters).toHaveLength(6);
  expect(manuscript.chapters[0]).toMatchObject({id:'作品/第一章.md',title:'第一章',created_at:date,updated_at:date,volume_path:''});
  expect(manuscript.chapters[1].title).toBe('我的手记.md');
  expect(manuscript.chapters.slice(1).every(chapter=>chapter.updated_at===''&&chapter.volume_path==='卷一')).toBe(true);
  expect(manuscript.volumes).toEqual([expect.objectContaining({path:'卷一',chapter_count:5})]);
  expect(resources.mock.calls.map(([args])=>args.path)).toEqual(['作品','作品/卷一']);
 });
 it('excludes a copied chapter index while preserving a document named 目录',async()=>{
  const texts: Record<string,string> = {
   '章节目录.txt': ['书名','作者：作者','来源：https://example.test/','最新章节：第 88 章','',
    ...Array.from({length: 12}, (_, index) => `第 ${index + 1} 章 ${index === 0 ? '初见' : index === 1 ? '归来' : '后续'}`)].join('\n'),
   '第001章 初见.txt': '第 1 章 初见\n\n第一章正文',
   '第002章 归来.txt': '第二章正文',
   '目录.txt': '这是一篇关于怎样编写目录的介绍。',
  };
  const items = Object.keys(texts).map(path => ({ Rel:path, Name:path, IsDir:false }));
  const resources = vi.fn(async({offset}:{offset:number})=>({ items:items.slice(offset,offset+2), total:items.length, nextOffset:Math.min(offset+2,items.length) }));
  const read = vi.fn(async({path}:{path:string})=>{
   const content = texts[path];
   const totalBytes = new TextEncoder().encode(content).length;
   return { content, offset:0, nextOffset:totalBytes, totalBytes, hash:path };
  });
  setup({workspace:{resources,read}});
  const manuscript = await loadWorkExportManuscript('w',{type:'all'});
  expect(manuscript.chapters.map(chapter=>chapter.id)).toEqual(['第001章 初见.txt','第002章 归来.txt','目录.txt']);
  expect(resources.mock.calls.map(([args])=>args.offset)).toEqual([0,2]);
 });
 it('skips metadata-only text and preserves the punctuation of visible TXT chapters', async()=>{
  const texts: Record<string,string> = {
   '空章节.txt': '---\nid: empty\nrevision: 1\ncreated_at: 2026-12-11\n---\n',
   '真实章节.txt': '# 普通文字\n![示例](pic.png)\n---',
   '仅插图.md': '![第一张图](pic.png)',
  };
  const items = Object.keys(texts).map(path => ({ Rel:path, Name:path, IsDir:false }));
  const read = vi.fn(async({path}:{path:string})=>{
   const content = texts[path];
   const totalBytes = new TextEncoder().encode(content).length;
   return { content, offset:0, nextOffset:totalBytes, totalBytes, hash:path };
  });
  setup({workspace:{resources:async()=>({items,total:items.length,nextOffset:items.length}),read}});
  const manuscript = await loadWorkExportManuscript('w',{type:'all'});
  expect(manuscript.chapters.map(chapter=>chapter.id)).toEqual(['真实章节.txt','仅插图.md']);
  expect(manuscript.chapters[0].content).toBe(texts['真实章节.txt']);
  expect(manuscript.chapters[0].word_count).toBe(texts['真实章节.txt'].replace(/\s/g,'').length);
  expect(manuscript.chapters[1].content).toContain('/creation-image/w/pic.png');
 });
 it('reads UTF-8 byte offsets and rejects a changed resource hash',async()=>{
  const read=vi.fn().mockResolvedValueOnce({offset:0,nextOffset:3,totalBytes:6,hash:'a',content:'中'}).mockResolvedValueOnce({offset:3,nextOffset:6,totalBytes:6,hash:'a',content:'文'});
  setup({workspace:{read}});expect(await readResource('a.md')).toBe('中文');expect(read.mock.calls[1][0].offset).toBe(3);
  read.mockResolvedValueOnce({offset:0,nextOffset:3,totalBytes:6,hash:'a',content:'中'}).mockResolvedValueOnce({offset:3,nextOffset:6,totalBytes:6,hash:'b',content:'文'});await expect(readResource('a.md')).rejects.toThrow('变更');
 });
 it('rejects stalled image transfer instead of hanging',async()=>{
  setup({images:{read:async()=>({chunk:'',hash:'a',total:3})}});await expect(readImageAsDataURL('x')).rejects.toThrow('进展');
 });
 it('lists workspace image assets with the current workspace session',async()=>{
  const list=vi.fn(async()=>({items:[{id:'img1',name:'封面.png',src:'/creation-image/img1.png',width:1200,height:800}],total:1}));
  setup({images:{list}});
  const page=await listImageAssets('封面',0,12);
  expect(page.items[0]).toMatchObject({id:'img1',name:'封面.png',width:1200,height:800});
  expect(list.mock.calls[0][0]).toMatchObject({workspaceId:'w',workspaceSession:'s',query:'封面',offset:0,limit:12});
 });
 it('does not reuse an old editor target when selecting saved articles in book mode',async()=>{
  const text='已保存的文章';const length=new TextEncoder().encode(text).length;
  const read=vi.fn().mockResolvedValue({content:text,offset:0,nextOffset:length,totalBytes:length,hash:'h'}),exp=vi.fn();
  configureSDK({documents:{export:exp},workspace:{read}} as never,{...session,state:{mode:'book'}} as never);
  expect((await loadWorkExportManuscript('w',{type:'chapters',chapter_ids:['draft']})).chapters[0].content).toBe(text);
  expect(exp).not.toHaveBeenCalled();
 });
});
