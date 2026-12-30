import {levels,rules} from './rules.mjs';
import {following} from './calendar.mjs';
export {rules};
export const swing=Object.freeze({atrMultiple:2,maxLoss:5,activate:10,trail:4});
const mean = values => values.reduce((sum,x)=>sum+x,0)/values.length;
const clip = n => Math.max(0,Math.min(100,Math.round(n)));
const price = n => Math.round((n+1e-8)*100)/100;
const move = (a,b) => 100*(a/b-1);

// Columns 6–8, when present, are amount, turnover and the exchange's reference close.
// Rebase only on events already known at this signal's close.
export function adjusted(bars) {
  let factor=1;
  const result=Array(bars.length);
  for (let i=bars.length-1;i>=0;i--) {
    const [date,o,c,h,l,v,,,reference]=bars[i];
    result[i]=[date,o*factor,c*factor,h*factor,l*factor,v];
    if (i && reference>0) factor*=reference/bars[i-1][2];
  }
  return result;
}
function signal(bars,i) {
  // Most windows have no corporate action. Keep chronological summation order
  // and rebase only the affected windows, never using a later adjustment.
  let window=bars,end=i;
  for(let j=i;j>i-19;j--){
    if(bars[j][8]>0&&bars[j][8]!==bars[j-1][2]){
      window=adjusted(bars.slice(i-19,i+1));end=19;break;
    }
  }
  const [,open,close,high,low,volume]=window[end];
  let sum=0,recent=0,range=0,priorVolume=0;
  for(let j=end-19;j<=end;j++){
    const bar=window[j];
    sum+=bar[2];
    if(j>end-5)recent+=bar[2];
    if(j>=end-5&&j<end)priorVolume+=bar[5];
    if(j>end-14){
      const prev=window[j-1][2];
      range+=Math.max(bar[3],prev)-Math.min(bar[4],prev);
    }
  }
  const ma5=recent/5,ma20=sum/20,atr=range/14,volRatio=volume/(priorVolume/5);
  const buy=price(close-Math.max(.01,.25*atr));
  const gain=move(close,window[end-5][2]),atrPct=100*atr/close,change=move(close,window[end-1][2]);
  const valid=close>open && change>=.19 && change<6.01 && close>ma20 && high>low && atrPct<=4 && gain<=8 && buy>0;
  return {buy,ma5,ma20,atr,volRatio,gain,atrPct,valid};
}

export function entry(bar,limit,previous) {
  if (!bar || bar[5]<=0 || bar[4]>limit || bar[3]===bar[4]) return null;
  if (bar[8]>0 && Math.abs(bar[8]-previous)>.005) return null;
  return Math.min(bar[1],limit);
}
const ceilCent=value=>Math.ceil(value*100-1e-8)/100;
export function swingLevels(cost,atr,peak=0){
  if(!(Number.isFinite(cost)&&cost>0&&Number.isFinite(atr)&&atr>0))throw Error('缺少有效成交成本或信号日 ATR');
  const upper=ceilCent(cost*(1+swing.activate/100));
  const initial=ceilCent(Math.max(cost*(1-swing.maxLoss/100),cost-swing.atrMultiple*atr));
  const tracking=peak>=upper-1e-8;
  const lower=tracking?Math.max(initial,ceilCent(peak*(1-swing.trail/100))):initial;
  return {upper,lower,tracking};
}

