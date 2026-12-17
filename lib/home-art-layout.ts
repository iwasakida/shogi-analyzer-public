export type HomeArtwork = {
  id?:string;
  src:string;
  frames?:string[];
  alt:string;
  piece:string;
  layout:{size:number[];bounds:number[];gap?:number;lift?:number;area?:number};
};

export const HOME_PIECE_SIZE={width:66,height:76};

export function resolveHomeAnimalId(artwork:HomeArtwork):string {
  if(artwork.id)return artwork.id;
  const match=artwork.src.match(/\/([^/.]+?)(?:-[123])?\.[a-z0-9]+$/i);
  return match?match[1]:'';
}

export function homeArtLayout({layout}:HomeArtwork) {
  const [left,top,right,bottom]=layout.bounds;
  const width=right-left,height=bottom-top,lift=layout.lift??0,gap=layout.gap??12,area=layout.area??22000;
  const scale=Math.min(200/width,(170-lift)/height,Math.sqrt(area/(width*height)));
  const start=(300-width*scale-gap-HOME_PIECE_SIZE.width)/2;
  return {
    x:start-left*scale,
    y:208-lift-bottom*scale,
    width:layout.size[0]*scale,
    height:layout.size[1]*scale,
    sx:scale,
    sy:scale,
    anchorX:start+(width*scale)/2,
    anchorY:208-lift,
    pieceX:start+width*scale+gap,
    pieceY:136,
  };
}
