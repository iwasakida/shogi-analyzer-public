import {OceanEngine} from './vendor/ascii-sharks/engine';
export function startHomeOcean(canvas:HTMLCanvasElement,variant:"ocean"|"whales"|"pond"|"shallows"|"jellyfish"="ocean") {
  if(!canvas.getContext('2d',{alpha:false}))return null;
  return new OceanEngine(canvas,variant==="jellyfish"?[{kind:"jellyfish",size:1.05},{kind:"jellyfish",size:.76}]:variant==="shallows"?[{kind:"ray",size:1.08},{kind:"ray",size:.8}]:variant==="pond"?[{kind:"turtle",size:.94},{kind:"turtle",size:.74}]:variant==="whales"?[{kind:"whale",size:1.4},{kind:"whale",size:1.05}]:undefined);
}