// A new high cannot raise today's stop retroactively. For a limit fill after
// the open, the day's high may precede the fill, so only the close is certain.
export function swingExit(bar,position){
  if(!bar||!(bar[5]>0))return null;
  const {cost,age,fill,atr}=position;
  const [,open,close,high,low]=bar;
  const {lower,tracking}=swingLevels(cost,atr*cost/fill,(position.peakRatio||0)*cost);
  if(age>=2&&high!==low){
    if(low<=lower)return {reason:tracking?'trail':'loss',sell:Math.min(open,lower),stop:lower};
    if(age>=rules.holding)return {reason:'timeout',sell:close};
  }
  const observed=age===1&&open>fill?close:high;
  position.peakRatio=Math.max(position.peakRatio||1,observed/cost);
  return null;
}
export function exitOrder(bar,cost,age,netTarget=false,fee=rules.fee) {
  if (!bar || age<2 || bar[3]===bar[4] || bar[5]<=0) return null;
  const [,open,close,high,low]=bar;
  const targets=levels(cost);
  const lower=targets.lower;
  // Sensitivity test only: require a full 10% gain after the assumed round trip.
  const upper=netTarget ? Math.ceil(cost*(110+fee)-1e-8)/100 : targets.upper;
  if (open<=lower) return {reason:'loss',sell:open};
  if (open>=upper) return {reason:'profit',sell:open};
  if (low<=lower) return {reason:'loss',sell:lower,ambiguous:high>=upper};
  if (high>=upper) return {reason:'profit',sell:upper};
  if (age>=rules.holding) return {reason:'timeout',sell:close};
  return null;
}
// Count market sessions, not stock bars: a suspension can omit individual rows.
// Old snapshots without a benchmark calendar use the local exchange calendar.
function sessionDistance(from,to,sessions){
  const a=sessions?.get(from),b=sessions?.get(to);
  if(a!=null&&b!=null)return b-a;
  if(sessions?.size&&from>=sessions.keys().next().value)return 0;
  if(!/^\d{4}-\d\d-\d\d$/.test(from))return 1;
  if(!(to>from)||!Number.isFinite(Date.parse(to)))return 0;
  let n=1,day=following(from).toISOString().slice(0,10);
  while(day<to){day=following(day).toISOString().slice(0,10);n++}
  return day===to?n:0;
}
export function simulate(bars,i,sessions) {
  if (i<19 || i+1>=bars.length) return null;
  const today=bars[i];
  if(today[2]<=today[1]||today[3]<=today[4])return null;
  if(!(today[8]>0)){
    const change=move(today[2],bars[i-1][2]);
    if(change<.19||change>=6.01)return null;
  }
  const sig=signal(bars,i);
  if (!sig.valid) return null;
  const bar=bars[i+1],fill=entry(bar,sig.buy,bars[i][2]);
  if (!fill || sessionDistance(today[0],bar[0],sessions)!==1) return null;
  let cost=fill,age=1;
  for (let j=i+2;j<bars.length;j++) {
    const row=bars[j];
    const elapsed=sessionDistance(bars[j-1][0],row[0],sessions);
    if(elapsed<=0)return null;
    if (row[8]>0) cost*=row[8]/bars[j-1][2];
    age+=elapsed;
    const exit=exitOrder(row,cost,age);
    if (exit) return {date:bar[0],fill,day:move(bar[2],fill),exit:row[0],age,...exit,next:move(exit.sell,cost)-rules.fee};
  }
  return {date:bar[0],fill,reason:'open'};
}
export function currentSignal(bars) {
  return bars?.length>=30 ? signal(bars,bars.length-1) : null;
}
export function analyse(bars,current,sessions) {
  if (!bars || bars.length<30) return null;
  const last=bars.length-1;
  current??=signal(bars,last);
  const trades=[];
  for (let i=Math.max(20,last-240);i<last;i++) {
    const trade=simulate(bars,i,sessions);
    if (!trade) continue;
    if (trade.reason==='open') break;
    trades.push(trade);
    // The next signal may only be formed after this trade has exited.
    while(bars[i+1][0]!==trade.exit)i++;
  }
  const n=trades.length;
  const hits=trades.filter(t=>t.reason==='profit').length;
  const stops=trades.filter(t=>t.reason==='loss').length;
  const net=n?mean(trades.map(t=>t.next)):0;
  const returns=trades.map(t=>t.next).sort((a,b)=>a-b);
  const withoutBest=n>1?mean(returns.slice(0,-1)):null;
  return {...current,trades:trades.reverse(),hits,stops,net,withoutBest,eligible:false};
}

