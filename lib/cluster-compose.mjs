// 複数のMacで詰将棋の作成を分担する仕組み（本体側）。docs/cluster.md を参照。
// 本体（常時稼働のMac）が作品の保存・解析ソフトでの検証を受け持ち、作成ヘルパー（別のMac）は
// 操作されていない間だけ候補づくり（CPUだけを使う逆算・独立検証）を受け持つ。
// ヘルパーが実行するコードは本体から配る（バンドル）。両方のMacで別々に更新しなくても、作成方式が必ず一致する。
import { createHash, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join, normalize, relative } from "node:path";
import { hostname } from "node:os";

const BUNDLE_ENTRY = "lib/tsume-compose-idle.mjs";
const MAX_BODY_BYTES = 64 * 1024 * 1024;
export const MIN_TOKEN_LENGTH = 32;

/** 入口のファイルから相対importをたどり、ヘルパーが実行するファイル一式とその版（ハッシュ）を返す */
export function collectComposeBundle(root, entry = BUNDLE_ENTRY) {
  const seen = new Map(), queue = [normalize(entry)];
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file) || !/\.(?:mjs|js)$/.test(file)) continue;
    if (file.startsWith("..")) throw new Error(`プロジェクト外のファイルは配れません: ${file}`);
    const content = readFileSync(join(root, file), "utf8");
    seen.set(file, content);
    const add = (specifier) => { if (specifier.startsWith(".")) queue.push(normalize(join(dirname(file), specifier))); };
    for (const match of content.matchAll(/(?:\bfrom|\bimport)\s*\(?\s*["']([^"']+)["']/g)) add(match[1]);
    for (const match of content.matchAll(/new URL\(\s*["'](\.[^"']+)["']\s*,\s*import\.meta\.url/g)) add(match[1]);
  }
  const files = [...seen].sort(([a], [b]) => a.localeCompare(b)).map(([path, content]) => ({ path, content }));
  const hash = createHash("sha256");
  for (const { path, content } of files) hash.update(`${path}\0${content}\0`);
  return { hash: hash.digest("hex").slice(0, 16), entry: normalize(entry), files };
}

/** バンドルのファイルパスが安全か（ヘルパー側で書き出す前に確認する） */
export function safeBundlePath(path) {
  const clean = normalize(String(path || ""));
  return Boolean(clean) && !clean.startsWith("..") && !clean.startsWith("/") && /^(?:lib|workers)\/[A-Za-z0-9._/-]+\.(?:mjs|js)$/.test(clean) && relative("x", join("x", clean)) === clean;
}

export function clusterTokenMatches(header, token) {
  if (!token || token.length < MIN_TOKEN_LENGTH) return false;
  const given = String(header || "").match(/^Bearer\s+(.+)$/i)?.[1] || "";
  const digest = (value) => createHash("sha256").update(value).digest();
  return Boolean(given) && timingSafeEqual(digest(given), digest(token));
}

// Tailscale Funnel（インターネット公開）経由の要求には応じない。ヘルパーはtailnet内のアドレスへ直接つなぐ。
export function viaPublicProxy(req) {
  return ["tailscale-funnel-request", "x-forwarded-for", "forwarded", "x-forwarded-host"].some((name) => req.headers[name] !== undefined);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0, text = "";
    req.on("data", (chunk) => {
      size += Buffer.byteLength(chunk);
      if (size > MAX_BODY_BYTES) { reject(Object.assign(new Error("要求が大きすぎます"), { status: 413 })); req.destroy(); return; }
      text += chunk;
    });
    req.on("end", () => { try { resolve(text ? JSON.parse(text) : {}); } catch { reject(Object.assign(new Error("JSONが不正です"), { status: 400 })); } });
    req.on("error", reject);
  });
}

/**
 * /api/cluster/* を処理する。合言葉（CLUSTER_TOKEN）が未設定なら存在しないものとして404を返す。
 * context: { token, composeIdle() → TsumeComposeIdle|null, busy() → 本体の利用者が解析中か, bundle, role, send(res,status,body) }
 */
export async function handleClusterRequest(req, res, url, context) {
  const { token, send } = context;
  if (!token || token.length < MIN_TOKEN_LENGTH || viaPublicProxy(req)) { send(res, 404, { error: "Not found" }); return; }
  if (!clusterTokenMatches(req.headers.authorization, token)) { send(res, 401, { error: "認証できません" }); return; }
  const compose = context.composeIdle();
  try {
    if (url.pathname === "/api/cluster/status" && req.method === "GET") {
      send(res, 200, { role: context.role, node: hostname(), pid: process.pid, uptimeSec: Math.round(process.uptime()), busy: context.busy(), codeHash: context.bundle.hash, engines: context.engines?.() ?? null,
        compose: compose ? { enabled: compose.state.enabled, running: Boolean(compose.current), current: compose.current || "", currentPly: compose.currentPly ?? null, remoteRounds: compose.state.remoteRounds || 0, leases: compose.remoteStatus(),
          pending: Object.fromEntries(Object.keys(compose.state.pendingCandidates || {}).map((ply) => [ply, compose.freshPending(Number(ply))])) } : null });
      return;
    }
    if (url.pathname === "/api/cluster/compose/bundle" && req.method === "GET") { send(res, 200, context.bundle); return; }
    if (req.method !== "POST" || !url.pathname.startsWith("/api/cluster/compose/")) { send(res, 404, { error: "Not found" }); return; }
    if (!compose) { send(res, 503, { status: "unavailable" }); return; }
    const body = await readJsonBody(req);
    const action = url.pathname.slice("/api/cluster/compose/".length);
    if (action === "lease") {
      if (body.codeHash !== context.bundle.hash) { send(res, 200, { status: "code-mismatch", codeHash: context.bundle.hash }); return; }
      // 本体と同じMacで動くヘルパーは、本体の利用者が解析している間は止める（CPUを取り合わない）
      if (body.respectBusy && context.busy()) { send(res, 200, { status: "busy" }); return; }
      const lease = await compose.leaseRemote({ node: body.node, versions: body.versions });
      if (lease.status === "ok") console.log(`[Cluster] ${body.node} へ${lease.ply}手詰${lease.seed ? "の素材" : ""}の作成を貸し出し`);
      send(res, 200, lease);
      return;
    }
    const lease = String(body.lease || "");
    if (action === "checkpoint") {
      const result = await compose.remoteCheckpoint(lease, body.node, body.part || {});
      if (!result) { send(res, 410, { status: "gone" }); return; }
      send(res, 200, { ...result, stop: result.stop || Boolean(body.respectBusy && context.busy()) });
      return;
    }
    if (action === "complete") {
      const result = await compose.completeRemote(lease, body.node, body.result || {});
      if (!result) { send(res, 410, { status: "gone" }); return; }
      console.log(`[Cluster] ${body.node} から${result.ply}手詰の候補${result.accepted}件を受け取り`);
      send(res, 200, { status: "ok", ...result });
      return;
    }
    if (action === "release") { send(res, 200, { released: compose.releaseRemote(lease, body.node) }); return; }
    send(res, 404, { error: "Not found" });
  } catch (error) {
    console.warn(`[Cluster] ${url.pathname}: ${error.message}`);
    send(res, error.status || 500, { error: error.message });
  }
}
