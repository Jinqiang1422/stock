import {setTimeout as pause} from 'node:timers/promises';
import {clock,pathTo} from './runtime.mjs';
import {sinaBody} from './market-data.mjs';
import {inSession,quotes,quoteMaxAge} from './monitor.mjs';
import {tradingDay,closeReadyAt,completedMinutes} from './calendar.mjs';
import {readJson,saveJson} from './storage.mjs';

const cache=pathTo('data/intraday-flow.json');
const closeCache=pathTo('data/closing-flow.json');
const indices=['sh000001','sz399001','sz399006','sh000300'];
const secid=id=>(id.startsWith('sh')?'1.':'0.')+id.slice(2);
const fields='f2,f3,f5,f6,f12,f13,f14,f15,f16,f17,f18,f62,f64,f70,f124';
const localTime=seconds=>new Date((seconds+28800)*1000).toISOString().slice(0,19);
const fresh=(time,now)=>{
  const age=Date.parse(now.slice(0,19)+'Z')-Date.parse(time+'Z');
  return age>=-15000&&age<=90000&&time.slice(0,10)===now.slice(0,10)&&inSession(time);
};

// Request only the public A-share universe, never the user's positions or watchlist.
export async function fetchFlows(stocks,request=fetch){
  const ids=[...new Set(stocks.map(s=>s.id).filter(id=>/^(sh6|sz[03]|bj[498])\d{5}$/.test(id)))];
  if(ids.length<4000)throw Error('股票列表不完整');
  return {ids,rows:await fetchRows(ids,request)};
}
async function fetchRows(ids,request){
  const rows=[],deadline=AbortSignal.timeout(40000);
  for(let i=0;i<ids.length;i+=500){
    if(i)await pause(200);
    const batch=ids.slice(i,i+500);
    if(!i)batch.unshift(...indices);
    const url='https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&fields='+fields+'&secids='+batch.map(secid).join(',');
    for(let attempt=0;attempt<2;attempt++){
      let response;
      try{
        response=await request(url,{headers:{Referer:'https://data.eastmoney.com/'},signal:AbortSignal.any([deadline,AbortSignal.timeout(7000)])});
        if(!response.ok){await response.body?.cancel();throw Error('资金行情请求失败')}
        const {rc,data}=await response.json();
        if(rc!==0||!Array.isArray(data?.diff)||!data.diff.length)throw Error('资金行情不可用');
        rows.push(...data.diff);
        break;
      }catch(error){
        if(attempt||deadline.aborted||response?.status>=400&&response.status<500)throw error;
        await pause(450);
      }
    }
  }
  return rows;
}

function quoteFields(q){
  if(!Number.isInteger(q?.f124)||q.f124<=0||q.f124>1e10||!Number.isFinite(q.f2)||q.f2<=0||!Number.isFinite(q.f3))return;
  const item={price:q.f2,pct:q.f3,time:localTime(q.f124)};
  if(Number.isFinite(q.f17)&&q.f17>0)item.open=q.f17;
  if(Number.isFinite(q.f18)&&q.f18>0){
    item.previous=q.f18;
    item.pct=100*(q.f2/q.f18-1);
  }
  return item;
}

async function sinaQuotes(ids,request){
  const body=await sinaBody(ids,request),rows=new Map(),seen=new Set();
  for(const [,id,text] of body.matchAll(/var hq_str_((?:sh|sz|bj)\d{6})="([^"\r\n]+)"/g)){
    if(seen.has(id)){rows.delete(id);continue}
    seen.add(id);
    const v=text.split(','),volume=+v[8];
    if(!Number.isSafeInteger(volume)||volume<=0||!Number.isFinite(+v[9])||+v[9]<=0)continue;
    rows.set(id,{name:v[0].replace(/[<>]/g,'').trim().slice(0,20),time:v[30]+'T'+v[31],
      price:+v[3],previous:+v[2],open:+v[1],high:+v[4],low:+v[5],lots:volume/100});
  }
  return rows;
}

