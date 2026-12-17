export const parseSavedKifuTags = (text) => [...new Set(String(text || "").split(/[\s,、・#＃]+/).filter(Boolean))];
export function validateSavedKifuTags(tags) {
  if (!Array.isArray(tags) || tags.length > 12 || tags.some(tag => typeof tag !== "string" || !tag.trim() || tag.trim().length > 30 || /[\r\n\uFFFD]/u.test(tag))) throw new Error("タグは各30文字以内・12個までです。");
  return [...new Set(tags.map(tag => tag.trim()))];
}
export function savedKifuTags(item) {
  if (Array.isArray(item.tags)) return item.tags;
  const parts = String(item.label || "").split(/vs|×|・|\s+/i).filter(Boolean).flatMap(part => {
    const match = part.match(/^(角換わり|雁木|中飛車|四間飛車|三間飛車|向かい飛車)(右玉)$/u);
    return match ? [match[1], match[2]] : [part];
  });
  if (parts.some(tag => /^(中|四間|三間|向かい)飛車$/u.test(tag)) && !parts.includes("振り飛車")) parts.unshift("振り飛車");
  return [...new Set(parts)];
}
export function withSavedKifuTags(item) {
  const {label, ...saved} = item;
  return {...saved, tags:savedKifuTags(item)};
}
