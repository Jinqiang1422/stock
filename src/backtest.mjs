import {entry,exitOrder,selectPicks,rules} from './model.mjs';
import {candles,plans,evaluateDay} from './strategy.mjs';
import {download} from './history.mjs';
import {pathTo} from './market.mjs';
import {saveJson} from './research.mjs';
import {reviewTrades,summarizeReviews} from './review.mjs';

const change=(value,base)=>100*(value/base-1);
const percent=(count,total)=>total?100*count/total:null;
const capital=1_000_000;

// The daily decision is taken after marking the book. Never recycle proceeds from
// today's exits to fund an order submitted at the previous close.
export function portfolio(days,series,netTarget=false) {
  const positions=new Map(),trades=[],fills=[],recommendations=[],curve=[],decisions=[];
  const bars=new Map([...series].map(([id,rows])=>[id,new Map(rows.map(row=>[row[0],row]))]));
  let cash=capital,peak=capital,drawdown=0,equity=capital;
  let pending=[],unfilled=0,blocked=0,suspended=0;
  let matched=1;
  for (const day of days) {
    const {date,close,risk,picks}=day;
    for (const order of pending) {
      const bar=bars.get(order.id)?.get(date);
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
      const bar=bars.get(p.id).get(date);
      p.age++;
      if (!bar) suspended++;
      if (bar && p.age>1 && bar[8]>0 && Math.abs(bar[8]-p.mark)>.005) {
        // Approximate dividend reinvestment using the known ex-date reference price.
        p.cost*=bar[8]/p.mark;
      }
      const exit=exitOrder(bar,p.cost,p.age,netTarget);
      const stake=p.quantity*p.fill;
      if (exit) {
        const net=change(exit.sell,p.cost)-rules.fee;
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
    decisions.push({date,cap:risk.cap,baseCap:risk.policy?.baseCap,policy,ranked:day.ranked,picks,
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
  const reviewed=reviewTrades(trades,series,dates);
  trades.splice(0,trades.length,...reviewed);
  const openReviews=reviewTrades([...positions.values()].map(p=>({id:p.id,name:p.name,signal:p.signal,date:p.date,fill:p.fill,quantity:p.quantity,status:'open'})),series,dates);
  const review={summary:summarizeReviews(reviewed),trades:reviewed,open:openReviews};
  for (const recommendation of recommendations) {
    const trade=trades.find(item=>item.signal===recommendation.signalDate&&item.id===recommendation.id);
    if (trade)Object.assign(recommendation,{status:'已平仓',filled:true,fill:trade.fill,exit:trade.exit,reason:trade.reason,net:trade.net});
  }
  const n=trades.length, wins=trades.filter(t=>t.net>0).length;
  const hits=trades.filter(t=>t.reason==='profit').length,stops=trades.filter(t=>t.reason==='loss').length;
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
  return {net,matched,benchmark,drawdown,winRate,meanExposure,closed,open,filled,unfilled,blocked,
    fillRate:percent(filled,filled+unfilled),maxLossRun:closed?maxLossRun:null,meanAge:closed?age/closed:null,
    payoff:wins&&losers?(gains/wins)/(losses/losers):null,profitFactor:losses?gains/losses:null};
}

export async function backtest(end,count=81) {
  if (!Number.isInteger(count)||count<2||count>243) throw Error('回测交易日数须在 2 至 243 之间');
  const list=await plans(end,count);
  const ids=new Set(list.filter(day=>day.risk.policy.trialCap).flatMap(day=>day.pool.map(s=>s.id)));
  const series=new Map();
  await download([...ids],async id=>{series.set(id,await candles(id,end))},3);
  // Run the common stock screen once, then replay separate books under each exposure limit.
  const screened=[];
  for (const plan of list) {
    const risk={...plan.risk,cap:plan.risk.policy.trialCap};
    const inputs=await evaluateDay({...plan,risk},series,{includeRanking:true});
    const {ranking}=inputs;
    const makePicks=robust=>selectPicks(inputs.plan,ranking,robust).map(id=>{
      const {name,close,sector}=plan.pool.find(s=>s.id===id);
      const {score,buy}=ranking.analysis[id];
      return {id,name,sector,previous:close,limit:buy,score};
    });
    screened.push({date:plan.date,close:plan.close,risk:plan.risk,picks:makePicks(false),robust:makePicks(true),
      ranked:ranking.ranked.length,missing:inputs.plan.missing});
  }
  function replayDays(limit,variant='picks'){
    return screened.map(day=>{
      const cap=limit(day.risk);
      const picks=cap?day[variant].map(p=>({...p,weight:cap/rules.maxPicks})):[];
      return {...day,risk:{...day.risk,cap},picks,ranked:cap?day.ranked:0,missing:cap?day.missing:0};
    });
  }
  const days=replayDays(risk=>risk.cap);
  function comparison(limit){
    const variant=replayDays(limit);
    const {net,drawdown,hits,stops,open,trades}=portfolio(variant,series);
    const changed=variant.filter((day,i)=>day.risk.cap!==days[i].risk.cap).map(day=>day.date);
    return {net,drawdown,hits,stops,open,closed:trades.length,changed};
  }
  const result=portfolio(days,series);
  const filtered=replayDays(risk=>risk.cap,'robust');
  const idsOf=day=>day.picks.map(p=>p.id);
  const changes=filtered.flatMap((day,i)=>{
    const before=idsOf(days[i]),after=idsOf(day);
    return before.join()===after.join()?[]:[{date:day.date,before,after}];
  });
  result.robustness={baseline:bookSummary(result),filtered:bookSummary(portfolio(filtered,series)),changes};
  result.technical=comparison(risk=>risk.policy.baseCap);
  result.easingTrial=comparison(risk=>risk.policy.trialCap);
  result.version=3;
  result.policyStudy=list.at(-1).risk.policy.study;
  const alternative=portfolio(days,series,true);
  result.netTarget={net:alternative.net,drawdown:alternative.drawdown,hits:alternative.hits,
    stops:alternative.stops,timeout:alternative.timeout,closed:alternative.trades.length,
    reached:alternative.trades.filter(t=>t.net>=10-1e-8).length,open:alternative.open};
  if (days.length>=60) {
    const split=Math.floor(days.length/2);
    const windows=days.length===243 ? [days.slice(0,81),days.slice(81,162),days.slice(162)] : [days.slice(0,split),days.slice(split)];
    result.windows=windows.map(window=>{
      const offset=days.indexOf(window[0]);
      const robust=bookSummary(portfolio(filtered.slice(offset,offset+window.length),series));
      const {start,end,net,benchmark,drawdown,hits,stops,timeout,winRate,open,flatDays}=portfolio(window,series);
      return {start,end,net,benchmark,drawdown,hits,stops,timeout,winRate,open,flatDays,robust};
    });
  }
  await saveJson(pathTo('data/backtest.json'),result);
  return result;
}
