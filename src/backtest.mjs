import {entry,exitOrder,swingExit,selectPicks,rules,swing} from './model.mjs';
import {candles,plans,evaluateDay,screenPool} from './strategy.mjs';
import {barKey,download,readReplay} from './history.mjs';
import {pathTo} from './runtime.mjs';
import {saveJson} from './storage.mjs';
import {priceIndex,reviewTrades,summarizeReviews} from './review.mjs';

const change=(value,base)=>100*(value/base-1);
const percent=(count,total)=>total?100*count/total:null;
const capital=1_000_000;
const reviewVersion=2;

function tradePnl({quantity,fill,net}){
  return Number.isInteger(quantity)&&quantity>0&&Number.isFinite(fill)&&fill>0&&Number.isFinite(net)
    ?quantity*fill*net/100:null;
}

function capitalStats(trades,initial){
  let profit=0,loss=0;
  for(const trade of trades){
    const pnl=tradePnl(trade);
    if(pnl==null)return {realizedPnl:null,realizedContribution:null,moneyProfitFactor:null};
    if(pnl>0)profit+=pnl;
    else loss-=pnl;
  }
  const realizedPnl=profit-loss;
  return {realizedPnl,realizedContribution:initial>0?100*realizedPnl/initial:null,
    moneyProfitFactor:loss?profit/loss:null};
}

function executionStats({decisions,unfilled},filled){
  const unknown={recommended:null,screenedOut:null,executed:null,restricted:null,executionRate:null};
  if(!decisions?.length||!Number.isInteger(unfilled))return unknown;
  let recommended=0,orders=0;
  for(const d of decisions){
    if(!Array.isArray(d.picks)||!Array.isArray(d.orders))return unknown;
    recommended+=d.picks.length;
    orders+=d.orders.length;
  }
  // Orders from the final close never reached an execution day.
  const executed=orders-decisions.at(-1).orders.length;
  const restricted=executed-filled-unfilled;
  if(!Number.isInteger(restricted)||restricted<0||orders>recommended)return unknown;
  return {recommended,screenedOut:recommended-orders,executed,restricted,executionRate:percent(filled,executed)};
}

function buyEvent({id,name,signal,date,fill,quantity}){
  return {id,name,signal,date,fill,quantity,status:'open'};
}

export function portfolio(days,series,options={}) {
  return simulateBook(days,priceIndex(series),options,true);
}

