import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reviewTrade,summarizeReviews} from '../src/review.mjs';
import {riskGate,recommendationStatus,maxMonitorPositions} from '../src/risk.mjs';

const dates=['2026-12-14','2026-12-15','2026-12-16','2026-12-17','2026-12-18'];
const series=new Map([['sh600000',dates.map((date,i)=>[date,100+i*2,100+i*2,105+i*2,95+i*2,1000])]]);

test('交易复盘记录 MFE、MAE 和止损后路径',()=>{
  const trade=reviewTrade({id:'sh600000',name:'样本',date:dates[0],fill:100,exit:dates[1],reason:'loss',net:-5},series,dates,5);
  assert.equal(trade.review.complete,true);
  assert.ok(Math.abs(trade.review.mfe-7)<1e-8);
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
