export class TsumeRequestError extends Error {
  constructor(message:string,detail?:{code?:string;retryable?:boolean;phase?:string;problemId?:string|null;requestId?:string|null;status?:number});
  code: string;
  retryable: boolean;
  phase: string;
  problemId: string | null;
  requestId: string | null;
  status?: number;
}
export function parseTsumeResponse(response: Response): Promise<unknown>;
export function validateTsumeSolveResponse(value: unknown, expected?: { generation?:string; requestId?:string; problemId?:string; sfen?:string }): unknown;
export function requestTsume(input: RequestInfo | URL, init?: RequestInit): Promise<unknown>;
export function requestTsumeStream(input: RequestInfo | URL, init: RequestInit, expected: Record<string, unknown>, onUpdate: (value: import("./tsume-types").TsumeResult) => void): Promise<import("./tsume-types").TsumeResult>;
