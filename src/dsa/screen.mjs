import {clock} from '../runtime.mjs';
import {stockId} from '../storage.mjs';
import {parseQuotes} from '../monitor.mjs';
import {table} from '../fundamentals.mjs';
import {requestCache} from '../snapshots.mjs';

const quotesCache=requestCache(48,300000),capCache=requestCache(2,300000);
const validId=id=>typeof id==='string'&&/^(sh6|sz[03]|bj[498])\d{5}$/.test(id);
const positive=v=>Number.isFinite(v)&&v>0?v:null;
let writing=Promise.resolve();
function update(store,signal,change){
  const job=writing.then(async()=>{
    const state=await read(store);
    signal?.throwIfAborted();
    const next=change(state);
    await store.save(next);
    return next;
  });
  writing=job.catch(()=>{});
  return job;
}
const read=async store=>(await store.load())??{profiles:{},history:[]};
const summaries=state=>state.history.map(({run_id,strategy,date,at,display_name,version,candidate_count})=>
  ({run_id,strategy,date,at,display_name,version,candidate_count}));
export async function getScreenRecord(storage,runId){
  const record=(await read(storage('dsa-screen'))).history.find(r=>r.run_id===runId);
  if(!record)throw Error('找不到该次筛选记录');
  return record;
}

async function parallel(items,n,signal,fn){
  let cursor=0;
  await Promise.all(Array.from({length:Math.min(n,items.length)},async()=>{
    while(cursor<items.length){signal?.throwIfAborted();await fn(items[cursor++])}
  }));
  signal?.throwIfAborted();
}

