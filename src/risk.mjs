import {following} from './calendar.mjs';

export const maxStrategyPositions=3;
export const maxMonitorPositions=30;

export function riskGate({marketCap=0,marketDate='',signalDate='',positionCount=0,maxPositions=maxMonitorPositions,alreadyHolding=false,sectorHeld=false}={}) {
  const reasons=[];
  if(!(marketCap>0))reasons.push('大盘未允许新增仓位');
  if(!marketDate||!signalDate||following(marketDate).toISOString().slice(0,10)!==signalDate)reasons.push('信号不是下一交易日');
  if(positionCount>=maxPositions)reasons.push('持仓数量已达上限');
  if(alreadyHolding)reasons.push('已有该股票持仓');
  if(sectorHeld)reasons.push('已有同行业持仓');
  return {allowed:reasons.length===0,reasons};
}

export function recommendationStatus({filled=false,open=false,reason=''}={}) {
  if(open)return '持有中';
  if(filled)return '已成交';
  return reason||'未成交';
}
