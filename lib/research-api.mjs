import { sendJsonResponse } from "./json-response.mjs";
import { Position } from "tsshogi";
// Keep nested-folder responses uncached so a move is visible immediately.
const send = (res, status, body) => sendJsonResponse(res, status, body);

async function body(req, limit = 2_000_000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += bytes.length;
    if (size > limit) throw Object.assign(new Error("データが大きすぎます。"), { status: 413 });
    chunks.push(bytes);
  }
  try { return size ? JSON.parse(Buffer.concat(chunks, size).toString("utf8")) : {}; } catch { throw Object.assign(new Error("JSON形式が不正です。"), { status: 400 }); }
}

const validSfen = (value) => typeof value === "string" && value.length > 5 && value.length <= 500 && value.split(" ").length >= 4;
const safeAnalysis = (value) => {
  if (!value || typeof value !== "object") return undefined;
  return {
    evaluationCp: Number.isFinite(value.evaluationCp) ? Math.trunc(value.evaluationCp) : null,
    evaluationMate: Number.isFinite(value.evaluationMate) ? Math.trunc(value.evaluationMate) : null,
    bestMoveUsi: typeof value.bestMoveUsi === "string" ? value.bestMoveUsi.slice(0, 20) : null,
    candidates: Array.isArray(value.candidates) ? value.candidates.slice(0, 20).map((candidate) => ({ moveUsi: typeof candidate?.moveUsi === "string" ? candidate.moveUsi.slice(0, 20) : "", scoreCp: Number.isFinite(candidate?.scoreCp) ? Math.trunc(candidate.scoreCp) : null, scoreMate: Number.isFinite(candidate?.scoreMate) ? Math.trunc(candidate.scoreMate) : null })).filter((candidate) => candidate.moveUsi) : [],
    principalVariation: Array.isArray(value.principalVariation) ? value.principalVariation.filter((move) => typeof move === "string").slice(0, 100) : [],
    savedAt: typeof value.savedAt === "string" ? value.savedAt.slice(0, 50) : new Date().toISOString(),
    history: Array.isArray(value.history) ? value.history.slice(-30).filter((item) => item && typeof item === "object").map((item) => ({
      ...item, id: typeof item.id === "string" ? item.id.slice(0, 100) : "", analysisSessionId: typeof item.analysisSessionId === "string" ? item.analysisSessionId.slice(0, 100) : "",
      positionKey: typeof item.positionKey === "string" ? item.positionKey.slice(0, 500) : "", analyzedAt: typeof item.analyzedAt === "string" ? item.analyzedAt.slice(0, 50) : new Date().toISOString(),
      pv: Array.isArray(item.pv) ? item.pv.filter((move) => typeof move === "string").slice(0, 200) : [], candidates: Array.isArray(item.candidates) ? item.candidates.slice(0, 20) : [],
    })) : [],
  };
};
const requiredText = (value, name, max = 200) => {
  if (typeof value !== "string" || !value.trim()) throw Object.assign(new Error(`${name}を入力してください。`), { status: 400 });
  return value.trim().slice(0, max);
};

function validateInitialBook(book, sfen, startPly) {
  const invalid = () => Object.assign(new Error("取り込む定跡の手順を確認できませんでした。"), { status: 400 });
  const root = Position.newBySFEN(sfen);
  if (!root || !Array.isArray(book?.nodes) || !book.nodes.length || !Number.isSafeInteger(startPly + book.nodes.length + 1)) throw invalid();
  const nodes = [];
  const seen = new Set();
  for (const [index, value] of book.nodes.entries()) {
    const { parent, moveUsi, moveDisplay, comment, continuation } = value ?? {};
    if (!Number.isInteger(parent) || parent < -1 || parent >= index || typeof moveUsi !== "string" || moveUsi.length > 5) throw invalid();
    const key = `${parent}:${moveUsi}`;
    if (seen.has(key)) throw invalid();
    seen.add(key);
    const position = parent === -1 ? root.clone() : Position.newBySFEN(nodes[parent].sfen);
    const move = position.createMoveByUSI(moveUsi);
    if (!move || move.usi !== moveUsi || !position.doMove(move)) throw invalid();
    const ply = (parent === -1 ? startPly : nodes[parent].ply) + 1;
    const sfen = position.getSFEN(ply + 1);
    if (continuation !== undefined) {
      if (!Number.isInteger(continuation) || continuation < -1 || continuation >= index
        || (continuation === -1 ? root.sfen : nodes[continuation].sfen).split(" ").slice(0, 3).join(" ") !== position.sfen.split(" ").slice(0, 3).join(" ")) throw invalid();
    }
    nodes.push({
      parent, moveUsi, moveDisplay: typeof moveDisplay === "string" && moveDisplay.trim() ? moveDisplay.slice(0, 100) : moveUsi,
      comment: typeof comment === "string" ? comment.slice(0, 1000) : "", ply,
      sfen, turn: position.color === "white" ? "white" : "black", continuation,
    });
  }
  return { nodes, rootComment: typeof book.rootComment === "string" ? book.rootComment.slice(0, 1000) : "" };
}

