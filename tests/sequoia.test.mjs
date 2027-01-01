import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {createSequoia,execute,settings} from '../src/sequoia.mjs';

const scan={op:'scan',source:'tickflow',fallbacks:[],cards:true};
function processStub({code,stdout='',stderr='',killed=false}){
  const child=Object.assign(new EventEmitter(),{stdout:new PassThrough(),stderr:new PassThrough(),killed});
  setImmediate(()=>{
    child.stdout.end(stdout);
    child.stderr.end(stderr);
    setImmediate(()=>child.emit('close',code));
  });
  return child;
}
test('repair a missing interpreter once, only before the first scan event',async()=>{
  const steps=[],args=[];
  const options={
    launch:(_,command)=>{
      args.push(command);
      return processStub(args.length===1?{code:103}:{code:0,stdout:'@sequoia {"step":"scan"}\n@sequoia {"done":true}\n'});
    },
    repair:async()=>steps.push('repaired')
  };
  assert.deepEqual(await execute(scan,s=>steps.push(s),options),{done:true});
  assert.deepEqual(steps,['repair','repaired','scan']);
  assert.equal(args.length,2);
  assert.deepEqual(args[0],args[1]);
  let repairs=0;
  const failed={launch:()=>processStub({code:103}),repair:async()=>repairs++};
  await assert.rejects(execute(scan,()=>{},failed),/运行时已失效/);
  assert.equal(repairs,1);
});
test('never replay a started scan or expose subprocess details in diagnostics',async()=>{
  let repairs=0;
  for(const [failure,expected] of [
    [{code:103,stdout:'@sequoia {"step":"rps"}\n'},/退出码 103/],
    [{code:1,stderr:'ModuleNotFoundError: secret\n'},/依赖/],
    [{code:1,killed:true},/超时/],
    [{code:1,stderr:'secret'},/退出码 1/]
  ]){
    await assert.rejects(execute(scan,()=>{},{launch:()=>processStub(failure),repair:async()=>repairs++}),
      e=>expected.test(e.message)&&!e.message.includes('secret'));
  }
  assert.equal(repairs,0);
});

const config={source:'tickflow',fallbacks:['baostock','akshare'],daily:true,notify:'dashboard'};
const day='2026-12-22';
const result={report:{source:'tickflow',day,noticeDay:day,names:{'000001':'平安银行'},covered:5100,
  groups:[{key:'turtle',codes:['000001']},{key:'private_placement',codes:[]}]}};
