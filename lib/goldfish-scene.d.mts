export const GOLDFISH_LOOP_SECONDS:number;
export function goldfishSurfaceEnvelope(count:number,variant?:'upper'|'lower'|'both'):Float32Array;
export interface GoldfishSurfaceSwimmer {id?:number;variant?:'upper'|'lower';length:number;phase:number;heading:number;turn?:number;stabilize?:boolean;referenceSide?:number;referenceFrame?:number;nodes:Float32Array;}
export function createGoldfishSurfacePainter():{
 models:{length:number}[];
 paint(ctx:CanvasRenderingContext2D,width:number,height:number,fish:GoldfishSurfaceSwimmer[]):{points:number;finPoints:number};
};