export async function handleResearchApi(req, res, url, store) {
  try {
    const parts = url.pathname.split("/").filter(Boolean).slice(2);
    const researchId = parts[0];
    const nodeSegment = parts[1];
    const nodeId = parts[2];
    const action = parts[3];

    if (researchId === "folders") {
      const folderId = parts[1];
      if (!folderId && req.method === "GET") return send(res, 200, store.listFolders());
      if (!folderId && req.method === "POST") {
        const input = await body(req), parentId=input.parentId===null||typeof input.parentId==="string"?input.parentId:null;
        return send(res, 201, store.createFolder(requiredText(input.name, "フォルダー名", 100), parentId));
      }
      if (folderId && parts[2] === "duplicate" && req.method === "POST") {
        const folder=store.duplicateFolder(folderId);
        return folder?send(res,201,folder):send(res,404,{error:"フォルダーが見つかりません。"});
      }
      if (folderId && req.method === "PATCH") {
        const input = await body(req), patch = {};
        if (typeof input.name === "string") patch.name=requiredText(input.name, "フォルダー名", 100);
        if (input.parentId===null||typeof input.parentId==="string") patch.parentId=input.parentId;
        if (Array.isArray(input.tags)) patch.tags=input.tags;
        if (!Object.keys(patch).length) return send(res,400,{error:"変更するフォルダー情報を指定してください。"});
        const folder = store.updateFolder(folderId, patch);
        return folder ? send(res, 200, folder) : send(res, 404, { error: "フォルダーが見つかりません。" });
      }
      if (folderId && req.method === "DELETE") {
        const deleted=store.deleteFolder(folderId);
        return deleted?send(res,200,{ok:true}):send(res,404,{error:"フォルダーが見つかりません。",code:"FOLDER_NOT_FOUND"});
      }
      return send(res, 405, { error: "Method Not Allowed" });
    }

    if (researchId === "batch-move" && req.method === "POST") {
      const input=await body(req), projectIds=Array.isArray(input.projectIds)?input.projectIds.filter((id)=>typeof id==="string").slice(0,500):[];
      if (!(input.folderId===null||typeof input.folderId==="string")) return send(res,400,{error:"移動先フォルダーを指定してください。"});
      return send(res,200,store.moveProjects(projectIds,input.folderId));
    }

    const bookImport = researchId === "book-import" && !nodeSegment && req.method === "POST";
    if (!researchId || bookImport) {
      if (req.method === "GET") {
        const options={ query:url.searchParams.get("q")||"", includeDescendants:url.searchParams.get("scope")==="descendants" };
        if(url.searchParams.has("folderId"))options.folderId=url.searchParams.get("folderId")==="unfiled"?null:url.searchParams.get("folderId");
        return send(res, 200, store.list(options));
      }
      if (req.method === "POST") {
        const input = await body(req, bookImport ? 256 * 1024 * 1024 : undefined);
        if (!validSfen(input.startSfen)) return send(res, 400, { error: "開始局面のSFENが不正です。" });
        const startPly = Number.isFinite(input.startPly) ? Math.max(0, Math.floor(input.startPly)) : 0;
        const initialBook = bookImport || input.initialBook !== undefined ? validateInitialBook(input.initialBook, input.startSfen, startPly) : undefined;
        const project = store.create({
          name: requiredText(input.name, "研究名"), description: typeof input.description === "string" ? input.description.slice(0, 20_000) : "",
          startSfen: input.startSfen, startPly,
          boardFlipped: typeof input.boardFlipped === "boolean" ? input.boardFlipped : undefined,
          sourceName: typeof input.sourceName === "string" ? input.sourceName.slice(0, 200) : "",
          sourceKifu: Array.isArray(input.sourceKifu) ? input.sourceKifu.slice(0, 1000) : [],
          sourceInfo: input.sourceInfo && typeof input.sourceInfo === "object" ? input.sourceInfo : {}, tags: Array.isArray(input.tags) ? input.tags : [],
          folderId: typeof input.folderId === "string" ? input.folderId : null,
          initialLine: !initialBook && Array.isArray(input.initialLine) ? input.initialLine.slice(0, 1000) : [],
          initialBook,
        });
        return send(res, 201, project);
      }
      return send(res, 405, { error: "Method Not Allowed" });
    }

    if (nodeSegment === "duplicate" && req.method === "POST") {
      const copy = store.duplicate(researchId); return copy ? send(res, 201, copy) : send(res, 404, { error: "研究が見つかりません。" });
    }
    if (nodeSegment === "start-position" && req.method === "POST") {
      const input = await body(req);
      if (!validSfen(input.sfen)) return send(res, 400, { error: "開始局面のSFENが不正です。" });
      const project = store.resetStart(researchId, { sfen: input.sfen, ply: Number.isFinite(input.ply) ? Math.max(0, Math.floor(input.ply)) : Math.max(0, Number(input.sfen.split(" ")[3] || 1) - 1), sourceKifu: Array.isArray(input.sourceKifu) ? input.sourceKifu.slice(0, 1000) : undefined });
      return project ? send(res, 200, project) : send(res, 404, { error: "研究が見つかりません。" });
    }
    if (nodeSegment === "selection" && req.method === "POST") {
      const input = await body(req);
      const project = typeof input.nodeId === "string" ? store.selectNode(researchId, input.nodeId) : null;
      return project ? send(res, 200, project) : send(res, 404, { error: "局面が見つかりません。" });
    }
    if (nodeSegment === "line" && req.method === "POST") {
      const input = await body(req);
      const moves = Array.isArray(input.moves) ? input.moves.slice(0, 200).filter((move) => move && typeof move.moveUsi === "string" && validSfen(move.sfen)).map((move) => ({
        moveUsi: move.moveUsi.slice(0, 20), moveDisplay: typeof move.moveDisplay === "string" ? move.moveDisplay.slice(0, 100) : move.moveUsi.slice(0, 20),
        sfen: move.sfen, ply: Number.isFinite(move.ply) ? Math.max(0, Math.floor(move.ply)) : 0, turn: move.turn === "white" ? "white" : "black",
      })) : [];
      const result = typeof input.parentId === "string" && moves.length ? store.createLine(researchId, input.parentId, moves) : null;
      return result ? send(res, 201, result) : send(res, 400, { error: "読み筋に追加できる合法手がありません。" });
    }

    if (nodeSegment === "nodes") {
      if (!nodeId && req.method === "POST") {
        const input = await body(req);
        if (typeof input.parentId !== "string" || typeof input.moveUsi !== "string" || !validSfen(input.sfen)) return send(res, 400, { error: "分岐ノードの形式が不正です。" });
        const result = store.createNode(researchId, {
          parentId: input.parentId, moveUsi: input.moveUsi.slice(0, 20), moveDisplay: requiredText(input.moveDisplay, "指し手", 100),
          title: typeof input.title === "string" ? input.title.slice(0, 100) : "", sfen: input.sfen,
          ply: Number.isFinite(input.ply) ? Math.max(0, Math.floor(input.ply)) : 0, turn: input.turn === "white" ? "white" : "black",
        });
        return result ? send(res, result.existing ? 200 : 201, result) : send(res, 404, { error: "親局面が見つかりません。" });
      }
      if (!nodeId) return send(res, 405, { error: "Method Not Allowed" });
      if (action === "main-line" && req.method === "POST") {
        const input = await body(req), project = store.setMain(researchId, nodeId, input.enabled !== false);
        return project ? send(res, 200, project) : send(res, 404, { error: "局面が見つかりません。" });
      }
      if (req.method === "PATCH") {
        const input = await body(req);
        const project = store.updateNode(researchId, nodeId, {
          title: typeof input.title === "string" ? input.title.slice(0, 100) : undefined,
          branchName: typeof input.branchName === "string" ? input.branchName.slice(0, 100) : undefined,
          comment: typeof input.comment === "string" ? input.comment.slice(0, 50_000) : undefined,
          tags: Array.isArray(input.tags) ? input.tags : undefined,
          isImportant: typeof input.isImportant === "boolean" ? input.isImportant : undefined,
          analysis: safeAnalysis(input.analysis),
        });
        return project ? send(res, 200, project) : send(res, 404, { error: "局面が見つかりません。" });
      }
      if (req.method === "DELETE") {
        const project = store.deleteNode(researchId, nodeId, url.searchParams.get("mode") !== "node");
        return project ? send(res, 200, project) : send(res, 404, { error: "局面が見つかりません。" });
      }
      return send(res, 405, { error: "Method Not Allowed" });
    }

    if (req.method === "GET") {
      const project = store.get(researchId); return project ? send(res, 200, project) : send(res, 404, { error: "研究が見つかりません。" });
    }
    if (req.method === "PATCH") {
      const input = await body(req), project = store.updateProject(researchId, {
        name: typeof input.name === "string" ? requiredText(input.name, "研究名") : undefined,
        description: typeof input.description === "string" ? input.description.slice(0, 20_000) : undefined,
        boardFlipped: typeof input.boardFlipped === "boolean" ? input.boardFlipped : undefined,
        sourceInfo: input.sourceInfo && typeof input.sourceInfo === "object" ? {
          blackName: typeof input.sourceInfo.blackName === "string" ? input.sourceInfo.blackName.trim().slice(0, 100) : undefined,
          whiteName: typeof input.sourceInfo.whiteName === "string" ? input.sourceInfo.whiteName.trim().slice(0, 100) : undefined,
        } : undefined,
        tags: Array.isArray(input.tags) ? input.tags : undefined,
        folderId: input.folderId === null || typeof input.folderId === "string" ? input.folderId : undefined,
      });
      return project ? send(res, 200, project) : send(res, 404, { error: "研究が見つかりません。" });
    }
    if (req.method === "DELETE") return send(res, store.deleteProject(researchId) ? 200 : 404, { ok: true });
    return send(res, 405, { error: "Method Not Allowed" });
  } catch (error) {
    console.error(`[Research API] ${error.message}`);
    return send(res, error.status || 500, { error: error.status ? error.message : "研究データを処理できませんでした。", ...(error.code?{code:error.code}:{}) });
  }
}
