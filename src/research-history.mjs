import {accountKey} from './fundamentals.mjs';
import {closeReadyAt} from './calendar.mjs';
import {readReplay} from './history.mjs';
import {revision} from './snapshots.mjs';
import {adjusted} from './model.mjs';
import {clock,pathTo} from './runtime.mjs';
import {readJson,saveJson,stockId} from './storage.mjs';
import {lenses,phase,avg,change,eventKind,sectorStats} from './lens.mjs';

// One public sample per verified close. Never use today's selection to label earlier days.
const ledger=pathTo('data/research-signals.json');
const loadArchive=(file=ledger)=>readJson(file).catch(e=>{if(e.code==='ENOENT')return [];throw e});
export async function archive(m,file=ledger){
  const days=await loadArchive(file),last=days?.at?.(-1);
  if(!Array.isArray(days)||days.some((day,i)=>!/^\d{4}-\d\d-\d\d$/.test(day?.date)||!Array.isArray(day.samples)||
    (i>0&&days[i-1].date>=day.date))||last?.date>m.date)throw Error('归档日期或格式异常');
  if(!m.plan||m.plan.incomplete||m.strategy.problem){
    if(last?.date===m.date){days.pop();await saveJson(file,days)}
    return days;
  }
  if(last?.date===m.date&&last.decisionId===m.decisionId)return days;
  const groups=sectorStats(m.stocks),mood=phase(m.overview?.trend),samples=[];
  const reports=new Map();
  for(const period of new Set(m.plan.pool.map(s=>s.period).filter(Boolean))){
    const items=await readReplay(accountKey(period,m.date)).catch(()=>[]);
    reports.set(period,new Map(items));
  }
  for(const s of m.plan.pool){
    if(m.strategy.trialSectors&&!m.strategy.trialSectors.some(g=>g.sector===s.sector))continue;
    const bars=m.history[s.id];if(bars?.at(-1)?.[0]!==m.date||Math.abs(bars.at(-1)[2]-s.close)>.006)continue;
    const record=reports.get(s.period)?.get(s.id.slice(2));
    const f=record?.period===s.period&&record?.disclosed===s.disclosed&&s.disclosed<m.date?record:undefined;
    const notices=m.plan.notices?.[s.id]?await readReplay('notices-'+m.date+'-'+s.id).catch(()=>null):null;
    const events=notices?.filter(e=>e.display_time<=m.date+' '+closeReadyAt+':00'&&
      Date.parse(m.date)-Date.parse(e.display_time?.slice(0,10))<30*86400000).map(e=>({kind:eventKind(e.title)}));
    const {rows,t}=lenses(adjusted(bars),{s,f,group:groups.get(s.sector),mood,events});
    const tags=rows.filter(r=>r.hit).map(r=>r.name);
    if(m.picks.includes(s.id))tags.push('每日精选',m.strategy.label);
    else tags.push('未入选');
    samples.push({id:s.id,name:s.name,close:s.close,sector:s.sector,score:m.analysis[s.id]?.score,pe:s.pe,growth:s.growth,ch5:t?.ch5,tags});
  }
  const record={date:m.date,decisionId:m.decisionId,samples};
  const next=[...days.filter(x=>x.date<m.date).slice(-249),record];
  await saveJson(file,next);
  return next;
}

// Count only observed benchmark sessions since the first retained record. A
// verified empty pool is a record; a revoked close is not a missing day yet.
export function archiveHealth(m,days,calendar){
  const last=days.at(-1),ready=last?.date===m.date&&last.decisionId===m.decisionId;
  const base={date:m.date,last:last?.date,samples:last?.samples.length};
  if(!Array.isArray(calendar)||calendar.at(-1)?.date!==m.date||calendar.some((row,i)=>
    !/^\d{4}-\d\d-\d\d$/.test(row?.date)||(i&&calendar[i-1].date>=row.date)))return {...base,state:'unverified'};
  const present=new Set(days.map(d=>d.date));
  const missing=calendar.map(row=>row.date).filter(date=>date>=days[0]?.date&&date<m.date&&!present.has(date));
  return {...base,state:ready?(missing.length?'gap':'ok'):'pending',missing:missing.slice(-10),count:missing.length};
}

