import {entry,exitOrder,swingExit,selectPicks,rules,swing} from './model.mjs';
import {candles,plans,evaluateDay,screenPool} from './strategy.mjs';
import {download} from './history.mjs';
import {pathTo} from './market.mjs';
import {saveJson} from './research.mjs';
import {priceIndex,reviewTrades,summarizeReviews} from './review.mjs';

const change=(value,base)=>100*(value/base-1);
const percent=(count,total)=>total?100*count/total:null;
const capital=1_000_000;

// The daily decision is taken after marking the book. Never recycle proceeds from
// today's exits to fund an order submitted at the previous close.
export function portfolio(days,series,options={}) {
  const {dynamic=false,netTarget=false,fee=rules.fee}=typeof options==="boolean"?{netTarget:options}:options;
  if(!Number.isFinite(fee)||fee<0)throw Error('往返成本必须为非负数');
  const positions=new Map(),trades=[],fills=[],recommendations=[],curve=[],decisions=[];
  const bars=priceIndex(series);
  let cash=capital,peak=capital,drawdown=0,equity=capital;
  let pending=[],unfilled=0,blocked=0,suspended=0;
  let matched=1;
  for (const day of days) {
    const {date,close,risk,picks}=day;
    for (const order of pending) {
      const bar=bars(order.id).get(date);
      const fill=entry(bar,order.limit,order.previous);
      if (!fill) {
        unfilled++;
        order.recommendation.status='未成交';
        order.recommendation.reason=bar?'未触及参考限价':'缺少买入日线';
        continue;
      }
      const minimum=order.id.startsWith('sh688')?200:100;
      const quantity=Math.floor(order.budget/order.limit/100)*100;
      if (quantity<minimum || quantity*fill>cash) {
        blocked++;
        order.recommendation.status='未成交';
        order.recommendation.reason=quantity<minimum?'资金不足以满足最低买入单位':'可用现金不足';
        continue;
      }
      cash-=quantity*fill;
      order.recommendation.status='持有中';
      order.recommendation.filled=true;
      order.recommendation.fill=fill;
      order.recommendation.quantity=quantity;
      const position={...order,date,quantity,fill,cost:fill,mark:fill,age:0};
      positions.set(order.id,position);
      fills.push({id:order.id,name:order.name,signal:order.signal,date,fill,quantity,status:'open'});
    }
    let invested=0;
    for (const p of positions.values()) {
      const bar=bars(p.id).get(date);
      p.age++;
      if (!bar) suspended++;
      if (bar && p.age>1 && bar[8]>0 && Math.abs(bar[8]-p.mark)>.005) {
        // Approximate dividend reinvestment using the known ex-date reference price.
        p.cost*=bar[8]/p.mark;
      }
      const exit=dynamic?swingExit(bar,p):exitOrder(bar,p.cost,p.age,netTarget,fee);
      const stake=p.quantity*p.fill;
      if (exit) {
        const net=change(exit.sell,p.cost)-fee;
        cash+=stake*(1+net/100);
        const trade={id:p.id,name:p.name,signal:p.signal,date:p.date,fill:p.fill,quantity:p.quantity,
          exit:date,age:p.age,...exit,net};
        trades.push(trade);
        fills.push({...trade,status:'closed'});
        p.recommendation.status='已平仓';
        p.recommendation.exit=date;
        p.recommendation.sell=exit.sell;
        p.recommendation.reason=exit.reason;
        p.recommendation.net=net;
        positions.delete(p.id);
      } else {
        if (bar) p.mark=bar[2];
        invested+=stake*p.mark/p.cost;
      }
    }
    equity=cash+invested;
    peak=Math.max(peak,equity);
    drawdown=Math.min(drawdown,change(equity,peak));
    // Reference: hold the previous close's equity allocation in the index for one day.
    const prior=curve.at(-1);
    if (prior) matched*=1+prior.exposure/100*(close/prior.close-1);
    curve.push({date,close,net:change(equity,capital),benchmark:change(close,days[0].close),
      matched:change(matched,1),exposure:100*invested/equity});
    pending=[];
    let room=Math.min(cash,equity*risk.cap/100-invested);
    const sectors=new Set([...positions.values()].map(p=>p.sector));
    for (const pick of picks) {
      const recommendation={signalDate:date,id:pick.id,name:pick.name,score:pick.score,reference:pick.limit,
        status:'未成交',filled:false,reason:'',net:null};
      recommendations.push(recommendation);
      const budget=Math.min(room,equity*pick.weight/100);
      if (positions.has(pick.id)||sectors.has(pick.sector)||budget<=0||positions.size+pending.length>=rules.maxPicks) {
        blocked++;
        recommendation.reason=positions.has(pick.id)?'已有该股票持仓':sectors.has(pick.sector)?'已有同行业持仓':budget<=0?'仓位额度不足':'组合持仓已达上限';
        continue;
      }
      recommendation.status='待成交';
      pending.push({...pick,budget,signal:date,recommendation});
      sectors.add(pick.sector);
      room-=budget;
    }
    const policy=[...new Set(risk.policy?.events.map(event=>event.kind))];
    decisions.push({date,cap:risk.cap,sectorTrial:Boolean(risk.trialSectors&&risk.cap),baseCap:risk.policy?.baseCap,policy,ranked:day.ranked,picks,
      orders:pending.map(p=>p.id),missing:day.missing});
  }
  for (const order of pending) {
    order.recommendation.status='待执行';
    order.recommendation.reason='回测区间结束';
  }
  for (const p of positions.values()) {
    fills.push({id:p.id,name:p.name,signal:p.signal,date:p.date,fill:p.fill,quantity:p.quantity,status:'open'});
  }
  const dates=days.map(day=>day.date);
  const reviewed=reviewTrades(trades,bars,dates);
  trades.splice(0,trades.length,...reviewed);
  const openReviews=reviewTrades([...positions.values()].map(p=>({id:p.id,name:p.name,signal:p.signal,date:p.date,fill:p.fill,quantity:p.quantity,status:'open'})),bars,dates);
  const review={summary:summarizeReviews(reviewed),trades:reviewed,open:openReviews};
  const closed=new Map(trades.map(t=>[t.signal+t.id,t]));
  for (const recommendation of recommendations) {
    const trade=closed.get(recommendation.signalDate+recommendation.id);
    if (trade)Object.assign(recommendation,{status:'已平仓',filled:true,fill:trade.fill,exit:trade.exit,reason:trade.reason,net:trade.net});
  }
  const n=trades.length, wins=trades.filter(t=>t.net>0).length;
  const hits=trades.filter(t=>t.reason==='profit'||t.reason==='trail').length,stops=trades.filter(t=>t.reason==='loss').length;
  const {net,benchmark}=curve.at(-1);
  return {version:2,start:days[0].date,end:days.at(-1).date,sessions:days.length,capital,net,benchmark,matched:change(matched,1),excess:net-benchmark,drawdown,
    flatDays:curve.filter(point=>point.exposure===0).length,meanExposure:curve.reduce((sum,p)=>sum+p.exposure,0)/days.length,
    wins,hits,stops,timeout:n-hits-stops,winRate:percent(wins,n),hitRate:percent(hits,n),stopRate:percent(stops,n),
    unfilled,blocked,suspended,open:positions.size,pending:pending.length,missing:days.reduce((sum,d)=>sum+d.missing,0),
    trades,curve,decisions,recommendations,fills,review};
}

