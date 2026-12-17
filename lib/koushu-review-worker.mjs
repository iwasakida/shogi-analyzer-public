import { parentPort, workerData } from "node:worker_threads";
import { Position } from "tsshogi";
import { solveTsumeIterative } from "./tsume-solver.mjs";
const pos = Position.newBySFEN(workerData);
const {status,pv} = solveTsumeIterative(pos, {attacker:pos.color,maxPly:13,timeoutMs:5000,nodeLimit:900000,proofOnly:true});
parentPort.postMessage({status,pv});
