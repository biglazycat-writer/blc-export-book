import { useEffect, useState } from 'react';
import { TypesetPage } from './features/typeset/TypesetPage';
import { SlideStudio } from './features/card/SlideStudio';
import { getSession, workspaceTarget } from './bridge/sdk';
import { listResources } from './bridge/export-api';
import type { ResourceEntry } from 'blc-plugin-sdk';

type Selection = { folderPath: string } | { filePath: string };

/** Book entry: pick a folder or a single article, then typeset it. */
function BookApp() {
  const session=getSession();
  const state=session.state as {mode?:string;folderPath?:string;filePath?:string}|null;
  const [selection,setSelection]=useState<Selection|null>(state?.mode==='book'
    ? state.filePath!==undefined ? {filePath:state.filePath}
      : state.folderPath!==undefined ? {folderPath:state.folderPath} : null
    : null);
  const [path,setPath]=useState(state?.folderPath||'');const [entries,setEntries]=useState<ResourceEntry[]>([]);const [error,setError]=useState('');const [busy,setBusy]=useState(false);
  useEffect(()=>{const home=()=>setSelection(null);window.addEventListener('export:home',home);return()=>window.removeEventListener('export:home',home);},[]);
  useEffect(()=>{if(selection)return;let alive=true;setBusy(true);setError('');listResources(path).then(value=>{if(alive)setEntries(value);}).catch(error=>{if(alive)setError(String(error.message||error));}).finally(()=>{if(alive)setBusy(false);});return()=>{alive=false;};},[path,selection]);
  if(selection)return <TypesetPage novelId={workspaceTarget().workspaceId} {...selection}/>;
  return <div className="exportHome">
    <header><div><h1>大懒猫写作书籍制作</h1><p>选择文件夹或单篇文章，整理成一本书。</p></div><span className="offlineBadge">离线排版</span></header>
    <section className="exportIntro"><strong>选择内容</strong><p>书籍支持 EPUB、PDF、Word、HTML。</p><p>选文件夹会包含其中的全部文章；也可以直接选一篇文章，把长文做成书。</p></section>
    <div className="folderBar"><button className="lbBtn" disabled={!path||busy} onClick={()=>setPath(path.split('/').slice(0,-1).join('/'))}>上一级</button><span>{path||'工作区'}</span><button className="lbBtn lbBtnPrimary" disabled={busy||!!error} onClick={()=>setSelection({folderPath:path})}>将此文件夹制作成书籍</button></div>
    {busy?<p role="status">正在读取文件夹…</p>:error?<p role="alert">{error}</p>:<div className="resourceList">
      {entries.filter(entry=>entry.IsDir&&!entry.Name.startsWith('.')).map(entry=><div className="resourceRow" key={entry.Rel}>
        <button className="resourceBrowse" aria-label={`浏览文件夹：${entry.Title||entry.Name}`} onClick={()=>setPath(entry.Rel)}><span>文件夹</span><strong>{entry.Title||entry.Name}</strong><span>浏览 →</span></button>
        <button className="lbBtn resourceSelect" aria-label={`选择此文件夹制作书籍：${entry.Title||entry.Name}`} onClick={()=>setSelection({folderPath:entry.Rel})}>选择此文件夹制作书籍</button>
      </div>)}
      {entries.filter(entry=>!entry.IsDir&&!entry.Name.startsWith('.')&&/\.(md|markdown|txt)$/i.test(entry.Rel)).map(entry=><div className="resourceRow" key={entry.Rel}>
        <span className="resourceBrowse resourceFile"><span>文章</span><strong>{entry.Title||entry.Name}</strong></span>
        <button className="lbBtn resourceSelect" aria-label={`选择此文章制作书籍：${entry.Title||entry.Name}`} onClick={()=>setSelection({filePath:entry.Rel})}>选择此文章制作书籍</button>
      </div>)}
    </div>}
  </div>;
}

/**
 * A single HTML entry serves every view, so the view id decides which feature
 * mounts. Book and card pipelines never share state.
 */
export function App() {
  const viewId = getSession().viewId;
  if (viewId === 'card') return <SlideStudio />;
  return <BookApp />;
}
