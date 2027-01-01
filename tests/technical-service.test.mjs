import test from 'node:test';
import assert from 'node:assert/strict';
import {technicalService} from '../src/technical-service.mjs';
import {createTechnical} from '../src/technical.mjs';

const date='2026-12-31',revision='v1',id='sh600000';
const snapshot={date,revision,decisionId:'d',stocks:[{id}]};
function setup(){
  const calls=[];
  const state={snapshot,builds:0,hits:1};
  state.start={date,revision,rows:[{id,stage:'S2'}],missing:[]};
  state.scan={day:date,revision,groups:[{key:'turtle',codes:['600000']}]};
  state.stage={asOf:date,revision,bench:date,members:new Map(),focus:[]};
  state.service=technicalService({
    market:()=>state.snapshot,
    strongScan:{request:async op=>{
      calls.push('start.'+op);
      if(state.broken)throw Error('unavailable');
      return {result:state.start};
    }},
    sequoia:{request:async input=>{
      calls.push('sx.'+input.op);
      if(input.op==='scan'){
        state.request=input;
        state.busy=true;
      }
      return {installed:true,busy:state.busy,market:state.scan,labels:{turtle:'海龟突破'}};
    }},
    aistock:async({op})=>{
      calls.push('stage.'+op);
      return {installed:true,data:state.stage,date:state.stage?.asOf,canRun:true,status:{running:false}};
    },
    flow:{forClose:()=>({snapshot:{day:date,at:date+'T14:31:00',samples:4,tracked:{net:{[id]:{hits:state.hits}},inflow:{}}}})}
  },(...args)=>{state.builds++;return createTechnical(...args)});
  return {state,calls,read:input=>state.service(snapshot,input)};
}

test('并发读合用三份快照，交叉核对复用综合名单计算，资金与同日修订及时更新',async()=>{
  const {read,calls,state}=setup();
  const [list,proof]=await Promise.all([read(),read({ids:[id]})]);
  assert.equal(list.rows.length,1);
  assert.deepEqual(proof.rows[id].patterns,list.rows[0].patterns);
  assert.deepEqual(calls,['start.status','sx.status','stage.technical']);
  state.hits=3;
  assert.equal((await read()).rows[0].funds.net,3);
  assert.equal(state.builds,1);
  state.scan={...state.scan,groups:[{key:'turtle',codes:[]}]};
  assert.deepEqual((await read({ids:[id]})).rows[id].patterns,[]);
  assert.equal(state.builds,2);
  state.start={...state.start,rows:[],missing:[{id}]};
  assert.deepEqual((await read({ids:[id]})).startMissing,[id]);
  assert.equal((await read()).rows.length,0);
  state.broken=true;
  assert.match((await read()).sources.start.error,/读取失败/);
  state.scan={...state.scan,groups:[{key:'turtle',codes:['600000']}]};
  assert.equal((await read()).rows.length,1);
  const pending=read();
  state.snapshot={...snapshot,revision:'v2'};
  assert.equal(await pending,null);
});

test('手动补缺仅启动未通过核验的维度，重复请求不重启运行中任务',async()=>{
  const {read,calls,state}=setup();
  const refresh=()=>read({op:'refresh'});
  await refresh();
  state.scan={...state.scan,revision:'old'};
  const [one,two]=await Promise.all([refresh(),refresh()]);
  assert.equal(one.sources.scan.running,true);
  assert.equal(two.sources.scan.ready,false);
  assert.equal(one.rows[0].patterns,null);
  assert.deepEqual(state.request,{op:'scan',closeOnly:true,revision});
  await refresh();
  assert.deepEqual(calls.filter(c=>/scan|refresh/.test(c)),['sx.scan']);
  state.stage=null;
  await refresh();
  assert.equal(calls.filter(c=>c==='stage.refresh').length,1);
});
