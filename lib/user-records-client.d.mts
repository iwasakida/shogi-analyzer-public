export type UserRecordKind = "hisshi-history" | "koushu-history" | "pc-match-history" | "dojo-match-history";
export function syncUserRecord<T = unknown>(kind: UserRecordKind, value?: T): Promise<{ value: T; synced: boolean }>;
