import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {run} from '../src/dsa/accounts.mjs';

function context(){
  let saved;
  const snapshot={date:'2026-12-31',revision:'test',decisionId:'test',strategy:{cap:15}};
  const store={load:async()=>saved,save:async val=>{saved=structuredClone(val)}};
  return {store,snapshot,preview:true,market:()=>snapshot,stocks:new Map(),storage:key=>{
    assert.equal(key,'dsa-accounts');return store;
  }};
}

test('独立账户仅允许确认当前预览一次，拒绝并发及旧预览',async()=>{
  const ctx=context();
  ctx.python=async (op,{state})=>({view:{selected:[],scope:1,changes:{}},next:{...state,accounts:[{id:1,events:[]}]}});
  const preview=()=>run({...ctx,op:'preview',input:{action:{kind:'create',name:'测试'}}});
  const confirm=(token,confirm=true)=>run({...ctx,op:'confirm',input:{token,confirm}});
  const a=await preview(),b=await preview();
  assert.equal(await ctx.store.load(),undefined);
  await assert.rejects(confirm(a.token,false),/失效/);
  const out=await Promise.allSettled([confirm(a.token),confirm(b.token)]);
  assert.equal(out.filter(x=>x.status==='fulfilled').length,1);
  await assert.rejects(confirm(b.token),/失效/);
  await assert.rejects(confirm(a.token),/失效/);
  assert.equal((await ctx.store.load()).accounts.length,1);
});

const exe='data/dsa/venv/Scripts/python.exe';
test('账户模块调用实际 DSA，新账户不假设现金', {skip:!existsSync(exe)||!existsSync('research/dsa-upstream/src/services/portfolio_service.py')},async()=>{
  const ctx=context();
  ctx.python=async(op,payload)=>{
    const p=spawnSync(exe,['-B','-X','utf8','-c',`import sys,json; sys.path[:0]=['integrations/dsa','research/dsa-upstream']; import accounts; print(json.dumps(accounts.run('${op}',json.load(sys.stdin))))`],{input:JSON.stringify(payload),encoding:'utf8'});
    assert.equal(p.status,0,p.stderr);return JSON.parse(p.stdout);
  };
  const v=await run({...ctx,op:'preview',input:{action:{kind:'create',name:'甲'}}});
  assert.equal(v.totals.total_cash,null);
  await run({...ctx,op:'confirm',input:{token:v.token,confirm:true}});
  assert.equal((await ctx.store.load()).accounts[0].name,'甲');
});

test('券商缺项不可默认为零写入',async()=>{
  const ctx=context();
  ctx.python=async (op,{state})=>({view:{selected:[],scope:1,changes:{missingFees:['税费']}},next:{...state,accounts:[{id:1,events:[]}]}});
  const {token}=await run({...ctx,op:'preview',input:{action:{kind:'csv'}}});
  const confirm=zeroFees=>run({...ctx,op:'confirm',input:{token,confirm:true,zeroFees}});
  await assert.rejects(confirm(false),/费税/);
  assert.equal(await ctx.store.load(),undefined);
  assert.equal((await confirm(true)).saved,true);
});