const age=(q,stamp)=>Date.parse(stamp.slice(0,19)+'Z')-Date.parse(q?.time+'Z');
function validPrice(id,q,stamp){
  if(!q?.name||!/^\d{4}-\d\d-\d\dT[0-2]\d:[0-5]\d:[0-5]\d$/.test(q.time)||q.time.slice(0,10)!==stamp.slice(0,10))return false;
  if(![q.price,q.previous].every(x=>Number.isFinite(x)&&x>0))return false;
  if(!indices.includes(id)&&(!(Number.isFinite(q.lots)&&q.lots>0)||Math.abs(q.price*100-Math.round(q.price*100))>1e-6))return false;
  const ms=age(q,stamp);
  if(inSession(stamp))return inSession(q.time)&&ms>=-5000&&ms<=quoteMaxAge;
  const time=stamp.slice(11,16);
  const end=time>='15:01'?'15:00':time>='11:31'&&time<'13:00'?'11:30':'';
  return !!end&&ms>=0&&age(q,stamp.slice(0,11)+end+':00')<=90000;
}

// Share a recent public sample, then coalesce faster polls. Never expose the
// list of privately refreshed symbols (or their distinct timestamps) via /live.
export function createQuoteService({live=()=>({}),now=clock,request=fetch,auction=quotes}){
  const recent=new Map(),pending=new Map();
  let timer;
  async function flush(){
    const jobs=new Map(pending),received=new Set();
    const ids=[...jobs.keys()];
    async function collect(batch,source,load){
      const rows=await load().catch(()=>new Map()),at=now();
      for(const id of batch){
        const q=rows.get(id);
        if(!validPrice(id,q,at)||recent.get(id)?.time>q.time)continue;
        if(![q.open,q.high,q.low].every(x=>Number.isFinite(x)&&x>0)||
           q.low>Math.min(q.open,q.price)||q.high<Math.max(q.open,q.price))continue;
        recent.set(id,{...q,pct:100*(q.price/q.previous-1),source});
        received.add(id);
      }
    }
    try{
      await collect(ids,'新浪',()=>sinaQuotes(ids,request));
      const at=now(),time=at.slice(11,16);
      // A pre-close price is provisional. Look for a confirmed session end.
      const end=time>='15:00'?'15:00':time>='11:30'&&time<'13:00'?'11:30':'';
      const missing=ids.filter(id=>!received.has(id)||end&&recent.get(id).time.slice(11,16)<end);
      if(missing.length)await collect(missing,'腾讯',()=>quotes(missing,true,request,3000));
    }finally{
      for(const [id,job] of jobs){pending.delete(id);job.resolve(received.has(id))}
      timer=pending.size?setTimeout(()=>flush().catch(()=>{}),0):null;
    }
  }
  function schedule(id){
    if(!pending.has(id)){
      let resolve;
      const promise=new Promise(done=>{resolve=done});
      pending.set(id,{promise,resolve});
      if(!timer)timer=setTimeout(()=>flush().catch(()=>{}),20);
    }
    return pending.get(id).promise;
  }
  return async(ids,snapshot=false)=>{
    if(ids.some(id=>!indices.includes(id)&&!/^(sh6|sz[03]|bj[498])\d{5}$/.test(id)))throw Error('股票代码无效');
    const start=now(),time=start.slice(11,16);
    if(snapshot&&time>='09:19'&&time<'09:30')return auction(ids,true);
    const {tape}=live(),day=start.slice(0,10);
    for(const id of ids){
      const q=tape?.stocks?.[id]??tape?.market?.[id];
      if(tape?.day!==day||!q||!inSession(start))continue;
      const item={...q,time:day+'T'+q.time,source:'东方财富'};
      if(validPrice(id,item,start)&&(!recent.has(id)||recent.get(id).time<item.time))recent.set(id,item);
    }

    const needed=ids.filter(id=>{
      const q=recent.get(id),ms=age(q,start);
      return !(ms>=-5000&&ms<10000)||snapshot&&q.time.slice(0,16)!==start.slice(0,16);
    });
    const received=await Promise.all(needed.map(schedule));
    const missing=new Set(needed.filter((id,i)=>!received[i]));
    const end=now(),result=new Map();
    for(const id of ids){
      const q=recent.get(id);
      if(!missing.has(id)&&validPrice(id,q,end))result.set(id,q);
    }
    return result;
  };
}

