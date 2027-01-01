import {test} from 'node:test';
import assert from 'node:assert/strict';
import {run,getScreenRecord,supplement} from '../src/dsa/screen.mjs';

function fixture(){
  let data,seq=0;
  const id='sh600000',date='2026-12-31',strategy='balanced_alpha';
  const s={id,name:'样本',close:10,pct:1,pe:15,pb:1,turn:3,amount:30000,total_mv:1e10,volume_ratio:2};
  const storage=key=>{assert.equal(key,'dsa-screen');return {load:async()=>structuredClone(data),save:async v=>{data=structuredClone(v)}}};
  const context={storage,snapshot:{date},stocks:new Map([[id,s]]),loadBars:async()=>[[date,10,10,11,9,100]],
    python:async(op,p)=>{
      if(op==='validate')return {weights:{}};
      assert.equal(p.rows[0].amount,300000000);
      assert.equal(p.rows[0].total_mv,1e10);
      if(op==='plan')return {need:['600000']};
      if(op==='check')return {results:[]};
      assert.equal(p.bars['600000'][0][0],date);
      return {run_id:String(++seq),strategy,picks:[{code:'600000'}]};
    }};
  const send=(op,input={},extra={})=>run({...context,op,input:{id,strategy,version:0,...input},...extra});
  return {storage,send};
}
test('DSA 选股 · 模板隔离、并发保存与旧版拒绝',async()=>{
  const {send}=fixture();
  await assert.rejects(send('save',{changes:{url:{x:1}}}),/只允许/);
  const save=()=>send('save',{changes:{hard_filters:{price_min:8}}});
  const result=await Promise.allSettled([save(),save()]);
  assert.equal(result.filter(r=>r.status==='fulfilled').length,1);
  await assert.rejects(send('screen'),/版本/);
  assert.deepEqual((await send('reset',{version:1})).profile.changes,{});
});
test('DSA 选股 · 日线、单股、并发归档、取消及模型失败保留原排名',async()=>{
  const {send,storage}=fixture();
  assert.equal((await send('check')).hasDaily,true);
  assert.equal((await send('check',{}, {loadBars:async()=>[['2027-01-04',10,10,11,9,100]]})).hasDaily,false);
  await Promise.all([send('screen'),send('screen')]);
  assert.equal((await send('history')).history.length,2);
  await assert.rejects(send('screen',{}, {signal:AbortSignal.abort()}));
  await assert.rejects(send('rerank',{runId:'1'}),/未启用/);
  await assert.rejects(send('rerank',{runId:'1',confirm:true},{rerank:async({record})=>{record.picks=[];throw Error('失败')}}),/失败/);
  assert.equal((await getScreenRecord(storage,'1')).picks[0].id,'sh600000');
  assert.equal((await send('history')).history.length,2);
});
test('DSA 选股 · 腾讯总市值从亿转元，不混入盘中或异日量比',()=>{
  const fields=Array(50).fill('');
  Object.assign(fields,{1:'样本',2:'600000',3:'10',6:'200',30:'20261231150101',45:'123',49:'1.25'});
  const extract=()=>supplement(`v_sh600000="${fields.join('~')}"`,'2026-12-31').get('sh600000');
  assert.deepEqual(extract(),{price:10,cap:123e8,ratio:1.25});
  fields[30]='20261231145959';assert.equal(extract(),undefined);
  fields[30]='20261230150001';assert.equal(extract(),undefined);
});
test('DSA 选股 · 删除需二次确认且不影响其他历史；旧快照不归档',async()=>{
  const {send}=fixture();
  await send('screen');await send('screen');
  await assert.rejects(send('remove',{runId:'1'}));
  assert.deepEqual((await send('remove',{runId:'1',confirm:true})).history.map(h=>h.run_id),['2']);
  await assert.rejects(send('screen',{}, {market:()=>({})}),/行情已更新/);
  assert.equal((await send('history')).history.length,1);
});
