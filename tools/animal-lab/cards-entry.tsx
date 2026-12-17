import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {HomeCardAnimal} from '../../components/HomeCardAnimal';
import {HomeModeIcon} from '../../components/HomeModeIcon';
import {HomeOcean} from '../../components/HomeOcean';
const themes = [['goldfish-ascii','金魚'],['whale-ascii','鯨'],['manta-ascii','マンタ'],['turtle-ascii','亀'],['jellyfish-ascii','クラゲ']] as const;
function Cards() {
  const [theme,setTheme] = useState<typeof themes[number][0]>('goldfish-ascii');
  const [selected,setSelected] = useState('未選択');
  const [background,setBackground] = useState(true);
  async function recordVisitor(ocean=false) {
    const source=document.querySelector<HTMLCanvasElement>(ocean?'.home-ocean-canvas':'.home-card-visitor canvas');if(!source)return;
    const c=document.createElement('canvas');c.width=960;c.height=ocean?Math.round(960*source.clientHeight/source.clientWidth):300;
    const ctx=c.getContext('2d')!,stream=c.captureStream(30);
    const mime=['video/webm;codecs=vp8','video/mp4'].find(v=>MediaRecorder.isTypeSupported(v));
    if(!mime){setSelected('このブラウザでは録画非対応');return;}
    const recorder=new MediaRecorder(stream,{mimeType:mime}),chunks:BlobPart[]=[];
    let drawing=true;
    const frame=()=>{ctx.fillStyle='#101010';ctx.fillRect(0,0,c.width,c.height);if(source.width&&source.height)ctx.drawImage(source,0,0,c.width,c.height);if(drawing)requestAnimationFrame(frame);};frame();
    recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
    recorder.onstop=async()=>{drawing=false;stream.getTracks().forEach(t=>t.stop());const extension=mime.includes('mp4')?'mp4':'webm';
      const response=await fetch('/api/save-video?name=ascii-'+theme+(ocean?'-background.':'-card.')+extension,{method:'POST',body:new Blob(chunks,{type:mime})});setSelected(response.ok?'動画を保存しました':'録画保存失敗');};
    recorder.start();setSelected(ocean?'背景を録画中':'録画中：最初のカードを選択してください');setTimeout(()=>recorder.stop(),ocean?12000:10000);
  }
  async function savePreview() {
    const source = document.querySelector<HTMLCanvasElement>('.home-ocean-canvas'); if(!source)return;
    const c=document.createElement('canvas'); c.width=640;c.height=336;
    const ctx=c.getContext('2d')!,scale=Math.min(640/source.width,336/source.height);
    ctx.fillStyle=getComputedStyle(document.querySelector('main')!).backgroundColor;ctx.fillRect(0,0,640,336);
    ctx.drawImage(source,(640-source.width*scale)/2,(336-source.height*scale)/2,source.width*scale,source.height*scale);
    const response=await fetch('/api/save?name='+theme+'_preview.webp',{method:'POST',body:c.toDataURL('image/webp',.94)});
    setSelected(response.ok?'見本を保存しました':'保存失敗');
  }
  return <><header className="lab-controls"><label>動物 <select value={theme} onChange={e=>setTheme(e.target.value as typeof theme)}>{themes.map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label><label><input type="checkbox" checked={background} onChange={e=>setBackground(e.target.checked)}/>背景を表示</label><button onClick={()=>void savePreview()}>背景見本を保存</button><button onClick={()=>void recordVisitor()}>カードを10秒録画</button><button onClick={()=>void recordVisitor(true)}>背景を12秒録画</button><output>選択: {selected}</output><p>本番のHomeOcean/HomeCardAnimalとCSSを使用。クリックは遷移の代わりに選択名を表示。</p></header><main className={`mobile-app-shell home-screen home-screen-ocean home-screen-${theme}`}>
    {background&&<HomeOcean variant={theme}/>}<section className="mobile-home-screen"><header className="mobile-home-heading"><h1>メニュー</h1></header><nav className="mobile-home-menu" aria-label="モード選択">{[['自由検討','棋譜を開いて検討'],['詰将棋','実戦・作品から挑戦'],['研究モード','指し手の変化を記録'],['次の一手','実戦の悪手を振り返る'],['終盤道場','有利な終盤を勝ち切る'],['PCと対戦','駒落ち・思考時間を設定'],['盤外散歩','役立つサイト・プロ棋士棋譜'],['マイページ','設定・データ管理']].map(([title,description])=><button key={title} type="button" className="mobile-home-card" onClick={()=>setSelected(title)}><strong><HomeModeIcon name="puzzle"/>{title}</strong><span>{description}</span><HomeCardAnimal theme={theme}/></button>)}</nav></section>
  </main></>;
}
createRoot(document.getElementById('root')!).render(<Cards/>);
