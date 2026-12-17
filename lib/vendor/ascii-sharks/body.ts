import type {SharkKind} from './world';

// Conservative cross-sections, including fin strokes and the travelling body wave.
const PROFILES:Partial<Record<SharkKind,readonly (readonly [number,number])[]>>={
  goldfish:[[0,.04],[.12,.13],[.3,.23],[.5,.28],[.75,.32],[1,.34]],
  jellyfish:[[0,.025],[.025,.12],[.06,.23],[.16,.27],[.32,.29],[.6,.37],[1,.39]],
  ray:[[0,.14],[.08,.16],[.15,.3],[.25,.57],[.4,.57],[.52,.38],[.65,.07],[.75,.035],[1,.025]],
  turtle:[[0,.10],[.13,.12],[.17,.37],[.24,.43],[.52,.43],[.62,.3],[.7,.37],[.92,.37],[.98,.1],[1,.025]],
  whale:[[0,.05],[.07,.14],[.18,.15],[.24,.27],[.515,.32],[.56,.14],[.8,.06],[.88,.25],[.97,.27],[1,.2]],
  classic:[[0,.04],[.13,.13],[.3,.2],[.55,.4],[.6,.13],[.82,.11],[.95,.13],[1,.14]],
  hammerhead:[[0,.18],[.13,.19],[.3,.19],[.5,.34],[.56,.13],[.82,.11],[.95,.15],[1,.16]],
};
export function bodyHalfSpan(kind:SharkKind,s:number) {
  const profile=PROFILES[kind];
  if(!profile)return .4;
  for(let i=1;i<profile.length;i++) {
    const [end,radius]=profile[i],[start,previous]=profile[i-1];
    if(s<=end)return previous+(radius-previous)*Math.max(0,(s-start)/(end-start));
  }
  return profile[profile.length-1][1];
}
export function bodyReach(kind:SharkKind) {
  return Math.max(...(PROFILES[kind]?.map(point=>point[1])??[.4]));
}
