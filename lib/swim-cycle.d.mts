export const WHALE_PERIOD:number,GOLDFISH_PERIOD:number;
export function whaleWave(phase:number,s:number):{offset:number;slope:number};
export function goldfishWave(phase:number,s:number):{offset:number;slope:number};
export function whaleStrokeSpeed(phase:number):number;
export function goldfishStrokeSpeed(phase:number):number;
export function whaleStrokeTravel(time:number,id?:number):number;

export function swimClock(time:number,seed?:number):{time:number;rate:number};
