import test from 'node:test';
import assert from 'node:assert/strict';
import {calendarThrough,following,tradingDay,inSession,completedMinutes} from '../src/calendar.mjs';
import {archiveHealth,archiveMonitor} from '../src/research-history.mjs';
import {createAistock} from '../src/aistock4a.mjs';

const iso=date=>date.toISOString().slice(0,10);
test('2027 年七段休市、周末调休、复市和交易分钟使用同一份交易所日历',()=>{
  assert.equal(calendarThrough,'2027-12-31');
  for(const [before,after] of [
    ['2026-12-31','2027-01-04'],['2027-02-04','2027-02-15'],['2027-04-02','2027-04-06'],
    ['2027-04-30','2027-05-06'],['2027-06-08','2027-06-10'],['2027-09-14','2027-09-16'],
    ['2027-09-30','2027-10-08']
  ]){
    assert.ok(tradingDay(before));assert.equal(iso(following(before)),after);
    for(let t=Date.parse(before)+86400000;t<Date.parse(after);t+=86400000){
      const day=iso(new Date(t));
      assert.equal(tradingDay(day),false,day);
      assert.equal(inSession(day+'T10:15:00'),false);
      assert.equal(completedMinutes(day+'T16:00:00'),0);
    }
    assert.ok(inSession(after+'T09:30:00'));
  }
  for(const day of ['01-31','02-14','05-08','09-26','10-09'])assert.equal(tradingDay('2027-'+day),false);
  const days=Array.from({length:365},(_,n)=>iso(new Date(Date.UTC(2027,0,n+1))));
  assert.equal(days.filter(tradingDay).length,243);
  assert.ok(iso(following(calendarThrough))>calendarThrough);
});

const calendar=['2027-02-03','2027-02-04','2027-02-15','2027-02-16'].map(date=>({date}));
const m={date:'2027-02-16',decisionId:'latest'};
const empty={...m,samples:[]};
const first={date:'2027-02-04',samples:[{id:'example'}]};
test('归档从首条保留记录计数，周末和春节不报缺档，空样本与撤销分开',()=>{
  const h=archiveHealth(m,[first,empty],calendar);
  assert.equal(h.state,'gap');assert.equal(h.count,1);assert.equal(h.samples,0);
  assert.deepEqual(h.missing,['2027-02-15']);
  assert.equal(archiveHealth(m,[empty],calendar).state,'ok');
  assert.equal(archiveHealth(m,[],calendar).state,'pending');
  assert.equal(archiveHealth(m,[first],calendar).state,'pending');
  assert.equal(archiveHealth(m,[first],calendar.slice(0,-1)).state,'unverified');
});

test('归档失败无路径泄漏；并发去重、重试恢复，基准缺失不报正常',async()=>{
  let attempts=0,reads=0,version=1;
  const monitor=archiveMonitor({market:()=>m,version:async()=>version,now:()=>m.date+'T16:00:00',
    save:async()=>{if(++attempts===1)throw Error('DO_NOT_EXPORT');return [empty]},
    benchmark:async()=>{if(++reads===1)throw Error('missing');return calendar}});
  await Promise.all([monitor.capture(),monitor.capture()]);
  assert.equal(attempts,1);assert.equal(monitor.health().state,'failed');
  assert.equal(monitor.health().failedAt,m.date+'T16:00:00');
  assert.doesNotMatch(JSON.stringify(monitor.health()),/DO_NOT_EXPORT/);
  await monitor.capture();assert.equal(monitor.health().state,'unverified');
  await monitor.capture();assert.equal(monitor.health().state,'ok');
  await monitor.capture();assert.equal(attempts,3);
  version++;await monitor.capture();assert.equal(attempts,4);
  assert.equal(monitor.generation(),3);
});

test('换版时串行保存，旧结果不能覆盖新版状态，预览不写档',async()=>{
  let current=first;
  const seen=[],hold=Promise.withResolvers();
  const options={market:()=>current,version:async()=>1,benchmark:async()=>calendar,save:async snapshot=>{
    seen.push(snapshot.date);if(snapshot===first)await hold.promise;return [snapshot];
  }};
  const preview=archiveMonitor({...options,preview:true});await preview.capture();
  assert.equal(preview.health().state,'preview');assert.equal(seen.length,0);
  const monitor=archiveMonitor(options);const prior=monitor.capture();
  current=empty;const next=monitor.capture();hold.resolve();await prior;
  assert.equal(monitor.health().state,'checking');await next;
  assert.deepEqual(seen,[first.date,m.date]);assert.equal(monitor.health().last,m.date);
  assert.equal(monitor.health().state,'ok');
});

test('阶段组件依赖探测未通过时不运行任务或输出研究证据',async()=>{
  const job=createAistock({installed:async()=>false,market:()=>assert.fail('不应读取行情')});
  assert.deepEqual(await job({op:'status'}),{installed:false});
  assert.equal(await job({op:'summary'}),null);
});