export function bookSummary(book){
  const {net,matched,benchmark,drawdown,winRate,meanExposure,trades,open,unfilled,blocked}=book;
  let gains=0,losses=0,wins=0,losers=0,streak=0,maxLossRun=0,age=0;
  for(const t of trades){
    age+=t.age;
    if(t.net>0){gains+=t.net;wins++}
    if(t.net<0){losses-=t.net;losers++}
    streak=t.net<0?streak+1:0;
    maxLossRun=Math.max(streak,maxLossRun);
  }
  const closed=trades.length,filled=closed+open;
  const elapsed=(Date.parse(book.end)-Date.parse(book.start))/86400000;
  return {net,matched,benchmark,drawdown,winRate,meanExposure,closed,open,filled,unfilled,blocked,flatDays:book.flatDays,
    annualized:elapsed>=90?100*((1+net/100)**(365/elapsed)-1):null,
    overMatched:Number.isFinite(matched)?net-matched:null,worst:closed?Math.min(...trades.map(t=>t.net)):null,
    fillRate:percent(filled,filled+unfilled),maxLossRun:closed?maxLossRun:null,meanAge:closed?age/closed:null,
    payoff:wins&&losers?(gains/wins)/(losses/losers):null,profitFactor:losses?gains/losses:null};
}

function environment(book){
  const groups=new Map();
  const tags=new Map();
  for(const d of book.decisions){
    const tag=d.sectorTrial?'强行业试仓':d.cap===45?'常规':d.cap?'谨慎及政策试仓':'暂停';
    tags.set(d.date,tag);
    if(!groups.has(tag))groups.set(tag,{tag,days:0,signals:0,orders:0,closed:0,wins:0,sum:0});
    const g=groups.get(tag);
    g.days++;
    if(d.picks.length)g.signals++;
    g.orders+=d.orders.length;
  }
  for(const t of book.trades){
    const g=groups.get(tags.get(t.signal));
    g.closed++;
    g.wins+=Number(t.net>0);
    g.sum+=t.net;
  }
  return [...groups.values()].map(({sum,...g})=>({...g,average:g.closed?sum/g.closed:null}));
}

