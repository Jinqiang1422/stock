import {entry,rules,swingExit,swingLevels} from './model.mjs';
import {pathTo} from './runtime.mjs';
import {readReplay} from './history.mjs';
import {digest,readJson} from './storage.mjs';
import {publishedSwing} from './publication.mjs';
import {following} from './calendar.mjs';

// Track each published signal independently of the user's trades. Rebuild from
// the previous close so a refresh cannot age positions or duplicate a signal.
export function trackClose(data,prior){
  const quotes=new Map(data.stocks.map(s=>[s.id,s]));
  const pending=data.plan?.incomplete||data.strategy.problem?[]:data.picks.map(id=>({
    id,signal:data.date,previous:quotes.get(id).close,limit:data.analysis[id].buy,atr:data.analysis[id].atr
  }));
  const rows=[];
  for(const order of [...prior.pending,...prior.rows.filter(p=>p.state==='open')]){
    const s=quotes.get(order.id);
    const p={...order,name:s?.name??order.name??order.id};
    rows.push(p);
    if(!s||typeof s.traded!=='boolean'||(s.traded&&!(s.previous>0&&s.high>=s.low&&s.low>0&&s.volume>0))){
      p.state='missing';
      continue;
    }
    const bar=s.traded?[data.date,s.open,s.close,s.high,s.low,s.volume/100,null,null,s.previous]:null;
    if(!p.fill){
      const fill=entry(bar,p.limit,p.previous);
      if(!fill){p.state='unfilled';continue}
      Object.assign(p,{date:data.date,age:0,fill,cost:fill,state:'open'});
    }else if(bar&&Math.abs(s.previous-p.mark)>.005)p.cost*=s.previous/p.mark;
    p.age++;
    const exit=swingExit(bar,p);
    if(exit){
      Object.assign(p,exit,{state:'closed',net:100*(exit.sell/p.cost-1)-rules.fee});
    }else{
      if(bar)p.mark=s.close;
      Object.assign(p,swingLevels(p.cost,p.atr*p.cost/p.fill,p.peakRatio*p.cost));
    }
  }
  return {date:data.date,pending,rows};
}

const file=date=>pathTo('data/swing-'+date+'.json');
export async function swingTrack(data){
  if(!data.unified||!data.strategy.swing)return null;
  const calendar=await readReplay('benchmark-'+data.date);
  if(calendar.length<2||calendar.at(-1).date!==data.date)throw Error('缺少交易日历');
  const previous=calendar.at(-2).date;
  if(!/^\d{4}-\d\d-\d\d$/.test(previous)||following(previous).toISOString().slice(0,10)!==data.date)
    throw Error('跟踪日期不连续');
  const published=await publishedSwing(data.date);
  const saved=published?.date===previous?await readJson(file(previous)).catch(()=>null):null;
  // A compatibility export can lag the committed pointer after a failed or interrupted write.
  const matches=saved?.date===previous&&saved.decisionId===published.decisionId&&saved.revision===published.revision&&
    (published.swingDigest===undefined||published.swingDigest===digest(saved));
  const prior=matches?saved:{date:previous,rows:[],pending:[],gap:true};
  const next=trackClose(data,prior);
  return {archive:{...next,revision:data.revision,decisionId:data.decisionId},rows:next.rows,gap:!!prior.gap};
}
