import { readFile, writeFile, rename, mkdir, readdir } from "node:fs/promises";
import { join, dirname, resolve } from "node:path";
import assert from "node:assert/strict";
import { analyzeKifu } from "../lib/analyze-kifu";
import { classifyOpening, OPENING_RULE_VERSION } from "../lib/classify-opening";
import { sanitizeOpening } from "../lib/opening-metadata.mjs";

async function main() {
const apply = process.argv.includes("--apply");
const proIndex = process.argv.indexOf("--pro");
const proFile = proIndex >= 0 ? resolve(process.argv[proIndex + 1] || ".data/pro-kifu.json") : null;
const root = proFile ? dirname(proFile) : join(process.cwd(), ".data");
const files = [proFile || join(root, "kifu-history-v2.json")];
if (!proFile) for (const entry of await readdir(join(root,"users"), {withFileTypes:true})) if (entry.isDirectory()) files.push(join(root,"users",entry.name,"kifu-history-v2.json"));
const protectedData = (item: Record<string,unknown>) => { const {opening,blackStrategy,whiteStrategy,...rest} = item; return rest; };
const backup = join(root,"migrations",`opening-${new Date().toISOString().replace(/[:.]/g,"-")}`);
let total=0, updated=0, skipped=0;
const errors: Record<string,number> = {};
for (const [i,file] of Array.from(files.entries())) {
 const before = await readFile(file,"utf8").catch(e => { if(e.code === "ENOENT") return null; throw e; });
 if (before === null) continue;
 const rows = JSON.parse(before); assert(Array.isArray(rows));
 const next = rows.map(item => {
  total++;
  if (proFile && item.opening?.version === OPENING_RULE_VERSION && sanitizeOpening(item.opening)) { skipped++; return item; }
  try {
   if (item.text.includes("\uFFFD")) throw new Error("文字コード不正");
   const opening = classifyOpening(analyzeKifu(item.text));
   assert.deepEqual(sanitizeOpening(opening),opening);
   const result={...item,opening,blackStrategy:opening.black,whiteStrategy:opening.white};
   assert.deepEqual(protectedData(result),protectedData(item));
   updated++; return result;
  } catch (error) { const reason = error instanceof Error ? error.message : "不明"; errors[reason]=(errors[reason] || 0)+1; skipped++; return item; }
 });
 assert.equal(next.length,rows.length);
 if(apply && JSON.stringify(next) !== JSON.stringify(rows)) {
  await mkdir(backup,{recursive:true});
  await writeFile(join(backup,`${i}-history.json`),before,{flag:"wx"});
  assert.equal(await readFile(file,"utf8"),before,"履歴が更新されたため中断します");
  const temp=`${file}.opening-${process.pid}`;
  await writeFile(temp,JSON.stringify(next,null,2));
  await rename(temp,file);
  assert.deepEqual(JSON.parse(await readFile(file,"utf8")).map(protectedData),rows.map(protectedData));
 }
}
console.log(JSON.stringify({apply,total,updated,skipped,errors,backup:apply?backup:null}));

}
main().catch(error => { console.error(error); process.exitCode=1; });
