import {existsSync,readFileSync} from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
import {gunzipSync} from 'node:zlib';
import {pathTo} from '../src/runtime.mjs';
import {stockId} from '../src/storage.mjs';
import {following} from '../src/calendar.mjs';
import {barKey} from '../src/history.mjs';
import {shortlistForDate,loadReports,screenPool,swingRisk,noticeStatus} from '../src/strategy.mjs';
import {policyTiming} from '../src/policy.mjs';
import {rank,selectPicks,currentSignal,adjusted,entry,rules} from '../src/model.mjs';
import {crossSection,observe,compound} from '../src/pulse.mjs';
import {portfolio,bookSummary} from '../src/backtest.mjs';

const start='2025-12-18',end='2026-12-18',first='2025-12-16',snapshot='2026-12-31';
const extra='research/20261231/public-input';
const mean=xs=>xs.length?xs.reduce((a,b)=>a+b,0)/xs.length:null;
const pct=(n,d)=>d?100*n/d:null;
const json=file=>JSON.parse(readFileSync(pathTo(file),'utf8'));

// Missing inputs must never fall through to the production cache's downloader.
function archive(){
  const supplements=new Set();
  function read(key){
    let file=pathTo(`data/replay/${key}.gz`);
    if(!existsSync(file)){
      file=pathTo(`${extra}/${key}.gz`);
      if(!existsSync(file))throw Error(`缺少本地档案 ${key}，未联网补取`);
      supplements.add(key);
    }
    return JSON.parse(gunzipSync(readFileSync(file)));
  }
  return {read,supplements};
}

function section(date,values){
  if(values.length<4000||values.some(v=>v.TRADE_DATE?.slice(0,10)!==date||!/^\d{6}$/.test(v.SECURITY_CODE)))
    throw Error(`${date} 估值档日期或范围异常`);
  const file=`data/pulse-${date}.json`,snap=existsSync(pathTo(file))?json(file):null;
  const day=crossSection(date,values.map(v=>{
    const id=stockId(v.SECURITY_CODE),close=v.CLOSE_PRICE,q=snap?.date===date&&snap.quotes?.[id];
    const [,high,amount,volume]=q&&Math.abs(q[0]-close)<.006?q:[];
    return {id,name:v.SECURITY_NAME_ABBR,sector:v.BOARD_NAME,close,pct:v.CHANGE_RATE,pe:v.PE_TTM,high,amount,volume};
  }));
  if(day.all.length<4000||new Set(values.map(v=>v.SECURITY_CODE)).size!==values.length)throw Error(`${date} 截面重复或覆盖不足`);
  return day;
}

function history(series,{id,close},date){
  const rows=series.get(id)?.filter(b=>b[0]<=date).slice(-280);
  return rows?.at(-1)?.[0]===date&&Math.abs(rows.at(-1)[2]-close)<=.006?rows:null;
}

async function formal(values,window,benchmark,reports,policy,series,read){
  const {date,close}=benchmark.at(-1),recent=benchmark.slice(-60);
  const plan=shortlistForDate(date,values,reports,recent.map(b=>b.close));
  plan.risk=policyTiming(plan.risk,recent,policy);
  plan.risk=await swingRisk(plan,recent.slice(-5,-1).map(b=>b.date),prior=>{
    const day=window.find(d=>d.date===prior);
    if(!day)throw Error(`缺少试仓前置截面 ${prior}`);
    return new Map([...day.sectors].map(([name,g])=>[name,{size:g.list.length,strength:g.pct-day.pct}]));
  });
  const {risk}=plan,picks=[];
  if(risk.cap){
    const bars={};
    for(const stock of screenPool(plan)){
      const {id}=stock;
      if(!series.has(id)){
        const rows=read(barKey(id,end));
        if(rows.some((r,i)=>i&&r[0]<=rows[i-1][0]||!r.slice(1,6).every(Number.isFinite)||
          r[4]<=0||r[3]<Math.max(r[1],r[2])||r[4]>Math.min(r[1],r[2])))throw Error(id+' 日线异常');
        series.set(id,rows);
      }
      bars[id]=history(series,stock,date);
      if(!bars[id])throw Error(`${date} ${id} 正式池缺日线或收盘不符`);
    }
    plan.sessionDates=benchmark.map(b=>b.date);
    const ranking=rank(plan,bars);
    plan.notices=Object.fromEntries(ranking.ranked.map(id=>[id,noticeStatus(read(`notices-${date}-${id}`),date)]));
    for(const id of selectPicks(plan,ranking)){
      const {name,sector,close:previous}=plan.pool.find(s=>s.id===id);
      const {buy:limit,atr,atrPct,score}=ranking.analysis[id];
      picks.push({id,name,sector,previous,limit,atr,atrPct,score,weight:risk.cap/rules.maxPicks});
    }
  }
  return {date,close,risk,picks,missing:0};
}

