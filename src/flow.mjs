import {setTimeout as pause} from 'node:timers/promises';
import {clock,pathTo} from './market.mjs';
import {inSession} from './monitor.mjs';
import {readJson,saveJson} from './research.mjs';

const cache=pathTo('data/intraday-flow.json');
const indices=['sh000001','sz399001','sz399006','sh000300'];
const secid=id=>(id.startsWith('sh')?'1.':'0.')+id.slice(2);
const fields='f2,f3,f12,f13,f14,f62,f64,f70,f124';
const localTime=seconds=>new Date((seconds+28800)*1000).toISOString().slice(0,19);
const fresh=(time,now)=>{
  const age=Date.parse(now.slice(0,19)+'Z')-Date.parse(time+'Z');
  return age>=-15000&&age<=90000&&time.slice(0,10)===now.slice(0,10)&&inSession(time);
};

// Request only the public A-share universe, never the user's positions or watchlist.
export async function fetchFlows(stocks){
  const ids=[...new Set(stocks.map(s=>s.id).filter(id=>/^(sh6|sz[03]|bj[498])\d{5}$/.test(id)))];
  if(ids.length<4000)throw Error('股票列表不完整');
  const rows=[],deadline=AbortSignal.timeout(40000);
  for(let i=0;i<ids.length;i+=500){
    if(i)await pause(200);
    const batch=ids.slice(i,i+500);
    if(!i)batch.unshift(...indices);
    const url='https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&fields='+fields+'&secids='+batch.map(secid).join(',');
    const response=await fetch(url,{headers:{Referer:'https://data.eastmoney.com/'},signal:AbortSignal.any([deadline,AbortSignal.timeout(7000)])});
    if(!response.ok)throw Error('资金行情请求失败');
    const {rc,data}=await response.json();
    if(rc!==0||!Array.isArray(data?.diff))throw Error('资金行情不可用');
    rows.push(...data.diff);
  }
  return {ids,rows};
}

export function flowSnapshot({ids,rows},now,previous){
  if(!inSession(now))throw Error('非交易时段');
  const day=now.slice(0,10),at=now.slice(0,19);
  const prior=previous?.day===day?previous:null;
  const quotes=new Map();
  for(const q of rows){
    if(!Number.isInteger(q?.f124)||q.f124<=0||q.f124>1e10||typeof q.f14!=='string'||!q.f14.trim()||
       ![q.f2,q.f3,q.f62,q.f64,q.f70].every(Number.isFinite)||q.f2<=0||q.f64<0||q.f70<0)continue;
    const time=localTime(q.f124);
    if(!fresh(time,now))continue;
    quotes.set(q.f13+'.'+q.f12,{name:q.f14,price:q.f2,pct:q.f3,inflow:q.f64+q.f70,net:q.f62,time:time.slice(11)});
  }
  const market=indices.map(id=>({id,...quotes.get(secid(id))})).filter(q=>q.time);
  const stocks=ids.filter(id=>quotes.has(secid(id))).map(id=>({id,...quotes.get(secid(id))}));
  if(!market.length||!stocks.length||stocks.length<ids.length*.98)throw Error('有效行情覆盖不足');
  const tracked={};
  for(const field of ['inflow','net']){
    const ranked=stocks.filter(q=>q[field]>0).sort((a,b)=>b[field]-a[field]||a.id.localeCompare(b.id));
    const old=prior?.tracked[field]??{};
    const list={};
    for(const [i,q] of ranked.slice(0,10).entries())list[q.id]={rank:i+1};
    for(const id of new Set([...Object.keys(list),...Object.keys(old)])){
      const last=old[id],quote=quotes.get(secid(id)),rank=list[id]?.rank??null;
      list[id]={id,name:quote?.name??last.name,rank,priorRank:last?.rank??null,first:last?.first??at.slice(11,16),
        hits:(last?.hits??0)+(rank?1:0),quote:quote??null,
        trend:[...(last?.trend??[]).slice(-14),quote?.[field]??null]};
    }
    tracked[field]=list;
  }
  return {day,at,market,tracked,total:ids.length,covered:stocks.length,samples:(prior?.samples??0)+1};
}

export async function createFlowMonitor({stocks,universeDate=()=>null,now=clock,fetchData=fetchFlows,load=()=>readJson(cache),save=s=>saveJson(cache,s)}){
  let snapshot=await load().catch(()=>null),busy=false,attempt='',warning='';
  if(typeof snapshot?.at!=='string'||!snapshot?.tracked?.inflow||!snapshot?.tracked?.net||!Array.isArray(snapshot.market))snapshot=null;
  async function tick(){
    const start=now(),minute=start.slice(0,16);
    if(busy||!inSession(start)||attempt===minute||snapshot?.at.slice(0,16)===minute)return;
    busy=true;attempt=minute;
    try{
      const date=universeDate();
      const result=await fetchData(stocks());
      const end=now();
      if(!inSession(end)||end.slice(0,10)!==start.slice(0,10))return;
      snapshot={...flowSnapshot(result,end,snapshot),universeDate:date};
      warning='';
      await save(snapshot).catch(()=>{warning='本轮数据未能保存到本机，重启后可能丢失。'});
    }catch{warning='本轮行情缺失或延迟，等待下次采集。'}
    finally{busy=false}
  }
  function status(){
    const time=now(),active=inSession(time),day=time.slice(0,10);
    const current=snapshot?.day===day?snapshot:null;
    const late=active&&current&&!fresh(current.at,time);
    return {active,day,snapshot:current,warning:attempt.startsWith(day)&&warning?warning:late?'数据已延迟，显示最近一次采集。':''};
  }
  return {tick,status};
}
