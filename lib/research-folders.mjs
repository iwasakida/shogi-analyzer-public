export function researchFolderPath(folders, folderId) {
  const folderById = new Map(folders.map((folder) => [folder.id, folder]));
  const path = [];
  const seen = new Set();
  let cursor = folderId;
  while (cursor && folderById.has(cursor) && !seen.has(cursor)) {
    seen.add(cursor);
    const folder = folderById.get(cursor);
    path.unshift(folder);
    cursor = folder.parentId;
  }
  return path;
}

export function researchFolderDescendantIds(folders, folderId) {
  const result = new Set();
  const stack = [folderId];
  while (stack.length) {
    const parentId = stack.pop();
    for (const folder of folders) {
      if (folder.parentId === parentId && !result.has(folder.id)) {
        result.add(folder.id);
        stack.push(folder.id);
      }
    }
  }
  return result;
}

export function researchFolderLabel(folders, folderId) {
  return researchFolderPath(folders, folderId).map((folder) => folder.name).join(" ＞ ");
}
