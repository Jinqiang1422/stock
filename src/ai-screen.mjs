import {Worker, workerData, parentPort, isMainThread} from 'node:worker_threads';
import {readReplay, sessions, valuations} from './history.mjs';
import {shortlistForDate, loadReports, reportKeys} from './strategy.mjs';
import {pathTo} from './market.mjs';
import {readJson,saveJson} from './research.mjs';
import {revision} from './snapshots.mjs';
import {createHash} from 'node:crypto';

const horizon=5, lag=horizon+1, training=120, validation=60, lookback=20;
const historySize=lookback-1+training+lag-1+validation+lag;
const factors=['归母净利同比','营收同比','滚动市盈率','流通市值','行业领先幅度','当日涨跌','5 日涨跌','20 日涨跌','20 日波动率'];
const mean=a=>a.length?a.reduce((s,x)=>s+x,0)/a.length:null;
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);

// Centered cross-sectional ranks in [-1,1], with average ranks for ties.
export function ranks(values){
  const order=values.map((_,i)=>i).sort((a,b)=>values[a]-values[b]);
  const result=[];
  for(let i=0,j;i<order.length;i=j){
    j=i+1;
    while(j<order.length&&values[order[j]]===values[order[i]])j++;
    const rank=order.length===1?0:(i+j-1)/(order.length-1)-1;
    for(let k=i;k<j;k++)result[order[k]]=rank;
  }
  return result;
}
export function rankIC(predicted,observed){
  const x=ranks(predicted),y=ranks(observed),scale=Math.sqrt(dot(x,x)*dot(y,y));
  return scale?dot(x,y)/scale:null;
}

