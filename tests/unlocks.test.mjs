import test from 'node:test';
import assert from 'node:assert/strict';
import {createUnlocks,normalizeUnlocks} from '../src/unlocks.mjs';

const day='2026-12-17',end='2027-01-15',stocks=[{id:'sz000001'},{id:'sh600000'},{id:'bj920001'},{id:'hk00700'}];
const item={code:'000001',day,ratio:.125,shares:1260000,type:'首发限售'};

test('解禁日历只按日期查询，沪深京代码按本地股票列表匹配，保留零前缀和多批次',async()=>{
  let calls=0;
  const read=createUnlocks({now:()=>day+'T16:00:00',primary:async(...args)=>{
    calls++;assert.deepEqual(args,[day,end]);
    return [item,{...item,day:end},item,{...item,code:'600000'},{...item,code:'920001'},{...item,code:'123456'}];
  }});
  const [first,second]=await Promise.all([read(stocks),read(stocks.slice(0,1))]);
  assert.equal(calls,1);assert.equal(first.events.length,4);
  assert.deepEqual(second.events.map(x=>x.day),[day,end]);
  assert.equal(second.events[0].id,'sz000001');assert.equal(second.events[0].shares,1260000);
  assert.equal(second.events[0].percent,12.5);
  assert.ok(first.events.some(e=>e.id==='bj920001'));
});
test('无效日期与空响应不可当作无解禁，未提供的数量和比例保留缺失状态',()=>{
  for(const a of [[],null,[{...item,day:'2026-12-32'}],[{...item,day:'2027-01-16'}],[{...item,code:'1'}]]){
    assert.throws(()=>normalizeUnlocks(a,day,end));
  }
  const [row]=normalizeUnlocks([{...item,ratio:null,shares:null}],day,end);
  assert.equal(row.percent,null);assert.equal(row.shares,null);
});
test('失败切换、按小时更新、标记旧数据、短期限频，跨日不沿用过期数据',async()=>{
  let stamp=day+'T10:00:00',attempts=0;
  const read=createUnlocks({now:()=>stamp,primary:async()=>[],fallback:async()=>{
    if(++attempts>1)throw Error('offline');
    return [item];
  }});
  assert.equal((await read(stocks)).source,'东方财富直连');
  stamp=day+'T10:50:00';assert.equal((await read(stocks)).stale,false);
  stamp=day+'T11:00:00';assert.equal((await read(stocks)).stale,true);
  await read(stocks);assert.equal(attempts,2);
  stamp='2026-12-18T00:00:00';await assert.rejects(read(stocks));assert.equal(attempts,3);
});
