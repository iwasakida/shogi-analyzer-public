/**
 * Bubbles kept as points in continuous screen coordinates (x, y in px, a size and an opacity), not as marks in the cells
 * of the glyph grid: a bubble rises, drifts, shrinks and fades smoothly instead of hopping from cell to cell. The
 * animals stay on the glyph grid.
 */
export const MAX_BUBBLES = 512;
/** Kinds of point: a bubble rising in the water (a ring), or the fine spray of a whale's blow (specks, no ring). */
export const BUBBLE = 0, SPRAY = 1;
export interface BubbleList { data: Float32Array; kind: Uint8Array; count: number }
export const createBubbles = (): BubbleList => ({ data: new Float32Array(MAX_BUBBLES * 4), kind: new Uint8Array(MAX_BUBBLES), count: 0 });
export function addBubble(list: BubbleList, x: number, y: number, size: number, alpha: number, kind = BUBBLE) {
  if (list.count >= MAX_BUBBLES || alpha <= .01 || size <= .15) return;
  const o = list.count * 4; list.data[o] = x; list.data[o + 1] = y; list.data[o + 2] = size; list.data[o + 3] = alpha; list.kind[list.count] = kind; list.count++;
}
const smooth = (x: number) => { const c = Math.max(0, Math.min(1, x)); return c * c * (3 - 2 * c); };
/** How a bubble that has `left` (0 at the moment it bursts, 1 and more well before) of its last stretch left looks: its size factor and opacity. */
export function burstLook(left: number) { return { scale: .35 + .65 * smooth(left), alpha: smooth(left * 1.6) }; }
/** Opacity of a bubble over a glyph cell of brightness `light` (0..15): it dims smoothly behind a bright animal instead of vanishing at a threshold. */
export const behindAnimal = (light: number) => 1 - .85 * smooth((light - .5) / 6);
export const bubbleRadius = (P: number, size: number) => P * (.5 + .7 * size);
const font = (px: number) => `400 ${Math.max(4, Math.round(px))}px ui-monospace,"SFMono-Regular",Menlo,monospace`;
/** Draws the bubbles: a faint glow disc and a ring glyph (small `o`, large `O`) at their exact positions. */
export function drawBubbles(ctx: CanvasRenderingContext2D, list: BubbleList, P: number, light: Float32Array, cols: number, rows: number, glow: [number, number, number], ink: [number, number, number]) {
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (let b = 0; b < list.count; b++) {
    const x = list.data[b * 4], y = list.data[b * 4 + 1], size = list.data[b * 4 + 2];
    const c = Math.floor(x / P), r = Math.floor(y / P);
    const hidden = c >= 0 && r >= 0 && c < cols && r < rows ? behindAnimal(light[r * cols + c]) : 1;
    const alpha = list.data[b * 4 + 3] * hidden; if (alpha <= .01) continue;
    const rad = bubbleRadius(P, size);
    if (list.kind[b] === SPRAY) {
      // spray: a soft speck and a fine glyph, paler and smaller than a bubble, without the bubble's ring
      ctx.fillStyle = `rgba(${ink[0]},${ink[1]},${ink[2]},${(.22 * alpha).toFixed(3)})`;
      ctx.beginPath(); ctx.arc(x, y, rad * .3, 0, Math.PI * 2); ctx.fill();
      ctx.font = font(rad * .8);
      ctx.fillStyle = `rgba(${ink[0]},${ink[1]},${ink[2]},${(.8 * alpha).toFixed(3)})`;
      ctx.fillText(size > 2.4 ? '*' : size > 1.5 ? ':' : "'", x, y + .5);
      continue;
    }
    ctx.fillStyle = `rgba(${glow[0]},${glow[1]},${glow[2]},${(.05 * alpha).toFixed(3)})`;
    ctx.beginPath(); ctx.arc(x, y, rad * .48, 0, Math.PI * 2); ctx.fill();
    ctx.font = font(rad * .9);
    ctx.fillStyle = `rgba(${ink[0]},${ink[1]},${ink[2]},${((size > 2.4 ? .95 : size > 1.5 ? .9 : .85) * alpha).toFixed(3)})`;
    ctx.fillText(size > 2.4 ? 'O' : 'o', x, y + .5);
  }
}