// Zero-intercept ridge on centered ranks. Solve the small positive definite system by Cholesky.
export function ridge(rows,penalty){
  const n=rows[0].x.length;
  const L=Array.from({length:n},()=>Array(n).fill(0)),b=Array(n).fill(0);
  for(const {x,y} of rows)for(let i=0;i<n;i++){
    b[i]+=x[i]*y;
    for(let j=0;j<=i;j++)L[i][j]+=x[i]*x[j];
  }
  for(let i=0;i<n;i++){
    L[i][i]+=penalty;
    for(let j=0;j<=i;j++){
      for(let k=0;k<j;k++)L[i][j]-=L[i][k]*L[j][k];
      L[i][j]=i===j?Math.sqrt(L[i][j]):L[i][j]/L[j][j];
      if(i!==j)b[i]-=L[i][j]*b[j];
    }
    b[i]/=L[i][i];
  }
  for(let i=n-1;i>=0;i--){
    for(let j=i+1;j<n;j++)b[i]-=L[j][i]*b[j];
    b[i]/=L[i][i];
  }
  return b;
}
function compound(changes){
  if(!changes.every(v=>Number.isFinite(v)&&v>-100))return null;
  return 100*(changes.reduce((p,v)=>p*(1+v/100),1)-1);
}
export function features(pool,history){
  const rows=[];
  for(const s of pool){
    const changes=history.map(day=>day.get(s.id.slice(2)));
    const gain=compound(changes);
    if(history.length!==lookback||gain===null||!Number.isFinite(s.cap)||s.cap<=0)continue;
    const avg=mean(changes),vol=Math.sqrt(mean(changes.map(v=>(v-avg)**2)));
    const raw=[s.growth,s.revenueGrowth,s.pe,s.cap/1e8,s.strength,s.pct,compound(changes.slice(-5)),gain,vol];
    // All rows use the same 20 market sessions. A constant return series has no defined correlation.
    const direction=vol>0&&changes.some(v=>v!==changes[0])?changes.map(v=>(v-avg)/(Math.sqrt(lookback)*vol)):null;
    if(raw.every(Number.isFinite))rows.push({id:s.id,sector:s.sector,raw,close:s.close,disclosed:s.disclosed,direction});
  }
  const columns=factors.map((_,i)=>ranks(rows.map(r=>r.raw[i])));
  return rows.map((row,i)=>({...row,x:columns.map(c=>c[i])}));
}
export function label(day,changes){
  // t+1 close to t+6 close, excluding the t+1 move. Never fill a missing bar.
  if(changes.length!==lag)throw Error('标签区间不完整');
  for(const row of day.rows){
    const series=changes.map(d=>d.get(row.id.slice(2)));
    row.outcome=Number.isFinite(series[0])?compound(series.slice(1)):null;
  }
  const complete=day.rows.filter(r=>r.outcome!==null);
  if(complete.length<10||complete.length<day.rows.length*.9)return;
  const y=ranks(complete.map(r=>r.outcome));
  day.examples=complete.map((r,i)=>({x:r.x,y:y[i]}));
}
export function train(days,index){
  if(index<lag)return null;
  const mature=days.slice(Math.max(0,index-lag-training+1),index-lag+1).filter(d=>d.examples?.length);
  if(mature.length<80)return null;
  const rows=mature.flatMap(d=>d.examples);
  const midpoint=index-lag-training/2+1;
  const half=start=>{
    const valid=days.slice(Math.max(0,start),start+training/2).filter(d=>d.examples?.length);
    if(valid.length<40)return null;
    const sample=valid.flatMap(d=>d.examples);
    return {start:valid[0].date,end:valid.at(-1).date,days:valid.length,weights:ridge(sample,sample.length*.05)};
  };
  return {weights:ridge(rows,rows.length*.05),halves:[half(midpoint-training/2),half(midpoint)],samples:rows.length,days:mature.length,
    start:mature[0].date,end:mature.at(-1).date};
}
function ordered(rows,model){
  return rows.map(row=>({...row,score:dot(row.x,model.weights)}))
    .sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id));
}
export function diverse(rows){
  const sectors=new Set(),result=[];
  for(const row of rows){
    if(!row.sector||sectors.has(row.sector))continue;
    result.push(row);sectors.add(row.sector);
    if(result.length===3)break;
  }
  return result;
}
const leaders=rows=>diverse(rows.filter(row=>row.score>0));
export const correlationLimit=.7;
export function stableLeaders(rows,model){
  const picks=[],rejected=[];
  const ready=model.halves?.length===2&&model.halves.every(Boolean);
  if(!ready)return {ready:false,picks,rejected};
  for(const row of rows){
    if(!(row.score>0)||!row.sector||picks.some(s=>s.sector===row.sector))continue;
    const scores=model.halves.map(m=>dot(row.x,m.weights));
    const reject=reason=>rejected.push({id:row.id,reason});
    if(!scores.every(s=>s>0)){reject('分段评分未同时为正');continue}
    if(!row.direction){reject('波动不足，无法核对联动');continue}
    const correlations=picks.map(s=>dot(s.direction,row.direction));
    const maxCorrelation=picks.length?Math.max(...correlations):null;
    if(maxCorrelation!==null&&(!Number.isFinite(maxCorrelation)||maxCorrelation>=correlationLimit)){
      reject('与已选股票联动过高');continue;
    }
    picks.push({...row,scores,maxCorrelation});
    if(picks.length===3)break;
  }
  return {ready:true,picks,rejected};
}
export function validate(days){
  const trials=[],groups=Array.from({length:horizon},()=>[]);
  for(let i=Math.max(0,days.length-lag-validation);i<days.length-lag;i++){
    const day=days[i],model=train(days,i);
    if(!model||!day.examples)continue;
    const all=ordered(day.rows,model),top=leaders(all);
    const lowVol=diverse([...all].sort((a,b)=>a.raw[8]-b.raw[8]||a.id.localeCompare(b.id)));
    // Never replace an unavailable winner with a lower-ranked stock after the fact.
    if(top.length!==3||![...top,...lowVol].every(r=>Number.isFinite(r.outcome)))continue;
    const valid=all.filter(r=>Number.isFinite(r.outcome));
    const ic=rankIC(valid.map(r=>r.score),valid.map(r=>r.outcome));
    if(ic===null)continue;
    const stable=stableLeaders(all,model).picks;
    const comparable=stable.length===3&&stable.every(r=>Number.isFinite(r.outcome));
    trials.push({date:day.date,entry:days[i+1].date,exit:days[i+lag].date,ic,
      stable:comparable?mean(stable.map(r=>r.outcome)):null,stableIds:stable.map(r=>r.id),
      top:mean(top.map(r=>r.outcome)),pool:mean(valid.map(r=>r.outcome)),lowVol:mean(lowVol.map(r=>r.outcome)),
      benchmark:100*(days[i+lag].close/days[i+1].close-1),size:valid.length,
      ids:top.map(r=>r.id)});
    // Use the original session index, including skipped signals, to keep windows disjoint within each group.
    groups[(days.length-lag-1-i)%horizon].push(trials.at(-1));
  }
  const avg=key=>mean(trials.map(t=>t[key]));
  const paired=trials.filter(t=>Number.isFinite(t.stable));
  const pairedMean=key=>mean(paired.map(t=>t[key]));
  const comparison={n:paired.length,first:paired[0]?.date,last:paired.at(-1)?.date,
    changed:paired.filter(t=>[...t.ids].sort().join()!==[...t.stableIds].sort().join()).length,
    losses:paired.filter(t=>t.stable<t.top).length,stable:pairedMean('stable'),original:pairedMean('top'),lowVol:pairedMean('lowVol'),
    pool:pairedMean('pool'),benchmark:pairedMean('benchmark'),wins:paired.filter(t=>t.stable>t.top).length,
    cohorts:groups.map(group=>{
      const common=group.filter(t=>Number.isFinite(t.stable));
      return {n:common.length,delta:mean(common.map(t=>t.stable-t.top))};
    })};
  return {trials,comparison,possible:validation,ic:avg('ic'),top:avg('top'),pool:avg('pool'),lowVol:avg('lowVol'),benchmark:avg('benchmark'),
    spread:mean(trials.map(t=>t.top-t.pool)),wins:trials.filter(t=>t.top>t.pool).length,
    cohorts:groups.map((rows,offset)=>({offset,n:rows.length,first:rows[0]?.entry??null,last:rows.at(-1)?.exit??null,
      wins:rows.filter(t=>t.top>t.lowVol).length,delta:mean(rows.map(t=>t.top-t.lowVol))}))};
}