export function quality(date,pe,reports=[]){
  const f=reports.find(f=>f.disclosed&&f.disclosed<date&&f.period<date);
  if(!f||!Number.isFinite(Date.parse(f.period))||Date.parse(date)-Date.parse(f.period)>230*86400000||
    ![pe,f.profit,f.growth,f.revenueGrowth,f.cashPerShare].every(Number.isFinite))return null;
  return pe>0&&pe<=60&&f.profit>0&&f.growth>0&&f.revenueGrowth>=0&&f.cashPerShare>0;
}

// Previous closing high, in units of the signal close. No later adjustment factors.
export function previousHigh(window,id){
  if(window.length!==21)return null;
  let price=1,high=0;
  for(let i=20;i>0;i--){
    const move=window[i].stocks.get(id)?.pct;
    if(!Number.isFinite(move)||move<=-100)return null;
    price/=1+move/100;
    high=Math.max(high,price);
  }
  return high;
}

export function risingList(window,reports){
  const day=window.at(-1);
  return observe(window).sectors.filter(g=>g.hot).flatMap(g=>g.risers.map(({id,relative})=>{
    const stock=day.stocks.get(id);
    return {...stock,relative,highRatio:previousHigh(window,id),quality:quality(day.date,stock.pe,reports.get(id.slice(2)))};
  })).sort((a,b)=>b.relative-a.relative||a.id.localeCompare(b.id));
}

function top(rows){
  const seen=new Set(),list=[];
  for(const row of rows){
    if(seen.has(row.sector))continue;
    seen.add(row.sector);
    list.push(row);
    if(list.length===rules.maxPicks)break;
  }
  return list;
}

// The map grows only when A screens a name, never by enumerating end-of-period files.
export function alternatives(window,rows,risk,series){
  const gated=rows.filter(s=>risk.cap&&(!risk.trialSectors||risk.trialSectors.some(t=>t.sector===s.sector)));
  const highs=gated.filter(s=>s.highRatio>0&&s.highRatio<1-1e-8);
  const known=gated.filter(s=>series.has(s.id)),eligible=[];
  for(const stock of known){
    const {id,sector,name,close:previous}=stock;
    const bars=history(series,stock,window.at(-1).date);
    if(window.length!==21||!bars||bars.length<30||window.some((day,i)=>bars.at(i-window.length)[0]!==day.date))continue;
    const {atr}=currentSignal(bars);
    if(!(atr>0))continue;
    const resistance=Math.max(...adjusted(bars.slice(-21)).slice(0,-1).map(b=>b[2]));
    const retest=previous>resistance+1e-8?Math.floor(resistance*100+1e-8)/100:null;
    const rate=id.startsWith('bj')?30:/^(sh68|sz30)/.test(id)?20:10;
    const limit=Math.round(Math.round(previous*100)*(100+rate)/100)/100;
    eligible.push({id,name,sector,previous,atr,limit,retest,weight:risk.cap/rules.maxPicks,quality:stock.quality});
  }
  const breakout=eligible.filter(s=>s.retest>0);
  const pullback=picks=>picks.map(p=>({...p,limit:p.retest}));
  const Bx=top(breakout),Dx=top(breakout.filter(s=>s.quality));
  const D=gated.filter(s=>s.quality);
  return {
    groups:{Braw:rows,B:gated,D,Btop:top(gated),Dtop:top(D),Bhigh:top(highs),Dhigh:top(highs.filter(s=>s.quality))},
    counts:{known:known.length,eligible:eligible.length,Deligible:eligible.filter(s=>s.quality).length,
      breakout:breakout.length,unknown:gated.filter(s=>s.quality===null).length},
    picks:{B:top(eligible),Bx,Br:pullback(Bx),D:top(eligible.filter(s=>s.quality)),Dx,Dr:pullback(Dx)}
  };
}

// Entry baseline is the next close. Its own daily change is not part of the return.
export function label(ids,days){
  const moves=[];
  for(const id of ids){
    const path=days.map(day=>day.stocks.get(id)?.pct);
    if(path.every(Number.isFinite))moves.push(compound(path.slice(1)));
  }
  const avg=mean(moves),benchmark=100*(days.at(-1).close/days[0].close-1);
  return {n:moves.length,missing:ids.length-moves.length,avg,excess:avg===null?null:avg-benchmark};
}

export function markEvents(days,window){
  for(const h of [5,20]){
    const signal=days.at(-h-2);
    if(!signal)continue;
    const forward=window.slice(-h-1);
    signal.labels[h]=Object.fromEntries(Object.entries(signal.groups).map(([k,list])=>[k,label(list,forward)]));
  }
}

