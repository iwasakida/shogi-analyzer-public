export function sanitizeOpening(value) {
  if (!value || typeof value.version !== "string" || value.version.length > 40) return undefined;
  const sides = {};
  for (const side of ["black", "white"]) {
    const v = value.sides?.[side];
    if (!v || !["居飛車", "振り飛車", "不明"].includes(v.base) || !Array.isArray(v.tags) || !v.tags.length || v.tags.length > 12 || v.tags[0] !== v.base || v.tags.some(t => typeof t !== "string" || !t || t.length > 30)) return undefined;
    if (!Array.isArray(v.evidence) || v.evidence.length > 200 || v.evidence.some(e => !e || !/^[BOACK]\d{2}$/.test(e.rule) || typeof e.tag !== "string" || e.tag.length > 30 || !Number.isInteger(e.ply) || e.ply < 1 || e.ply > 60)) return undefined;
    sides[side] = { base:v.base, tags:Array.from(new Set(v.tags)), evidence:v.evidence.map(({rule,tag,ply}) => ({rule,tag,ply})) };
  }
  return { version:value.version, black:sides.black.tags.join("・"), white:sides.white.tags.join("・"), sides };
}
