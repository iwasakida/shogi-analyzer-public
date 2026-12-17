import type { ResearchFolder } from "./research-types";

export function researchFolderPath(folders: ResearchFolder[], folderId: string | null): ResearchFolder[];
export function researchFolderDescendantIds(folders: ResearchFolder[], folderId: string): Set<string>;
export function researchFolderLabel(folders: ResearchFolder[], folderId: string): string;