export function eventSummary(days){
  const results={};
  for(const name of Object.keys(days[0].groups)){
    const counts=days.map(d=>d.groups[name].length);
    const out=results[name]={signals:counts.reduce((a,b)=>a+b,0),dates:counts.filter(Boolean).length};
    out.unique=new Set(days.flatMap(d=>d.groups[name])).size;
    if(name==='Bhigh'||name==='Dhigh'){
      const obs=days.flatMap(d=>d.groups[name].map(id=>d.nextClose?.[id]));
      out.closeAtOrBelow=obs.filter(x=>x===true).length;
      out.closeUnknown=obs.filter(x=>x==null).length;
    }
    if(name==='Btop'||name==='Dtop'){
      out.sameAsRestricted=days.flatMap(d=>d.groups[name].filter(id=>d.picks[name[0]].some(p=>p.id===id))).length;
    }
    for(const h of [5,20]){
      const labels=days.flatMap(d=>d.labels[h]?.[name]??[]);
      const valid=labels.filter(x=>x.n);
      const n=labels.reduce((s,x)=>s+x.n,0),missing=labels.reduce((s,x)=>s+x.missing,0);
      out[h]={n,missing,immature:out.signals-n-missing,dates:valid.length,
        dayMean:mean(valid.map(x=>x.avg)),dayExcess:mean(valid.map(x=>x.excess)),
        positiveDays:pct(valid.filter(x=>x.avg>0).length,valid.length)};
      for(const base of ['A','B']){
        if(base===name)continue;
        const delta=days.flatMap(d=>{
          const pair=d.labels[h];
          return pair?.[base]?.n&&pair[name].n?[pair[name].avg-pair[base].avg]:[];
        });
        out[h]['vs'+base]={dates:delta.length,mean:mean(delta),wins:delta.filter(x=>x>0).length};
      }
    }
  }
  return results;
}

function environment(risk){
  return risk.trialSectors?'trial':String(risk.cap);
}

function simulate(days,series,fee=rules.fee){
  return portfolio(days,series,{dynamic:true,fee});
}

function summary(book){
  return {...bookSummary(book),pending:book.pending,missingEntry:book.missingEntryBars,missingHeld:book.suspended,
    costs:book.trades.reduce((s,t)=>s+t.quantity*t.fill*rules.fee/100,0),
    stops:book.stops,trails:book.hits,timeout:book.timeout,excess:book.excess};
}

function compare(days,series,detail){
  const split=Math.floor(days.length/2),books={};
  for(const name of Object.keys(days[0].picks)){
    const inputs=days.map(d=>({...d.formal,picks:d.picks[name]}));
    const book=simulate(inputs,series);
    const byRegime={},regimeAt=new Map();
    for(const [i,d] of inputs.entries()){
      const key=environment(d.risk);
      regimeAt.set(d.date,key);
      const group=byRegime[key]??={days:0,picks:0,orders:0,closed:0,pnl:0};
      group.days++;group.picks+=d.picks.length;group.orders+=book.decisions[i].orders.length;
    }
    for(const t of book.trades){
      const group=byRegime[regimeAt.get(t.signal)];
      group.closed++;group.pnl+=t.pnl;
    }
    const sensitivity=Object.fromEntries([0,.3,.5].map(fee=>[fee,simulate(inputs,series,fee).net]));
    const halves=[inputs.slice(0,split),inputs.slice(split)].map(part=>{
      const b=simulate(part,series);
      return {start:b.start,end:b.end,net:b.net,closed:b.trades.length,open:b.open,drawdown:b.drawdown,matched:b.matched,benchmark:b.benchmark};
    });
    const reasons={};
    for(const r of book.recommendations)if(!r.filled)reasons[r.reason]=(reasons[r.reason]??0)+1;
    books[name]={...summary(book),reasons,byRegime,sensitivity,halves};
    if(detail)Object.assign(books[name],{orders:book.recommendations,trades:book.trades,curve:book.curve});
  }
  return books;
}

export function paired(days,series,name){
  const savings=[];
  let signals=0,pending=0,missing=0,chase=0,pullback=0,gap=0;
  for(const [i,day] of days.entries())for(const p of day.picks[name]){
    signals++;
    const date=days[i+1]?.formal.date;
    if(!date){pending++;continue}
    const bar=series.get(p.id)?.find(b=>b[0]===date);
    if(!bar){missing++;continue}
    const open=entry(bar,p.limit,p.previous),limit=entry(bar,p.retest,p.previous);
    if(open)chase++;
    if(limit){pullback++;if(bar[1]<=p.retest)gap++}
    if(open&&limit)savings.push(100*(1-limit/open));
  }
  return {signals,pending,missing,chase,pullback,gap,both:savings.length,meanSaving:mean(savings)};
}