async function inputs(date,fill){
  if(fill){
    const calendar=await sessions(date,historySize+59);
    await loadReports(calendar[lookback-1].date,date);
    for(const d of calendar.slice(-historySize))await valuations(d.date);
  }
  const calendar=(await readReplay('benchmark-'+date)).slice(-historySize-59);
  if(calendar.length!==historySize+59||calendar.at(-1).date!==date||calendar.some((d,i)=>
    !Number.isFinite(d.close)||d.close<=0||(i&&calendar[i-1].date>=d.date)))throw Error('基准日期或覆盖不足');
  return calendar;
}
async function build(date,calendar,section){
  const reports=await loadReports(calendar[lookback-1].date,date,true,readReplay);
  const days=[],window=[];
  for(let i=59;i<calendar.length;i++){
    const d=calendar[i],values=d.date===date&&section?section:await readReplay('values-'+d.date);
    const changes=new Map(),seen=new Set();
    for(const v of values){
      if(!v.TRADE_DATE.startsWith(d.date)||seen.has(v.SECURITY_CODE))throw Error('历史截面日期或代码异常');
      seen.add(v.SECURITY_CODE);
      if(v.CLOSE_PRICE>0)changes.set(v.SECURITY_CODE,v.CHANGE_RATE);
    }
    if(changes.size<4000)throw Error('历史截面覆盖不足');
    window.push(changes);
    if(window.length>lookback)window.shift();
    if(window.length<lookback)continue;
    const {pool}=shortlistForDate(d.date,values,reports,calendar.slice(i-59,i+1).map(s=>s.close));
    days.push({...d,rows:features(pool,window)});
    if(days.length>lag)label(days.at(-lag-1),window.slice(-lag));
  }
  const model=train(days,days.length-1);
  if(!model)throw Error('有效训练日不足 80 天');
  return {model,validation:validate(days),rows:ordered(days.at(-1).rows,model)};
}

export function observation(snapshot,{rows,model,validation}){
  const {date,plan,stocks}=snapshot;
  if(plan?.date!==date||!Array.isArray(plan.pool))throw Error('初筛日期不一致');
  const quotes=new Map(stocks.map(s=>[s.id,s])),pool=new Map(plan.pool.map(s=>[s.id,s]));
  const counts={pool:pool.size,features:0,quotes:0,risk:0,liquid:0};
  const stable=stableLeaders(rows,model),stableById=new Map(stable.picks.map(r=>[r.id,r]));
  const eligible=[],selected=new Set(leaders(rows).map(r=>r.id)),excluded=[],filtered=[],removed=[];
  for(const row of rows){
    const s=pool.get(row.id),q=quotes.get(row.id);
    if(!s||s.sector!==row.sector||!s.disclosed||s.disclosed>=date||s.disclosed!==row.disclosed||s.close!==row.close)continue;
    counts.features++;
    const exclude=reason=>{
      if(selected.has(s.id))excluded.push({id:s.id,reason});
      if(stableById.has(s.id))removed.push({id:s.id,reason});
    };
    if(!q||![q.close,q.low,q.amount,q.volume,q.turn].every(Number.isFinite)||q.low<=0||q.low>q.close||
       Math.abs(q.close-s.close)>.006||q.volume<=0||/ST|退|^[NC]/i.test(q.name)){
      exclude('行情或交易状态无法确认');continue;
    }
    counts.quotes++;
    if(plan.notices?.[s.id]==='risk'){counts.risk++;exclude('公告风险');continue}
    if(q.amount<20000||q.turn<.35||q.turn>=15){
      exclude([q.amount<20000?'成交额不足 2 亿元':'',q.turn<.35||q.turn>=15?'换手率超出范围':''].filter(Boolean).join('、'));
      continue;
    }
    counts.liquid++;
    if(!selected.has(s.id)&&!stableById.has(s.id))continue;
    const contributions=row.raw.map((value,i)=>({name:factors[i],value,impact:row.x[i]*model.weights[i]}));
    const candidate={id:s.id,sector:s.sector,rank:counts.features,amount:q.amount/10000,turn:q.turn,low:q.low,
      disclosed:s.disclosed,period:s.period,clear:plan.notices?.[s.id]==='clear',contributions};
    if(selected.has(s.id))eligible.push(candidate);
    if(stableById.has(s.id)){
      const {scores,maxCorrelation}=stableById.get(s.id);
      filtered.push({...candidate,scores,maxCorrelation});
    }
  }
  const comparable=rows.length>=10&&counts.features===rows.length;
  return {date,counts,model,validation,comparable,excluded:comparable?excluded:[],candidates:comparable?eligible:[],
    stable:{ready:comparable&&stable.ready,limit:correlationLimit,candidates:comparable?filtered:[],
      excluded:comparable?[...stable.rejected.filter(s=>selected.has(s.id)),...removed]:[]}};
}

