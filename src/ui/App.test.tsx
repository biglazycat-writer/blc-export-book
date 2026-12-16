// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { configureSDK } from './bridge/sdk';
import { App } from './App';
import { listResources } from './bridge/export-api';
import type { ResourceEntry } from 'blc-plugin-sdk';
vi.mock('./features/typeset/TypesetPage',()=>({TypesetPage:({folderPath,filePath}:{folderPath?:string;filePath?:string})=><div data-testid="target">{JSON.stringify({folderPath,filePath})}</div>}));
vi.mock('./features/card/SlideStudio',()=>({SlideStudio:()=><div data-testid="card-studio"/>}));
vi.mock('./bridge/export-api',()=>({listResources:vi.fn(async()=>[])}));
beforeEach(()=>{
  configureSDK({} as never,{context:{workspaceId:'w',workspaceSession:'s'},state:{mode:'book'}} as never);
  vi.mocked(listResources).mockResolvedValue([]);
});
afterEach(()=>{cleanup();vi.clearAllMocks();});
it('opens the selected folder, including the workspace root, on every fresh page',()=>{
  for(const folderPath of ['第一本','第二本','']) {
    configureSDK({} as never,{context:{workspaceId:'w',workspaceSession:'s',documentId:'stale'},state:{mode:'book',folderPath}} as never);
    const view=render(<App/>);expect(screen.getByTestId('target').textContent).toBe(JSON.stringify({folderPath,filePath:undefined}));view.unmount();
  }
});
it('selects a folder directly without first entering it',async()=>{
  vi.mocked(listResources).mockResolvedValue([{Rel:'作品集',Name:'作品集',IsDir:true}] as ResourceEntry[]);
  render(<App/>);
  fireEvent.click(await screen.findByRole('button',{name:'选择此文件夹制作书籍：作品集'}));
  expect(screen.getByTestId('target').textContent).toBe(JSON.stringify({folderPath:'作品集',filePath:undefined}));
  expect(listResources).toHaveBeenCalledTimes(1);
});
it('selects a single article directly',async()=>{
  vi.mocked(listResources).mockResolvedValue([{Rel:'长文.md',Name:'长文.md',Title:'长文',IsDir:false}] as ResourceEntry[]);
  render(<App/>);
  fireEvent.click(await screen.findByRole('button',{name:'选择此文章制作书籍：长文'}));
  expect(screen.getByTestId('target').textContent).toBe(JSON.stringify({folderPath:undefined,filePath:'长文.md'}));
});
it('browses, goes up, and selects the current folder independently',async()=>{
  vi.mocked(listResources).mockImplementation(async path=>path===''?[{Rel:'作品集',Name:'作品集',IsDir:true}] as ResourceEntry[]:[]);
  render(<App/>);
  fireEvent.click(await screen.findByRole('button',{name:'浏览文件夹：作品集'}));
  await waitFor(()=>expect(listResources).toHaveBeenLastCalledWith('作品集'));
  expect(screen.queryByTestId('target')).toBeNull();
  await waitFor(()=>expect((screen.getByRole('button',{name:'上一级'}) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button',{name:'上一级'}));
  await screen.findByRole('button',{name:'浏览文件夹：作品集'});
  fireEvent.click(screen.getByRole('button',{name:'将此文件夹制作成书籍'}));
  expect(screen.getByTestId('target').textContent).toBe(JSON.stringify({folderPath:'',filePath:undefined}));
});
it('shows folders and articles without inheriting an old article view state',async()=>{
  configureSDK({} as never,{context:{workspaceId:'w',workspaceSession:'s',documentId:'old'},state:{mode:'article',articleSource:{key:'old'}}} as never);
  vi.mocked(listResources).mockResolvedValue([{Rel:'一章.md',Name:'一章.md',Title:'一章',IsDir:false},{Rel:'合集',Name:'合集',IsDir:true},{Rel:'.cache',Name:'.cache',IsDir:true}] as ResourceEntry[]);
  render(<App/>);await screen.findByRole('button',{name:'选择此文件夹制作书籍：合集'});
  expect(screen.getByRole('button',{name:'选择此文章制作书籍：一章'})).toBeTruthy();
  expect(screen.queryByText('.cache')).toBeNull();
  expect(screen.queryByTestId('target')).toBeNull();
});

it('mounts the card studio for the card view and the book home for main',async()=>{
  configureSDK({} as never,{viewId:'card',context:{workspaceId:'w',workspaceSession:'s'},state:{mode:'card'}} as never);
  const view=render(<App/>);
  expect(screen.getByTestId('card-studio')).toBeTruthy();
  expect(screen.queryByTestId('target')).toBeNull();
  view.unmount();
  configureSDK({} as never,{viewId:'main',context:{workspaceId:'w',workspaceSession:'s'},state:{mode:'book'}} as never);
  render(<App/>);
  expect(await screen.findByText('大懒猫写作书籍制作')).toBeTruthy();
  expect(screen.queryByTestId('card-studio')).toBeNull();
});
