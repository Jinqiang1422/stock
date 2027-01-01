import {randomUUID} from 'node:crypto';
import {digest} from '../storage.mjs';
import {clock} from '../runtime.mjs';
import {following,calendarThrough,tradingDay} from '../calendar.mjs';
import {correlation} from '../lens.mjs';

const pending=new Map();
let writing=false;
const stale='预览已失效，账户或行情可能已经更新。请重新预览。';
const fields=['kind','name','day','amount','note','symbol','side','price','quantity','fee','tax','uid','value','broker','csv'];
function pick(input,keys){
  return Object.fromEntries(keys.filter(k=>Object.hasOwn(input,k)).map(k=>{
    const v=input[k];
    if(!['string','number'].includes(typeof v)||String(v).length>(k==='csv'?700000:100))throw Error('请核对字段长度或 CSV 文件大小。');
    return [k,v];
  }));
}
function strategyCap(s){
  const next=following(s.date).toISOString().slice(0,10);
  if(next>calendarThrough||clock()>=next+'T15:00'||s.incomplete||s.plan?.incomplete||s.strategy?.problem)return null;
  return [0,15,45].includes(s.strategy?.cap)?s.strategy.cap:null;
}
function pairs(view,state){
  const returns=new Map();
  for(const row of view.selected){
    const points=state.accounts[row.account_id-1].points;
    for(const {symbol} of row.positions){
      if(!returns.has(symbol))returns.set(symbol,{});
      for(const [date,p] of Object.entries(points))if(!p.invalid&&Number.isFinite(p.returns[symbol]))returns.get(symbol)[date]=p.returns[symbol];
    }
  }
  const codes=[...returns.keys()].slice(0,60),list=[];
  for(const [i,a] of codes.entries())for(const b of codes.slice(i+1)){
    const r=correlation(returns.get(a),returns.get(b));
    if(Number.isFinite(r))list.push({a,b,r});
  }
  return list.sort((a,b)=>Math.abs(b.r)-Math.abs(a.r)).slice(0,10);
}
export async function run({op,input,snapshot,stocks,storage,preview,market,python,signal}){
  if(!['overview','preview','confirm'].includes(op))throw Error('未知的账户操作。');
  const store=storage('dsa-accounts');
  const stamp=digest([Boolean(preview),snapshot.date,snapshot.revision,snapshot.decisionId]);
  for(const [id,p] of pending)if(p.expires<=Date.now())pending.delete(id);
  if(op==='confirm'){
    if(writing)throw Error('账户正在保存，请稍后刷新。');
    const item=pending.get(input.token);
    if(!item||input.confirm!==true||item.stamp!==stamp)throw Error(stale);
    if(item.changes.missingFees?.length&&input.zeroFees!==true)throw Error('请核对未提供的费税列，确认确实为零后再写入。');
    writing=true;
    try{
      const current=await store.load();
      if(signal?.aborted||digest(current??null)!==item.before||market&&market()!==snapshot)throw Error(stale);
      await store.save(item.next);
      pending.delete(input.token);
      return {saved:true,scope:item.scope,changes:item.changes};
    }finally{writing=false}
  }
  const saved=await store.load();
  if(saved!=null&&(saved.version!==1||!Array.isArray(saved.accounts)||!Array.isArray(saved.alerts)))throw Error('独立账户格式不匹配，未写入。');
  const state=structuredClone(saved??{version:1,accounts:[],alerts:[]});
  const action=op==='preview'?pick(input.action??{},fields):{};
  const quotes={};
  for(const [id,s] of stocks){
    if(!/^(sh|sz|bj)\d{6}$/.test(id))continue;
    const valid=s.traded!==false&&Number.isFinite(s.close)&&s.close>0&&(!s.date||s.date===snapshot.date);
    quotes[id.slice(2)]={name:s.name,sector:s.sector,close:valid?s.close:null,pct:valid?s.pct:null};
  }
  const payload={state,quotes,action,end:snapshot.date,cap:strategyCap(snapshot),...pick(input,['account']),
    limits:pick(input.limits??{},['concentration','loss','drawdown','exposure'])};
  const {view,next}=await python(op,payload);
  if(signal?.aborted||market&&market()!==snapshot)throw Error(stale);
  view.pairs=pairs(view,next??state);
  view.temporary=Boolean(preview);
  if(op==='preview'&&next){
    const account=next.accounts[view.scope-1];
    for(const e of account?.events.slice(view.changes.start??account.events.length)??[]){
      if(e.kind==='trade'&&!tradingDay(e.day))throw Error('成交日期不是交易日，请检查券商记录。');
    }
    if(pending.size>=12)pending.delete(pending.keys().next().value);
    const token=randomUUID();
    pending.set(token,{stamp,before:digest(saved??null),expires:Date.now()+300000,next,scope:view.scope,changes:view.changes});
    view.token=token;
  }
  return view;
}
