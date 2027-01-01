import {randomUUID} from 'node:crypto';
import {clock} from '../runtime.mjs';
import {following,tradingDay,calendarThrough} from '../calendar.mjs';
import {readReplay} from '../history.mjs';

const actions=['buy','add','hold','reduce','sell','watch','avoid','alert'];
const text=(s,n=500)=>typeof s==='string'?s.trim().slice(0,n):'';
function report(input,snapshot,stock){
  if(!stock||!stock.traded||!actions.includes(input.action)||!Number.isInteger(input.score)||input.score<0||input.score>100||
    !['1d','3d','5d','10d','20d'].includes(input.horizon)||!text(input.thesis)||!text(input.source))throw Error('请核对交易状态、动作、周期、分数、来源和核心逻辑。');
  const at=clock().slice(0,19),day=at.slice(0,10);
  if(day<snapshot.date||day>calendarThrough)throw Error('记录时间超出已核验的日历。');
  const anchor=tradingDay(day)&&at.slice(11,16)<'15:00'?day:following(day).toISOString().slice(0,10);
  const r={id:stock.id,name:stock.name,key:randomUUID(),at,anchor,asOf:snapshot.date,close:stock.close,action:input.action,score:input.score,
    horizon:input.horizon,confidence:'medium',quality:text(input.support)&&text(input.against)&&text(input.risk)?'usable':'limited',
    regime:snapshot.strategy.label||'未知',state:'active',opinions:[]};
  for(const k of ['source','model','strategy','thesis','support','against','risk','catalyst','invalid','next'])r[k]=text(input[k]);
  for(const k of ['stop','target']){
    if(input[k]!=null&&(!Number.isFinite(input[k])||input[k]<=0))throw Error('目标或风险价无效。');r[k]=input[k]??null;
  }
  if(r.target&&r.stop&&r.target<=r.stop)throw Error('目标必须高于风险价。');
  if(!Array.isArray(input.opinions)||input.opinions.length>20)throw Error('请核对策略观点。');
  for(const o of input.opinions){
    const skill=text(o.skill,40),reason=text(o.reason);
    if(!skill||!reason||!['buy','hold','sell'].includes(o.signal)||!Number.isFinite(o.confidence)||o.confidence<0||o.confidence>1||r.opinions.some(v=>v.skill===skill))throw Error('观点需包含独立策略名、方向、依据和 0 至 1 的确信度。');
    r.opinions.push({skill,reason,signal:o.signal,confidence:o.confidence});
  }
  return r;
}
export function windowFor(r,date,series,index){
  const bars=[],benchmark={};let elapsed=-1;
  for(let d=r.anchor;d<=date&&elapsed<20;d=following(d).toISOString().slice(0,10))elapsed++;
  const raw=series.filter(b=>b[0]>=r.anchor&&b[0]<=date).slice(0,21);
  // Absolute targets use the recorded close's price basis, not the later entry price.
  const reference=series.find(b=>b[0]===r.asOf);
  const comparable=r.asOf<=r.anchor&&reference?.[5]>0&&Math.abs(reference[2]-r.close)<=.006;
  let expected=r.anchor;
  for(const [i,b] of raw.entries()){
    if(b[0]!==expected||b.length<6||!b.slice(2,6).every(x=>Number.isFinite(x)&&x>0)||b[3]<b[2]||b[4]>b[2])break;
    bars.push([b[0],b[2],b[3],b[4]]);
    if(index.get(b[0])>0&&index.get(r.anchor)>0)benchmark[i+'d']=100*(index.get(b[0])/index.get(r.anchor)-1);
    expected=following(expected).toISOString().slice(0,10);
  }
  return {...r,bars,benchmark,comparable,elapsed};
}
let busy=false;
export async function run({op,input,snapshot,stocks,storage,python,signal,market,loadBars}){
  const store=storage('dsa-decisions'),write=['save','update'].includes(op);
  if(write&&busy)throw Error('正在保存，请稍候。');
  if(write)busy=true;
  try{
    const rows=await store.load()??[],stock=stocks.get(input.id);
    if(op==='draft'){
      const record=(await storage('dsa-reports').load()??[]).find(v=>v.key===input.report);
      if(!record||!stock||record.id!==stock.id||record.mode==='chat'||record.date!==snapshot.date||record.revision!==snapshot.revision)
        throw Error('报告不存在或不属于该股当前行情，只能查看原始历史。');
      const {at,model,action,score,summary,source}=record;
      return {draft:{source:`${source} · ${at}`,model,action,score,thesis:summary.slice(0,500)}};
    }
    if(op==='evaluate'){
      const onFile=rows.filter(r=>r.id===input.id);
      if(!stock||!onFile.length)throw Error('此股暂无已保存观点。');
      const index=await readReplay('benchmark-'+snapshot.date).catch(()=>[]);
      const series=onFile.some(r=>r.anchor<=snapshot.date)?await loadBars(stock,snapshot).catch(()=>[]):[];
      const prices=new Map(index.map(x=>[x.date,x.close]));
      return python('evaluate',{rows:onFile.map(r=>windowFor(r,snapshot.date,series,prices))});
    }
    let preview;
    if(op==='save'||op==='preview'){
      const r=report(input,snapshot,stock);preview={...r,...await python('analyze',r)};

      if(op==='save'){
        if(rows.length>=500||rows.some(x=>x.id===r.id&&x.at===r.at&&x.thesis===r.thesis))throw Error('重复记录或已达 500 条上限。');
        rows.unshift(preview);
      }
    }else if(op==='update'){
      const r=rows.find(x=>x.key===input.key);
      if(!r||!['active','invalid','closed','archived'].includes(input.state))throw Error('记录或状态无效');
      r.feedback=text(input.feedback);r.state=input.state;
    }else if(op!=='list')throw Error('未知信号操作。');
    if(write){signal.throwIfAborted();if(market()!==snapshot)throw Error('快照已变化，请刷新。');await store.save(rows)}
    return {rows:rows.map(r=>({...r,state:r.state==='active'&&r.expires&&r.expires<clock()?'expired':r.state})),preview};
  }finally{if(write)busy=false}
}
