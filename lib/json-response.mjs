import { gzipSync } from "node:zlib";

// 小さい応答は圧縮しない（圧縮の手間の方が大きい）
const MIN_COMPRESS_BYTES = 2048;

// Honor explicit quality values, including q=0, before applying a wildcard.
export function responseEncoding(header = "", supported = []) {
  const weights = new Map();
  for (const entry of header.toLowerCase().split(",")) {
    const [coding, parameter] = entry.trim().split(/\s*;\s*/);
    const quality = parameter === undefined ? 1 : Number(parameter.match(/^q=(0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/)?.[1]);
    if (coding) weights.set(coding, Number.isFinite(quality) ? quality : 0);
  }
  let best = "identity";
  let quality = weights.get("identity") ?? (weights.get("*") === 0 ? 0 : -1);
  for (const coding of supported) {
    const weight = weights.get(coding) ?? weights.get("*") ?? 0;
    if (weight > 0 && weight > quality) { best = coding; quality = weight; }
  }
  return quality === 0 ? null : best;
}

/**
 * JSON応答を返す。クライアントがgzipを受け付け、本文が一定以上ならgzipで送る。
 * 同期圧縮にしているのは、呼び出し側が直後に res.headersSent を見る箇所があるため。
 */
export function sendJsonResponse(res, status, value, headers = {}) {
  const body = Buffer.from(JSON.stringify(value) ?? "null");
  const base = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Vary": "Accept-Encoding", ...headers };
  const accept = String(res.req?.headers?.["accept-encoding"] || "");
  const encoding = responseEncoding(accept, body.length >= MIN_COMPRESS_BYTES ? ["gzip"] : []) ?? responseEncoding(accept, ["gzip"]);
  if (!encoding) { res.writeHead(406, base); res.end(); return; }
  if (encoding === "gzip") {
    const compressed = gzipSync(body, { level: 4 });
    res.writeHead(status, { ...base, "Content-Encoding": "gzip", "Vary": "Accept-Encoding" });
    res.end(compressed);
    return;
  }
  res.writeHead(status, base);
  res.end(body);
}
