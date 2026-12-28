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
import {quotePage} from '../src/market.mjs';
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
test('empty and truncated quote pages retry with unique URLs and fail closed',async()=>{
  const urls=[];
  const rows=await quotePage(2,2,async url=>{urls.push(url);return urls.length===1?[]:[1,2]});
  assert.deepEqual(rows,[1,2]);
  assert.equal(new Set(urls).size,2);
  let calls=0;
  await assert.rejects(quotePage(3,2,async()=>{calls++;return [1]}),/第 3 页不完整/);
  assert.equal(calls,3);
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
    assert.equal((await post('{')).status,400);
    assert.equal((await post('a'.repeat(2049))).status,413);
    assert.equal((await post('{"date":"2000-01-01"}')).status,409);
    await writeFile(join(cwd,'public/style.css'),'body{color:red}');
    await wait(300);
    const changed=await fetch(origin,{headers});
    assert.equal(changed.status,200);
    assert.match(await changed.text(),/body\{color:red\}/);
    assert.equal((await fetch(origin+'/api/status')).status,200);
  }finally{
    if(child.exitCode===null){child.kill();await once(child,'exit')}
  }
});
