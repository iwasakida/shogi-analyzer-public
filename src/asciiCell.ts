const DENSITY = "'`.,:co*xO%#@";
/** Small tonal marks preserve the silhouette without spelling out numbers or outlining each cell. */
export function asciiCell(value: number, texture = .5) {
  if (value < .035) return ' ';
  return DENSITY[Math.min(DENSITY.length - 1, Math.floor(Math.max(0, value + (texture-.5)*.08) * DENSITY.length))];
}
