import { createWriteStream, statSync, renameSync } from "node:fs";

// 1行1件のJSONで、各リクエストの処理時間と送信バイト数を記録する（読み込み速度の調査用）
const MAX_BYTES = 20 * 1024 * 1024;

export function createRequestTimingLog(file) {
  try { if (statSync(file).size > MAX_BYTES) renameSync(file, `${file}.1`); } catch { /* 初回は無い */ }
  const stream = createWriteStream(file, { flags: "a" });
  stream.on("error", () => {});
  return function track(req, res) {
    const started = process.hrtime.bigint();
    let firstByteMs = null, bytes = 0;
    const mark = (chunk, encoding) => {
      if (firstByteMs === null) firstByteMs = Number(process.hrtime.bigint() - started) / 1e6;
      if (chunk) bytes += typeof chunk === "string" ? Buffer.byteLength(chunk, typeof encoding === "string" ? encoding : "utf8") : chunk.length || 0;
    };
    const write = res.write, end = res.end;
    res.write = function (chunk, encoding, cb) { mark(chunk, encoding); return write.call(this, chunk, encoding, cb); };
    res.end = function (chunk, encoding, cb) { if (typeof chunk !== "function") mark(chunk, encoding); return end.call(this, chunk, encoding, cb); };
    res.on("close", () => {
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      const path = String(req.url || "/").split("?")[0].slice(0, 200);
      stream.write(`${JSON.stringify({ t: new Date().toISOString(), m: req.method, p: path, s: res.statusCode, ms: Math.round(ms * 10) / 10, ttfb: firstByteMs === null ? null : Math.round(firstByteMs * 10) / 10, bytes, enc: res.getHeader("content-encoding") || null })}\n`);
    });
  };
}