const archiveRevision=m=>revision([ledger,pathTo('data/replay/benchmark-'+m.date+'.gz')],true);
export function archiveMonitor({market,preview,save=archive,benchmark=readReplay,now=clock,version=archiveRevision}){
  let queued,checked,fingerprint,queue=Promise.resolve(),generation=0;
  let report={state:preview?'preview':'checking'};
  const health=()=>preview||checked===market()?report:{state:'checking'};
  function capture(){
    const m=market();
    if(preview||queued===m)return queue;
    queued=m;
    queue=queue.then(async()=>{
      try{
        // Detect an externally restored or damaged file without decoding the ledger every tick.
        if(checked===m&&fingerprint&&fingerprint===await version(m))return;
        const days=await save(m);
        const calendar=await benchmark('benchmark-'+m.date).catch(()=>null);
        const next=archiveHealth(m,days,calendar);
        const stamp=next.state==='unverified'?null:await version(m);
        if(queued!==m||market()!==m)return;
        report=next;checked=m;fingerprint=stamp;generation++;
      }catch{
        if(queued!==m||market()!==m)return;
        if(report.state!=='failed')console.warn('研究信号归档失败');
        report={state:'failed',date:m.date,failedAt:now().slice(0,19),last:report.last,samples:report.samples};
        checked=m;fingerprint=null;
      }finally{if(queued===m)queued=null}
    });
    return queue;
  }
  return {capture,health,generation:()=>generation};
}
const horizons=[1,3,5,10,20];
export function evaluate(days,calendar,quotes,window=120){
  const rows=[],stats=new Map();
  for(const day of days){
    const start=calendar.findIndex(d=>d.date===day.date);
    if(start<0||start<calendar.length-window)continue;
    for(const sample of day.samples){
      const forward={};let factor=1;
      for(let n=1;n<=20&&start+n<calendar.length;n++){
        const next=calendar[start+n],pct=quotes.get(next.date)?.get(sample.id);
        if(!Number.isFinite(pct)||!(next.close>0&&calendar[start].close>0))break;
        factor*=1+pct/100;
        if(!horizons.includes(n))continue;
        const net=(factor-1)*100,excess=net-change(next.close,calendar[start].close);
        forward[n]={net,excess};
        for(const tag of sample.tags){
          const key=tag+'-'+n;
          if(!stats.has(key))stats.set(key,{tag,n,returns:[],extra:[]});
          stats.get(key).returns.push(net);stats.get(key).extra.push(excess);
        }
      }
      rows.push({...sample,date:day.date,forward});
    }
  }
  const board=Array.from(stats.values(),({tag,n,returns,extra})=>{
    const wins=returns.filter(x=>x>0),loss=returns.filter(x=>x<0);
    const hit=wins.length/returns.length;
    return {tag,n,count:returns.length,hit:100*hit,mean:avg(returns),extra:avg(extra),worst:Math.min(...returns),
      ratio:wins.length&&loss.length?-avg(wins)/avg(loss):null,
      weight:returns.length<30?null:Math.max(.8,Math.min(1.2,2*(wins.length+15)/(returns.length+30)))};
  });
  return {rows:rows.reverse(),board};
}
export async function researchHistory(m,window){
  const days=(await loadArchive()).filter(x=>x.date<m.date||x.decisionId===m.decisionId);
  const calendar=await readReplay('benchmark-'+m.date);
  if(calendar.at(-1)?.date!==m.date)throw Error('基准不匹配');
  const ids=new Set(days.flatMap(d=>d.samples.map(s=>s.id))),quotes=new Map();
  for(const {date} of calendar.slice(-window)){
    if(!days.length||date<=days[0].date)continue;
    const all=await readReplay('values-'+date).catch(()=>[]);
    quotes.set(date,new Map(all.filter(v=>v.TRADE_DATE.startsWith(date)&&ids.has(stockId(v.SECURITY_CODE))).map(v=>[stockId(v.SECURITY_CODE),v.CHANGE_RATE])));
  }
  return evaluate(days,calendar,quotes,window);
}
