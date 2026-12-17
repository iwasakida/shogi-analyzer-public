export type HistoryMetadata = { blackName:string; whiteName:string; blackTags:string[]; whiteTags:string[] };
export function validateHistoryMetadata(value:unknown): HistoryMetadata;
export function applyHistoryMetadata<T>(item:T, metadataOverride?:HistoryMetadata): T;