// The daily decision is taken after marking the book. Never recycle proceeds from
// today's exits to fund an order submitted at the previous close.
function simulateBook(days,bars,options={},withReview=false) {
  const {dynamic=false,netTarget=false,fee=rules.fee}=typeof options==="boolean"?{netTarget:options}:options;
  if(!Number.isFinite(fee)||fee<0)throw Error('往返成本必须为非负数');
  const positions=new Map(),trades=[],fills=[],recommendations=[],curve=[],decisions=[];
  let cash=capital,peak=capital,drawdown=0,equity=capital;
  let pending=[],unfilled=0,blocked=0,suspended=0,missingEntryBars=0;
  let matched=1;
  for (const day of days) {
    const {date,close,risk,picks}=day;
    for (const order of pending) {
      const bar=bars(order.id).get(date);
      const fill=entry(bar,order.limit,order.previous);
      if (!fill) {
        unfilled++;
        if(!bar)missingEntryBars++;
        order.recommendation.status='未成交';
        order.recommendation.reason=!bar?'缺少买入日线':bar[5]<=0?'停牌或无成交':
          bar[3]===bar[4]?'一字行情':bar[8]>0&&Math.abs(bar[8]-order.previous)>.005?'除权日跳过':'未触及参考限价';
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
      if(withReview)fills.push(buyEvent(position));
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
        trade.pnl=tradePnl(trade);
        trades.push(trade);
        if(withReview)fills.push({...trade,status:'closed'});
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
      if(withReview)recommendations.push(recommendation);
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
  let review;
  if(withReview){
    const dates=days.map(day=>day.date);
    const reviewed=reviewTrades(trades,bars,dates);
    const open=reviewTrades(Array.from(positions.values(),buyEvent),bars,dates);
    review={version:reviewVersion,summary:summarizeReviews(reviewed),trades:reviewed,open};
  }
  const n=trades.length, wins=trades.filter(t=>t.net>0).length;
  const hits=trades.filter(t=>t.reason==='profit'||t.reason==='trail').length,stops=trades.filter(t=>t.reason==='loss').length;
  const {net,benchmark}=curve.at(-1);
  return {version:2,start:days[0].date,end:days.at(-1).date,sessions:days.length,capital,net,benchmark,matched:change(matched,1),excess:net-benchmark,drawdown,
    flatDays:curve.filter(point=>point.exposure===0).length,meanExposure:curve.reduce((sum,p)=>sum+p.exposure,0)/days.length,
    wins,hits,stops,timeout:n-hits-stops,winRate:percent(wins,n),hitRate:percent(hits,n),stopRate:percent(stops,n),
    unfilled,blocked,suspended,missingEntryBars,open:positions.size,pending:pending.length,missing:days.reduce((sum,d)=>sum+d.missing,0),
    trades:review?.trades??trades,curve,decisions,recommendations,fills,review};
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
  const money=capitalStats(trades,book.capital);
  const elapsed=(Date.parse(book.end)-Date.parse(book.start))/86400000;
  return {net,matched,benchmark,drawdown,winRate,meanExposure,closed,open,filled,unfilled,blocked,flatDays:book.flatDays,
    ...money,...executionStats(book,filled),meanNet:closed?(gains-losses)/closed:null,
    openContribution:money.realizedContribution!=null&&Number.isFinite(net)?(open===0?0:net-money.realizedContribution):null,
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
    if(!groups.has(tag))groups.set(tag,{tag,days:0,signals:0,orders:0,trades:[]});
    const g=groups.get(tag);
    g.days++;
    if(d.picks.length)g.signals++;
    g.orders+=d.orders.length;
  }
  for(const t of book.trades){
    const g=groups.get(tags.get(t.signal));
    if(!g)return [];
    g.trades.push(t);
  }
  return [...groups.values()].map(({trades,...g})=>({...g,closed:trades.length,wins:trades.filter(t=>t.net>0).length,
    average:trades.length?trades.reduce((sum,t)=>sum+t.net,0)/trades.length:null,...capitalStats(trades,book.capital)}));
}

function missingBars(book){
  return book.missingEntryBars>0||book.suspended>0;
}

function researchBooks(days,original,bars){
  const score=days.map((day,i)=>day.risk.cap&&!day.risk.trialSectors
    ?{...day,picks:original[i].picks.map(p=>({...p,weight:day.risk.cap/rules.maxPicks}))}:day);
  const limited=days.map(day=>{
    const cap=Math.min(15,day.risk.cap);
    return {...day,risk:{...day.risk,cap},picks:day.picks.map(p=>({...p,weight:cap/rules.maxPicks}))};
  });
  const result={};
  for(const [key,variant] of Object.entries({score,limited})){
    const book=simulateBook(variant,bars,{dynamic:true});
    if(missingBars(book))return null;
    result[key]=bookSummary(book);
  }
  return result;
}

function hasOriginal(c){
  return Array.isArray(c?.originalTrades)&&c.originalTrades.length===c.original?.closed;
}
const outdatedReview=book=>book?.review?.version!==reviewVersion&&
  Boolean(book?.review||book?.trades?.some(t=>t.review)||book?.comparison?.originalTrades?.some(t=>t.review));

// A single dependency list drives both cache invalidation and actual local reads.
function archiveInputs(book){
  const c=book?.comparison;
  if(book?.version!==4||!hasOriginal(c)||(Object.hasOwn(c,'research')&&!outdatedReview(book))||
    book.capital!==capital||!/^\d{4}-\d{2}-\d{2}$/.test(book.end))return null;
  const {curve,decisions}=book,{originalDecisions}=c;
  if(!Array.isArray(curve)||!Array.isArray(decisions)||!Array.isArray(originalDecisions)||
    !curve.length||curve.length!==decisions.length||curve.length!==originalDecisions.length)return null;
  const keys=new Map();
  for(const day of [...decisions,...originalDecisions]){
    if(!Array.isArray(day?.picks))return null;
    for(const pick of day.picks){
      if(typeof pick?.id!=='string'||!/^(sh|sz|bj)\d{6}$/.test(pick.id))return null;
      keys.set(pick.id,barKey(pick.id,book.end));
    }
  }
  return keys;
}

export function archiveKeys(book){
  const inputs=archiveInputs(book);
  return inputs?[...inputs.values()]:[];
}

// Older v4 snapshots contain the two daily lists, but not the counterfactual books.
// Reuse only local bars, and require both recorded paths to reproduce first.
async function replayArchive(book,read){
  const inputs=archiveInputs(book);
  if(!inputs)return null;
  const {curve,decisions,comparison:{originalDecisions}}=book;
  const daysFor=list=>list.map((d,i)=>({...d,close:curve[i].close,
    risk:{cap:d.cap,trialSectors:d.sectorTrial?[]:undefined}}));
  const days=daysFor(decisions),original=daysFor(originalDecisions);
  if(days.some((d,i)=>d.date!==curve[i].date||d.date!==original[i].date||
    (d.cap&&!d.sectorTrial&&d.cap!==original[i].cap)))return null;
  const series=new Map();
  await download([...inputs],async ([id,key])=>{
    const rows=await read(key);
    if(!rows?.length||rows.at(-1)[0]!==book.end)throw Error('日线截止日不一致');
    series.set(id,rows);
  });
  const matches=(replay,key)=>!missingBars(replay)&&replay.curve.every((p,i)=>p.net===curve[i][key]);
  const bars=priceIndex(series);
  const restore=outdatedReview(book);
  const current=simulateBook(days,bars,{dynamic:true},restore),legacy=simulateBook(original,bars,{},restore);
  if(!matches(current,'net')||!matches(legacy,'original'))return null;
  const sameTrades=(fresh,saved)=>fresh.length===saved.length&&fresh.every((trade,i)=>
    ['id','date','fill','exit','sell','reason','quantity'].every(key=>trade[key]===saved[i][key]));
  if(restore&&(!sameTrades(current.trades,book.trades)||!sameTrades(legacy.trades,book.comparison.originalTrades)))return null;
  return {review:current.review,original:legacy.review,
    research:Object.hasOwn(book.comparison,'research')?book.comparison.research:researchBooks(days,original,bars)};
}

// Old exports appended another copy of each outstanding buy after the last event.
function restoreFills(book){
  const {fills,open}=book??{};
  if(!Array.isArray(fills)||!Number.isInteger(open)||open<1||fills.length<2*open)return book;
  const events=fills.slice(0,-open);
  const buys=new Set(events.filter(f=>f?.status==='open').map(f=>JSON.stringify(f)));
  const duplicate=fills.slice(-open).every(f=>f?.status==='open'&&buys.delete(JSON.stringify(f)));
  return duplicate?{...book,fills:events}:book;
}

export async function reviewArchive(archive,read=readReplay){
  let book=restoreFills(archive);
  const restore=outdatedReview(book);
  const full=book?.version===4&&book.comparison;
  if(!full&&!restore)return book;
  const replay=full&&await replayArchive(book,read).catch(()=>null);
  if(restore){
    // Never mix a stale path with a corrected summary. Keep the archived trades
    // intact and hide obsolete statistics when local bars cannot verify them.
    const attach=(trades,review)=>trades?.map(({review:old,...trade},i)=>
      review?{...trade,review:review.trades[i].review}:trade);
    book={...book,review:replay?.review,trades:attach(book.trades,replay?.review)};
    if(book.comparison)book.comparison={...book.comparison,originalTrades:attach(book.comparison.originalTrades,replay?.original)};
  }
  if(!full)return book;
  const c=book.comparison;
  if(!Array.isArray(book.trades)||!Array.isArray(book.decisions)||!Array.isArray(book.curve))return null;
  const complete=hasOriginal(c);
  if(complete&&Object.hasOwn(c,'research'))return book;
  const current=bookSummary(book);
  const original=complete?bookSummary({...c.original,start:book.start,end:book.end,capital:book.capital,
    trades:c.originalTrades,decisions:c.originalDecisions}):{...c.original,moneyProfitFactor:null,executionRate:null};
  const research=replay?.research??null;
  return {...book,trades:book.trades.map(t=>({...t,pnl:tradePnl(t)})),
    comparison:{...c,current,original,originalTrades:complete?c.originalTrades:[],environments:environment(book),research}};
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
  const bars=priceIndex(series);
  const run=(days,options)=>simulateBook(days,bars,options);
  const result=simulateBook(days,bars,active,true),legacy=simulateBook(original,bars,{},true);
  const baseline=bookSummary(result);
  const differences=(before,after)=>after.flatMap((day,i)=>{
    const ids=d=>d.picks.map(p=>p.id);
    const a=ids(before[i]),b=ids(day);
    return a.join()===b.join()?[]:[{date:day.date,before:a,after:b}];
  });
  result.comparison={
    swing,original:bookSummary(legacy),lowVol:bookSummary(run(lowVol)),
    timing:bookSummary(run(days)),current:baseline,
    research:missingBars(result)||missingBars(legacy)?null:researchBooks(days,original,bars),
    noTrial:bookSummary(run(days.map(d=>d.risk.trialSectors?{...d,risk:{...d.risk,cap:0},picks:[]}:d),active)),
    originalTrades:legacy.trades,originalDecisions:legacy.decisions,
    environments:environment(result),originalEnvironments:environment(legacy),
    changes:differences(original,days),
    costs:[rules.fee,.30,.50].map(fee=>({fee,
      original:fee===rules.fee?legacy.net:run(original,{fee}).net,
      current:fee===rules.fee?result.net:run(days,{...active,fee}).net}))
  };
  result.curve.forEach((p,i)=>p.original=legacy.curve[i].net);
  result.robustness={baseline,filtered:bookSummary(run(filtered,active)),changes:differences(days,filtered)};
  function comparison(limit){
    const variant=replayDays(limit,'unrestricted');
    const {net,drawdown,hits,stops,open,trades}=run(variant,active);
    const changed=variant.filter((day,i)=>day.risk.cap!==days[i].risk.cap).map(day=>day.date);
    return {net,drawdown,hits,stops,open,closed:trades.length,changed};
  }
  result.technical=comparison(r=>r.policy.baseCap);
  result.easingTrial=comparison(r=>r.policy.trialCap);
  result.version=4;
  result.policyStudy=screened.at(-1).risk.policy.study;
  const alternative=run(original,{netTarget:true});
  result.netTarget={net:alternative.net,drawdown:alternative.drawdown,hits:alternative.hits,
    stops:alternative.stops,timeout:alternative.timeout,closed:alternative.trades.length,
    reached:alternative.trades.filter(t=>t.net>=10-1e-8).length,open:alternative.open};
  if(days.length>=60){
    const split=Math.floor(days.length/2);
    const bounds=days.length===243?[0,81,162,243]:[0,split,days.length];
    result.windows=bounds.slice(1).map((to,i)=>{
      const from=bounds[i];
      const robust=bookSummary(run(filtered.slice(from,to),active));
      const prior=bookSummary(run(original.slice(from,to)));
      const {start,end,net,benchmark,drawdown,hits,stops,timeout,winRate,open,flatDays}=run(days.slice(from,to),active);
      return {start,end,net,benchmark,drawdown,hits,stops,timeout,winRate,open,flatDays,robust,original:prior};
    });
  }
  return result;
}

export async function backtest(end,count=81,{persist=true}={}) {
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
    const {plan:checked,ranking}=await evaluateDay(inputs[i],series,{includeRanking:true,retainHistory:false});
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
  if(persist)await saveJson(pathTo('data/backtest.json'),result);
  return result;
}
