import {HomeCardVisitor} from './HomeCardVisitor';
import {GoldfishPoints} from './GoldfishPoints';
import {WhaleScene} from './WhaleScene';
import type {CSSProperties} from 'react';
import {cardAnimalFrames,cardAnimalMotion,cardSwimEasing,type CardAnimalTheme} from '../lib/home-card-animal';

export function HomeCardAnimal({theme:design}:{theme:CardAnimalTheme|'goldfish-ascii'|'whale-ascii'|'turtle-ascii'|'manta-ascii'|'jellyfish-ascii'}) {
  if(design==='goldfish-ascii'||design==='whale-ascii'||design==='turtle-ascii'||design==='manta-ascii'||design==='jellyfish-ascii') {
    const kind=design==='goldfish-ascii'?'goldfish':design==='whale-ascii'?'whale':design==='turtle-ascii'?'turtle':design==='manta-ascii'?'manta':'jelly';
    return <HomeCardVisitor kind={kind}/>;
  }
  // Older saved themes keep their existing visitors.
  const theme:CardAnimalTheme=design;
  const frames=cardAnimalFrames[theme],width=frames[0].blocks[0].length*3,height=frames[0].blocks.length*4;
  const {stroke,beats}=cardAnimalMotion[theme];
  const style={'--visitor-stroke':`${stroke}s`,'--visitor-duration':`${stroke*beats}s`,'--visitor-easing':cardSwimEasing[theme],'--visitor-frame-animation':theme==='ocean'?'home-animal-frame':'home-animal-smooth-frame'} as CSSProperties;
  return <span className="home-card-animal" style={style} data-animal={design} aria-hidden="true"><span className="home-card-animal-entry"><span className="home-card-animal-route"><span className="home-card-animal-heading">{theme==='goldfish'?<GoldfishPoints card/>:theme==='whales'?<WhaleScene card/>:<svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" focusable="false">{frames.map((frame,index)=><g key={index} className="home-card-animal-frame" style={{animationDelay:`${(index/frames.length-1)*stroke}s`}}>{frame.blocks.map((row,y)=><text key={y} x="0" y={5+y*4} xmlSpace="preserve" className="home-card-animal-block">{row}</text>)}{frame.glyphs.map((row,y)=><text key={y} x="0" y={5+y*4} xmlSpace="preserve" className="home-card-animal-glyph">{row}</text>)}</g>)}</svg>}</span></span></span></span>;
}