export function rank(plan,history) {
  const analysis={}, ranked=[];
  const sessions=plan.sessionDates&&new Map(plan.sessionDates.map((date,i)=>[date,i]));
  for (const stock of plan.pool) {
    const bars=history[stock.id],bar=bars?.at(-1);
    if (!bar || bar[0]!==plan.date || Math.abs(bar[2]-stock.close)>.006 || bars.length<120) continue;
    const turnover=bar[5]*10000/stock.shares;
    // Lots times the day's low give a conservative lower bound in yuan.
    if (!(bar[4]*bar[5]*100>=2e8) || !(turnover>=.35 && turnover<15)) continue;
    const current=signal(bars,bars.length-1);
    if(!current.valid)continue;
    const stats=analyse(bars,current,sessions);
    analysis[stock.id]=stats;
    const n=stats.trades.length;
    if (n<rules.minSamples || stats.net<=0 || stats.stops*2>n) continue;
    // Shrink sparse target/stop counts toward one third each before scoring.
    const factors=[clip(150*(stats.hits+2)/(n+6)),clip(100-100*(stats.stops+2)/(n+6)),
      clip(60+move(stats.ma5,stats.ma20)*5+Math.min(stats.gain,6)*2),clip(55+stock.strength*18),
      clip(50+Math.min(stock.growth,40)+Math.min(stock.revenueGrowth,20)/2),clip(115-12*stats.atrPct)];
    const score=price(factors.reduce((sum,value,i)=>sum+value*[.30,.25,.15,.10,.10,.10][i],0));
    Object.assign(stats,{factors,score,sector:stock.sector,strength:stock.strength,growth:stock.growth,pe:stock.pe,period:stock.period,disclosed:stock.disclosed,...levels(stats.buy)});
    if (score>=rules.minScore && (plan.risk.cap>0||plan.risk.originalCap>0)) ranked.push(stock.id);
  }
  const original=[...ranked].sort((a,b)=>analysis[b].score-analysis[a].score || a.localeCompare(b));
  ranked.sort((a,b)=>analysis[a].atrPct-analysis[b].atrPct || a.localeCompare(b));
  return {analysis,ranked,original};
}

export function selectPicks(plan,{analysis,ranked,original},robust=false,legacy=false) {
  const picks=[],sectors=new Set();
  const cap=legacy?plan.risk.originalCap??plan.risk.cap:plan.risk.cap;
  for (const id of legacy?original??ranked:ranked) {
    const a=analysis[id];
    if (!cap || plan.notices?.[id]!=='clear' || sectors.has(a.sector)) continue;
    if(!legacy&&plan.risk.trialSectors&&!plan.risk.trialSectors.some(s=>s.sector===a.sector))continue;
    if(robust&&!(a.withoutBest>0))continue;
    sectors.add(a.sector);
    picks.push(id);
    if (picks.length===rules.maxPicks) break;
  }
  return picks;
}

// A live screen owns an immutable history. Backtests consume rank() directly.
// Notices and position sizes do not affect ranking, only selection.
const prepared=new WeakMap();
const rankingKey=plan=>JSON.stringify([plan.date,plan.sessionDates,plan.pool,plan.risk.cap>0||plan.risk.originalCap>0]);
export function prepareRanking(plan,history) {
  for(const [id,rows] of Object.entries(history)){
    history[id]=Object.freeze(rows.map(row=>Object.freeze(row.slice())));
  }
  Object.freeze(history);
  const ranking=rank(plan,history);
  for(const stats of Object.values(ranking.analysis)){
    for(const trade of stats.trades)Object.freeze(trade);
    Object.freeze(stats.trades);
    if(stats.factors)Object.freeze(stats.factors);
    Object.freeze(stats);
  }
  Object.freeze(ranking.analysis);
  Object.freeze(ranking.ranked);
  Object.freeze(ranking.original);
  prepared.set(history,{key:rankingKey(plan),ranking});
  return Object.freeze(ranking);
}

export function report(data) {
  const plan=data.plan;
  if (!plan || plan.date!==data.date) return {...data,picks:[],analysis:{},strategy:{problem:'等待核验当日基准、财报、行业和公告',cap:0}};
  const saved=prepared.get(data.history);
  const ranking=saved&&saved.key===rankingKey(plan)?saved.ranking:rank(plan,data.history);
  const analysis={...ranking.analysis},ranked=ranking.ranked;
  const picks=selectPicks(plan,ranking);
  for(const id of picks){
    const a=analysis[id];
    analysis[id]={...a,...swingLevels(a.buy,a.atr),eligible:true,weight:plan.risk.cap/rules.maxPicks};
  }
  const strategy={...plan.risk,swing,originalPicks:selectPicks(plan,ranking,false,true),
    total:plan.total,covered:plan.covered,quality:plan.quality,sectorPass:plan.sectorPass,
    robustPicks:selectPicks(plan,ranking,true),
    scanned:plan.risk.trialSectors?plan.pool.filter(s=>plan.risk.trialSectors.some(g=>g.sector===s.sector)).length:plan.pool.length,
    ranked:plan.risk.cap?ranked.length:0,missing:plan.missing||0,problem:plan.problem,
    alerts:ranked.filter(id=>plan.notices?.[id]==='risk').length,unknown:ranked.filter(id=>plan.notices?.[id]==null).length,
    allocation:picks.length*plan.risk.cap/rules.maxPicks, rules};
  return {...data,analysis,picks,strategy};
}
