export type GoldfishPoint=[number,number,number,number,number,number];
export type GoldfishData={width:number;height:number;fps:number;frames:GoldfishPoint[][]};
export function createPointPainter():(ctx:CanvasRenderingContext2D,points:GoldfishPoint[],strength?:number)=>void;
export function validateGoldfishPoints(data:unknown):GoldfishData;
export function goldfishScale(width:number,height:number):number;
