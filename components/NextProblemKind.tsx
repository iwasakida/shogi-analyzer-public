"use client";
import { ChoiceCard } from './ChoiceCard';
import { ProblemSetupStep } from './ProblemSetupWizard';
export type NextProblemKindValue = 'normal'|'koushu'|'hisshi';
export function NextProblemKind({value,onChange}:{value:NextProblemKindValue;onChange:(value:NextProblemKindValue)=>void}) {
  return <ProblemSetupStep step={1} title="問題形式" headingId="next-kind-heading">
    <div className="next-kind-choices" role="radiogroup" aria-label="次の一手の問題形式">
      <ChoiceCard selected={value==='normal'} radio className="tsume-status-choice next-kind-choice" label="棋譜からの問題" onClick={()=>onChange('normal')}><span>棋譜からの問題</span><small>自分の対局で指した悪手を反省する</small></ChoiceCard>
      <ChoiceCard selected={value==='koushu'} radio className="tsume-status-choice next-kind-choice" label="好手問題" onClick={()=>onChange('koushu')}><span>好手問題</span><small>プロの対局から、見えにくい好手を探す</small></ChoiceCard>
      <ChoiceCard selected={value==='hisshi'} radio className="tsume-status-choice next-kind-choice" label="必死問題" onClick={()=>onChange('hisshi')}><span>必死問題</span><small>相手がどう受けても詰む形を作る</small></ChoiceCard>
    </div>
  </ProblemSetupStep>;
}
