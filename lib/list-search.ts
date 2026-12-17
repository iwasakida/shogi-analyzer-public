export function searchTerms(query: string) {
  return query.normalize("NFKC").toLowerCase().split(/\s+/).filter(Boolean);
}

export function matchesSearchTerm(term: string, text: string, tags: string[] = []) {
  const normalize = (value: string) => value.normalize("NFKC").toLowerCase();
  if (term.startsWith("#")) return term.length > 1 && tags.some(tag => normalize(tag).includes(term.slice(1)));
  return normalize(text).includes(term) || tags.some(tag => normalize(tag).includes(term));
}
