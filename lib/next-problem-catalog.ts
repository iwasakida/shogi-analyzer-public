import { accountFetch } from "./browser-account.mjs";

type Evaluated = { score: number; pv: string[]; role: string };
export type KoushuProblem = {
  id: string; sfen: string; side: "black" | "white"; ply: number; previousMove: string;
  bestMove: string; bestScore: number; secondScore: number; gap: number; pv: string[];
  difficulty: "easy" | "normal" | "hard"; phase: "middlegame" | "endgame"; tags: string[];
  explanation?: string[]; explanationAlternative?: string;
  choices: string[]; evaluated: Record<string, Evaluated>; lesson?: { alternative: string };
  firstImpression?: { natural: string[]; counter: string[] };
  themes?: string[];
  source: { type: string; id: string; blackName: string; whiteName: string; blackRank?: string; whiteRank?: string; event?: string; date?: string; playedMove?: string; playedBest?: boolean };
};

export type HisshiProof = {correct:string[];answers:Record<string,Answer|undefined>};
type Answer = {status:string;reason?:string;threat?:string[];branches?:{move:string;pv:string[];hisshi?:HisshiProof}[];refutation?:string};
export type HisshiProblem = {id:string;sfen:string;kind?:string;hisshiPly?:number;line?:string[];proof:HisshiProof;score?:{score:number;tags:string[]}};

function problemCatalog<T>(url: string) {
  let cached: T[] | null = null;
  let pending: Promise<T[]> | null = null;
  return {
    cached: () => cached,
    load() {
      return pending ??= accountFetch(url, { cache: "no-store" })
        .then(async response => {
          if (!response.ok) throw new Error(String(response.status));
          const data = await response.json();
          if (!Array.isArray(data?.problems)) throw new Error("Invalid problem list");
          cached = data.problems as T[];
          return cached;
        }).finally(() => { pending = null; });
    },
  };
}

export const koushuCatalog = problemCatalog<KoushuProblem>("/api/koushu/problems");
export const hisshiCatalog = problemCatalog<HisshiProblem>("/api/hisshi/problems");