const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fitFile=pathTo('data/ai-fit.json');
async function signature(date,calendar,version){
  const keys=['benchmark-'+date,...calendar.slice(59).filter(d=>!version||d.date!==date).map(d=>'values-'+d.date),
    ...reportKeys(calendar[lookback-1].date,date).map(r=>r.key)];
  const files=[...keys.map(k=>pathTo('data/replay/'+k+'.gz')),
    ...['ai-screen','strategy','research','history'].map(name=>pathTo('src/'+name+'.mjs'))];
  return digest([date,version,calendar,await revision(files)]);
}

// Only the public-data fit is persisted. Apply quote, liquidity and notice checks on every request.
export async function reuseFit(file,key,trainFit,verify){
  const cached=await readJson(file).catch(()=>null);
  if(cached?.key===key&&cached.fit&&cached.check===digest([key,cached.fit])){
    if(await verify()!==key)throw Error('校验期间历史数据发生变化');
    return cached.fit;
  }
  const fit=await trainFit();
  if(await verify()!==key)throw Error('训练期间历史数据发生变化');
  await saveJson(file,{key,fit,check:digest([key,fit])}).catch(()=>console.warn('模型缓存写入失败，本次结果仍可用'));
  return fit;
}

// Decompress and train off the main thread to keep intraday monitoring responsive.
if(!isMainThread&&workerData?.aiScreen){
  const {date,fill,section,version}=workerData;
  try{
    const calendar=await inputs(date,fill);
    const verify=()=>signature(date,calendar,version);
    const key=await verify();
    const result=await reuseFit(fitFile,key,()=>build(date,calendar,section),verify);
    parentPort.postMessage({result,key,calendar});
  }catch(e){parentPort.postMessage({problem:e.code==='ENOENT'?'本机历史不连续，需要补齐行情及财报。':'历史数据不足或校验未通过，请核对行情和财报。'})}
}
let cached;
async function loadFit(snapshot,fill){
  const {date}=snapshot,version=snapshot.unified?snapshot.updated:null;
  if(!fill&&cached?.date===date){
    const {key,calendar,result}=cached;
    const current=await signature(date,calendar,version).catch(()=>null);
    if(current===key)return result;
  }
  const section=snapshot.unified?snapshot.stocks.map(s=>({
    SECURITY_CODE:s.id.slice(2),SECURITY_NAME_ABBR:s.name,TRADE_DATE:date,BOARD_NAME:s.sector,
    CLOSE_PRICE:s.close,CHANGE_RATE:s.pct,PE_TTM:s.pe,FREE_SHARES_A:s.shares
  })):null;
  const msg=await new Promise((resolve,reject)=>{
    const worker=new Worker(new URL(import.meta.url),{workerData:{aiScreen:true,date,fill,section,version},execArgv:[]});
    worker.once('message',m=>m.result?resolve(m):reject(Error(m.problem)));
    worker.once('error',()=>reject(Error('本机模型运行失败')));
    worker.once('exit',()=>reject(Error('模型任务已退出')));
  });
  cached={date,...msg};
  return msg.result;
}
const pending=new WeakMap();
export async function aiScreen(snapshot,fill=false){
  if(!pending.has(snapshot)){
    pending.set(snapshot,loadFit(snapshot,fill).finally(()=>pending.delete(snapshot)));
  }
  return observation(snapshot,await pending.get(snapshot));
}
