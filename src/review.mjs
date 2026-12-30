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
  const end=Math.min(dates.length-1,entry+holdingDays-1),stop=exit<0?end:Math.min(exit,end);
  let cost=trade.fill,previous=null,mfe=-Infinity,mae=Infinity,postMfe=-Infinity,postMae=Infinity;
  for(let i=entry;i<=end;i++){
    const row=rows.get(dates[i]);
    if(!row)continue;
    cost=adjustCost(cost,row,previous);
    if(i<=stop){mfe=Math.max(mfe,move(row[3],cost));mae=Math.min(mae,move(row[4],cost))}
    if(i>stop){postMfe=Math.max(postMfe,move(row[3],cost));postMae=Math.min(postMae,move(row[4],cost))}
    previous=row[2];
  }
  const review={complete:mfe>-Infinity,reviewEnd:dates[end],mfe:mfe===-Infinity?null:mfe,mae:mae===Infinity?null:mae,
    postExitMfe:postMfe===-Infinity?null:postMfe,postExitMae:postMae===Infinity?null:postMae,
    recovered:postMfe>=0,targetAfterStop:postMfe>=10,deepLossAfterStop:postMae<=-10};
  return {...trade,review};
}

export function reviewTrades(trades,series,dates,holdingDays=defaultHoldingDays){
  const lookup=typeof series==='function'?series:priceIndex(series);
  return trades.map(trade=>reviewTrade(trade,lookup,dates,holdingDays));
}

export function summarizeReviews(trades){
  const reviewed=trades.filter(t=>t.review?.complete),stops=reviewed.filter(t=>t.reason==='loss');
  const mean=(rows,key)=>rows.length?rows.reduce((sum,row)=>sum+row.review[key],0)/rows.length:null;
  return {count:reviewed.length,stops:stops.length,meanMfe:mean(reviewed,'mfe'),meanMae:mean(reviewed,'mae'),
    recoveredAfterStop:stops.filter(t=>t.review.recovered).length,targetAfterStop:stops.filter(t=>t.review.targetAfterStop).length,
    deepLossAfterStop:stops.filter(t=>t.review.deepLossAfterStop).length,
    stopRecoveryRate:stops.length?100*stops.filter(t=>t.review.recovered).length/stops.length:null};
}
