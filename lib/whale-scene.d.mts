export function createWhalePainter():(ctx:CanvasRenderingContext2D,width:number,height:number,time:number,options?:{card?:boolean;study?:boolean;heading?:number})=>{cells:number;bellyCells:number;roll:number};
export interface WhaleRaster{cell:number;cols:number;rows:number;depth:Float32Array;rgb:Uint8Array;part:Uint8Array;owner:Uint8Array;key:Uint32Array;rim:Float32Array;lit:Float32Array;eye:Uint8Array}
export interface WhaleSwimPose{x:number;y:number;length:number;heading:number;id:number;turn:number;bank:number;phase:number;glide:number;curiosity:number;effort:number;speed:number;travel:number;lap:number}
export function makeWhaleRaster(width:number,height:number,cell?:number):WhaleRaster;
export function rasterWhale(model:Float32Array,pose:WhaleSwimPose,time:number,raster:WhaleRaster):void;
export function whaleSwimPose(time:number,id:number,width:number,height:number,shift?:number):WhaleSwimPose;