async function closingOverlap(read){
  const file='data/closing-flow.json';
  const pulse='data/pulse-'+snapshot+'.json';
  if(!existsSync(pathTo(file))||!existsSync(pathTo(pulse)))return null;
  const flow=json(file);
  if(!flow.closing||flow.day!==snapshot||flow.at?.slice(0,10)!==snapshot||
    !flow.revision||flow.revision!==json(pulse).revision||!flow.tracked?.net)return null;
  const dates=calendar(read,snapshot).slice(-21),reports=await loadReports(snapshot,snapshot,true,read);
  const rows=risingList(dates.map(({date})=>section(date,read('values-'+date))),reports);
  const net=Object.values(flow.tracked.net).filter(s=>s.quote.net>0&&s.rank<=10).map(s=>s.id);
  if(new Set(net).size!==10)return null;
  const C=rows.filter(s=>net.includes(s.id));
  return {at:flow.at,net:net.length,B:rows.length,C:C.length,D:rows.filter(s=>s.quality).length,E:C.filter(s=>s.quality).length};
}

function calendar(read,through){
  const days=read('benchmark-'+through);
  if(days.length<60||days.at(-1)?.date!==through||days.some((b,i)=>!Number.isFinite(b.close)||b.close<=0||i&&(b.date<=days[i-1].date||
    b.date>first&&following(days[i-1].date).toISOString().slice(0,10)!==b.date)))throw Error('基准日历缺口或乱序');
  return days;
}

function checkReference(book){
  const file='research/20261231/out/official.json';
  if(!existsSync(pathTo(file)))return null;
  const ref=json(file);
  if(ref.version!==4||ref.start!==start||ref.end!==end||ref.sessions!==book.sessions)throw Error('对照档版本或区间不符');
  const differences=[];
  for(const [i,d] of book.decisions.entries()){
    for(const key of ['date','cap','sectorTrial','picks','orders']){
      const saved=ref.decisions[i][key];
      if(!isDeepStrictEqual(d[key],saved))differences.push({date:d.date,key,saved,current:d[key]});
    }
    if(book.curve[i].net!==ref.curve[i].net)differences.push({date:d.date,key:'net'});
  }
  return {checked:book.sessions,differences};
}

export async function replay(detail=false){
  const {read,supplements}=archive(),index=calendar(read,end);
  const policy=read(`policy-v4-${index[0].date}-${end}`);
  if(policy.missing.length||policy.start!==index[0].date||policy.end!==end)throw Error('政策档案不完整');
  const reports=await loadReports(start,end,true,read);
  const series=new Map(),window=[],baseline=[],days=[];
  const counts={known:0,eligible:0,Deligible:0,breakout:0,unknown:0};
  for(const [i,{date,close}] of index.entries()){
    if(date<first)continue;
    const values=read('values-'+date);
    window.push({...section(date,values),close});
    if(window.length>21)window.shift();
    if(date<start)continue;
    const day=await formal(values,window,index.slice(0,i+1),reports,policy,series,read);
    baseline.push(day);
    if(window.length<21)continue;
    const prior=days.at(-1);
    if(prior){
      prior.nextClose={};
      for(const [id,high] of Object.entries(prior.highs)){
        const move=window.at(-1).stocks.get(id)?.pct;
        prior.nextClose[id]=Number.isFinite(move)?1+move/100<=high+1e-8:null;
      }
    }
    const rows=risingList(window,reports);
    const {groups,picks,counts:today}=alternatives(window,rows,day.risk,series);
    for(const k of Object.keys(counts))counts[k]+=today[k];
    groups.A=day.picks;
    const ids=Object.fromEntries(Object.entries(groups).map(([k,list])=>[k,list.map(s=>s.id)]));
    const highs=Object.fromEntries([...groups.Bhigh,...groups.Dhigh].map(s=>[s.id,s.highRatio]));
    days.push({formal:day,groups:ids,highs,labels:{},picks:{A:day.picks,...picks}});
    markEvents(days,window);
  }
  const full=simulate(baseline,series);
  const scope={first,start:days[0].formal.date,end,days:days.length,series:series.size,supplements:[...supplements],
    capital:full.capital,fee:rules.fee,...counts};
  const A={start,end,days:baseline.length,reference:checkReference(full),...summary(full)};
  const pairs={B:paired(days,series,'Bx'),D:paired(days,series,'Dx')};
  const events=eventSummary(days),books=compare(days,series,detail);
  const flow=await closingOverlap(read);
  return {scope,A,events,books,pairs,flow,...(detail?{days}:{})};
}

if(import.meta.main){
  const output=await replay(process.argv.includes('--detail'));
  console.log(JSON.stringify(output,null,2));
}
