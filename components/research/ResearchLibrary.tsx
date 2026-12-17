"use client";
import { matchesSearchTerm, searchTerms } from "../../lib/list-search";
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { ChoiceCard } from "../ChoiceCard";
import { ResearchListDialog, ResearchStartPreview, type ListProps } from "./ResearchDialogs";
import { ResearchEntry, ResearchEntryActions } from "./ResearchEntry";
import { accountFetch, currentBrowserAccount, currentBrowserName } from "../../lib/browser-account.mjs";
import { researchFolderLabel } from "../../lib/research-folders.mjs";
import type { ResearchProject, ResearchProjectSummary } from "../../lib/research-types";

export type PublicFolder = {tags?:string[];id:string;ownerId:string;parentId:string|null;name:string;author:string;updatedAt?:string|null};
type Published = {id:string;ownerId:string;author:string;projectId:string;updatedAt:string;project:ResearchProjectSummary};
type Opened = Omit<Published,"project"> & {project:ResearchProject};
const searchScopes = { all: "すべて", my: "マイフォルダー", public: "公開フォルダー" } as const;
type SearchScope = keyof typeof searchScopes;
async function request<T>(path="",init?:RequestInit):Promise<T> {
  const response=await accountFetch(`/api/public-research${path}`,{cache:"no-store",...init});
  const result=await response.json();if(!response.ok)throw new Error(result.error||"公開研究を読み込めませんでした。");return result;
}
export function ResearchLibrary({ onReturnToMenu, onOpenPublic, onCopied, publicReturn, listLoading, listError, ...props }: ListProps & {
  onReturnToMenu: () => void;
  onOpenPublic: (project: ResearchProject, folder: PublicFolder | null) => void;
  onCopied: () => Promise<void>;
  publicReturn: { folder: PublicFolder | null } | null;
  listLoading: boolean;
  listError: string;
}) {
  const [tab, setTab] = useState<"my" | "open" | "search">(publicReturn ? "open" : "my");
  const [publicFolders,setPublicFolders]=useState<PublicFolder[]>([]),[publicFolder,setPublicFolder]=useState<PublicFolder|null>(publicReturn?.folder ?? null);
  const [items,setItems]=useState<Published[]>([]);
  const [copyItem, setCopyItem] = useState<Published | null>(null);
  const [destination, setDestination] = useState("");
  const beginCopy = (item: Published) => { setNotice(""); setDestination(""); setCopyItem(item); };
  const [preview,setPreview]=useState<{project:ResearchProjectSummary;anchor:HTMLButtonElement}|null>(null);
  const previewHandlers = (project: ResearchProjectSummary | null) => {
    if (!project) return;
    const show = ({ currentTarget }: { currentTarget: HTMLButtonElement }) => setPreview({ project, anchor: currentTarget });
    const hide = () => setPreview(null);
    return { onMouseEnter: show, onMouseLeave: hide, onFocus: show, onBlur: hide };
  };
  const [myFolder,setMyFolder]=useState<string|null>(props.initialFolderId ?? null);
  const [myQuery,setMyQuery]=useState("");
  const [query,setQuery]=useState(""),[notice,setNotice]=useState(""),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true);
  const [publicError,setPublicError]=useState("");
  const publicRequest=useRef(0);
  const [searchScope, setSearchScope] = useState<SearchScope>("all");
  const [columnWidths, setColumnWidths] = useState({ author: 140, date: 120 });
  const drag = useRef<{ boundary: "name" | "author"; x: number; author: number; date: number; name: number } | null>(null);
  const resizeColumns = (boundary: "name" | "author", delta: number, start: { author: number; date: number; name: number }) => {
    if (boundary === "name") {
      const change = Math.max(80 - start.author, Math.min(start.name - 100, -delta));
      setColumnWidths({ author: start.author + change, date: start.date });
    } else {
      const change = Math.max(80 - start.author, Math.min(start.date - 100, delta));
      setColumnWidths({ author: start.author + change, date: start.date - change });
    }
  };
  const heading = () => <div className="research-columns-heading">
    {(["名前", "作成者", "最終更新日"] as const).map((label, index) => <span key={label}>{label}{index < 2 && <span
      className="research-column-resizer" role="separator" aria-orientation="vertical" tabIndex={0}
      aria-label={index === 0 ? "名前と作成者の幅を調整" : "作成者と最終更新日の幅を調整"}
      onPointerDown={(event: PointerEvent<HTMLSpanElement>) => {
        if (event.button !== 0) return;
        const cells = event.currentTarget.parentElement?.parentElement?.children;
        if (!cells) return;
        drag.current = { boundary: index === 0 ? "name" : "author", x: event.clientX, name: cells[0].getBoundingClientRect().width, author: cells[1].getBoundingClientRect().width, date: cells[2].getBoundingClientRect().width };
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
      }}
      onPointerMove={event => { if (drag.current) resizeColumns(drag.current.boundary, event.clientX - drag.current.x, drag.current); }}
      onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }} onLostPointerCapture={() => { drag.current = null; }}
      onKeyDown={event => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        const cells = event.currentTarget.parentElement?.parentElement?.children;
        if (!cells) return;
        event.preventDefault();
        resizeColumns(index === 0 ? "name" : "author", event.key === "ArrowLeft" ? -10 : 10, { name: cells[0].getBoundingClientRect().width, author: cells[1].getBoundingClientRect().width, date: cells[2].getBoundingClientRect().width });
      }} />}</span>)}
  </div>;
  const refresh=async()=>{const generation=++publicRequest.current;setLoading(true);try{const [studies,folders]=await Promise.all([request<Published[]>(),request<PublicFolder[]>("/folders")]);if(generation!==publicRequest.current)return;setItems(studies);setPublicFolders(folders);setPublicError("");}catch(error){if(generation===publicRequest.current)setPublicError(error instanceof Error?error.message:"読み込めませんでした。");}finally{if(generation===publicRequest.current)setLoading(false);}};
  useEffect(()=>{void refresh();},[]);
  const run=async(action:()=>Promise<void>)=>{if(busy)return;setBusy(true);setNotice("");try{await action();}catch(error){setNotice(error instanceof Error?error.message:"処理できませんでした。");}finally{setBusy(false);}};
  const publish=(id:string)=>{void run(async()=>{
    await request("",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({projectId:id})});
    await refresh();
  });};
  const publishFolder=(folderId:string)=>{void run(async()=>{await request("",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({folderId})});await refresh();});};
  const unpublish=(projectId:string)=>{void run(async()=>{const item=items.find(item=>item.ownerId===currentBrowserAccount()&&item.projectId===projectId);if(!item)return;await request(`/${item.id}`,{method:"DELETE"});await refresh();});};
  const unpublishFolder=(folderId:string)=>{void run(async()=>{await request(`/folders/${encodeURIComponent(folderId)}`,{method:"DELETE"});await refresh();});};
  const open = (id: string) => { void run(async () => {
    const value = await request<Opened>(`/${id}`);
    if (value.ownerId === currentBrowserAccount()) { props.onOpen(value.projectId); return; }
    const folder = publicFolders.find(item => item.ownerId === value.ownerId && item.id === value.project.folderId);
    onOpenPublic(value.project, folder ?? null);
  }); };
  const duplicate = () => {
    if (!copyItem) return;
    void run(async () => {
      const copy = await request<{ folderId: string | null }>(`/${copyItem.id}/duplicate`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ folderId: destination || null }),
      });
      await onCopied();
      const location = copy.folderId ?? "unfiled";
      setCopyItem(null);
      setMyFolder(location);
      props.onFolderChange?.(location);
      setTab("my");
      setNotice("マイフォルダーに複製しました。");
    });
  };
  const childFolders=publicFolders.filter(folder=>publicFolder?folder.ownerId===publicFolder.ownerId&&folder.parentId===publicFolder.id:!folder.parentId);
  const folderParent=publicFolder&&publicFolders.find(folder=>folder.ownerId===publicFolder.ownerId&&folder.id===publicFolder.parentId);
  const visible=items.filter(item=>(publicFolder?item.ownerId===publicFolder.ownerId&&item.project.folderId===publicFolder.id:!publicFolders.some(folder=>folder.ownerId===item.ownerId&&folder.id===item.project.folderId)));
  const folderName=(id:string|null,owner?:string)=>id?(owner?publicFolders.find(f=>f.id===id&&f.ownerId===owner):props.folders.find(f=>f.id===id))?.name||"未分類":"未分類";
  const searchWords = searchTerms(query);
  const results=[
    ...props.projects.map(project=>({key:`my:${project.id}`,name:project.name,tags:project.tags,folder:folderName(project.folderId),author:currentBrowserName()||"",source:"my" as const,project,description:`${project.description} ${project.sourceName} ${project.sourceInfo?.blackName||""} ${project.sourceInfo?.whiteName||""}`,activate:()=>props.onOpen(project.id)})),
    ...items.map(item=>({key:item.id,name:item.project.name,tags:item.project.tags,folder:folderName(item.project.folderId,item.ownerId),author:item.author,source:"public" as const,project:item.project,description:`${item.project.description} ${item.project.sourceName} ${item.project.sourceInfo?.blackName||""} ${item.project.sourceInfo?.whiteName||""}`,activate:()=>{setTab("open");open(item.id);}})),
    ...props.folders.map(folder=>({key:`folder:${folder.id}`,name:folder.name,tags:folder.tags||[],folder:folderName(folder.parentId),author:currentBrowserName()||"",source:"my" as const,project:null,description:"",activate:()=>{setMyFolder(folder.id);props.onFolderChange?.(folder.id);setTab("my");}})),
    ...publicFolders.map(folder=>({key:`public-folder:${folder.ownerId}:${folder.id}`,name:folder.name,tags:folder.tags||[],folder:folderName(folder.parentId,folder.ownerId),author:folder.author,source:"public" as const,project:null,description:"",activate:()=>{setPublicFolder(folder);setTab("open");}}))
  ].filter(result => {
    if (searchScope !== "all" && result.source !== searchScope) return false;
    const searchableText = `${result.name} ${result.folder} ${result.author} ${result.description}`;
    return searchWords.every(word => matchesSearchTerm(word,searchableText,result.tags));
  });
  return <section className="research-library" aria-label="研究フォルダー">
    {preview&&<ResearchStartPreview project={preview.project} anchor={preview.anchor} flipped={props.flipped}/>}
    <header className="research-library-header">
      <button type="button" className="research-library-back" onClick={onReturnToMenu} title="メニューへ戻る">
        <span aria-hidden="true">←</span><span className="research-library-back-label">メニューへ戻る</span>
      </button>
      <h1>研究フォルダー</h1>
      <button type="button" className="research-library-board" onClick={props.onClose}>研究盤面へ</button>
    </header>
    <div className="research-library-tabs" role="tablist" aria-label="研究の保存先" onKeyDown={event=>{
      const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
      const index = tabs.indexOf(event.target as HTMLButtonElement);
      if (index < 0) return;
      const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1
        : event.key === "ArrowLeft" ? (index + tabs.length - 1) % tabs.length
        : event.key === "ArrowRight" ? (index + 1) % tabs.length : null;
      if (next === null) return;
      event.preventDefault();
      tabs[next].focus({preventScroll:true});
      tabs[next].click();
    }}>
      <button role="tab" tabIndex={tab==="my"?0:-1} aria-selected={tab==="my"} onClick={()=>setTab("my")}>マイフォルダー</button>
      <button role="tab" tabIndex={tab==="open"?0:-1} aria-selected={tab==="open"} onClick={()=>{setTab("open");void refresh();}}>公開フォルダー</button>
      <button role="tab" tabIndex={tab==="search"?0:-1} aria-selected={tab==="search"} onClick={()=>{setTab("search");void refresh();}}>棋譜検索</button>
    </div>
    {notice&&<p className="research-library-notice" role="status">{notice}</p>}
    {tab==="search" ? <div role="tabpanel" aria-label="棋譜検索" className="research-search-panel ui-surface">
      <div className="research-public-tools">
        <input type="search" aria-label="棋譜名・タグ・フォルダー名・作成者で検索" placeholder="棋譜名・タグなどで検索" value={query} onChange={event=>{setPreview(null);setQuery(event.target.value);}}/>
        <span role="status">{listLoading || loading ? "読み込み中…" : listError || publicError ? "件数を確認できません" : `${results.length}件`}</span>
        <div className="research-scope-options" role="radiogroup" aria-label="検索範囲">
          {(Object.keys(searchScopes) as SearchScope[]).map(scope => <ChoiceCard key={scope} radio
            label={searchScopes[scope]} selected={searchScope === scope} onClick={() => { setPreview(null); setSearchScope(scope); }}>
            {searchScopes[scope]}
          </ChoiceCard>)}
        </div>
      </div>
      {listLoading || loading ? null : listError || publicError ? <p role="alert">{listError || publicError}</p> : results.length > 0 ? <div className="research-search-results research-kifu-list">{results.map(result =>
        <ResearchEntry key={result.key} name={result.name} folder={!result.project} tags={result.tags}
          metadata={<><span>{searchScopes[result.source]}</span><span>{[result.folder, result.author && `作成者：${result.author}`].filter(Boolean).join(" / ")}</span></>}
          {...previewHandlers(result.project)}
          onClick={() => { setPreview(null); result.activate(); }} />
      )}</div> : <div className="history-empty"><strong>一致する棋譜・フォルダーはありません</strong></div>}
    </div> : tab==="my" ? <div role="tabpanel" aria-label="マイフォルダー">{listLoading?<p role="status">研究一覧を読み込み中…</p>:listError?<p role="alert">{listError}</p>:<ResearchListDialog {...props} key={myFolder||"root"} initialFolderId={myFolder} queryValue={myQuery} onQueryChange={setMyQuery} onFolderChange={id=>{setMyFolder(id);props.onFolderChange?.(id);}} publishedFolderIds={publicFolders.filter(folder=>folder.ownerId===currentBrowserAccount()).map(folder=>folder.id)} publishedProjectIds={items.filter(item=>item.ownerId===currentBrowserAccount()).map(item=>item.projectId)} embedded onUpdate={async(id,patch)=>{await props.onUpdate(id,patch);await refresh();}} onPublish={publish} onPublishFolder={publishFolder} onUnpublish={unpublish} onUnpublishFolder={unpublishFolder} onTagFolder={async(id,tags)=>{await props.onTagFolder?.(id,tags);await refresh();}}/>}</div> : <div role="tabpanel" aria-label="公開フォルダー">
      <div className="research-browse-panel ui-surface" style={{"--research-author-width": `${columnWidths.author}px`, "--research-date-width": `${columnWidths.date}px`} as CSSProperties}>{publicFolder&&<nav className="research-breadcrumb" aria-label="公開フォルダーの現在位置"><button onClick={()=>setPublicFolder(null)}>公開フォルダー</button>{publicFolder&&<><button onClick={()=>setPublicFolder(folderParent||null)}>← 上へ</button><strong aria-current="location">{publicFolder.name}</strong><span>作成者：{publicFolder.author}</span></>}</nav>}
        {!loading && !publicError && childFolders.length > 0 && <>
          <h2 className="research-section-title">{publicFolder ? "サブフォルダー" : "フォルダー"}</h2>
          {heading()}
          <div className="research-public-folders research-kifu-list">
            {childFolders.map(folder => <ResearchEntry key={`${folder.ownerId}:${folder.id}`} folder name={folder.name}
              tags={folder.tags} metadata={null} columns={{author:folder.author,updatedAt:folder.updatedAt}} onClick={() => setPublicFolder(folder)} />)}
          </div>
        </>}
        {!loading && !publicError && !childFolders.length && visible.length > 0 && heading()}
        {loading ? <p role="status">公開研究を読み込み中…</p> : publicError ? <p role="alert">{publicError}</p> : visible.length ? <div className="research-public-grid research-public-studies research-kifu-list">
          {visible.map(item => <article key={item.id} className="research-kifu-row">
            <ResearchEntry className="research-public-open" name={item.project.name} description={item.project.description}
              tags={item.project.tags} metadata={null} columns={{author:item.author,updatedAt:item.project.updatedAt}} disabled={busy}
              {...previewHandlers(item.project)}
              onClick={() => { setPreview(null); open(item.id); }} />
            <ResearchEntryActions name={item.project.name} disabled={busy}>
              <button type="button" className="research-public-copy" onClick={() => beginCopy(item)}>マイフォルダーに複製</button>
            </ResearchEntryActions>
            {copyItem?.id === item.id && <form className="research-public-copy-form" onSubmit={event => { event.preventDefault(); duplicate(); }}>
              <label>複製先
                <select autoFocus value={destination} onChange={event => setDestination(event.target.value)} disabled={busy}>
                  <option value="">未分類</option>
                  {props.folders.map(folder => <option key={folder.id} value={folder.id}>{researchFolderLabel(props.folders, folder.id)}</option>)}
                </select>
              </label>
              <div>
                <button type="button" onClick={() => setCopyItem(null)} disabled={busy}>キャンセル</button>
                <button type="submit" className="primary" disabled={busy}>複製する</button>
              </div>
            </form>}
          </article>)}
        </div> : childFolders.length ? null : <div className="research-public-empty"><h2>公開研究はまだありません</h2><p>マイフォルダーの「公開・公開内容を更新」で、作成者名付きで公開できます。</p></div>}
      </div>
    </div>}
    </section>;
}
