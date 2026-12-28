import {levels,holdingDays} from './monitor.mjs';

export const rules = {holding:holdingDays, fee:0.15, minScore:65, minSamples:5, maxPicks:3};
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
export function exitOrder(bar,cost,age,netTarget=false) {
  if (!bar || age<2 || bar[3]===bar[4] || bar[5]<=0) return null;
  const [,open,close,high,low]=bar;
  const targets=levels(cost);
  const lower=targets.lower;
  // Sensitivity test only: require a full 10% gain after the assumed round trip.
  const upper=netTarget ? Math.ceil(cost*(110+rules.fee)-1e-8)/100 : targets.upper;
  if (open<=lower) return {reason:'loss',sell:open};
  if (open>=upper) return {reason:'profit',sell:open};
  if (low<=lower) return {reason:'loss',sell:lower,ambiguous:high>=upper};
  if (high>=upper) return {reason:'profit',sell:upper};
  if (age>=rules.holding) return {reason:'timeout',sell:close};
  return null;
}
export function simulate(bars,i) {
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
  if (!fill) return null;
  let cost=fill;
  for (let j=i+2;j<bars.length;j++) {
    const row=bars[j];
    if (row[8]>0) cost*=row[8]/bars[j-1][2];
    const exit=exitOrder(row,cost,j-i);
    if (exit) return {date:bar[0],fill,day:move(bar[2],fill),exit:row[0],age:j-i,...exit,next:move(exit.sell,cost)-rules.fee};
  }
  return {date:bar[0],fill,reason:'open'};
}
export function analyse(bars,current) {
  if (!bars || bars.length<30) return null;
  const last=bars.length-1;
  current??=signal(bars,last);
  const trades=[];
  for (let i=Math.max(20,last-240);i<last;i++) {
    const trade=simulate(bars,i);
    if (!trade) continue;
    if (trade.reason==='open') break;
    trades.push(trade);
    // The next signal may only be formed after this trade has exited.
    i+=trade.age-1;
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
  for (const stock of plan.pool) {
    const bars=history[stock.id],bar=bars?.at(-1);
    if (!bar || bar[0]!==plan.date || Math.abs(bar[2]-stock.close)>.006 || bars.length<120) continue;
    const turnover=bar[5]*10000/stock.shares;
    // Lots times the day's low give a conservative lower bound in yuan.
    if (!(bar[4]*bar[5]*100>=2e8) || !(turnover>=.35 && turnover<15)) continue;
    const current=signal(bars,bars.length-1);
    if(!current.valid)continue;
    const stats=analyse(bars,current);
    analysis[stock.id]=stats;
    const n=stats.trades.length;
    if (n<rules.minSamples || stats.net<=0 || stats.stops*2>n) continue;
    // Shrink sparse target/stop counts toward one third each before scoring.
    const factors=[clip(150*(stats.hits+2)/(n+6)),clip(100-100*(stats.stops+2)/(n+6)),
      clip(60+move(stats.ma5,stats.ma20)*5+Math.min(stats.gain,6)*2),clip(55+stock.strength*18),
      clip(50+Math.min(stock.growth,40)+Math.min(stock.revenueGrowth,20)/2),clip(115-12*stats.atrPct)];
    const score=price(factors.reduce((sum,value,i)=>sum+value*[.30,.25,.15,.10,.10,.10][i],0));
    Object.assign(stats,{factors,score,sector:stock.sector,strength:stock.strength,growth:stock.growth,pe:stock.pe,period:stock.period,disclosed:stock.disclosed,...levels(stats.buy)});
    if (score>=rules.minScore && plan.risk.cap>0) ranked.push(stock.id);
  }
  ranked.sort((a,b)=>analysis[b].score-analysis[a].score || a.localeCompare(b));
  return {analysis,ranked};
}

export function selectPicks(plan,{analysis,ranked},robust=false) {
  const picks=[],sectors=new Set();
  for (const id of ranked) {
    const a=analysis[id];
    if (!plan.risk.cap || plan.notices?.[id]!=='clear' || sectors.has(a.sector)) continue;
    if(robust&&!(a.withoutBest>0))continue;
    sectors.add(a.sector);
    picks.push(id);
    if (picks.length===rules.maxPicks) break;
  }
  return picks;
}

export function report(data) {
  const plan=data.plan;
  if (!plan || plan.date!==data.date) return {...data,picks:[],analysis:{},strategy:{problem:'等待核验当日基准、财报、行业和公告',cap:0}};
  const ranking=rank(plan,data.history),{analysis,ranked}=ranking;
  const picks=selectPicks(plan,ranking);
  for(const id of picks)Object.assign(analysis[id],{eligible:true,weight:plan.risk.cap/rules.maxPicks});
  const strategy={...plan.risk,total:plan.total,covered:plan.covered,quality:plan.quality,sectorPass:plan.sectorPass,
    robustPicks:selectPicks(plan,ranking,true),
    scanned:plan.pool.length,ranked:ranked.length,missing:plan.missing||0,problem:plan.problem,
    alerts:ranked.filter(id=>plan.notices?.[id]==='risk').length,unknown:ranked.filter(id=>plan.notices?.[id]==null).length,
    allocation:picks.length*plan.risk.cap/rules.maxPicks, rules};
  return {...data,analysis,picks,strategy};
}
