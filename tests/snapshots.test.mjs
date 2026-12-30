import test from 'node:test';
import assert from 'node:assert/strict';
import {gunzipSync} from 'node:zlib';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {pageCache,acceptsGzip,revision} from '../src/snapshots.mjs';
import {reuseFit} from '../src/ai-screen.mjs';

test('手动收盘更新跳过节流，排在后台检查之后，同一轮只强制刷新一次',async()=>{
  const {refreshQueue}=await import('../src/snapshots.mjs');
  const calls=[];
  const check=refreshQueue(async force=>{calls.push(force);if(calls.length===1)throw Error('断网')});
  const auto=check().catch(e=>e.message);
  await Promise.all([check(true),check(true)]);
  assert.equal(await auto,'断网');
  await check();
  assert.deepEqual(calls,[false,true]);
  assert.equal(check.busy(),false);
  await check(true);
  assert.deepEqual(calls,[false,true,true]);
});

async function fixture(t){
  const dir=await mkdtemp(join(tmpdir(),'zhishi-test-'));
  t.after(()=>rm(dir,{force:true,recursive:true}));
  return join(dir,'test.json');
}
test('HTML cache shares work, follows edits and snapshot identity, and supports forced rebuilds',async t=>{
  const file=await fixture(t);
  let renders=0;
  const page=pageCache([file],async()=>String(++renders));
  const data={};
  const [a,b]=await Promise.all([page(data),page(data)]);
  assert.equal(a,b);
  assert.equal(gunzipSync(a.gzip).toString(),'1');
  await writeFile(file,'test');
  assert.equal((await page(data)).html.toString(),'2');
  await writeFile(file,'edited');
  assert.equal((await page(data)).html.toString(),'3');
  assert.equal((await page(data,true)).html.toString(),'4');
  assert.equal((await page({})).html.toString(),'5');
});
test('render failures recover and gzip respects an explicit opt out',async()=>{
  let attempts=0;
  const page=pageCache([],async()=>{if(!attempts++)throw Error('temporary');return 'ok'});
  const state={};
  await assert.rejects(page(state),/temporary/);
  assert.equal((await page(state)).html.toString(),'ok');
  assert.equal(acceptsGzip('br, GZIP; q=0.5'),true);
  assert.equal(acceptsGzip('br, gzip;q=0'),false);
  assert.equal(acceptsGzip(),false);
});
test('model reuse invalidates corrupt results and rejects concurrent source changes',async t=>{
  const file=await fixture(t),source=file+'.input';
  await writeFile(source,'one');
  const key=()=>revision([source]);
  let n=0;
  const train=async()=>({iteration:++n});
  const first=await key();
  const fit=await reuseFit(file,first,train,key);
  assert.deepEqual(await reuseFit(file,first,train,key),fit);
  const edited=JSON.parse(await readFile(file,'utf8'));
  edited.fit.iteration=99;
  await writeFile(file,JSON.stringify(edited));
  assert.equal((await reuseFit(file,first,train,key)).iteration,2);
  await writeFile(source,'corrected');
  await assert.rejects(reuseFit(file,first,train,key),/变化/);
  assert.equal((await reuseFit(file,await key(),train,key)).iteration,3);
  await assert.rejects(reuseFit(file,'new',train,key),/变化/);
  await rm(source);
  await assert.rejects(key(),{code:'ENOENT'});
});
