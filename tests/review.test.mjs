import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reviewTrade,summarizeReviews} from '../src/review.mjs';
import {riskGate,recommendationStatus,maxMonitorPositions} from '../src/risk.mjs';

const dates=['2026-12-14','2026-12-15','2026-12-16','2026-12-17','2026-12-18'];
const series=new Map([['sh600000',dates.map((date,i)=>[date,100+i*2,100+i*2,105+i*2,95+i*2,1000])]]);

test('交易复盘记录 MFE、MAE 和止损后路径',()=>{
  const trade=reviewTrade({id:'sh600000',name:'样本',date:dates[0],fill:100,exit:dates[1],reason:'loss',net:-5},series,dates,5);
  assert.equal(trade.review.complete,true);
  // Without the fill, the exit day's high cannot prove a gain before sale.
  assert.ok(Math.abs(trade.review.mfe-5)<1e-8);
  assert.ok(Math.abs(trade.review.mae+5)<1e-8);
  assert.equal(trade.review.recovered,true);
  assert.equal(trade.review.targetAfterStop,true);
  assert.equal(trade.review.deepLossAfterStop,false);
  const summary=summarizeReviews([trade]);
  assert.equal(summary.stops,1);
  assert.equal(summary.recoveredAfterStop,1);
});

test('缺少日线时不虚构复盘路径',()=>{
  const trade=reviewTrade({id:'sh600000',name:'样本',date:dates[0],fill:100,exit:dates[1],reason:'loss',net:-5},new Map([['sh600000',[[dates[0],100,100,101,99,1000]]]]),dates,5);
  assert.equal(trade.review.complete,true);
  assert.equal(trade.review.postExitMfe,null);
});

test('开盘止损后波动不再计入持有期，止损后无有效行情时恢复率未知',()=>{
  const data=new Map([['sh600000',[[dates[0],100,100,100.1,99.9,1],[dates[1],94,96,108,93,1],[dates[2],106,106,106,106,0]]]]);
  const sold={id:'sh600000',date:dates[0],fill:100,exit:dates[1],sell:94,reason:'loss'};
  const trade=reviewTrade(sold,data,dates);
  assert.ok(Math.abs(trade.review.mfe-.1)<1e-8);
  assert.ok(Math.abs(trade.review.mae+6)<1e-8);
  assert.equal(trade.review.recovered,null);
  assert.equal(summarizeReviews([trade]).stopRecoveryRate,null);
  const other=reviewTrade(sold,series,dates);
  const summary=summarizeReviews([other,trade]);
  assert.equal(summary.stops,2);
  assert.equal(summary.observedStops,1);
  assert.equal(summary.stopRecoveryRate,100);
});
test('盘中成交只用可确认的持有区间，开收盘同价的到期卖出保留全天路径',()=>{
  const data=new Map([['sh600000',[[dates[0],105,101,120,99,1],[dates[1],100,100,115,89,1]]]]);
  const base={id:'sh600000',date:dates[0],fill:100,exit:dates[1]};
  const stop=reviewTrade({...base,sell:95,reason:'loss'},data,dates);
  assert.ok(Math.abs(stop.review.mfe-1)<1e-8);
  assert.ok(Math.abs(stop.review.mae+5)<1e-8);
  const timeout=reviewTrade({...base,sell:100,reason:'timeout'},data,dates);
  assert.ok(Math.abs(timeout.review.mfe-15)<1e-8);
  assert.ok(Math.abs(timeout.review.mae+11)<1e-8);
});

test('风险闸门统一拦截弱市、过期信号、持仓上限和同行业重复',()=>{
  const base={marketCap:30,marketDate:'2026-12-17',signalDate:'2026-12-18',positionCount:2,maxPositions:maxMonitorPositions};
  assert.equal(riskGate(base).allowed,true);
  assert.match(riskGate({...base,marketCap:0}).reasons[0],/大盘/);
  assert.match(riskGate({...base,signalDate:'2026-12-19'}).reasons[0],/下一交易日/);
  assert.match(riskGate({...base,positionCount:maxMonitorPositions}).reasons[0],/上限/);
  assert.match(riskGate({...base,sectorHeld:true}).reasons[0],/同行业/);
});

test('推荐状态优先显示持有中和已成交',()=>{
  assert.equal(recommendationStatus({open:true,filled:true}),'持有中');
  assert.equal(recommendationStatus({filled:true}),'已成交');
  assert.equal(recommendationStatus({reason:'未触及限价'}),'未触及限价');
});
