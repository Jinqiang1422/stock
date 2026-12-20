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
async function accounts(date){
  const result=new Map();
  for(const period of periods(date).slice(0,4)){
    const settled=Date.parse(date)-Date.parse(period)>140*86400000;
    const rows=await replay(settled?`accounts-${period}`:`accounts-${period}-${date}`);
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
  const days=[];
  // Stop at the first missing session; never join across a hole in the cache.
  for(const date of dates.reverse()){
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
  const curve=test?.curve||[];
  for(let i=curve.length-1;i>0&&signalReturns.length<20;i--){
    const prev=curve[i-1],next=curve[i],ids=decisions.get(prev.date);
    if(!ids?.length||next.date>test.end||!(prev.close>0&&next.close>0))continue;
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
  return {...observe(days,await accounts(data.date),data.strategy?.policy?.events),health:health(test,signalReturns)};
}

// A normal page render (including --build) never needs the network. Only fetch
// missing sessions on explicit request; valuations() reuses validated replay files.
let latest;
const pending=new Map();
export function pulseSnapshot(data,test){
  const key=[data.date,data.updated,JSON.stringify([test?.end,test?.trades,test?.decisions,test?.curve])].join('/');
  if(latest?.key!==key){
    const value=collect(data,test).catch(error=>{
      console.warn('市场观察暂不可用',error.message);
      if(latest?.key===key)latest=null;
      return {date:data.date,history:0,sectors:[],trend:[],groups:[],health:null};
    });
    latest={key,value};
  }
  return latest.value;
}
export async function fillPulse(date){
  if(!pending.has(date))pending.set(date,(async()=>{
    const calendar=await sessions(date,22);
    for(const day of calendar.reverse())await valuations(day.date);
  })().finally(()=>{latest=null;pending.delete(date)}));
  return pending.get(date);
}
