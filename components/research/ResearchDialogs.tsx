"use client";
import { matchesSearchTerm, searchTerms } from "../../lib/list-search";

import { useState } from "react";
import { PositionHoverPreview } from "../PositionHoverPreview";
import { ResearchEntry, ResearchEntryActions } from "./ResearchEntry";
import { researchFolderDescendantIds, researchFolderLabel, researchFolderPath } from "../../lib/research-folders.mjs";
import type { ResearchCreateInput, ResearchFolder, ResearchProjectSummary } from "../../lib/research-types";
// @ts-expect-error Existing ESM helper is shared with the browser and node tests.
import { decodeKifuBytes } from "../../lib/decode-kifu.mjs";

export type ListProps = {
  embedded?: boolean;
  onTagFolder?: (id:string,tags:string[])=>Promise<void>;
  publishedFolderIds?: string[];
  publishedProjectIds?: string[];
  initialFolderId?: string | null;
  onFolderChange?: (id: string | null) => void;
  queryValue?: string;
  onQueryChange?: (value: string) => void;
  onUnpublish?: (id:string)=>void;
  onUnpublishFolder?: (id:string)=>void;
  onPublish?: (id: string) => void;
  onDuplicateFolder?: (id:string)=>Promise<void>;
  onPublishFolder?: (id: string) => void;
  projects: ResearchProjectSummary[];
  flipped: boolean;
  folders: ResearchFolder[];
  onClose: () => void;
  onOpen: (id: string) => void;
  onCreate: (folderId: string | null) => void;
  onUpdate: (id: string, patch: { tags?: string[]; name: string; folderId: string | null; sourceInfo: ResearchProjectSummary["sourceInfo"] }) => Promise<void>;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => Promise<void>;
  onCreateFolder: (name: string, parentId: string | null) => Promise<unknown>;
  onRenameFolder: (id: string, name: string) => Promise<void>;
  onMoveFolder: (id: string, parentId: string | null) => Promise<void>;
  onDeleteFolder: (id: string) => Promise<void>;
};

type FolderLocation = string | null;
const unfiledLocation = "unfiled";

export function ResearchStartPreview({ project, anchor, flipped, onClose }: { onClose?:()=>void; project: ResearchProjectSummary; anchor: HTMLButtonElement; flipped: boolean }) {
  return <PositionHoverPreview title={project.name} sfen={project.preview?.sfen ?? project.startSfen} positionLabel={project.preview ? `${project.preview.ply}手目・分岐局面` : "開始局面"} anchor={anchor} flipped={project.boardFlipped ?? flipped} detailed onClose={onClose} />;
}

