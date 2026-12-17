/** Shared parameters for the goldfish LED background. */
export const fishConfig = {
  pitchDivisor: 240, minPitch: 4, maxPitch: 7,
  speed: .11, waveAmplitude: .025, waveFrequency: .45, turnLimitDegrees: 20,
  glow: .18, cardDimming: .12, particlesPerSecond: 8, bubbleInterval: 4,
  background: '#050505',
  colors: {highCenter:'#fff0c8',highEdge:'#ff9a2e',midCenter:'#ffc15a',midEdge:'#ff8a1a',lowCenter:'#b86a14',lowEdge:'#7a3b0a'},
} as const;
