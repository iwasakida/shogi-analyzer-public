export type TsumeTagGroup = { id: string; label: string; tags: string[] };
export const TSUME_TAG_GROUPS: TsumeTagGroup[];
export function tsumeTagGroup(tag: string): string;
export function groupTsumeTags(counts: Record<string, number>): Array<{ id: string; label: string; tags: Array<{ tag: string; count: number }> }>;