export function ResearchListDialog({ onTagFolder, embedded = false, publishedFolderIds = [], publishedProjectIds = [], initialFolderId = null, onFolderChange, queryValue, onQueryChange, onUnpublish, onUnpublishFolder, onPublish, onPublishFolder, onDuplicateFolder, projects, flipped, folders, onClose, onOpen, onCreate, onUpdate, onDuplicate, onDelete, onCreateFolder, onRenameFolder, onMoveFolder, onDeleteFolder }: ListProps) {
  const [currentFolderId, setCurrentFolderId] = useState<FolderLocation>(initialFolderId);
  const [localQuery, setLocalQuery] = useState("");
  const query = queryValue ?? localQuery;
  const setQuery = (value: string) => { if (onQueryChange) onQueryChange(value); else setLocalQuery(value); };
  const [folderQuery, setFolderQuery] = useState("");
  const projectFilter = searchTerms(query);
  const folderFilter = embedded ? projectFilter : searchTerms(folderQuery);
  const showUnfiled = currentFolderId === null && folderFilter.every(term=>matchesSearchTerm(term,"未分類"));
  const [sort, setSort] = useState<"updated" | "created" | "name">("updated");
  const [searchScope,setSearchScope]=useState<"current"|"descendants">("current");
  const [editing, setEditing] = useState<ResearchProjectSummary | null>(null);
  const [taggingFolder,setTaggingFolder]=useState<ResearchFolder|null>(null);
  const [folderTags,setFolderTags]=useState("");
  const [taggingProject,setTaggingProject]=useState<ResearchProjectSummary|null>(null);
  const [confirmTags,setConfirmTags]=useState(false);
  const parseTags=(text:string)=>Array.from(new Set(text.split(/[,，、\n]+/).map(tag=>tag.trim().replace(/^[#＃]+/,"")).filter(Boolean))).slice(0,50);
  const [editName, setEditName] = useState("");
  const [editBlack, setEditBlack] = useState("");
  const [editWhite, setEditWhite] = useState("");
  const [editFolderId, setEditFolderId] = useState("");
  const [saving, setSaving] = useState(false);
  const [movingFolder,setMovingFolder]=useState<ResearchFolder|null>(null);
  const [folderDestination,setFolderDestination]=useState("");
  const [actionError,setActionError]=useState("");
  const [deletingProject,setDeletingProject]=useState<ResearchProjectSummary|null>(null);
  const [preview,setPreview]=useState<{project:ResearchProjectSummary;anchor:HTMLButtonElement}|null>(null);

  const nameCollator = new Intl.Collator("ja-JP", { numeric: true, sensitivity: "base" });
  const folderById=new Map(folders.map((folder)=>[folder.id,folder]));
  const folderPath=(id:string|null)=>researchFolderPath(folders,id);
  const folderLabel=(id:string)=>researchFolderLabel(folders,id);
  const orderedFolders=[...folders].sort((a,b)=>nameCollator.compare(folderLabel(a.id),folderLabel(b.id)));
  const descendantIds=(id:string)=>researchFolderDescendantIds(folders,id);
  const currentFolder=currentFolderId&&currentFolderId!==unfiledLocation?folderById.get(currentFolderId):null;
  const childFolders=(currentFolderId===unfiledLocation?[]:folders.filter((folder)=>folder.parentId===(currentFolderId||null)))
    .filter(folder=>folderFilter.every(term=>matchesSearchTerm(term,folder.name,folder.tags)))
    .sort((a,b)=>nameCollator.compare(a.name,b.name));
  const allowedProjectFolders=currentFolder&&searchScope==="descendants"?new Set([currentFolder.id,...Array.from(descendantIds(currentFolder.id))]):null;
  const visible = projects
    .filter((project) => currentFolderId===unfiledLocation?!project.folderId:currentFolderId===null?false:allowedProjectFolders?Boolean(project.folderId&&allowedProjectFolders.has(project.folderId)):project.folderId===currentFolderId)
    .filter((project) => projectFilter.every(term=>matchesSearchTerm(term,`${project.name} ${project.description} ${project.sourceName} ${project.sourceInfo?.blackName || ""} ${project.sourceInfo?.whiteName || ""}`,project.tags)))
    .sort((a, b) => sort === "name"
      ? nameCollator.compare(a.name, b.name) || new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      : new Date(sort === "updated" ? b.updatedAt : b.createdAt).getTime() - new Date(sort === "updated" ? a.updatedAt : a.createdAt).getTime());

  const addTags=async(includeProjects:boolean)=>{
    const added=parseTags(folderTags);if(!added.length||saving)return;setSaving(true);setActionError("");
    try{
      if(taggingFolder){
        await onTagFolder?.(taggingFolder.id,Array.from(new Set([...(taggingFolder.tags||[]),...added])));
        if(includeProjects){const ids=new Set([taggingFolder.id,...Array.from(descendantIds(taggingFolder.id))]);for(const project of projects.filter(project=>project.folderId&&ids.has(project.folderId)))await onUpdate(project.id,{name:project.name,folderId:project.folderId,sourceInfo:project.sourceInfo,tags:Array.from(new Set([...project.tags,...added]))});}
        setTaggingFolder({...taggingFolder,tags:Array.from(new Set([...(taggingFolder.tags||[]),...added]))});
      }else if(taggingProject){const tags=Array.from(new Set([...taggingProject.tags,...added]));await onUpdate(taggingProject.id,{name:taggingProject.name,folderId:taggingProject.folderId,sourceInfo:taggingProject.sourceInfo,tags});setTaggingProject({...taggingProject,tags});}
      setFolderTags("");setConfirmTags(false);
    }catch(error){setActionError(error instanceof Error?error.message:"タグを追加できませんでした。");}finally{setSaving(false);}
  };
  const navigate=(id:FolderLocation)=>{setCurrentFolderId(id);onFolderChange?.(id);setQuery("");setFolderQuery("");setSearchScope("current");setActionError("");setPreview(null);};
  const showPreview=(project:ResearchProjectSummary,button:HTMLButtonElement)=>{
    setPreview({project,anchor:button});
  };
  const createFolder = async () => {
    const name = window.prompt(currentFolder?`「${currentFolder.name}」内に作るサブフォルダー名を入力してください。`:"新しいフォルダー名を入力してください。");
    if (!name?.trim()) return;
    try{await onCreateFolder(name.trim(),currentFolder?.id||null);setActionError("");}catch(error){setActionError(error instanceof Error?error.message:"フォルダーを作成できませんでした。");}
  };
  const renameFolder = async (folder: ResearchFolder) => {
    const name = window.prompt("新しいフォルダー名を入力してください。", folder.name);
    try{if (name?.trim() && name.trim() !== folder.name) await onRenameFolder(folder.id, name.trim());setActionError("");}
    catch(error){setActionError(error instanceof Error?error.message:"フォルダー名を変更できませんでした。");}

  };
  const deleteFolder = async (folder: ResearchFolder) => {
    if(folder.projectCount||folder.childFolderCount){setActionError(`「${folder.name}」には中身があります。研究とサブフォルダーを先に別の場所へ移動してください。`);return;}
    if (window.confirm(`空のフォルダー「${folder.name}」を削除しますか？`)) {
      try{await onDeleteFolder(folder.id);setActionError("");}catch(error){setActionError(error instanceof Error?error.message:"フォルダーを削除できませんでした。");}
    }

  };
  const beginFolderMove=(folder:ResearchFolder)=>{setMovingFolder(folder);setFolderDestination(folder.parentId||"");setActionError("");};
  const saveFolderMove=async()=>{
    if(!movingFolder)return;setSaving(true);
    try{await onMoveFolder(movingFolder.id,folderDestination||null);setMovingFolder(null);setActionError("");}
    catch(error){setActionError(error instanceof Error?error.message:"フォルダーを移動できませんでした。");}
    finally{setSaving(false);}
  };
  const beginEdit = (project: ResearchProjectSummary) => {
    setEditing(project);
    setEditName(project.name);
    setEditBlack(project.sourceInfo?.blackName || "");
    setEditWhite(project.sourceInfo?.whiteName || "");
    setEditFolderId(project.folderId || "");
  };
  const saveEdit = async () => {
    if (!editing || !editName.trim()) return;
    setSaving(true);
    try {
      await onUpdate(editing.id, { name: editName, folderId: editFolderId || null, sourceInfo: { ...editing.sourceInfo, blackName: editBlack, whiteName: editWhite } });
      setEditing(null);
    } catch(error) { setActionError(error instanceof Error?error.message:"研究情報を保存できませんでした。"); }
    finally { setSaving(false); }
  };
  const breadcrumb=currentFolderId===unfiledLocation?[]:folderPath(currentFolderId);
  const invalidMoveTargets=movingFolder?new Set([movingFolder.id,...Array.from(descendantIds(movingFolder.id))]):new Set<string>();

  return <div className={embedded ? "research-list-embedded" : "history-backdrop"} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="history-dialog research-list-dialog" role={embedded ? undefined : "dialog"} aria-modal={embedded ? undefined : true}>
      {!embedded && <div className="history-heading">
        <div><h2>{currentFolderId===null?"研究フォルダー":currentFolderId===unfiledLocation?"未分類":currentFolder?.name||"フォルダー"}</h2></div>
        <button onClick={onClose}>×</button>
      </div>}
      {embedded && breadcrumb.length > 1 && <nav className="research-breadcrumb" aria-label="親フォルダー">
        <button type="button" onClick={() => navigate(null)}>マイフォルダー</button>
        {breadcrumb.slice(0, -1).map(folder => <span key={folder.id}>
          <i aria-hidden="true">›</i><button type="button" onClick={() => navigate(folder.id)}>{folder.name}</button>
        </span>)}
      </nav>}
      <div className="research-location-bar">
        <div className="research-folder-heading">
          {currentFolderId !== null && <button type="button" className="research-folder-up" aria-label="親フォルダーへ戻る"
            title="親フォルダーへ戻る" onClick={() => navigate(currentFolder?.parentId ?? null)}>‹</button>}
          <h2>{currentFolderId === unfiledLocation ? "未分類" : currentFolder?.name || "フォルダー"}</h2>
        </div>
        <div className="research-list-primary">
          {currentFolderId === null && <button type="button" className="new-folder" onClick={() => void createFolder()}>＋ フォルダー</button>}
          <button type="button" className="new-research" onClick={() => onCreate(currentFolder?.id || null)}>＋ 新しい研究</button>
          {currentFolder && <ResearchEntryActions name={currentFolder.name}>
            <button type="button" onClick={() => void createFolder()}>サブフォルダーを作成</button>
          </ResearchEntryActions>}
        </div>
      </div>
      {actionError&&!deletingProject&&<p className="research-folder-error" role="alert">{actionError}</p>}
      {deletingProject && <div className="research-edit-backdrop">
        <div className="research-edit-dialog" role="dialog" aria-modal="true" aria-label="研究の削除"
          onKeyDown={event => { if (event.key === "Escape" && !saving) setDeletingProject(null); }}>
          <h3>研究を削除しますか？</h3>
          <p>「{deletingProject.name}」</p>
          {actionError && <p role="alert">{actionError}</p>}
          <div className="dialog-actions">
            <button type="button" autoFocus disabled={saving} onClick={() => setDeletingProject(null)}>削除しない</button>
            <button type="button" className="danger" disabled={saving} onClick={() => {
              setSaving(true);
              void onDelete(deletingProject.id)
                .then(() => setDeletingProject(null))
                .catch(error => setActionError(error instanceof Error ? error.message : "研究を削除できませんでした。"))
                .finally(() => setSaving(false));
            }}>削除する</button>
          </div>
        </div>
      </div>}
      {embedded ? <div className="research-list-tools research-library-filter">
        <input type="search" aria-label="この階層を検索" placeholder={currentFolderId===null?"フォルダーを検索":"棋譜を絞り込む"} value={query} onChange={e=>setQuery(e.target.value)}/>
        {currentFolderId!==null&&<select aria-label="棋譜の並び順" value={sort} onChange={event=>setSort(event.target.value as typeof sort)}><option value="name">名前順</option><option value="updated">更新順</option><option value="created">作成日時順</option></select>}
      </div> : <input className="folder-filter" aria-label="この階層のフォルダーを検索" placeholder="フォルダーを検索" value={folderQuery} onChange={e=>setFolderQuery(e.target.value)}/>}
      {(showUnfiled || childFolders.length > 0) && <>
      {embedded && currentFolderId!==null && <h2 className="research-section-title">サブフォルダー</h2>}
      <div className="research-folder-entries research-kifu-list">
        {showUnfiled && <ResearchEntry folder name="未分類" metadata={`${projects.filter(project => !project.folderId).length}件の研究`}
          onClick={() => navigate(unfiledLocation)} />}
        {childFolders.map(folder => <article key={folder.id} className="research-kifu-row">
          <ResearchEntry folder name={folder.name} metadata={`${folder.childFolderCount}フォルダー・${folder.projectCount}件の研究`}
            tags={folder.tags} published={publishedFolderIds.includes(folder.id)} onClick={() => navigate(folder.id)} />
          <ResearchEntryActions name={folder.name}>
            <button type="button" onClick={() => void renameFolder(folder)}>名称変更</button>
            {onTagFolder && <button type="button" onClick={() => { setTaggingFolder(folder); setFolderTags(""); setConfirmTags(false); }}>タグを追加</button>}
            {onDuplicateFolder && <button type="button" disabled={saving} onClick={async () => {
              setSaving(true);
              try { await onDuplicateFolder(folder.id); setActionError(""); }
              catch (error) { setActionError(error instanceof Error ? error.message : "複製できませんでした。"); }
              finally { setSaving(false); }
            }}>複製</button>}
            {publishedFolderIds.includes(folder.id) && onUnpublishFolder && <button type="button" onClick={() => onUnpublishFolder(folder.id)}>公開を取りやめる</button>}
            {onPublishFolder && <button type="button" onClick={() => onPublishFolder(folder.id)}>公開</button>}
            <button type="button" onClick={() => beginFolderMove(folder)}>移動</button>
            <button type="button" className="danger" onClick={() => void deleteFolder(folder)}>削除</button>
          </ResearchEntryActions>
        </article>)}
      </div></>}

      {currentFolderId!==null&&<>
        {!embedded&&<div className="research-list-tools">
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="研究名・対局者名・タグを検索" />
          <select value={sort} onChange={(event) => setSort(event.target.value as typeof sort)}><option value="name">名前順</option><option value="updated">更新順</option><option value="created">作成日時順</option></select>
          <select value={searchScope} disabled={currentFolderId===unfiledLocation} onChange={(event)=>setSearchScope(event.target.value as typeof searchScope)}><option value="current">このフォルダーのみ</option><option value="descendants">配下も含む</option></select>
        </div>}
        {visible.length > 0 && <div className="research-project-list research-kifu-list">{visible.map(project => {
          const published = publishedProjectIds.includes(project.id);
          const date = new Date(project.updatedAt);
          return <article key={project.id} className="research-kifu-row">
            <ResearchEntry className="open-research" name={project.name} description={project.description}
              tags={project.tags} published={published}
              metadata={<>
                <time dateTime={project.updatedAt} title={date.toLocaleString("ja-JP")}>{date.toLocaleDateString("ja-JP", { month: "numeric", day: "numeric" })} 更新</time>
                {searchScope === "descendants" && project.folderId !== currentFolderId && <span>{project.folderId ? folderLabel(project.folderId) : "未分類"}</span>}
              </>}
              onMouseEnter={event => showPreview(project, event.currentTarget)} onMouseLeave={() => setPreview(null)}
              onFocus={event => showPreview(project, event.currentTarget)} onBlur={() => setPreview(null)}
              onClick={() => onOpen(project.id)} />
            <ResearchEntryActions name={project.name}>
              {published && onUnpublish && <button type="button" onClick={() => onUnpublish(project.id)}>公開を取りやめる</button>}
              <button type="button" onClick={() => { setTaggingProject(project); setFolderTags(""); }}>タグを追加</button>
              {onPublish && <button type="button" onClick={() => onPublish(project.id)}>公開・公開内容を更新</button>}
              <button type="button" onClick={() => beginEdit(project)}>編集・移動</button>
              <button type="button" onClick={() => onDuplicate(project.id)}>複製</button>
              <button type="button" className="danger" onClick={() => { setActionError(""); setDeletingProject(project); }}>削除</button>
            </ResearchEntryActions>
          </article>;
        })}</div>}
      </>}
      {!showUnfiled && childFolders.length === 0 && visible.length === 0 && <div className="history-empty research-folder-empty" role="status">
        <strong>{folderFilter.length || projectFilter.length ? "一致する研究・フォルダーはありません" : "このフォルダーは空です"}</strong>
      </div>}

      {preview && <ResearchStartPreview flipped={flipped} project={preview.project} anchor={preview.anchor} />}

      {editing && <div className="research-edit-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setEditing(null); }}><div className="research-edit-dialog" role="dialog" aria-modal="true" aria-label="研究情報を編集">
        <h3>研究情報を編集</h3>
        <label>研究名<input value={editName} onChange={(event) => setEditName(event.target.value)} autoFocus /></label>
        <label>フォルダー<select value={editFolderId} onChange={(event) => setEditFolderId(event.target.value)}><option value="">未分類</option>{orderedFolders.map((folder) => <option key={folder.id} value={folder.id}>{folderLabel(folder.id)}</option>)}</select></label>
        <div className="research-edit-players"><label>先手<input value={editBlack} onChange={(event) => setEditBlack(event.target.value)} placeholder="先手の名前" /></label><label>後手<input value={editWhite} onChange={(event) => setEditWhite(event.target.value)} placeholder="後手の名前" /></label></div>
        <div className="dialog-actions"><button onClick={() => setEditing(null)} disabled={saving}>キャンセル</button><button className="primary" onClick={() => void saveEdit()} disabled={saving || !editName.trim()}>{saving ? "保存中…" : "保存"}</button></div>
      </div></div>}
      {(taggingFolder||taggingProject)&&<div className="research-edit-backdrop"><div className="research-edit-dialog" role="dialog" aria-modal="true" aria-label="タグを追加"><h3>{(taggingFolder||taggingProject)?.name}にタグを追加</h3><div className="research-public-tags">{((taggingFolder||taggingProject)?.tags||[]).map(tag=><span key={tag}>#{tag}</span>)}</div>{confirmTags?<><p>追加するタグを、配下のサブフォルダー内も含めたすべての棋譜に付けますか？</p><div className="dialog-actions"><button disabled={saving} onClick={()=>{setConfirmTags(false);}}>戻る</button><button disabled={saving} onClick={()=>void addTags(false)}>いいえ（フォルダーのみ）</button><button className="primary" disabled={saving} onClick={()=>void addTags(true)}>はい</button></div></>:<><label>追加するタグ<input value={folderTags} onChange={event=>setFolderTags(event.target.value)} placeholder="例：#居飛車" autoFocus /></label><div className="dialog-actions"><button disabled={saving} onClick={()=>{setTaggingFolder(null);setTaggingProject(null);}}>閉じる</button><button className="primary" disabled={saving||!parseTags(folderTags).length} onClick={()=>taggingFolder?setConfirmTags(true):void addTags(false)}>{saving?"追加中…":"追加"}</button></div></>}{actionError&&<p role="alert">{actionError}</p>}</div></div>}
      {movingFolder&&<div className="research-edit-backdrop" onMouseDown={(event)=>{if(event.target===event.currentTarget&&!saving)setMovingFolder(null);}}><div className="research-edit-dialog" role="dialog" aria-modal="true" aria-label="フォルダーを移動"><h3>「{movingFolder.name}」を移動</h3><label>移動先<select value={folderDestination} onChange={(event)=>setFolderDestination(event.target.value)}><option value="">研究フォルダー（ルート）</option>{orderedFolders.filter((folder)=>!invalidMoveTargets.has(folder.id)).map((folder)=><option key={folder.id} value={folder.id}>{folderLabel(folder.id)}</option>)}</select></label><p className="research-move-note">自分自身や配下のフォルダーは移動先に選べません。</p><div className="dialog-actions"><button onClick={()=>setMovingFolder(null)} disabled={saving}>キャンセル</button><button className="primary" onClick={()=>void saveFolderMove()} disabled={saving}>{saving?"移動中…":"移動"}</button></div></div></div>}
    </div>
  </div>;
}

export function CreateResearchDialog({ currentInput, bookCurrentSfen, onParseKifu, createError, onClose, onCreate }: { currentInput: ResearchCreateInput; bookCurrentSfen: string; onParseKifu: (text: string, sourceName: string) => ResearchCreateInput; createError?: string; onClose: () => void; onCreate: (input: ResearchCreateInput) => Promise<boolean> | boolean }) {
  const [source, setSource] = useState<"current" | "kifu" | "book">("current"), [name, setName] = useState("新しい研究"), [description, setDescription] = useState("");
  const [kifuText, setKifuText] = useState(""), [kifuInput, setKifuInput] = useState<ResearchCreateInput | null>(null), [kifuSource, setKifuSource] = useState(""), [inputError, setInputError] = useState(""), [readingFile, setReadingFile] = useState(false), [creating, setCreating] = useState(false);
  const [currentSnapshot] = useState(currentInput);
  const [bookSfenSnapshot] = useState(bookCurrentSfen);
  const [bookFile, setBookFile] = useState<File | null>(null);
  const [bookStart, setBookStart] = useState("");
  const [bookDepth, setBookDepth] = useState("");
  const [bookInput, setBookInput] = useState<ResearchCreateInput | null>(null);
  const [bookError, setBookError] = useState("");
  const input = source === "current" ? currentSnapshot : source === "kifu" ? kifuInput : bookInput;
  const parsedDepth = bookDepth === "" ? Infinity : Number(bookDepth);
  const bookDepthValid = bookDepth === "" || (Number.isSafeInteger(parsedDepth) && parsedDepth > 0);
  const canCreate = Boolean((source === "book" ? bookFile && bookDepthValid : input) && name.trim() && !readingFile && !creating);
  const resetBookPreview = () => { setBookInput(null); setBookError(""); };
  const prepareBook = async () => {
    if (!bookFile || readingFile || !bookDepthValid) return null;
    setReadingFile(true);
    resetBookPreview();
    try {
      const isIndexed = /\.(ybb|bin)$/i.test(bookFile.name);
      const maxSize = isIndexed ? 256 : 64;
      if (bookFile.size > maxSize * 1024 * 1024) throw new Error(`この形式で選べるファイルは${maxSize} MBまでです。`);
      const { buildResearchBook } = await import("../../lib/research-book");
      const book = buildResearchBook(new Uint8Array(await bookFile.arrayBuffer()), bookFile.name, bookStart, parsedDepth);
      const bookName = bookFile.name.replace(/\.[^.]+$/, "").slice(0, 200) || "新しい研究";
      const prepared = { ...book, folderId:currentSnapshot.folderId, boardFlipped:currentSnapshot.boardFlipped, name:bookName, sourceName:bookFile.name };
      setBookInput(prepared);
      setName((value) => value === "新しい研究" ? bookName : value);
      return prepared;
    } catch (cause) {
      setBookError(cause instanceof Error && !(cause instanceof RangeError) && !(cause instanceof TypeError)
        ? cause.message : "定跡ファイルを読み込めませんでした。ファイルの形式と開始局面を確認してください。");
      return null;
    } finally { setReadingFile(false); }
  };
  const players = input ? `${input.sourceInfo?.blackName || "先手"} 対 ${input.sourceInfo?.whiteName || "後手"}` : "";
  const turn = input?.startSfen.trim().split(/\s+/)[1] === "w" ? "後手番" : "先手番";
  const prepareKifu = (text: string, sourceName: string) => {
    try {
      const next = onParseKifu(text, sourceName);
      setKifuText(text); setKifuInput(next); setKifuSource(sourceName); setInputError(""); setSource("kifu");
    } catch (cause) {
      setKifuInput(null); setKifuSource(sourceName); setInputError(cause instanceof Error ? cause.message : "棋譜を解釈できませんでした。KIFまたはKI2形式を確認してください。");
    }
  };
  const checkText = () => {
    if (!kifuText.trim()) { setKifuInput(null); setInputError("棋譜テキストを入力してください。"); return; }
    prepareKifu(kifuText, kifuSource || "貼り付け棋譜");
  };
  const readFile = (file?: File) => {
    if (!file) return;
    setReadingFile(true); setInputError("");
    const reader = new FileReader();
    reader.onload = () => {
      try { prepareKifu(decodeKifuBytes(new Uint8Array(reader.result as ArrayBuffer)).text, file.name); }
      catch (cause) { setKifuInput(null); setKifuSource(file.name); setInputError(cause instanceof Error ? cause.message : "棋譜ファイルを解釈できませんでした。"); }
      finally { setReadingFile(false); }
    };
    reader.onerror = () => { setKifuInput(null); setKifuSource(file.name); setInputError("棋譜ファイルを読み込めませんでした。別のKIF／KI2ファイルを選択してください。"); setReadingFile(false); };
    reader.readAsArrayBuffer(file);
  };
  const create = async () => {
    if (!canCreate) return;
    setCreating(true);
    try {
      const prepared = input ?? await prepareBook();
      if (!prepared) return;
      const studyName = source === "book" && name === "新しい研究" ? prepared.name : name.trim();
      if (await onCreate({ ...prepared, folderId:currentSnapshot.folderId, name:studyName, description })) onClose();
    }
    finally { setCreating(false); }
  };
  return <div className="history-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !creating) onClose(); }}><div className="create-research-dialog" role="dialog" aria-modal="true" aria-labelledby="create-research-title"><h2 id="create-research-title">研究を作成</h2><div className="research-source"><button type="button" className={source === "current" ? "active" : ""} disabled={readingFile || creating} onClick={() => setSource("current")}>この局面から</button><button type="button" className={source === "kifu" ? "active" : ""} disabled={readingFile || creating} onClick={() => setSource("kifu")}>棋譜を入力して作成</button><button type="button" className={source === "book" ? "active" : ""} disabled={readingFile || creating} onClick={() => setSource("book")}>定跡ファイル</button></div>
    {source === "current" ? <p className="research-create-preview"><strong>現在の局面</strong><br />{players}・{input?.startPly || 0}手目・{turn}<br /><small>{input?.sourceName || "通常検討の選択局面"}</small></p> : source === "book" ? <div className="research-book-input">
      <div className="research-kifu-input-actions">
        <label>SBK、DB、YBB、BINファイルを選択
          <input type="file" accept=".sbk,.db,.ybb,.bin" onChange={(event) => { setBookFile(event.target.files?.[0] ?? null); resetBookPreview(); }} disabled={readingFile || creating} />
        </label>
        {bookFile && <small className="research-book-filename">{bookFile.name}</small>}
      </div>
      <label>開始局面のSFEN<input value={bookStart} spellCheck={false} autoCapitalize="none" autoCorrect="off" placeholder="空欄で自動選択" onChange={(event) => { setBookStart(event.target.value); resetBookPreview(); }} disabled={readingFile || creating} /></label>
      <div className="research-kifu-input-actions research-book-controls">
        <button type="button" onClick={() => { setBookStart(bookSfenSnapshot); resetBookPreview(); }} disabled={readingFile || creating}>現在の局面を使う</button>
        <label>取り込む手数（1以上）<input type="number" min={1} placeholder="すべて" value={bookDepth} onChange={(event) => { setBookDepth(event.target.value); resetBookPreview(); }} disabled={readingFile || creating} /></label>
        <button type="button" onClick={() => void prepareBook()} disabled={!bookFile || !bookDepthValid || readingFile || creating}>{readingFile ? "読み込み中…" : "取り込む範囲を確認"}</button>
      </div>
      <div className="research-book-feedback">
        {bookFile && !bookDepthValid && <p className="research-create-error" role="alert">手数を指定する場合は、1以上の整数を入力してください。</p>}
        {bookError && <p className="research-create-error" role="alert">{bookError}</p>}
        {bookInput && <p className="research-create-preview" role="status">開始局面は{bookInput.startPly}手目・{turn}。{bookInput.initialBook?.nodes.length.toLocaleString("ja-JP")}手を取り込みます。</p>}
      </div>
    </div> : <div className="research-kifu-input"><label>棋譜テキスト<textarea value={kifuText} onChange={(event) => { setKifuText(event.target.value); setKifuInput(null); setInputError(""); }} placeholder="KIFまたはKI2棋譜を貼り付けてください" /></label><div className="research-kifu-input-actions"><button type="button" onClick={checkText} disabled={readingFile}>入力を確認</button><label> KIF／KI2ファイルを選択<input type="file" accept=".kif,.ki2,.txt,text/plain" onChange={(event) => { readFile(event.target.files?.[0]); event.target.value = ""; }} disabled={readingFile} /></label></div>{inputError && <p className="research-create-error" role="alert">{inputError}</p>}{kifuInput && <p className="research-create-preview"><strong>入力を確認しました</strong><br />{players}・{Math.max(0, (kifuInput.sourceKifu?.length || 1) - 1)}手・開始{Math.max(0, kifuInput.startPly)}手目・{turn}<br /><small>{kifuSource}</small></p>}</div>}
    <label>研究名<input value={name} onChange={(event) => setName(event.target.value)} autoFocus /></label><label>説明・メモ<textarea value={description} onChange={(event) => setDescription(event.target.value)} placeholder="何を確認したい研究か" /></label>{createError && <p className="research-create-error" role="alert">{createError}</p>}<div className="dialog-actions"><button type="button" onClick={onClose} disabled={creating}>キャンセル</button><button type="button" className="primary" onClick={() => void create()} disabled={!canCreate}>{creating ? "作成中…" : "研究を作成"}</button></div></div></div>;
}
