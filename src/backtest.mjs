import {entry,exitOrder,report,rules} from './model.mjs';
import {candles,plans,evaluateDay} from './strategy.mjs';
import {download} from './history.mjs';
import {pathTo} from './market.mjs';
import {saveJson} from './research.mjs';

const change=(value,base)=>100*(value/base-1);
const percent=(count,total)=>total?100*count/total:null;
const capital=1_000_000;

// The daily decision is taken after marking the book. Never recycle proceeds from
// today's exits to fund an order submitted at the previous close.
export function portfolio(days,series,netTarget=false) {
  const positions=new Map(),trades=[],curve=[],decisions=[];
  const bars=new Map([...series].map(([id,rows])=>[id,new Map(rows.map(row=>[row[0],row]))]));
  let cash=capital,peak=capital,drawdown=0,equity=capital;
  let pending=[],unfilled=0,blocked=0,suspended=0;
  let matched=1;
  for (const day of days) {
    const {date,close,risk,picks}=day;
    for (const order of pending) {
      const bar=bars.get(order.id)?.get(date);
      const fill=entry(bar,order.limit,order.previous);
      if (!fill) {unfilled++;continue;}
      const minimum=order.id.startsWith('sh688')?200:100;
      const quantity=Math.floor(order.budget/order.limit/100)*100;
      if (quantity<minimum || quantity*fill>cash) {blocked++;continue;}
      cash-=quantity*fill;
      positions.set(order.id,{...order,date,quantity,fill,cost:fill,mark:fill,age:0});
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
        trades.push({id:p.id,name:p.name,signal:p.signal,date:p.date,fill:p.fill,quantity:p.quantity,
          exit:date,age:p.age,...exit,net});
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
      const budget=Math.min(room,equity*pick.weight/100);
      if (positions.has(pick.id)||sectors.has(pick.sector)||budget<=0||positions.size+pending.length>=rules.maxPicks) {
        blocked++;
        continue;
      }
      pending.push({...pick,budget,signal:date});
      sectors.add(pick.sector);
      room-=budget;
    }
    const policy=[...new Set(risk.policy?.events.map(event=>event.kind))];
    decisions.push({date,cap:risk.cap,baseCap:risk.policy?.baseCap,policy,ranked:day.ranked,picks,
      orders:pending.map(p=>p.id),missing:day.missing});
  }
  const n=trades.length, wins=trades.filter(t=>t.net>0).length;
  const hits=trades.filter(t=>t.reason==='profit').length,stops=trades.filter(t=>t.reason==='loss').length;
  const {net,benchmark}=curve.at(-1);
  return {version:2,start:days[0].date,end:days.at(-1).date,sessions:days.length,capital,net,benchmark,matched:change(matched,1),excess:net-benchmark,drawdown,
    flatDays:curve.filter(point=>point.exposure===0).length,meanExposure:curve.reduce((sum,p)=>sum+p.exposure,0)/days.length,
    wins,hits,stops,timeout:n-hits-stops,winRate:percent(wins,n),hitRate:percent(hits,n),stopRate:percent(stops,n),
    unfilled,blocked,suspended,open:positions.size,pending:pending.length,missing:days.reduce((sum,d)=>sum+d.missing,0),
    trades,curve,decisions};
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
    const inputs=await evaluateDay({...plan,risk},series);
    const result=report({date:plan.date,...inputs});
    const picks=result.picks.map(id=>{
      const {name,close,sector}=plan.pool.find(s=>s.id===id);
      const {score,buy,weight}=result.analysis[id];
      return {id,name,sector,previous:close,limit:buy,score,weight};
    });
    screened.push({date:plan.date,close:plan.close,risk:plan.risk,picks,ranked:result.strategy.ranked,missing:inputs.plan.missing});
  }
  function replayDays(limit){
    return screened.map(day=>{
      const cap=limit(day.risk);
      const picks=cap?day.picks.map(p=>({...p,weight:cap/rules.maxPicks})):[];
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
      const {start,end,net,benchmark,drawdown,hits,stops,timeout,winRate,open,flatDays}=portfolio(window,series);
      return {start,end,net,benchmark,drawdown,hits,stops,timeout,winRate,open,flatDays};
    });
  }
  await saveJson(pathTo('data/backtest.json'),result);
  return result;
}
