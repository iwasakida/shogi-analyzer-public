export function validateHistoryMetadata(value) {
  if (!value || ["blackName", "whiteName"].some(key => typeof value[key] !== "string" || !value[key].trim() || value[key].trim().length > 100 || /[\r\n\uFFFD]/.test(value[key]))) throw new Error("対局者名は1〜100文字で入力してください。");
  const result = { blackName: value.blackName.trim(), whiteName: value.whiteName.trim() };
  for (const key of ["blackTags", "whiteTags"]) {
    if (!Array.isArray(value[key]) || value[key].length > 12 || value[key].some(tag => typeof tag !== "string" || !tag.trim() || tag.trim().length > 30 || /[\r\n\uFFFD]/.test(tag))) throw new Error("タグは各30文字以内、12個までにしてください。");
    result[key] = [...new Set(value[key].map(tag => tag.trim()))];
  }
  return result;
}

export function applyHistoryMetadata(item, metadataOverride) {
  if (!metadataOverride) return item;
  const next = { ...item, metadataOverride, blackName: metadataOverride.blackName, whiteName: metadataOverride.whiteName, blackStrategy: metadataOverride.blackTags.join("・"), whiteStrategy: metadataOverride.whiteTags.join("・") };
  if (item.opening) {
    const sides = { ...item.opening.sides };
    for (const side of ["black", "white"]) {
      const tags = metadataOverride[`${side}Tags`];
      const base = tags.includes("振り飛車") ? "振り飛車" : tags.includes("居飛車") ? "居飛車" : tags.some(tag => /^(中|四間|三間|向かい)飛車$/.test(tag)) ? "振り飛車" : "不明";
      sides[side] = { base, tags, evidence: [] };
    }
    next.opening = { ...item.opening, black: next.blackStrategy, white: next.whiteStrategy, sides };
  }
  return next;
}