// The public price tape is independent of order-size fields and the persisted
// top-ten lists. Never use an incomplete intraday bar as a daily close.
export function priceTape({ids,rows},now,previous){
  if(!inSession(now))return null;
  const day=now.slice(0,10),at=now.slice(0,19);
  const byId=new Map([...indices,...ids].map(id=>[secid(id),id]));
  const stocks={},market={};
  let covered=0;
  for(const q of rows){
    const id=byId.get(q?.f13+'.'+q?.f12);
    const item=quoteFields(q);
    if(!id||!item||!fresh(item.time,now))continue;
    item.time=item.time.slice(11);
    if(item.previous&&typeof q.f14==='string')item.name=q.f14.replace(/[<>\r\n]/g,'').slice(0,20);
    if(indices.includes(id)){
      const line=previous?.day===day?previous.market[id]?.line??[]:[];
      const minute=item.time.slice(0,5);
      market[id]={...item,line:[...line.filter(p=>p[0]<minute),[minute,q.f2]].slice(-242)};
    }else if(Number.isFinite(q.f5)&&q.f5>0&&!stocks[id]){
      stocks[id]={...item,lots:q.f5,high:Number.isFinite(q.f15)&&q.f15>=q.f2?q.f15:null,
        low:Number.isFinite(q.f16)&&q.f16>0&&q.f16<=q.f2?q.f16:null,
        amount:Number.isFinite(q.f6)&&q.f6>0?q.f6:null};
      covered++;
    }
  }
  if(!covered&&!Object.keys(market).length)return null;
  return {day,at,market,stocks,covered,total:ids.length};
}

export function flowSnapshot(input,now,previous){
  if(!inSession(now))throw Error('非交易时段');
  return rankFlows(input,now,previous);
}

function rankFlows({ids,rows},now,previous,closes){
  const day=now.slice(0,10),at=now.slice(0,19);
  const prior=previous?.day===day?previous:null;
  const quotes=new Map();
  for(const q of rows){
    if(!Number.isInteger(q?.f124)||q.f124<=0||q.f124>1e10||typeof q.f14!=='string'||!q.f14.trim()||
       ![q.f2,q.f3,q.f62,q.f64,q.f70].every(Number.isFinite)||q.f2<=0||q.f64<0||q.f70<0)continue;
    const {time,pct}=quoteFields(q);
    const key=q.f13+'.'+q.f12;
    if(q.f5!==undefined&&!(Number.isFinite(q.f5)&&q.f5>0)&&!indices.some(id=>secid(id)===key))continue;
    if(closes){
      const close=closes.get(key);
      if(time<day+'T15:00:00'||time>at||!Number.isFinite(close?.close)||Math.abs(q.f2-close.close)>.006)continue;
    }else if(!fresh(time,now))continue;
    quotes.set(key,{name:q.f14,price:q.f2,pct:closes?.get(key)?.pct??pct,inflow:q.f64+q.f70,net:q.f62,time:time.slice(11)});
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
      if(closes){
        list[id]={id,name:quote.name,rank,quote};
        continue;
      }
      list[id]={id,name:quote?.name??last.name,rank,priorRank:last?.rank??null,first:last?.first??at.slice(11,16),
        hits:(last?.hits??0)+(rank?1:0),quote:quote??null,
        trend:[...(last?.trend??[]).slice(-14),quote?.[field]??null]};
    }
    tracked[field]=list;
  }
  return {day,at,market,tracked,total:ids.length,covered:stocks.length,
    ...(closes?{closing:true}:{samples:(prior?.samples??0)+1})};
}

