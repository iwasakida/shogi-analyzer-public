/**
 * Animation time to add for a frame that took `dt` seconds. Slow frames (down to 4 fps) keep real time, so a heavily
 * loaded device does not make the animals swim in slow motion; a longer stop (a stalled tab, a paused debugger) counts
 * as one ordinary frame, so nothing jumps when the page wakes up.
 */
export function frameStep(dt: number) { return dt <= 0 ? 0 : dt <= .25 ? dt : 1 / 30; }
