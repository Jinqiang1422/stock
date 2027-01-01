import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import {marketApi} from '../src/api-market.mjs';
import {localServer} from '../src/http.mjs';
import {analyse} from '../src/model.mjs';
import market from './fixtures/market.mjs';

const id=market.stocks[0].id,history=market.history[id],host='127.0.0.1:5188';
const version=data=>({'x-revision':data.revision,'x-decision':data.decisionId});
function setup(t){
  const app={data:{date:market.date,revision:'r1',decisionId:'d1'},bars:structuredClone(history),loads:0};
  const stocks=new Map([[id,market.stocks[0]]]);
  let handle;
  const mock=t.mock.method(http,'createServer',fn=>{handle=fn});
  const routes=localServer({port:5188,state:()=>({data:app.data,stocks})});
  mock.mock.restore();
  marketApi({...routes,market:()=>app.data,loadBars:async()=>{
    app.loads++;
    return app.load?app.load():app.bars;
  }});
  app.get=routes.get;
  app.request=async(name,{headers={},key=id,method='GET'}={})=>{
    const res={statusCode:200,headers:{},setHeader(k,v){this.headers[k]=v},end(body){this.body=body}};
    await handle({method,url:`/api/${name}/${key}`,headers:{host,...headers}},res);
    assert.deepEqual(res.headers,{'X-Frame-Options':'DENY','Cache-Control':'no-store',
      'X-Content-Type-Options':'nosniff','Content-Type':'application/json; charset=UTF-8'});
    return res;
  };
  return app;
}
function check(res,status,expected){
  assert.equal(res.statusCode,status);
  assert.deepEqual(Buffer.from(res.body),Buffer.from(JSON.stringify(expected)));
}

test('同一日线并发和重复查询只分析、编码一次，stock 与 bars 的 JSON 各自不变',async t=>{
  const app=setup(t),headers=version(app.data);
  let reads=0;
  Object.defineProperty(app.bars.at(-1),2,{get(){reads++;return history.at(-1)[2]}});
  const analysis=analyse(app.bars),analysisReads=reads;
  const expected={bars:history,...app.data};
  for(const name of ['bars','stock']){
    const before=reads;
    const results=await Promise.all(Array.from({length:8},()=>app.request(name,{headers})));
    if(name==='stock')expected.analysis=analysis;
    for(const res of results)check(res,200,expected);
    assert.equal(reads-before,1+(name==='stock'?analysisReads:0));
    assert.ok(results.every(res=>res.body===results[0].body));
  }
  const after=reads;
  check(await app.request('stock'),200,expected);
  check(await app.request('bars',{headers}),200,{bars:history,...app.data});
  assert.equal(reads,after);
  assert.equal(app.loads,18);
  assert.throws(()=>{app.bars[0][2]=1},TypeError);
  assert.throws(()=>{app.bars.pop()},TypeError);
});

test('换日线、改行情版本、改决策、换日均失效，短日线保留 analysis:null',async t=>{
  const app=setup(t);
  async function verify(){
    const expected={bars:app.bars,...app.data},headers=version(app.data);
    check(await app.request('stock',{headers}),200,{...expected,analysis:analyse(app.bars)});
    check(await app.request('bars',{headers}),200,expected);
  }
  await verify();
  app.bars=structuredClone(history);
  app.bars.at(-2)[2]+=.125;
  await verify();
  for(const change of [{revision:'r2'},{decisionId:'d2'},{date:'2026-12-16'}]){
    app.data={...app.data,...change};
    await verify();
  }
  app.bars=[['中文"\\\n',1,2,3,0,NaN]];
  await verify();await verify();
});

test('预热后仍核对主机、方法、路径、版本和股票，错误不读取日线',async t=>{
  const app=setup(t),headers=version(app.data),stale={problem:'收盘数据已更新，请刷新页面。'};
  for(const name of ['stock','bars']){
    assert.equal((await app.request(name,{headers})).statusCode,200);
    const before=app.loads;
    check(await app.request(name,{headers:{...headers,host:'example.org'}}),403,{});
    check(await app.request(name,{headers,method:'POST'}),403,{});
    check(await app.request(name,{headers,key:id+'?x=1'}),404,{});
    check(await app.request(name,{headers,key:'missing'}),404,{});
    check(await app.request(name,{headers:{...headers,'x-revision':'old'},key:'missing'}),409,stale);
    check(await app.request(name,{headers:{...headers,'x-decision':'old'}}),409,stale);
    check(await app.request(name,{headers:{'x-revision':'r1'}}),409,stale);
    if(name==='bars')check(await app.request(name),409,stale);
    assert.equal(app.loads,before);
  }
});

test('命中也要等 loadBars，快照被替换返回空 409，加载或编码失败仍可重试',async t=>{
  const app=setup(t),headers=version(app.data),error={error:'数据暂不可用'};
  for(const name of ['stock','bars']){
    const read=()=>app.request(name,{headers});
    assert.equal((await read()).statusCode,200);
    const deferred=Promise.withResolvers();
    app.load=()=>deferred.promise;
    const pending=read();
    app.data={...app.data};
    deferred.resolve(app.bars);
    check(await pending,409,{});
    app.load=()=>{throw Error('private')};
    check(await read(),503,error);
    app.load=null;
    assert.equal((await read()).statusCode,200);
  }
  let fail=true;
  app.bars=[[market.date,1,2,3,0,1]];
  Object.defineProperty(app.bars[0],2,{get(){if(fail)throw Error('private');return 2}});
  check(await app.request('stock'),503,error);
  fail=false;
  check(await app.request('stock'),200,{bars:[[market.date,1,2,3,0,1]],...app.data,analysis:null});
});

test('其他接口复用可变对象时仍逐次 JSON 编码，不能注入原始字节',async t=>{
  const app=setup(t),body={bytes:Buffer.from('not JSON'),value:1};
  app.get('other',({send})=>send(body),{withId:true});
  check(await app.request('other'),200,body);
  body.value=2;
  check(await app.request('other'),200,body);
});
