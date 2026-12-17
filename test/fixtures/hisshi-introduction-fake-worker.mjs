// 未操作時の3手必至の作成のテスト用ワーカー: 受け取った逆算の元をすべて試したことにして終わる（候補は作らない）
import { parentPort, workerData } from "node:worker_threads";
for (const source of workerData.sources) parentPort.postMessage({ tried: source.id });
parentPort.postMessage({ stats: { times: { verify: 1 }, counts: { candidates: workerData.sources.length } } });
parentPort.postMessage({ done: true });
