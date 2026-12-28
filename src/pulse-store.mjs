import {createHash} from 'node:crypto';
import {revision} from './snapshots.mjs';
import {readReplay,valuations,sessions} from './history.mjs';
import {periods,readJson,saveJson} from './research.mjs';
import {pathTo} from './market.mjs';
import {crossSection,observe,health,outcome} from './pulse.mjs';

const archivePath=date=>pathTo(`data/pulse-${date}.json`);
const replay=key=>readReplay(key).catch(()=>null);
const archive=date=>readJson(archivePath(date)).catch(()=>null);
const symbol=code=>(code.startsWith('6')?'sh':/^[489]/.test(code)?'bj':'sz')+code;
function snapshot(data){
  const picks=data.strategy?.problem||data.plan?.incomplete?null:data.picks;
  return {date:data.date,picks,quotes:Object.fromEntries(data.stocks.map(s=>[s.id,[s.close,s.high,s.amount,s.volume]]))};
}
function accountKeys(date){
  return periods(date).slice(0,4).map(period=>Date.parse(date)-Date.parse(period)>140*86400000
    ?'accounts-'+period:'accounts-'+period+'-'+date);
}
async function accounts(date){
  const result=new Map();
  for(const key of accountKeys(date)){
    const rows=await replay(key);
    for(const [code,f] of rows||[]){
      const id=symbol(code);
      if(!result.has(id)&&f.disclosed&&f.disclosed<date&&Date.parse(date)-Date.parse(f.period)<=230*86400000)result.set(id,f);
    }
  }
  return result;
}
function priceRows(values,snap){
  return values.map(v=>{
    const id=symbol(v.SECURITY_CODE),close=v.CLOSE_PRICE;
    const quote=snap?.quotes?.[id];
    const [,high,amount,volume]=quote&&Math.abs(quote[0]-close)<.006?quote:[];
    return {id,name:v.SECURITY_NAME_ABBR,sector:v.BOARD_NAME,close,pct:v.CHANGE_RATE,high,amount,volume};
  });
}
async function collect(data,test){
  const current=snapshot(data);
  await saveJson(archivePath(data.date),current).catch(e=>console.warn('量价快照留存失败',e.message));
  const calendar=await replay('benchmark-'+data.date);
  const tail=calendar?.slice(-22)||[];
  const dates=tail.at(-1)?.date===data.date&&tail.every((d,i)=>!i||d.date>tail[i-1].date)
    ?tail.map(s=>s.date):[data.date];
  const decisions=new Map((test?.decisions||[]).map(d=>[d.date,d.picks.map(p=>p.id)]));
  const signals=[];
  const curve=test?.curve||[];
  for(let i=curve.length-1;i>0&&signals.length<20;i--){
    const prev=curve[i-1],next=curve[i],ids=decisions.get(prev.date);
    if(ids?.length&&next.date<=test.end&&prev.close>0&&next.close>0)signals.push({prev,next,ids});
  }

  // A missing historical file becoming available also invalidates the result.
  const values=new Set([...dates,...signals.map(s=>s.next.date)]);
  const files=[
    ...['pulse','pulse-store','research','history'].map(name=>pathTo('src/'+name+'.mjs')),
    ...dates.filter(day=>day!==data.date).map(archivePath),
    ...[...values].map(day=>pathTo('data/replay/values-'+day+'.gz')),
    ...accountKeys(data.date).map(key=>pathTo('data/replay/'+key+'.gz'))
  ];
  const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const source=digest([data.date,data.stocks,current.picks,data.strategy?.policy?.events,dates,test]);
  const signature=async()=>digest([source,await revision(files,true)]);
  const file=pathTo('data/pulse-cache.json');
  const [key,cached]=await Promise.all([signature().catch(()=>null),readJson(file).catch(()=>null)]);
  if(key&&cached?.key===key&&cached.result?.date===data.date&&cached.digest===digest(cached.result))return cached.result;

  const days=[];
  // Stop at the first missing session; never join across a hole in the cache.
  for(const date of dates.toReversed()){
    if(date===data.date&&data.unified){
      days.unshift(crossSection(date,data.stocks,current.picks));
      continue;
    }
    const values=await replay('values-'+date);
    if(!values?.length||values.some(v=>!v.TRADE_DATE.startsWith(date)))break;
    const stored=date===data.date?current:await archive(date);
    const snap=stored?.date===date?stored:null;
    const picks=snap?snap.picks:decisions.get(date)??null;
    const day=crossSection(date,priceRows(values,snap),picks);
    if(day.all.length<data.stocks.length*.9)break;
    days.unshift(day);
  }
  if(!days.length)days.push(crossSection(data.date,data.stocks,current.picks));
  const signalReturns=[];
  for(const {prev,next,ids} of signals){
    let day=days.find(d=>d.date===next.date);
    if(!day){
      const values=await replay('values-'+next.date);
      if(values){
        const selected=values.filter(v=>v.TRADE_DATE.startsWith(next.date)&&ids.includes(symbol(v.SECURITY_CODE)));
        day=crossSection(next.date,priceRows(selected));
      }
    }
    const stats=outcome(ids,day);
    signalReturns.push({date:prev.date,avg:stats?.n===ids.length?stats.avg:null,benchmark:100*(next.close/prev.close-1)});
  }
  const financial=days.length>=10?await accounts(data.date):new Map();
  const result={...observe(days,financial,data.strategy?.policy?.events),health:health(test,signalReturns)};
  if(key&&key===await signature().catch(()=>null)){
    await saveJson(file,{key,digest:digest(result),result}).catch(e=>console.warn('市场观察缓存写入失败',e.message));
  }
  return result;
}

// A normal page render (including --build) never needs the network. Only fetch
// missing sessions on explicit request; valuations() reuses validated replay files.
const pending=new Map();
const collecting=new WeakMap();
export function pulseSnapshot(data,test){
  const previous=collecting.get(data);
  const key=JSON.stringify(test);
  if(previous&&previous.key===key)return previous.value;
  const value=collect(data,test).catch(error=>{
    console.warn('市场观察暂不可用',error.message);
    return {date:data.date,history:0,sectors:[],trend:[],groups:[],health:null};
  }).finally(()=>{if(collecting.get(data)?.value===value)collecting.delete(data)});
  collecting.set(data,{key,value});
  return value;
}
export async function fillPulse(date){
  if(!pending.has(date))pending.set(date,(async()=>{
    const calendar=await sessions(date,22);
    for(const day of calendar.reverse())await valuations(day.date);
  })().finally(()=>{pending.delete(date)}));
  return pending.get(date);
}
