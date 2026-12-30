import {test} from 'node:test';
import assert from 'node:assert/strict';
import {macd,closedSlot,indicators,signalForPosition,fiveMinuteBars} from '../src/signals.mjs';
import {createMonitor} from '../src/monitor.mjs';
import {makePush} from '../src/feishu.mjs';

const day='2026-12-17',slot=day+'T10:00:00';
const stock={id:'sh600000',name:'示例',cost:10,bought:day};
test('同一批封闭分钟线复用计算，区分回看长度，同一时点修订后失效',async t=>{
  let source=bars();
  source.at(-4).high=12;
  t.mock.method(globalThis,'fetch',async()=>Response.json(source));
  const rows=await fiveMinuteBars(stock.id),first=indicators(rows,slot);
  assert.equal(first.high,12);
  assert.equal(indicators(rows,slot),first);
  assert.ok(Object.isFrozen(first));
  assert.equal(indicators(rows,slot,2).high,10.01);
  source=bars(.3);
  assert.equal(indicators(await fiveMinuteBars(stock.id),slot).close,10.3);
  assert.equal(indicators(source,slot).close,10.3);
  source.at(-1).volume=0;
  assert.equal(indicators(source,slot),null);
});
function bars(move=0.2,volume=20000){
  const rows=[];
  for(const date of ['10','11','14','15','16','17']){
    for(let i=0;i<(date==='17'?6:48);i++){
      const mins=(i<24?575:665)+5*i;
      const time=String(Math.floor(mins/60)).padStart(2,'0')+':'+String(mins%60).padStart(2,'0')+':00';
      const close=date==='17'&&i===5?10+move:10;
      rows.push({day:'2026-12-'+date+' '+time,open:10,low:Math.min(close,9.99),high:Math.max(close,10.01),close,volume:date==='17'?volume:10000});
    }
  }
  return rows;
}
function harness({load=async()=>bars(),send,cap=45}={}){
  let state=[stock],time=slot,price=10.2,bound=true,previous=10;
  const messages=[];
  const push=makePush({load:async()=>({hook:'fake'})},async(c,text)=>{messages.push(text);return send?.()||''});
  const open=()=>createMonitor({
    storage:{load:async()=>structuredClone(state),save:async v=>{state=structuredClone(v)}},
    now:()=>time,stocks:()=>[stock],marketDate:()=>'2026-12-16',marketCap:()=>cap,
    getBars:load,bound:async()=>bound,notify:async text=>(await push)({},'holdings',{text}),
    getQuotes:async()=>new Map([[stock.id,{time,price,previous,name:stock.name}]])
  });
  return {messages,open,setTime:t=>{time=t},setPrice:x=>{price=x},setBound:x=>{bound=x},setPrevious:x=>{previous=x}};
}
test('仅采集本交易时段已结束的 5 分钟线，排除午休、周末和未完结线',()=>{
  for(const time of ['09:34:59','11:31:00','13:04:59','15:01:00'])assert.equal(closedSlot(day+'T'+time),'');
  assert.equal(closedSlot('2026-12-19T10:00:00'),'');
  assert.equal(closedSlot(day+'T10:04:59'),slot);
  const a=bars();a.push({...a.at(-1),day:day+' 10:05:00',close:1});
  const result=indicators(a,slot);
  assert.equal(result.ratio,2);assert.equal(result.close,10.2);
  assert.equal(indicators(a.slice(0,-2),slot),null);
  assert.equal(indicators(a.filter(x=>x.day!=='2026-12-11 10:00:00'),slot),null);
  assert.equal(indicators(a.filter(x=>x.day!=='2026-12-17 09:55:00'),slot),null);
  assert.equal(indicators([...a.slice(0,-1),a.at(-2)],slot),null);
  assert.equal(indicators(bars(.2,0),slot),null);
});
test('MACD 递推、均量及方向确认，突破不能由未确认的报价替代',()=>{
  const x=macd([10,11]);
  assert.ok(Math.abs(x.dif-(2/13-2/27))<1e-12);
  assert.ok(Math.abs(x.dea-x.dif/5)<1e-12);
  const m=indicators(bars(),slot),q={price:10.2,previous:10,time:slot};
  assert.equal(signalForPosition(m,q,true).kind,'add');
  assert.equal(signalForPosition(m,q,false).kind,'hold');
  assert.equal(signalForPosition(m,{...q,price:10},true).kind,'');
  assert.equal(signalForPosition(m,{...q,previous:9},true),null);
  assert.equal(signalForPosition(indicators(bars(0),slot),q,true).kind,'');
  assert.equal(signalForPosition(indicators(bars(.2,11000),slot),q,true).kind,'');
  const a=bars(.1,5000);
  Object.assign(a.at(-2),{close:10.2,high:10.2});
  assert.equal(signalForPosition(indicators(a,slot),q,true).kind,'hold');
});
test('无总资产时，页面和飞书仅作技术观察并标注额度待核验，保留量价、均线、MACD 和去重',async()=>{
  let n=0;
  const h=harness({load:async()=>{n++;return bars()}});
  const m=await h.open();await m.tick();await m.tick();assert.equal(n,1);
  await (await h.open()).tick();assert.equal(h.messages.length,1);
  const msg=h.messages[0];
  for(const pattern of [/技术观察/,/仓位额度待核验/,/突破/,/MACD 金叉/,/MA20/,/2\.00 倍/,/10:00/,/未自动下单/])assert.match(msg,pattern);
  assert.doesNotMatch(msg,/继续买入|持有股数|每股成本|盈亏金额/);
  const p=(await m.request({op:'status'})).rows[0];
  assert.equal(p.signals.add.state,'sent');assert.equal(p.technical.kind,'add');
  assert.equal(p.technical.label,'技术观察');assert.match(p.technical.reason,/仓位额度待核验/);
});
test('风险开关，持有和卖出分开提醒，今日买入提示 T+1，卖出后不反向提示',async()=>{
  let data=bars();
  const h=harness({cap:0,load:async()=>data});
  await (await h.open()).tick();assert.match(h.messages[0],/持有.*[\s\S]*暂停开仓/);
  data=bars(-.2);h.setPrice(9.8);
  await (await h.open()).tick();assert.match(h.messages[1],/卖出[\s\S]*放量跌破[\s\S]*死叉[\s\S]*T\+1/);
  data=bars();h.setPrice(10.2);await (await h.open()).tick();assert.equal(h.messages.length,2);
});
test('行情缺失、午休、未绑定跳过；止盈优先，停止监控后无残留提醒',async()=>{
  const h=harness();const m=await h.open();
  h.setTime(day+'T12:00:00');await m.tick();h.setTime(slot);
  h.setPrevious(8);await m.tick();h.setPrevious(10);h.setBound(false);await m.tick();
  assert.equal(h.messages.length,0);h.setBound(true);h.setPrice(11);await m.tick();
  assert.equal(h.messages.length,1);assert.match(h.messages[0],/止盈/);
  h.setPrice(10.2);await m.tick();assert.equal(h.messages.length,1);
  await m.request({op:'remove',id:stock.id});await m.tick();assert.equal(h.messages.length,1);
  const errors=harness({load:async()=>{throw Error('timeout')}});
  const other=await errors.open();await other.tick();
  assert.match((await other.request({op:'status'})).rows[0].technical.reason,/缺失/);
  assert.equal(errors.messages.length,0);
});
test('技术信号明确失败限频重试，送达未知不重复，分钟行情不阻塞止损',async()=>{
  let n=0;
  const h=harness({send:()=>{if(!n++)return '拒收';throw Error('timeout')}});
  const m=await h.open();await m.tick();await m.tick();assert.equal(h.messages.length,1);
  h.setTime(day+'T10:01:00');await m.tick();h.setTime(day+'T10:02:00');await m.tick();
  assert.equal(h.messages.length,2);
  assert.equal((await m.request({op:'status'})).rows[0].signals.add.state,'unknown');
  const started=Promise.withResolvers(),pending=Promise.withResolvers();
  const slow=harness({load:()=>{started.resolve();return pending.promise}});
  const monitor=await slow.open(),job=monitor.tick();await started.promise;
  slow.setPrice(9.4);await monitor.tick();assert.match(slow.messages[0],/止损/);
  pending.resolve(bars());await job;assert.equal(slow.messages.length,1);
});