export function supplement(body,date){
  const quotes=parseQuotes(body),values=new Map();
  for(const [,id,text] of body.matchAll(/v_((?:sh|sz|bj)\d{6})="([^"\r\n]+)"/g)){
    const q=quotes.get(id),v=text.split('~');
    if(q?.time.slice(0,10)!==date||q.time.slice(11,16)<'15:00')continue;
    values.set(id,{price:q.price,cap:positive(+v[45]*1e8),ratio:positive(+v[49])});
  }
  return values;
}
async function extras(stocks,date,signal){
  const result=new Map(),ids=stocks.filter(s=>!positive(s.total_mv)||!positive(s.volume_ratio)).map(s=>s.id);
  const chunks=Array.from({length:Math.ceil(ids.length/200)},(_,i)=>ids.slice(i*200,i*200+200));
  await parallel(chunks,3,signal,async batch=>{
    const query=batch.join(',');
    const rows=await quotesCache(date+query,async()=>{
      const response=await fetch('https://qt.gtimg.cn/q='+query,{signal:AbortSignal.timeout(5500),redirect:'error'});
      if(!response.ok)throw Error('行情补充暂不可用');
      return supplement(new TextDecoder('gb18030').decode(await response.arrayBuffer()),date);
    }).catch(()=>[]);
    for(const [id,value] of rows)result.set(id,value);
  });
  if(stocks.some(s=>!positive(s.total_mv)&&(!result.get(s.id)?.cap||result.get(s.id).price!==s.close))){
    const rows=await capCache(date,()=>table('RPT_VALUEANALYSIS_DET','SECURITY_CODE,TRADE_DATE,CLOSE_PRICE,TOTAL_MARKET_CAP',`(TRADE_DATE='${date}')`)).catch(()=>[]);
    for(const row of rows){
      if(row.TRADE_DATE?.slice(0,10)!==date||typeof row.SECURITY_CODE!=='string')continue;
      const id=stockId(row.SECURITY_CODE),q=result.get(id);
      if(positive(row.TOTAL_MARKET_CAP))result.set(id,{price:row.CLOSE_PRICE,cap:row.TOTAL_MARKET_CAP,ratio:q?.price===row.CLOSE_PRICE?q.ratio:null});
    }
  }
  return result;
}
async function rowsFor(pool,date,signal){
  const data=await extras(pool,date,signal);
  return pool.map(s=>{
    const q=data.get(s.id)?.price===s.close?data.get(s.id):null;
    return screenRow(s,q);
  });
}
export function screenRow(s,q=null){
  return {code:s.id.slice(2),name:s.name,price:s.close,change_pct:s.pct,amount:s.amountYuan??(Number.isFinite(s.amount)?s.amount*10000:null),
      pe_ratio:s.pe??null,pb_ratio:s.pb??null,turnover_rate:s.turn??null,industry:s.sector??'',
      total_mv:positive(s.total_mv)??q?.cap??null,volume_ratio:positive(s.volume_ratio)??q?.ratio??null};
}
async function daily(codes,{snapshot,stocks,signal,loadBars}){
  const bars={};
  await parallel(codes,4,signal,async code=>{
    const s=stocks.get(stockId(code));
    if(!s)return;
    const series=await loadBars(s,snapshot).catch(()=>[]),last=series.at(-1);
    if(last?.[0]!==snapshot.date||Math.abs(last[2]-s.close)>.006)return;
    if(series.some((b,i)=>i&&b[0]<=series[i-1][0]||b.length<6||!b.slice(1,6).every(Number.isFinite)))return;
    bars[code]=series.slice(-120).map(b=>b.slice(0,6));
  });
  return bars;
}
export async function screenInputs(pool,context,{localOnly=false}={}){
  const rows=localOnly?pool.map(s=>screenRow(s)):await rowsFor(pool,context.snapshot.date,context.signal);
  const bars=await daily(rows.map(r=>r.code),context);
  return {rows,bars};
}
function validateChanges(changes){
  if(!changes||typeof changes!=='object'||Array.isArray(changes))throw Error('请核对参数格式');
  for(const [k,v] of Object.entries(changes)){
    if(!['hard_filters','factor_weights','risk_profile'].includes(k)||!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length>50||
      Object.entries(v).some(([field,x])=>!/^\w{1,64}$/.test(field)||!Number.isFinite(x)))throw Error('只允许调整模板内的数值参数');
  }
  return changes;
}
export async function run(context){
  const {op,input,stocks,snapshot,storage,python,signal,rerank,preview}=context;
  if(op==='detail')return {record:await getScreenRecord(storage,input.runId)};
  if(op==='rerank'){
    if(!rerank||input.confirm!==true||preview)throw Error('AI 重排未启用或尚未确认');
    const record=await getScreenRecord(storage,input.runId);
    if(!record.picks.length)throw Error('本次没有可重排的候选');
    return rerank({record:structuredClone(record),signal});
  }
  const store=storage('dsa-screen'),state=await read(store),date=snapshot.date;
  if(op==='catalog')return {...await python('catalog',{}),profiles:state.profiles,history:summaries(state),canRerank:!!rerank&&!preview,preview:!!preview};
  if(op==='history')return {history:summaries(state)};
  if(op==='remove'&&input.confirm===true&&typeof input.runId==='string'){
    const next=await update(store,signal,current=>({...current,history:current.history.filter(r=>r.run_id!==input.runId)}));
    return {history:summaries(next)};
  }
  const {strategy,id}=input;
  if(op!=='check'&&(typeof strategy!=='string'||!/^[a-z][a-z_]{1,48}$/.test(strategy)||!['save','reset','screen'].includes(op)))throw Error('请选择有效的 A 股策略');
  const profile=Object.hasOwn(state.profiles,strategy)?state.profiles[strategy]:null;
  if(op==='save'||op==='reset'){
    const changes=op==='save'?validateChanges(input.changes):{};
    const {weights}=await python('validate',{strategy,changes});
    const next=await update(store,signal,current=>{
      const version=current.profiles[strategy]?.version??0;
      if(input.version!==version)throw Error('个人模板已更新，请重新打开页面');
      const saved={changes,version:version+1,at:clock().slice(0,19),custom:op==='save'};
      return {...current,profiles:{...current.profiles,[strategy]:saved}};
    });
    return {profile:next.profiles[strategy],weights};
  }
  if(op==='check'){
    if(!validId(id)||!stocks.has(id))throw Error('请选择当前快照中的 A 股');
    const {rows,bars}=await screenInputs([stocks.get(id)],context);
    const profiles=Object.fromEntries(Object.entries(state.profiles).map(([key,v])=>[key,v.changes]));
    return {id,date,hasDaily:!!bars[id.slice(2)],...await python('check',{date,rows,bars,profiles})};
  }
  const version=profile?.version??0;
  if(input.version!==version)throw Error('模板版本已变化，请重新打开页面');
  const pool=[...stocks.values()].filter(s=>validId(s.id));
  if(!pool.length)throw Error('收盘股票池为空');
  const rows=await rowsFor(pool,date,signal);
  signal?.throwIfAborted();
  const payload={strategy,date,changes:profile?.changes??{},rows};
  let result=await python('plan',payload);
  if(result.need){
    const bars=await daily(result.need,context);
    result=await python('screen',{...payload,bars});
  }
  const record={...result,date,revision:snapshot.revision,at:clock().slice(0,19),version,custom:!!profile?.custom,
    pool:pool.map(s=>s.id),picks:result.picks.map(p=>({...p,id:stockId(p.code)}))};
  const next=await update(store,signal,current=>{
    if(context.market&&context.market()!==snapshot)throw Error('行情已更新，请重新筛选。');
    if((current.profiles[strategy]?.version??0)!==version)throw Error('模板已变化，请重新筛选。');
    if(current.history.length>=100)throw Error('已保存 100 次筛选，请先在历史中删除不需要的记录。');
    return {...current,history:[record,...current.history]};
  });
  return {record,history:summaries(next)};
}