export async function createFlowMonitor({stocks,universeDate=()=>null,universeRevision=()=>undefined,now=clock,fetchData=fetchFlows,load=()=>readJson(cache),save=s=>saveJson(cache,s),
  loadClose=()=>readJson(closeCache),saveClose=s=>saveJson(closeCache,s)}){
  let snapshot=await load().catch(()=>null),busy=false,attempt='',warning='';
  let tape=null,closing=await loadClose().catch(()=>null),closeBusy=false,retryAt=0;
  if(!closing?.closing||closing.total!==stocks().length||!closing.tracked?.inflow||!closing.tracked?.net)closing=null;
  if(typeof snapshot?.at!=='string'||!snapshot?.tracked?.inflow||!snapshot?.tracked?.net||!Array.isArray(snapshot.market))snapshot=null;
  async function tick(){
    const start=now(),minute=start.slice(0,16);
    if(busy||!inSession(start)||attempt===minute||snapshot?.at.slice(0,16)===minute)return;
    busy=true;attempt=minute;
    try{
      const date=universeDate(),version=universeRevision();
      const result=await fetchData(stocks());
      const end=now();
      if(version!==universeRevision()||date!==universeDate()||!inSession(end)||end.slice(0,10)!==start.slice(0,10))return;
      const prices=priceTape(result,end,tape);
      if(prices)tape={...prices,universeDate:date,universeRevision:version};
      snapshot={...flowSnapshot(result,end,snapshot),universeDate:date,universeRevision:version};
      warning='';
      await save(snapshot).catch(()=>{warning='本轮数据未能保存到本机，重启后可能丢失。'});
    }catch{warning='本轮行情缺失或延迟，等待下次采集。'}
    finally{busy=false}
  }
  function status(){
    const time=now(),active=inSession(time),day=time.slice(0,10);
    const current=snapshot?.day===day?snapshot:null;
    const late=active&&current&&!fresh(current.at,time);
    const close=!current&&closing?.day===day&&closing.revision===universeRevision()?closing:null;
    const expected=completedMinutes(time);
    const samples=Number.isInteger(current?.samples)&&current.samples>0?
      current.samples-Number(current.at.slice(0,16)===time.slice(0,16)):null;
    const coverage=expected?{samples,expected}:null;
    return {active,day,snapshot:current,close,coverage,warning:attempt.startsWith(day)&&warning?warning:late?'数据已延迟，显示最近一次采集。':''};
  }
  // Never synthesize intraday observations when the service was offline.
  async function afterClose(data){
    const stamp=now(),day=stamp.slice(0,10);
    if(closeBusy||!tradingDay(day)||data.date!==day||stamp.slice(11,16)<closeReadyAt||
      snapshot?.day===day||(closing?.day===day&&closing.revision===universeRevision())||Date.parse(stamp)<retryAt)return;
    closeBusy=true;
    retryAt=Date.parse(stamp)+300000;
    try{
      const prices=new Map([...data.indices,...data.stocks.filter(s=>s.volume>0)].map(s=>[secid(s.id),s]));
      const result=await fetchData(data.stocks),end=now();
      if(end.slice(0,10)!==day||universeDate()!==day||universeRevision()!==data.revision)return;
      closing={...rankFlows(result,end,null,prices),revision:data.revision};
      await saveClose(closing);
    }finally{closeBusy=false}
  }
  function live(){
    const stamp=now(),day=stamp.slice(0,10),time=stamp.slice(11,16);
    const phase=inSession(stamp)?'active':!tradingDay(day)?'closed':
      time>'11:30'&&time<'13:00'?'lunch':time>'15:00'&&universeDate()<day?'closing':'closed';
    const ref=phase==='lunch'?day+'T11:30:59':phase==='closing'?day+'T15:00:59':stamp;
    const current=phase!=='closed'&&tape?.day===day&&fresh(tape.at,ref);
    return {phase,now:stamp.slice(0,19),tape:current?tape:null};
  }
  function forClose(day){
    if(snapshot?.day!==day)return null;
    const expected=completedMinutes(day+'T15:01:00');
    const warning=snapshot.samples<expected?'资金采样不足，已记录 '+snapshot.samples+' / '+expected+' 次，未覆盖全天。':'';
    return {snapshot,warning};
  }
  return {tick,status,live,afterClose,forClose,closingFor:data=>closing?.day===data.date&&closing.revision===data.revision?closing:null,lastSample:()=>snapshot?.at||null};
}
