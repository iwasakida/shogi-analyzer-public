import { join } from "node:path";
import { createResearchStore } from "../lib/research-store.mjs";

const filename = process.env.RESEARCH_DB_FILE || join(process.cwd(), ".data", "research.sqlite");
const store = createResearchStore(filename);
store.close();
console.log(`Research database is ready: ${filename}`);
