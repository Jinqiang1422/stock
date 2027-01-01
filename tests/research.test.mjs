import test from 'node:test';
import assert from 'node:assert/strict';
import {cp,mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {gzipSync} from 'node:zlib';
import {technical} from '../src/research.mjs';
import {createRadar,signalFor} from '../src/radar.mjs';
const id='sz300476',date='2026-12-14',stock={id,name:'样本',amount:20000,close:10};
const market={stocks:[stock],date};
test('基础指标只读取所需的最近 61 根日线，不触发历史交易模拟',()=>{
  const bars=Array.from({length:280},(_,i)=>[String(i),10,10,10,10,1]);
  Object.defineProperty(bars,40,{get(){throw Error('额外读取历史模拟区间')}});
  assert.deepEqual(technical(bars),{ma5:10,ma20:10,volRatio:1,change5:0,change20:0,change60:0});
});
async function sandbox(t){
  const dir=await mkdtemp(join(tmpdir(),'zhishi-research-'));
  t.after(()=>rm(dir,{force:true,recursive:true}));
  await cp(new URL('../src/',import.meta.url),join(dir,'src'),{recursive:true});
  await mkdir(join(dir,'data','replay'),{recursive:true});
  return {archive:join(dir,'data','replay','accounts-2026-09-30-'+date+'.gz'),
    ...await import(pathToFileURL(join(dir,'src','research.mjs')))};
}
test('投研复用同批财报，同日行情修订、财报补正或损坏时不复用旧结果',async t=>{
  const {universe,archive}=await sandbox(t);
  const write=growth=>writeFile(archive,gzipSync(JSON.stringify([[id.slice(2),{period:'2026-09-30',disclosed:'2026-10-30',growth}]])));
  const one={date,unified:true,updated:date,revision:'r1',stocks:[{...stock,pe:18}]};
  const two={...one,revision:'r2',stocks:[{...stock,pe:20}]};
  await write(10);
  assert.equal((await universe(one)).rows[id].pe,18);
  assert.equal((await universe(two)).rows[id].pe,20);
  await write(123);
  assert.equal((await universe(two)).rows[id].growth,123);
  await writeFile(archive,'broken');
  await assert.rejects(universe(two));
});
test('首次补齐财报后，再次缺档仍能恢复',async t=>{
  const {universe,archive}=await sandbox(t);
  let growth=10;
  t.mock.method(globalThis,'fetch',async()=>Response.json({success:true,result:{pages:1,count:1,
    data:[{SECURITY_CODE:id.slice(2),REPORTDATE:'2026-09-30',NOTICE_DATE:'2026-10-30',SJLTZ:growth}]}}));
  const current={...market,unified:true};
  assert.equal((await universe(current)).rows[id].growth,10);
  await rm(archive);
  growth=20;
  assert.equal((await universe(current)).rows[id].growth,20);
});
test('统一行情和单股财报齐全时，投研无需再加载全市场财报',async t=>{
  const {research}=await sandbox(t);
  const calls=[];
  t.mock.method(globalThis,'fetch',async url=>{
    calls.push(url);
    return Response.json(url.includes('anotice')?{data:{list:[]}}:{result:{data:[{REPORTDATE:'2026-09-30',NOTICE_DATE:'2026-10-30'}]}});
  });
  const detail=await research({...market,unified:true},id,async()=>[]);
  assert.equal(detail.financials.length,1);
  assert.equal(calls.length,2);
});
test('日线不足时不虚构长期涨幅',()=>{
  assert.equal(technical([]),null);
  const result=technical(Array.from({length:31},(_,i)=>[String(i),10,10,10,10,1]));
  assert.equal(result.change60,null);assert.equal(result.ma20,10);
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
  assert.deepEqual((await createRadar(options)).watchIds(),[]);
  state={ids:[id],threshold:5,events:[],seen:{}};
  const radar=await createRadar(options);
  await radar.tick();assert.equal(state.events.length,1);
  news=[{date:'2026-12-15',title:'新公告'},...news];time='2026-12-15T10:20:00';
  await radar.tick();assert.equal(state.events.length,2);
  await (await createRadar(options)).tick();assert.equal(state.events.length,2);
});

test('公告索引显式指向其他证券时，不能用请求代码拼出伪匹配链接',async t=>{
  const {announcements}=await import('../src/research.mjs');
  const row={title:'业绩预告',notice_date:'2026-12-14',art_code:'AN1234',codes:[{stock_code:'600000'}]};
  t.mock.method(globalThis,'fetch',async()=>Response.json({data:{list:[row]}}));
  await assert.rejects(announcements(id),/代码不匹配/);
  row.codes.push({stock_code:id.slice(2)});
  assert.equal((await announcements(id))[0].url,'https://data.eastmoney.com/notices/detail/300476/AN1234.html');
});
