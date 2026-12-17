// 未操作時の必死作成のテスト用ワーカー: 決まった候補を2回（同じもの）送って終わる
import { parentPort, workerData } from "node:worker_threads";
const candidate = { sfen: workerData.known.length ? "7pk/8n/8+R/6G2/9/9/9/9/9 b r2b3g4s3n4l17p 1" : "x", proof: { status: "accepted", correct: ["3d2c"], answers: {}, threat: [] }, removed: [], castle: "test", target: "t", seed: workerData.seed, mateEngine: false };
parentPort.postMessage({ stats: { times: { target: 5 }, counts: { targets: 1 } } });
parentPort.postMessage({ candidate });
parentPort.postMessage({ candidate });
parentPort.postMessage({ done: true });