// The same admission tests feed all variants. Every book has independent cash,
// positions, orders and exits, including the cost and split-period checks.
export function compareBooks(screened,series){
  function replayDays(limit,variant='picks'){
    return screened.map(day=>{
      const cap=limit(day.risk);
      const picks=cap?day[variant].map(p=>({...p,weight:cap/rules.maxPicks})):[];
      const risk={...day.risk,cap,trialSectors:cap&&day.risk.cap===cap?day.risk.trialSectors:undefined};
      return {...day,risk,picks,ranked:cap?day.ranked:0,missing:cap?day.missing:0};
    });
  }
  const days=replayDays(r=>r.cap),original=replayDays(r=>r.originalCap,'original');
  const lowVol=replayDays(r=>r.originalCap,'unrestricted');
  const filtered=replayDays(r=>r.cap,'robust');
  const active={dynamic:true};
  const result=portfolio(days,series,active),legacy=portfolio(original,series);
  const baseline=bookSummary(result);
  const differences=(before,after)=>after.flatMap((day,i)=>{
    const ids=d=>d.picks.map(p=>p.id);
    const a=ids(before[i]),b=ids(day);
    return a.join()===b.join()?[]:[{date:day.date,before:a,after:b}];
  });
  result.comparison={
    swing,original:bookSummary(legacy),lowVol:bookSummary(portfolio(lowVol,series)),
    timing:bookSummary(portfolio(days,series)),current:baseline,
    noTrial:bookSummary(portfolio(days.map(d=>d.risk.trialSectors?{...d,risk:{...d.risk,cap:0},picks:[]}:d),series,active)),
    originalTrades:legacy.trades,originalDecisions:legacy.decisions,
    environments:environment(result),originalEnvironments:environment(legacy),
    changes:differences(original,days),
    costs:[rules.fee,.30,.50].map(fee=>({fee,
      original:fee===rules.fee?legacy.net:portfolio(original,series,{fee}).net,
      current:fee===rules.fee?result.net:portfolio(days,series,{...active,fee}).net}))
  };
  result.curve.forEach((p,i)=>p.original=legacy.curve[i].net);
  result.robustness={baseline,filtered:bookSummary(portfolio(filtered,series,active)),changes:differences(days,filtered)};
  function comparison(limit){
    const variant=replayDays(limit,'unrestricted');
    const {net,drawdown,hits,stops,open,trades}=portfolio(variant,series,active);
    const changed=variant.filter((day,i)=>day.risk.cap!==days[i].risk.cap).map(day=>day.date);
    return {net,drawdown,hits,stops,open,closed:trades.length,changed};
  }
  result.technical=comparison(r=>r.policy.baseCap);
  result.easingTrial=comparison(r=>r.policy.trialCap);
  result.version=4;
  result.policyStudy=screened.at(-1).risk.policy.study;
  const alternative=portfolio(original,series,{netTarget:true});
  result.netTarget={net:alternative.net,drawdown:alternative.drawdown,hits:alternative.hits,
    stops:alternative.stops,timeout:alternative.timeout,closed:alternative.trades.length,
    reached:alternative.trades.filter(t=>t.net>=10-1e-8).length,open:alternative.open};
  if(days.length>=60){
    const split=Math.floor(days.length/2);
    const bounds=days.length===243?[0,81,162,243]:[0,split,days.length];
    result.windows=bounds.slice(1).map((to,i)=>{
      const from=bounds[i];
      const robust=bookSummary(portfolio(filtered.slice(from,to),series,active));
      const prior=bookSummary(portfolio(original.slice(from,to),series));
      const {start,end,net,benchmark,drawdown,hits,stops,timeout,winRate,open,flatDays}=portfolio(days.slice(from,to),series,active);
      return {start,end,net,benchmark,drawdown,hits,stops,timeout,winRate,open,flatDays,robust,original:prior};
    });
  }
  return result;
}

export async function backtest(end,count=81) {
  if (!Number.isInteger(count)||count<2||count>243) throw Error('回测交易日数须在 2 至 243 之间');
  const list=await plans(end,count);
  // A policy-only replay can require the full pool even on a sector trial day.
  const inputs=list.map(plan=>{
    const r=plan.risk,policyCap=Math.max(r.policy.baseCap,r.policy.trialCap,r.originalCap);
    const risk={...r,cap:Math.max(r.cap,policyCap),trialSectors:policyCap?undefined:r.trialSectors};
    return {...plan,risk};
  });
  const ids=new Set(inputs.filter(day=>day.risk.cap).flatMap(day=>screenPool(day).map(s=>s.id)));
  const series=new Map();
  await download([...ids],async id=>{series.set(id,await candles(id,end))},3);
  const screened=[];
  for(const [i,plan] of list.entries()){
    const {plan:checked,ranking}=await evaluateDay(inputs[i],series,{includeRanking:true});
    const formal={...checked,risk:plan.risk};
    const makePicks=(source,robust=false,legacy=false)=>selectPicks(source,ranking,robust,legacy).map(id=>{
      const {name,close,sector}=plan.pool.find(s=>s.id===id);
      const {score,buy,atr,atrPct}=ranking.analysis[id];
      return {id,name,sector,previous:close,limit:buy,score,atr,atrPct};
    });
    screened.push({date:plan.date,close:plan.close,risk:plan.risk,picks:makePicks(formal),
      original:makePicks(formal,false,true),unrestricted:makePicks(checked),robust:makePicks(formal,true),
      ranked:ranking.ranked.length,missing:checked.missing});
  }
  const result=compareBooks(screened,series);
  await saveJson(pathTo('data/backtest.json'),result);
  return result;
}
