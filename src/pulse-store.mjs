import {digest,readJson,saveJson,stockId as symbol} from './storage.mjs';
import {revision} from './snapshots.mjs';
import {readReplay,valuations,sessions} from './history.mjs';
import {periods,accountKey} from './fundamentals.mjs';
import {pathTo} from './runtime.mjs';
import {calendarThrough,following,tradingDay} from './calendar.mjs';
import {crossSection,observe,health,outcome} from './pulse.mjs';

const archivePath=date=>pathTo(`data/pulse-${date}.json`);
const replay=key=>readReplay(key).catch(()=>null);
const archive=date=>readJson(archivePath(date)).catch(()=>null);
export function pulseArchive(data){
  const picks=data.strategy?.problem||data.plan?.incomplete?null:data.picks;
  return {date:data.date,revision:data.revision,decisionId:data.decisionId,picks,quotes:Object.fromEntries(data.stocks.map(s=>[s.id,[s.close,s.high,s.amount,s.volume]]))};
}
function accountKeys(date){
  return periods(date).slice(0,4).map(period=>accountKey(period,date));
}
export async function accounts(date){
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
async function sessionDates(data,count){
  const calendar=await replay('benchmark-'+data.date);
  if(!Array.isArray(calendar)||calendar.at(-1)?.date!==data.date)return [data.date];
  const dates=[data.date];
  for(const {date} of calendar.slice(-count,-1).reverse()){
    if(!date||date>=dates[0])break;
    if(date>='2026-01-01'&&dates[0]<=calendarThrough&&(!tradingDay(date)||following(date).toISOString().slice(0,10)!==dates[0]))break;
    dates.unshift(date);
  }
  return dates;
}
async function loadDays(data,dates,current,decisions){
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
    const picks=snap?snap.picks:decisions?.get(date)??null;
    const day=crossSection(date,priceRows(values,snap),picks);
    if(day.all.length<data.stocks.length*.9)break;
    days.unshift(day);
  }
  if(!days.length)days.push(crossSection(data.date,data.stocks,current.picks));
  return days;
}
async function collect(data,test,current){
  const dates=await sessionDates(data,22);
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
    ...['pulse','pulse-store','calendar','fundamentals','storage','history'].map(name=>pathTo('src/'+name+'.mjs')),
    ...dates.filter(day=>day!==data.date).map(archivePath),
    ...[...values].map(day=>pathTo('data/replay/values-'+day+'.gz')),
    ...accountKeys(data.date).map(key=>pathTo('data/replay/'+key+'.gz'))
  ];
  const source=digest([data.decisionId??[data.date,data.stocks],current.picks,data.strategy?.policy?.events,dates,test]);
  const signature=async()=>digest([source,await revision(files,true)]);
  const file=pathTo('data/pulse-cache.json');
  const [key,cached]=await Promise.all([signature().catch(()=>null),readJson(file).catch(()=>null)]);
  if(key&&cached?.key===key&&cached.result?.date===data.date&&cached.digest===digest(cached.result))return cached.result;

  const days=await loadDays(data,dates,current,decisions);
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
  if(key){
    if(key!==await signature())throw Error('历史截面已更新');
    await saveJson(file,{key,digest:digest(result),result}).catch(e=>console.warn('市场观察缓存写入失败',e.message));
  }
  return result;
}

// A normal page render (including --build) never needs the network. Only fetch
// missing sessions on explicit request; valuations() reuses validated replay files.
const pending=new Map();
const collecting=new WeakMap();
export function pulseSnapshot(data,test,current=pulseArchive(data)){
  const previous=collecting.get(data);
  const key=test;
  if(previous&&previous.key===key)return previous.value;
  const value=collect(data,test,current).catch(error=>{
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
