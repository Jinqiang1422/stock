import test from 'node:test';
import assert from 'node:assert/strict';
import {screen,technical} from '../src/research.mjs';
import {createRadar,signalFor} from '../src/radar.mjs';
const id='sz300476',date='2026-12-14',stock={id,name:'样本',amount:20000,close:10};
const market={stocks:[stock],date};
const financial={growth:31,pe:19,revenueGrowth:0,cashPerShare:1,profit:1};
test('筛选保持可比日期，排除空值、临界值和亏损股',()=>{
  const run=change=>screen(market,{date,rows:{[id]:{...financial,...change}}}).matches.length;
  assert.equal(run({}),1);
  for(const patch of [{growth:30},{growth:null},{pe:20},{pe:-1},{profit:-1},{revenueGrowth:null},{cashPerShare:0}])assert.equal(run(patch),0);
  assert.throws(()=>screen(market,{date:'2026-12-10'}));
});
test('日线不足时不虚构历史收益',()=>{
  assert.equal(technical([]),null);
  const result=technical(Array.from({length:31},(_,i)=>[String(i),10,10,10,10,1]));
  assert.equal(result.change60,null);assert.equal(result.simulation.count,0);
});
test('拒绝过时报价，除权日关闭均线提醒',()=>{
  const time='2026-12-15T10:00:00',q={time,previous:10,price:9.5};
  assert.equal(signalFor(q,null,5,'2026-12-15T10:02:00'),null);
  const base={date,close:10,sum19:190,ma20:10};
  assert.deepEqual(signalFor(q,base,5,time).flags,['跌幅达标','跌破20日均线']);
  assert.deepEqual(signalFor(q,{...base,close:11},5,time).flags,['跌幅达标']);
});
test('价格与公告跨重启去重，首次获取只记录公告基线',async()=>{
  let state,news=[{date,title:'旧公告'}],time='2026-12-15T10:00:00';
  const options={market:()=>market,now:()=>time,storage:{load:async()=>state,save:async s=>{state=structuredClone(s)}},
    fetchQuotes:async()=>new Map([[id,{time,price:11,previous:10}]]),fetchNews:async()=>news,loadBars:async()=>[]};
  const radar=await createRadar(options);
  await radar.tick();assert.equal(state.events.length,1);
  news=[{date:'2026-12-15',title:'新公告'},...news];time='2026-12-15T10:20:00';
  await radar.tick();assert.equal(state.events.length,2);
  await (await createRadar(options)).tick();assert.equal(state.events.length,2);
});
