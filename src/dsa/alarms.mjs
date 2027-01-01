import {clock} from '../runtime.mjs';
import {following,inSession,tradingDay,calendarThrough} from '../calendar.mjs';
import {evaluate} from '../monitor.mjs';
import {closedSlot} from '../signals.mjs';
import {stockId,digest} from '../storage.mjs';

const validId=id=>typeof id==='string'&&/^(sh6|sz[03]|bj[498])\d{5}$/.test(id);
const now=ctx=>(ctx.now?.()??clock()).slice(0,19);
const positive=v=>Number.isFinite(v)&&v>0;
const key=r=>r.scope==='account'?'account:'+r.account:r.scope;
const stampMs=at=>Date.parse(at+'Z');
const localTime=ms=>new Date(ms).toISOString().slice(0,19);
const local='仅本机记录，未发送';
const prices=['above','below','up','down'];
const empty=()=>({version:1,seq:0,rules:[],last:{},marks:{},history:[],errors:[]});
let queue=Promise.resolve(),running=false;
function serialize(fn){
  const job=queue.then(fn);
  queue=job.catch(()=>{});
  return job;
}
async function read(store){
  const s=await store.load()??empty();
  if(s.version!==1||!Array.isArray(s.rules)||!Number.isSafeInteger(s.seq))throw Error('预警记录格式无效，未覆盖本地数据。');
  return structuredClone(s);
}
async function accounts(ctx){
  const state=await ctx.storage('dsa-accounts').load();
  if(state==null)return [];
  if(state.version!==1||!Array.isArray(state.accounts))throw Error('独立账户暂不可用。');
  return state.accounts;
}
function current(ctx){
  if(ctx.signal?.aborted||ctx.market&&ctx.market()!==ctx.snapshot)throw Error('行情或页面已切换，本次检查未记录。');
}
function watchList(input){
  if(!Array.isArray(input.watch)||input.watch.length>10000||!input.watch.every(validId))throw Error('请重新加载当前浏览器的自选列表。');
  return [...new Set(input.watch)];
}
function held(ctx){
  return ctx.monitor?.positions()?.filter(row=>validId(row.id)&&(row.qty==null||row.qty>0)).map(row=>row.id);
}
function buildRule(input,ctx,books){
  const {scope,period,direction}=input;
  if(!['single','watch','holdings','account'].includes(scope))throw Error('请选择预警范围。');
  if(!['live','daily','five'].includes(period))throw Error('请选择确认周期。');
  if(!Number.isInteger(input.cooldown)||input.cooldown<1||input.cooldown>1440)throw Error('冷却时间为 1 至 1440 分钟。');
  const rule={scope,period,direction,cooldown:input.cooldown};
  if(scope==='single'){
    if(!validId(input.symbol)||!ctx.stocks.has(input.symbol))throw Error('请选择快照中的沪深京股票。');
    rule.symbol=input.symbol;
  }else if(scope==='account'){
    if(!books.some(a=>a.id===input.account))throw Error('独立账户不存在。');
    rule.account=input.account;
  }
  if(period==='five'){
    if(scope!=='holdings'||!['hold','sell','add'].includes(direction))throw Error('五分钟确认只使用正式持仓的已结束技术信号。');
  }else{
    if(!prices.includes(direction)||!positive(input.threshold)||input.threshold>1000000)throw Error('价格或涨跌幅阈值须为正数。');
    rule.threshold=input.threshold;
  }
  return rule;
}
function daily(s,date,at){
  const day=at.slice(0,10);
  if(!tradingDay(date)||day>calendarThrough||date>day||date===day&&at.slice(11,16)<'15:00')return null;
  const next=following(date).toISOString().slice(0,10);
  if(at>=next+'T15:00'||!s||s.date&&s.date!==date||s.traded===false||!(s.traded===true||s.volume>0)||
     !positive(s.close)||!positive(s.previous)||!Number.isFinite(s.pct)||Math.abs(100*(s.close/s.previous-1)-s.pct)>.0001)return null;
  return {price:s.close,pct:s.pct,stamp:date+'T15:00:00'};
}
function live(q,id,at){
  if(!q||!/^\d{4}-\d\d-\d\dT\d\d:[0-5]\d:[0-5]\d$/.test(q.time)||!positive(q.previous)||
     !positive(q.price)||Math.abs(q.price*100-Math.round(q.price*100))>1e-6)return null;
  // Only the existing 15-second alert gate, never the ledger's cached valuation marks.
  const hit=evaluate({id,cost:q.previous,bought:at.slice(0,10)},q,at);
  return hit?{price:q.price,previous:q.previous,pct:+hit.pct.toFixed(8),stamp:q.time}:null;
}
function tapeQuote(tape,id,at,snapshot){
  const q=tape?.stocks?.[id];
  if(tape?.day!==at.slice(0,10)||tape.universeRevision&&tape.universeRevision!==snapshot.revision||
     tape.universeDate&&tape.universeDate!==snapshot.date||!q?.name||!positive(q.lots))return null;
  return live({...q,time:tape.day+'T'+q.time},id,at);
}
function observation(rule,id,env){
  const {ctx,at,tape,monitored}=env;
  if(rule.period==='daily'){
    const q=daily(ctx.stocks.get(id),ctx.snapshot.date,at);
    return q??{reason:'最近已结束交易日收盘未核验、停牌或行情过期'};
  }
  if(!inSession(at)||at.slice(0,10)>calendarThrough)return {reason:'不在已核验交易时段'};
  const row=rule.scope==='holdings'?monitored.get(id):null,quote=live(row?.quote,id,at);
  if(rule.period==='five'){
    const slot=closedSlot(at),t=row?.technical;
    if(!slot||!quote||quote.stamp<slot||t?.slot!==slot)return {reason:'缺少已确认五分钟信号或有效报价'};
    return {...quote,stamp:slot,hit:t.kind===rule.direction,value:t.label,reason:t.reason};
  }
  const publicQuote=tapeQuote(tape,id,at,ctx.snapshot);
  return (quote&&(!publicQuote||quote.stamp>publicQuote.stamp)?quote:publicQuote)??{reason:'缺少本轮有效报价、无成交或延迟超过 15 秒'};
}
function sourceFor(books,rules){
  const selected=new Set(rules.filter(r=>r.scope==='account').map(r=>r.account));
  return books.filter(a=>selected.has(a.id)).map(({id,events})=>({id,name:'独立账户',events}));
}
async function inspect(ctx,rules,simulation){
  const payload={date:ctx.snapshot.date};
  const needs=scope=>rules.some(r=>r.scope===scope);
  if(needs('watch'))payload.watch=watchList(ctx.input).map(id=>id.slice(2));
  const ids=needs('holdings')?held(ctx):null;
  if(ids)payload.holdings=ids.map(id=>id.slice(2));
  if(needs('account'))payload.accounts=sourceFor(await accounts(ctx).catch(()=>[]),rules);
  const {scopes}=rules.every(r=>r.scope==='single')?{scopes:{}}:await ctx.python('expand',payload);
  let monitored=new Map();
  if(needs('holdings')&&inSession(now(ctx))&&rules.some(r=>r.scope==='holdings'&&r.period!=='daily')&&ctx.monitor?.request){
    const status=await ctx.monitor.request({op:'status'}).catch(()=>null);
    monitored=new Map((status?.rows??[]).map(row=>[row.id,row]));
  }
  const data=ctx.flow?.live?.(),at=now(ctx);
  const env={ctx,at,monitored,tape:data?.phase==='active'?data.tape:null};
  const jobs=[],checks=[];
  for(const rule of rules){
    const codes=rule.scope==='single'?[rule.symbol.slice(2)]:scopes[key(rule)];
    const check={rule,at,rows:[],reason:codes?(codes.length?'':'当前范围没有股票'):'账户或持仓来源不可用'};
    const quotes={};
    for(const code of codes??[]){
      const id=stockId(code);
      if(!validId(id))throw Error('预警目标代码无效。');
      const q=observation(rule,id,env);
      check.rows.push({id,...q});
      if(q.stamp&&rule.period!=='five')quotes[code]=q;
    }
    if(Object.keys(quotes).length)jobs.push({id:rule.id,direction:rule.direction,threshold:rule.threshold,quotes});
    checks.push(check);
  }
  const {results}=jobs.length?await ctx.python('evaluate',{jobs}):{results:{}};
  const booksChanged=payload.accounts?.length&&digest(payload.accounts)!==digest(sourceFor(await accounts(ctx).catch(()=>[]),rules));
  const positionsChanged=needs('holdings')&&JSON.stringify(ids)!==JSON.stringify(held(ctx));
  for(const check of checks){
    if(check.rule.scope==='account'&&booksChanged||check.rule.scope==='holdings'&&positionsChanged){
      check.rows=[];check.reason='持仓已变化，请重新检查。';
    }
  }
  current(ctx);
  const end=now(ctx);
  for(const {rule,rows} of checks)for(const row of rows){
    if(!row.stamp){row.status='skipped';continue}
    if(rule.period!=='five'){
      const result=results[rule.id]?.[row.id.slice(2)];
      if(!result||result.failed||!Number.isFinite(result.value)){
        Object.assign(row,{status:'failed',reason:'上游计算未通过'});continue;
      }
      Object.assign(row,{hit:result.hit,value:result.value,reason:result.hit?'达到阈值':'未达到阈值'});
    }
    const still=rule.period==='daily'?daily(ctx.stocks.get(row.id),ctx.snapshot.date,end):
      rule.period==='five'?closedSlot(end)===row.stamp&&live(monitored.get(row.id)?.quote,row.id,end):
      live({...row,time:row.stamp},row.id,end);
    if(!still){Object.assign(row,{hit:false,status:'skipped',reason:'计算期间报价过期或确认周期已切换'});continue}
    row.status=row.hit?(simulation?'simulated':'triggered'):'miss';
  }
  return checks;
}
function record(state,check){
  const {at,rule,rows}=check;
  const marks=state.marks[rule.id]??={};
  const last=state.last[rule.id];
  const issues=new Set();
  for(const row of rows){
    if(row.status==='failed'||row.status==='skipped'){issues.add(row.reason);continue}
    const old=marks[row.id];
    if(!row.hit)continue;
    if(old&&(row.stamp<=old.stamp||at<old.until)){
      row.status='cooldown';row.until=old.until;
      row.reason=row.stamp<=old.stamp?'同一或更早观测已触发':'该股仍在冷却';continue;
    }
    row.until=localTime(stampMs(at)+rule.cooldown*60000);
    marks[row.id]={stamp:row.stamp,until:row.until};
    if(state.history.length>=500)state.history.pop();
    state.history.unshift({at,rule:rule.id,direction:rule.direction,period:rule.period,threshold:rule.threshold,
      id:row.id,value:row.value,stamp:row.stamp,until:row.until,notification:local});
  }
  for(const [id,mark] of Object.entries(marks))if(at>=mark.until&&mark.stamp.slice(0,10)<at.slice(0,10))delete marks[id];
  if(check.reason&&check.reason!=='当前范围没有股票')issues.add(check.reason);
  const error=[...issues].join('；');
  if(error&&error!==last?.error)state.errors.unshift({at,rule:rule.id,reason:error});
  const visible=rows.length<=100?rows:[...rows].sort((a,b)=>Number(!!b.hit)-Number(!!a.hit)).slice(0,100);
  state.last[rule.id]={at,rows:visible,count:rows.length,reason:check.reason,error};
  state.errors.length=Math.min(state.errors.length,100);
}
function due(rule,at,watch){
  if(!rule.enabled||watch!==(rule.scope==='watch')||at.slice(0,10)>calendarThrough)return false;
  if(rule.period==='daily')return tradingDay(at.slice(0,10))&&at.slice(11,16)>='15:00';
  return inSession(at);
}
async function poll(ctx,watch){
  const at=now(ctx);
  if(!inSession(at)&&!(tradingDay(at.slice(0,10))&&at.slice(11,16)>='15:00'))return {checked:0};
  const store=ctx.storage('dsa-alarms'),state=await read(store);
  let rules=state.rules.filter(r=>due(r,at,watch)&&
    (r.period!=='daily'||ctx.snapshot.date===at.slice(0,10)));
  const dailyVersions=new Map();
  if(rules.some(r=>r.period==='daily')){
    const books=rules.some(r=>r.period==='daily'&&r.scope==='account')?await accounts(ctx).catch(()=>[]):[];
    for(const rule of rules)if(rule.period==='daily'){
      const members=rule.scope==='watch'?watchList(ctx.input):rule.scope==='holdings'?held(ctx):
        rule.scope==='account'?sourceFor(books,[rule]):rule.symbol;
      dailyVersions.set(rule.id,digest([ctx.snapshot.date,ctx.snapshot.revision,members]));
    }
    rules=rules.filter(r=>!dailyVersions.has(r.id)||dailyVersions.get(r.id)!==state.last[r.id]?.confirmed);
  }
  if(!rules.length)return {checked:0};
  let checks;
  try{checks=await inspect(ctx,rules,false)}catch{
    current(ctx);
    checks=rules.map(rule=>({rule,at,reason:'数据源、持仓范围或本机预警计算发生变化，等待重试。',rows:[]}));
  }
  for(const check of checks){
    record(state,check);
    if(check.rule.period==='daily'&&(!check.reason||check.reason==='当前范围没有股票')&&check.rows.every(r=>r.status!=='failed'))state.last[check.rule.id].confirmed=dailyVersions.get(check.rule.id);
  }
  current(ctx);
  await store.save(state);
  return {checked:checks.length};
}
export async function tick(ctx){
  if(ctx.preview||running)return {checked:0};
  running=true;
  try{return await serialize(()=>poll(ctx,false))}finally{running=false}
}
export async function run(ctx){
  const {input,op}=ctx;
  if(op==='watch'){watchList(input);return serialize(()=>poll(ctx,true))}
  const store=ctx.storage('dsa-alarms');
  if(op==='status'){
    const state=await read(store),books=await accounts(ctx).catch(()=>null);
    return {rules:state.rules,last:state.last,history:state.history,errors:state.errors,
      accounts:books?.map(({id,name})=>({id,name}))??null,at:now(ctx),temporary:Boolean(ctx.preview)};
  }
  if(op==='test'){
    const state=await read(store);
    const rule=input.ruleId===undefined?{...buildRule(input,ctx,input.scope==='account'?await accounts(ctx):[]),id:0}:state.rules.find(r=>r.id===input.ruleId);
    if(!rule)throw Error('找不到此预警规则。');
    const [result]=await inspect(ctx,[rule],true);
    for(const row of result.rows)row.until=state.marks[rule.id]?.[row.id]?.until;
    return {...result,simulation:true,notification:'模拟不发送，不写历史，不改变冷却'};
  }
  if(!['create','enable','pause','remove'].includes(op))throw Error('未知的预警操作。');
  return serialize(async()=>{
    const state=await read(store);
    if(op==='create'){
      if(state.rules.length>=30)throw Error('最多保存 30 条预警规则。');
      const base=buildRule(input,ctx,input.scope==='account'?await accounts(ctx):[]);
      if(state.rules.some(r=>Object.keys(base).every(k=>r[k]===base[k])))throw Error('已有相同预警规则。');
      state.rules.push({...base,id:++state.seq,enabled:false});
    }else{
      const rule=state.rules.find(r=>r.id===input.ruleId);
      if(!rule)throw Error('规则已变化，请刷新。');
      if(op==='remove'){
        if(input.confirm!==true)throw Error('请确认删除本地规则。');
        state.rules=state.rules.filter(r=>r!==rule);
        delete state.last[rule.id];delete state.marks[rule.id];
      }else rule.enabled=op==='enable';
    }
    current(ctx);
    await store.save(state);
    return {saved:true};
  });
}
