import type {GoldfishPoint} from './goldfish-points.mjs';
export interface Goldfish3DModel {id:number;length:number;vertices:Float32Array;}
export interface Goldfish3DSwimmer {id:number;length:number;phase:number;heading:number;turn:number;nodes:Float32Array;}
export const GOLDFISH_STRIDE:number;
export function createGoldfish3D(id?:number):Goldfish3DModel;
export function deformGoldfish3D(model:Goldfish3DModel,phase:number,out?:Float32Array):Float32Array;
export function goldfishCamera(heading:number,turn?:number):{f:number[];r:number[];u:number[]};
export function goldfish3DEnvelope(model:Goldfish3DModel,count:number):Float32Array;
export function createGoldfish3DPainter(paint:(ctx:CanvasRenderingContext2D,points:GoldfishPoint[])=>void):{models:Goldfish3DModel[];paint(ctx:CanvasRenderingContext2D,width:number,height:number,fish:Goldfish3DSwimmer[]):{points:number;eyeCells:number;};};
