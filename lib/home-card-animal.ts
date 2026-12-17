import {WHALE_PERIOD,whaleStrokeSpeed,goldfishStrokeSpeed} from './swim-cycle.mjs';
// goldfish-scene.mjs carries ~860KB of reference data; take the loop length straight from swim-cycle.
import {GOLDFISH_PERIOD as GOLDFISH_LOOP_SECONDS} from './swim-cycle.mjs';
import {goldfishPart} from './vendor/ascii-sharks/goldfish';
import {cardJellyFrame} from './home-card-jellyfish';
import {whalePart} from './vendor/ascii-sharks/whale';
import {rayPart,mantaStroke} from './vendor/ascii-sharks/ray';
import {turtlePart,turtleSeam} from './vendor/ascii-sharks/turtle';
import {classicHalfWidth} from './vendor/ascii-sharks/renderer';

const themes=['ocean','whales','pond','shallows','jellyfish','goldfish'] as const;
export type CardAnimalTheme=typeof themes[number];

export const cardAnimalMotion={
  ocean:{stroke:4.8,beats:5,frames:16},
  goldfish:{stroke:GOLDFISH_LOOP_SECONDS,beats:7,frames:32},
  whales:{stroke:WHALE_PERIOD,beats:8,frames:32},
  shallows:{stroke:4.8,beats:7,frames:32},
  pond:{stroke:5.2,beats:7,frames:32},
  jellyfish:{stroke:5.6,beats:8,frames:32},
} satisfies Record<CardAnimalTheme,{stroke:number;beats:number;frames:number}>;

/** Integrate fin effort over complete strokes so translation and poses share one clock. */
export function cardSwimProgress(theme:CardAnimalTheme) {
  if(theme==='ocean'||theme==='jellyfish')return [0,1];
  const steps=cardAnimalMotion[theme].beats*16,distances=[0];
  for(let i=0;i<steps;i++) {
    const phase=(i+.5)/16*Math.PI*2;
    const speed=theme==='goldfish'?goldfishStrokeSpeed(phase*2)
      :theme==='whales'?whaleStrokeSpeed(phase)
      :theme==='pond'?.84+.26*Math.abs(Math.cos(phase))
      :.9+.2*Math.sin(mantaStroke(phase))**2;
    distances.push(distances[i]+speed);
  }
  return distances.map(distance=>distance/distances[steps]);
}

export const cardSwimEasing=Object.fromEntries(themes.map(theme=>[
  theme,`linear(${cardSwimProgress(theme).map(value=>Number(value.toFixed(6))).join(',')})`,
])) as Record<CardAnimalTheme,string>;

export function cardAnimalFrame(theme:CardAnimalTheme,phase:number) {
  phase=((phase%(Math.PI*2))+Math.PI*2)%(Math.PI*2);
  if(theme==='jellyfish')return cardJellyFrame(phase);
  const horizontal=theme==='ocean'||theme==='whales'||theme==='goldfish';
  const cols=horizontal?27:theme==='shallows'?29:23,rows=theme==='goldfish'?21:horizontal?17:27;
  const blocks:string[]=[],glyphs:string[]=[];
  for(let row=0;row<rows;row++) {
    const block:string[]=[],glyph:string[]=[];
    for(let col=0;col<cols;col++) {
      const s=horizontal?(col-1)/(cols-3):(row-1)/(rows-3);
      const v=horizontal?(row-(rows-1)/2)*.04:(col-(cols-1)/2)*(theme==='shallows'?.045:.04);
      if(s<0||s>1){block.push(' ');glyph.push(' ');continue;}
      let part:string|null=null,mark=':';
      if(theme==='goldfish'){part=goldfishPart(s,v,phase);mark='·';}
      else if(theme==='whales')part=whalePart(s,v,Math.sin(phase));
      else if(theme==='shallows')part=rayPart(s,v,phase);
      else if(theme==='pond') {
        part=turtlePart(s,v,phase);
        if(part==='shell')mark=turtleSeam(s,v,.035)?'·':'%';
      }else {
        const tailV=v-.05*Math.sin(phase)*Math.max(0,(s-.5)/.5)**1.5;
        if(s>0&&s<1&&Math.abs(tailV)<=Math.max(.021,classicHalfWidth(s)))part='body';
        const r=Math.abs(v)/.26;
        if(r<=1&&s>=.17+.33*r&&s<=.45+.05*r-.012*Math.sin(Math.PI*r))part='fin';
        if(s>=.86&&Math.abs(tailV)<=.1*(s-.86)/.14&&Math.abs(tailV)>=.06*(1-s)/.14)part='fin';
      }
      if(part==='limb'||part==='wing'||part==='flipper'||part==='fluke'||part==='fin')mark=';';
      const eyeS=theme==='pond'?.075:theme==='shallows'?.12:.115;
      const eyeV=theme==='pond'?.04:theme==='shallows'?.09:.075;
      if(part&&Math.abs(s-eyeS)<.022&&Math.abs(Math.abs(v)-eyeV)<.021)mark='o';
      block.push(part?'█':' ');glyph.push(part?mark:' ');
    }
    blocks.push(block.join(''));glyphs.push(glyph.join(''));
  }
  return {blocks,glyphs};
}

export const cardAnimalFrames=Object.fromEntries(themes.map(theme=>[theme,Array.from({length:cardAnimalMotion[theme].frames},(_,i)=>cardAnimalFrame(theme,i*Math.PI*2/cardAnimalMotion[theme].frames))])) as Record<CardAnimalTheme,ReturnType<typeof cardAnimalFrame>[]>;
