import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,cp,mkdir,rm,readFile,writeFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {once} from 'node:events';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createServer} from 'node:net';
import {setTimeout as wait} from 'node:timers/promises';
import {requestCache} from '../src/snapshots.mjs';
import {priceIndex} from '../src/review.mjs';
import {closeRows,closeBatch} from '../src/market.mjs';
import {alignBars} from '../src/strategy.mjs';
import market from './fixtures/market.mjs';

test('parallel misses share one load and errors do not poison future requests',async()=>{
  const get=requestCache(2);
  let attempts=0;
  const load=async()=>{if(++attempts===1)throw Error('unavailable');return 42};
  const failed=await Promise.allSettled(Array.from({length:100},()=>get('A',load)));
  assert.equal(failed.filter(r=>r.status==='rejected').length,100);
  assert.equal(attempts,1);
  assert.equal(await get('A',load),42);
  assert.equal(await get('A',load),42);
  assert.equal(attempts,2);
});
test('bounded cache respects access order, expiration and concurrent load limit',async()=>{
  const get=requestCache(2);
  let n=0;
  const load=()=>++n;
  const jobs=[get('A',load),get('B',load)];
  await assert.rejects(get('C',load),/请求过多/);
  await Promise.all(jobs);
  assert.equal(await get('A',load),1);
  await get('C',load);
  assert.equal(await get('B',load),4);
  const expired=requestCache(1,0);
  assert.equal(await expired('X',load),5);
  assert.equal(await expired('X',load),6);
});
test('simulation indexes only symbols requested and leaves the input unchanged',()=>{
  const row=['2026-12-15',12],series=new Map([['A',[row]],['unused',null]]);
  const index=priceIndex(series);
  assert.equal(index('A').get(row[0]),row);
  assert.equal(index('A'),index('A'));
  assert.equal(index('missing').size,0);
  assert.equal(series.size,2);
});
test('逐股核验日期、盘后时刻、收盘和成交，重试仅限失败批次',async()=>{
  const date='2026-12-28';
  const values=[{SECURITY_CODE:'920000',SECURITY_NAME_ABBR:'样本',TRADE_DATE:date,
    CLOSE_PRICE:11,CHANGE_RATE:10,FREE_SHARES_A:50000,PE_TTM:10,BOARD_NAME:'测试'}];
  const quote=(patch={})=>{
    const q=Object.assign(Array(33).fill(''),{1:10,2:10,3:11,4:11,5:9,8:1205,9:12345.67,30:date,31:'15:00:01'},patch);
    return 'var hq_str_bj920000="'+q.join(',')+'";';
  };
  let calls=0;
  const [s]=await closeBatch(values,date,async()=>new Response(++calls===1?'':quote()));
  assert.equal(calls,2);
  assert.equal(s.turn,2.41);assert.equal(s.amountYuan,12345.67);
  assert.equal(s.sector,'测试');assert.equal(s.volume,1205);
  const bars=[[date,10,11,11,9,12,null,null,8]];
  const last=alignBars(bars,s,date).at(-1);
  assert.equal(last[5],12.05);assert.equal(last[8],10);assert.equal(bars[0][8],8);
  for(const patch of [{30:'2026-12-25'},{31:'14:59:59'},{3:10},{2:9},{8:''},{5:12},{9:-1}]){
    assert.throws(()=>closeRows(values,quote(patch),date));
  }
  assert.throws(()=>closeRows(values,quote()+quote(),date));
  assert.throws(()=>alignBars(bars,{...s,volume:120500},date));
  const [paused]=closeRows([{...values[0],CHANGE_RATE:0}],quote({1:0,2:11,3:0,4:0,5:0,8:0,9:0}),date);
  assert.equal(paused.traded,false);assert.equal(paused.close,11);assert.equal(paused.high,null);
  assert.throws(()=>alignBars(bars,paused,date));
});

