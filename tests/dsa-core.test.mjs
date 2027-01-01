import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {createBridge} from '../src/dsa/bridge.mjs';
import {windowFor} from '../src/dsa/decisions.mjs';
import {costBars} from '../src/dsa/chips.mjs';
import {run as deep} from '../src/dsa/deep.mjs';
import {run as feeds} from '../src/dsa/feeds.mjs';

const installed=existsSync('data/dsa/venv/pyvenv.cfg')&&existsSync('research/dsa-upstream/src');
test('独立环境缺失：请求有界失败、释放队列',async()=>{
  const b=createBridge({file:'./nonexistent-dsa-python'});
  await assert.rejects(b.call('health','providers',{}),/独立研究环境/);
  assert.equal(b.status().queued,0);assert.equal(b.status().running,false);
});
test('计算取消和超时后可跨模块复用，异常不串到下一请求',{skip:!installed},async t=>{
  const slow=createBridge({timeout:1}),b=createBridge();t.after(()=>{b.close();slow.close()});
  await assert.rejects(slow.call('screen','catalog',{}),/超时/);
  const controller=new AbortController();
  const req=b.call('health','providers',{},controller.signal);await delay(5);controller.abort();
  await assert.rejects(req,/取消/);
  const jobs=await Promise.allSettled([b.call('screen','catalog',{}),b.call('unknown','bad',{}),b.call('health','providers',{})]);
  assert.equal(jobs[0].value.items.length,12);assert.equal(jobs[1].status,'rejected');assert.ok(jobs[2].value.providers);
  assert.equal(b.status().starts,2);assert.equal(b.status().queued,0);
});
test('后验按登记后首个收盘对齐；排除未来、跳日、停牌及除权后价格触及',()=>{
  const r={asOf:'2026-12-31',anchor:'2027-01-04',close:10};
  const series=[r.asOf,r.anchor,'2027-01-05','2027-01-06'].map((d,i)=>[d,10,10+i,14,9,100]);
  const index=new Map([[r.anchor,100],['2027-01-05',101]]);
  const check=day=>windowFor(r,day,series,index);
  assert.equal(check(r.asOf).elapsed,-1);
  const w=check('2027-01-05');assert.equal(w.elapsed,1);assert.equal(w.bars.length,2);
  assert.equal(w.comparable,true);assert.ok(Math.abs(w.benchmark['1d']-1)<1e-6);
  series[0][2]=9.8;assert.equal(check('2027-01-05').comparable,false);
  series[2][5]=0;assert.equal(check('2027-01-06').bars.length,1);
  series.splice(2,1);assert.equal(check('2027-01-06').bars.length,1);
});
test('筹码：手转股，拒绝异日、空换手、非法成交量和收盘冲突',()=>{
  const date='2026-12-31',line=date+',10,10,11,9,12,12000,0,0,0,0.1';
  const parse=(row,close=10)=>costBars({id:'sh600000',close,traded:true},date,{code:'600000',klines:[row]});
  assert.equal(parse(line)[0].volume,1200);assert.throws(()=>parse(line,11));
  for(const bad of [line.replace(date,'2027-01-04'),line.replace(',12,',',-12,'),line.slice(0,-3)])assert.throws(()=>parse(bad));
});
test('预览禁止外部模型，未授权不执行；资讯不接受任意 URL',async()=>{
  const query={op:'start',storage:()=>({}),input:{mode:'agents',consent:'codex',configId:'test'}};
  await assert.rejects(deep({...query,preview:true}),/确认调用/);
  await assert.rejects(deep({...query,input:{mode:'single'}}),/确认调用/);
  await assert.rejects(feeds({input:{url:'https://example.invalid'},op:'test'}),/不接收网址/);
});
test('独立意见按五个角色逐次调用再综合；仅使用公开字段和任务自己的取消信号',async()=>{
  const snapshot={date:'2026-12-31',revision:'copy'},id='sh600000';
  const calls=[],ops=[],signal=new AbortController().signal;
  const stock={id,name:'示例',close:10,pct:1,private:'机密'};
  const ctx={snapshot,signal,market:()=>snapshot,storage:()=>({load:async()=>null}),stocks:new Map([[id,stock]]),
    input:{id,mode:'agents',consent:'codex',configId:'sample'},
    studio:{request:async({op})=>op==='news'?{items:[]}:{stock,private:'机密'}},
    python:async(op,payload,task)=>{ops.push([op,task]);return op==='render'?{text:null}:{conflict_type:'none'}},
    codex:{config:async()=>({}),ask:async(msg,context)=>{
      calls.push({msg,context});return {answer:JSON.stringify({reasoning:'样本',signal:'hold',confidence:.5,score:52}),modelName:'sample'};
    }}};
  const {key}=await deep({...ctx,op:'start'});await delay(10);
  const {jobs}=await deep({...ctx,op:'status'}),report=jobs.find(j=>j.key===key).items[0].result;
  assert.equal(calls.length,6);assert.equal(new Set(calls.map(c=>c.msg.messages[0].content)).size,6);
  assert.equal(report.opinions.length,5);assert.doesNotMatch(JSON.stringify(calls),/机密/);
  assert.deepEqual(ops.map(([op])=>op),['disagreement','render']);assert.notEqual(ops[0][1],signal);assert.equal(ops[0][1],ops[1][1]);
  const {run}=await import('../src/dsa/decisions.mjs');
  const draft=()=>run({...ctx,op:'draft',input:{id,report:report.key},storage:name=>({load:async()=>name==='dsa-reports'?[report]:[]})});
  assert.equal((await draft()).draft.score,52);snapshot.revision='different';await assert.rejects(draft(),/当前行情/);
});