const status=s=>s.request({op:'status'});
async function done(s){
  for(let n=0;n<200;n++){
    const state=await status(s);
    if(!state.busy)return state;
    await wait(5);
  }
  assert.fail('timeout');
}
async function fixture(t){
  const dir=await mkdtemp(join(tmpdir(),'stock-sequoia-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const calls=[],sent=[];
  const opts={dir,installed:()=>true,now:()=>day+'T19:15:00',run:async job=>{calls.push(job);return result},send:async text=>{sent.push(text);return ''}};
  return {opts,calls,sent};
}
test('source validation and credentials never enter the saved configuration',()=>{
  assert.deepEqual(settings({...config,token:'hidden'}),config);
  for(const unsafe of [{source:'--cards'},{fallbacks:['tickflow']},{fallbacks:['other']},{fallbacks:['akshare','akshare']},{notify:true},{daily:'true'}])
    assert.throws(()=>settings({...config,...unsafe}));
});
test('daily job is reserved once per trading day across restart, manual scans never post',async t=>{
  const {opts,calls,sent}=await fixture(t);
  const s=await createSequoia(opts);
  await s.request({op:'configure',...config});
  await s.request({op:'scan'});
  assert.equal((await done(s)).market.covered,5100);
  assert.equal(sent.length,0);
  await Promise.all([s.tick(),s.tick()]);
  const state=await done(s);
  assert.equal(state.market.groups.length,1);
  assert.equal(state.notice.group.key,'private_placement');
  assert.match(sent[0],/平安银行000001/);
  const again=await createSequoia(opts);
  await again.tick();
  assert.equal(calls.length,2);
  assert.equal(calls[1].lastDay,undefined);
  assert.equal(sent.length,1);
  assert.deepEqual(calls[0].fallbacks,config.fallbacks);
});
test('a manual catch-up scan keeps current disclosures separate from prior prices',async t=>{
  const {opts,sent}=await fixture(t);
  const s=await createSequoia(opts);
  await s.request({op:'scan'});await done(s);
  const next=await createSequoia({...opts,run:async job=>{
    assert.equal(job.lastDay,day);
    return {problem:'目标日无有效日线',report:{...result.report,day:'2026-12-23',noticeDay:'2026-12-24'}};
  }});
  await next.request({op:'scan'});
  const st=await done(next);
  assert.equal(st.market.day,'2026-12-23');
  assert.equal(st.notice.marketDay,null);
  assert.equal(st.notice.day,'2026-12-24');
  assert.equal(sent.length,0);
});
test('maintenance and partial failure preserve the valid market report',async t=>{
  const {opts}=await fixture(t);
  const s=await createSequoia(opts);
  await s.request({op:'scan'});await done(s);
  const next=await createSequoia({...opts,run:async j=>j.op==='scan'?{problem:'行情缺失',
    report:{day:null,noticeDay:'2026-12-23',groups:[{key:'private_placement',codes:['000002']}]}}:{done:true,count:42}});
  await next.request({op:'backfill',source:'baostock'});
  assert.equal((await done(next)).last.count,42);
  await next.request({op:'scan'});
  const st=await done(next);
  assert.equal(st.market.day,day);
  assert.equal(st.notice.day,'2026-12-23');
  assert.equal(st.last.note,'行情缺失');
});
test('reject concurrent writers, unsupported actions and preview operations',async t=>{
  const {opts}=await fixture(t);
  let release;
  const s=await createSequoia({...opts,run:()=>new Promise(ok=>{release=ok})});
  await assert.rejects(s.request({op:'shell'}));
  await assert.rejects(s.request({op:'sync',source:'unknown'}));
  await s.request({op:'scan'});
  await assert.rejects(s.request({op:'sync',source:'akshare'}));
  release(result);await done(s);
  const preview=await createSequoia({...opts,preview:true});
  await assert.rejects(preview.request({op:'scan'}));
  assert.equal(await preview.tick(),undefined);
});
test('scheduled card routing skips holidays, weekends and early scans',async t=>{
  const {opts,calls}=await fixture(t);
  let now;
  const s=await createSequoia({...opts,now:()=>now});
  await s.request({op:'configure',...config,notify:'cards'});
  for(now of ['2026-12-22T19:14:59','2026-12-26T19:16:00','2027-01-01T22:00:00'])await s.tick();
  assert.equal(calls.length,0);
  now=day+'T19:17:00';
  await s.tick();await done(s);
  assert.equal(calls[0].cards,true);
});
test('盘后修订发生在扫描中时保留上次报告，禁发过期摘要，重启不重复推送',async t=>{
  const {opts,sent}=await fixture(t);
  let revision='prior',release;
  const jobs=[];
  const s=await createSequoia({...opts,market:()=>({date:day,revision}),run:async job=>{
    jobs.push(job);
    if(jobs.length>1)await new Promise(resolve=>{release=resolve});
    return {report:{...result.report,revision:job.revision,shared:'time'}};
  }});
  await s.request({op:'configure',...config});
  await s.request({op:'scan'});await done(s);
  revision='second';
  await s.tick();
  revision='third';
  release();
  const st=await done(s);
  assert.equal(sent.length,0);
  assert.equal(jobs[1].revision,'second');
  assert.equal(st.market.revision,'prior');
  assert.match(st.last.note,/版本/);
  await (await createSequoia(opts)).tick();
  assert.equal(sent.length,0);
});

test('统一补扫只发布指定收盘版本的形态，保留独立公告，不发送消息',async t=>{
  const {opts,sent}=await fixture(t);
  const revision='current';
  let verified=true;
  const service=await createSequoia({...opts,market:()=>({date:day,revision}),run:async job=>{
    assert.equal(job.cards,false);
    return {report:{...result.report,revision:verified?revision:undefined,groups:job.closeOnly?result.report.groups.slice(0,1):result.report.groups}};
  }});
  await service.request({op:'scan'});
  const first=await done(service);
  await assert.rejects(service.request({op:'scan',closeOnly:true,revision:'old'}));
  const refresh=()=>service.request({op:'scan',closeOnly:true,revision});
  await refresh();
  const updated=await done(service);
  assert.deepEqual(updated.notice,first.notice);
  assert.equal(updated.market.revision,revision);
  verified=false;
  await refresh();
  const failed=await done(service);
  assert.equal(failed.market.revision,revision);
  assert.match(failed.last.note,/版本/);
  assert.deepEqual(sent,[]);
});

test('同日独立来源的手动重扫不能覆盖已匹配快照的形态结果，失败重试保留原公告',async t=>{
  const {opts}=await fixture(t);
  const revision='current';
  let run=0;
  const s=await createSequoia({...opts,market:()=>({date:day,revision}),run:async()=>{
    run++;
    if(run===1)return {report:{...result.report,revision}};
    if(run===2)return result;
    return {problem:'缺少历史行情'};
  }});
  await s.request({op:'scan'});
  const first=await done(s);
  await s.request({op:'scan'});
  const next=await done(s);
  assert.deepEqual(next.market,first.market);
  assert.equal(next.notice.marketDay,null);
  await s.request({op:'scan',closeOnly:true,revision});
  const last=await done(s);
  assert.deepEqual(last.market,first.market);
  assert.deepEqual(last.notice,next.notice);
  assert.equal(last.last.note,'缺少历史行情');
});
