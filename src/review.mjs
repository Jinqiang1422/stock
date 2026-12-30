import {holdingDays as defaultHoldingDays} from './rules.mjs';

const move=(value,base)=>100*(value/base-1);

// Build only the indexes actually queried during this simulation.
export function priceIndex(series){
  const indexed=new Map();
  return id=>{
    if(!indexed.has(id)){
      const byDate=new Map();
      for(const row of series.get(id)||[])byDate.set(row[0],row);
      indexed.set(id,byDate);
    }
    return indexed.get(id);
  };
}
function adjustCost(cost,row,previous){
  return row?.[8]>0&&previous&&Math.abs(row[8]-previous)>.005?cost*row[8]/previous:cost;
}

export function reviewTrade(trade,series,dates,holdingDays=defaultHoldingDays){
  const rows=(typeof series==='function'?series:priceIndex(series))(trade.id);
  const entry=dates.indexOf(trade.date),exit=dates.indexOf(trade.exit);
  if(entry<0)return {...trade,review:{complete:false}};
  const end=Math.min(dates.length-1,Math.max(entry+holdingDays-1,exit)),stop=exit<0?end:exit;
  let cost=trade.fill,previous=null,mfe=-Infinity,mae=Infinity,postMfe=-Infinity,postMae=Infinity;
  for(let i=entry;i<=end;i++){
    const row=rows.get(dates[i]);
    if(!row||!(row[5]>0))continue;
    cost=adjustCost(cost,row,previous);
    if(i<=stop){
      // A limit buy can follow the daily high. For a non-close sale the
      // only guaranteed prices on the exit day are the open and the fill.
      let high=row[3],low=row[4];
      if(i===entry&&row[1]>trade.fill)high=Math.max(trade.fill,row[2]);
      if(i===exit&&trade.reason!=='timeout'){
        const sell=Number.isFinite(trade.sell)?trade.sell:row[1];
        high=Math.max(row[1],sell);
        low=Math.min(row[1],sell);
      }
      mfe=Math.max(mfe,move(high,cost));
      mae=Math.min(mae,move(low,cost));
    }
    if(i>stop){postMfe=Math.max(postMfe,move(row[3],cost));postMae=Math.min(postMae,move(row[4],cost))}
    previous=row[2];
  }
  const review={complete:mfe>-Infinity,reviewEnd:dates[end],mfe:mfe===-Infinity?null:mfe,mae:mae===Infinity?null:mae,
    postExitMfe:postMfe===-Infinity?null:postMfe,postExitMae:postMae===Infinity?null:postMae,
    recovered:postMfe===-Infinity?null:postMfe>=0,targetAfterStop:postMfe===-Infinity?null:postMfe>=10,
    deepLossAfterStop:postMae===Infinity?null:postMae<=-10+1e-8};
  return {...trade,review};
}

export function reviewTrades(trades,series,dates,holdingDays=defaultHoldingDays){
  const lookup=typeof series==='function'?series:priceIndex(series);
  return trades.map(trade=>reviewTrade(trade,lookup,dates,holdingDays));
}

export function summarizeReviews(trades){
  const reviewed=trades.filter(t=>t.review?.complete),stops=trades.filter(t=>t.reason==='loss');
  const observed=stops.filter(t=>Number.isFinite(t.review?.postExitMfe));
  const recoveredAfterStop=observed.filter(t=>t.review.recovered).length;
  const mean=(rows,key)=>rows.length?rows.reduce((sum,row)=>sum+row.review[key],0)/rows.length:null;
  return {count:reviewed.length,stops:stops.length,observedStops:observed.length,meanMfe:mean(reviewed,'mfe'),meanMae:mean(reviewed,'mae'),
    recoveredAfterStop,targetAfterStop:observed.filter(t=>t.review.targetAfterStop).length,
    deepLossAfterStop:observed.filter(t=>t.review.deepLossAfterStop).length,
    stopRecoveryRate:observed.length?100*recoveredAfterStop/observed.length:null};
}
