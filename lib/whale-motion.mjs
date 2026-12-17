import {WHALE_PERIOD,whaleStrokeSpeed,whaleStrokeTravel,swimClock} from './swim-cycle.mjs';
const TAU=Math.PI*2;
// cos^8(t/2): a smooth activity envelope with an exact travel integral.
function swell(time,period,offset){
 const omega=TAU/period,angle=time*omega+offset;
 const weights=[35/128,56/128,28/128,8/128,1/128];
 let value=weights[0],integral=weights[0]*time;
 for(let k=1;k<weights.length;k++){
  value+=weights[k]*Math.cos(k*angle);
  integral+=weights[k]*(Math.sin(k*angle)-Math.sin(k*offset))/(k*omega);
 }
 return {value,integral};
}
export function whaleMotion(time,id=0){
 const clock=swimClock(time,id*2.3);
 const own=time+(clock.time-time)*.6,rate=1+(clock.rate-1)*.6;
 const phase=own*TAU/WHALE_PERIOD+id*.8;
 const glide=swell(own,57,2+id*.4),curiosity=swell(own,91,-.8+id*.65);
 return {phase,glide:glide.value,curiosity:curiosity.value,
  effort:.9-.62*glide.value+.25*curiosity.value,
  speed:(whaleStrokeSpeed(phase)-.28*glide.value+.12*curiosity.value)*rate,
  travel:whaleStrokeTravel(own,id)-.28*glide.integral+.12*curiosity.integral};
}