async function fixture(t){
  const cwd=await mkdtemp(join(tmpdir(),'zhishi-preview-'));
  t.after(()=>rm(cwd,{recursive:true,force:true,maxRetries:3}));
  for(const file of ['src','public','server.mjs']){
    await cp(new URL('../'+file,import.meta.url),join(cwd,file),{recursive:true});
  }
  await mkdir(join(cwd,'data'));
  const snapshot=structuredClone(market);
  snapshot.stocks[0].name='</script><script>bad()</script>';
  snapshot.privateNote='DO_NOT_EXPORT';
  await writeFile(join(cwd,'data/market.json'),JSON.stringify(snapshot));
  return cwd;
}
test('offline build repairs a damaged cache, excludes private fields and rejects missing quotes',async t=>{
  const cwd=await fixture(t);
  const build=()=>promisify(execFile)(process.execPath,['server.mjs','--build'],{cwd});
  const file=join(cwd,'index.html'),cache=join(cwd,'data/pulse-cache.json');
  await build();
  const first=await readFile(file,'utf8');
  assert.doesNotMatch(first,/DO_NOT_EXPORT|<script>bad/);
  const bad=JSON.parse(await readFile(cache,'utf8'));
  bad.result.total=123456;
  await writeFile(cache,JSON.stringify(bad));
  await build();
  assert.equal(await readFile(file,'utf8'),first);
  assert.notEqual(JSON.parse(await readFile(cache,'utf8')).result.total,123456);
  await rm(join(cwd,'data/market.json'));
  await assert.rejects(build());
  assert.equal(await readFile(file,'utf8'),first);
  assert.ok(!(await readdir(join(cwd,'data'))).some(f=>f.endsWith('.tmp')));
});
test('preview handles concurrent bars, invalid input, private APIs and HTML revalidation', {timeout:15000},async t=>{
  const cwd=await fixture(t);
  const socket=createServer().listen(0,'127.0.0.1');
  await once(socket,'listening');
  const port=socket.address().port;
  await new Promise(resolve=>socket.close(resolve));
  const child=spawn(process.execPath,['server.mjs','--preview'],{cwd,env:{...process.env,PORT:String(port)}});
  try{
    await once(child.stdout,'data');
    const origin='http://127.0.0.1:'+port;
    const home=await fetch(origin);
    const html=await home.text();
    assert.equal(html,await readFile(join(cwd,'index.html'),'utf8'));
    const headers={'If-None-Match':home.headers.get('etag')};
    assert.equal((await fetch(origin,{headers})).status,304);
    const bars=await Promise.all(Array.from({length:32},async()=>{
      const res=await fetch(origin+'/api/stock/sh600000');
      assert.equal(res.headers.get('cache-control'),'no-store');
      return res.json();
    }));
    assert.equal(bars[0].bars.length,280);
    assert.ok(bars.every(v=>v.date===market.date));
    assert.equal((await fetch(origin+'/api/stock/invalid')).status,404);
    const post=body=>fetch(origin+'/api/evidence',{method:'POST',headers:{origin,'X-Local':'1','Content-Type':'application/json'},body});
    assert.equal((await fetch(origin+'/api/positions')).status,403);
    assert.equal((await fetch(origin+'/api/serenity')).status,403);
    const feed=()=>fetch(origin+'/api/serenity',{method:'POST',headers:{origin,'X-Local':'1','Content-Type':'application/json'},body:'{}'});
    assert.equal((await (await feed()).json()).missing,true);
    await mkdir(join(cwd,'data/serenity'));
    const journal=join(cwd,'data/serenity/seen.json');
    const entry={id:'123',url:'https://x.com/aleabitoreddit/status/123',time:'2026-12-29T01:00:00Z',
      summary:'测试',analysis:market.stocks[1].name+' 600001 600002',privateNote:'DO_NOT_EXPORT',
      evidence:['https://www.sse.com.cn/','javascript:alert(1)']};
    await writeFile(journal,JSON.stringify({account:'aleabitoreddit',posts:[entry,entry,
      {...entry,url:'https://x.com/other/status/123'},
      {...entry,id:'124',url:'https://x.com/aleabitoreddit/status/124',time:'2026-12-29T10:00:00+08:00',codes:['600002']}]}));
    const report=await (await feed()).json();
    assert.deepEqual(report.posts.map(p=>p.ids),[['sh600002'],['sh600001']]);
    assert.doesNotMatch(JSON.stringify(report),/DO_NOT_EXPORT|javascript:/);
    assert.equal(report.pending,1);
    assert.equal(report.accounts[1].missing,true);
    await mkdir(join(cwd,'data/wjwyztb'));
    const second=join(cwd,'data/wjwyztb/seen.json');
    const wu={...entry,id:'125',url:'https://x.com/wjwyztb/status/125',time:'2026-12-29T11:00:00+08:00'};
    await writeFile(second,JSON.stringify({account:'WJWYZTB',posts:[wu,wu,entry]}));
    const combined=await (await feed()).json();
    assert.deepEqual(combined.posts.map(p=>p.account),['WJWYZTB','aleabitoreddit','aleabitoreddit']);
    assert.deepEqual(combined.accounts.map(a=>a.pending),[1,1]);
    assert.doesNotMatch(JSON.stringify(combined),/DO_NOT_EXPORT/);
    await writeFile(journal,'{');
    const partial=await (await feed()).json();
    assert.equal(partial.accounts[0].failed,true);
    assert.deepEqual(partial.posts.map(p=>p.id),['125']);
    await writeFile(second,'{');
    assert.equal((await feed()).status,503);
    assert.equal((await post('{')).status,400);
    assert.equal((await post('a'.repeat(2049))).status,413);
    assert.equal((await post('{"date":"2000-01-01"}')).status,409);
    await writeFile(join(cwd,'public/style.css'),'body{color:red}');
    await wait(300);
    const changed=await fetch(origin,{headers});
    assert.equal(changed.status,200);
    assert.match(await changed.text(),/body\{color:red\}/);
    assert.equal((await fetch(origin+'/api/status')).status,200);
    assert.equal((await fetch(origin+'/api/live')).status,403);
    const live=body=>fetch(origin+'/api/live',{method:'POST',headers:{origin,'X-Local':'1','Content-Type':'application/json'},body});
    const preview=await (await live('{}')).json();
    assert.equal(preview.phase,'preview');
    assert.equal(preview.tape,null);
    const sources=await (await live('{"sources":true}')).json();
    assert.equal(sources.close,market.date);
    assert.equal(sources.total,market.stocks.length);
    assert.doesNotMatch(JSON.stringify(sources),/DO_NOT_EXPORT|positions|watchlist|webhook/i);
  }finally{
    if(child.exitCode===null){child.kill();await once(child,'exit')}
  }
});
