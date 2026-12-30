import test from 'node:test';
import assert from 'node:assert/strict';
import {evidence} from '../src/evidence.mjs';
const date='2026-12-24',yesterday='2026-12-23',id='sh600000';
function sources(){
  const signal={code:id,sig_date:date,sig:'buy',pivot:10};
  const stage={asOf:date,bench:date,members:new Map([[id,{...signal,sub:'S2',rs60:1}]]),focus:[signal]};
  const sx={labels:{flag:'高旗形'},market:{day:date,groups:[{key:'flag',codes:['600000'],issues:0},{key:'turtle',codes:['600000'],issues:1}]}};
  const flow={snapshot:{day:date,at:date+'T14:55:00',samples:6,tracked:{net:{[id]:{hits:3}},inflow:{}}}};
  return {stage,sx,flow};
}
test('same-day joins retain only checked signals, valid scans and observed leaderboard hits',()=>{
  const r=evidence(date,[id],sources());
  assert.equal(r.scanPartial,true);
  assert.deepEqual(r.rows[id].patterns,['高旗形']);
  assert.deepEqual(r.rows[id].funds,{inflow:0,net:3});
  assert.equal(r.rows[id].stage.signal,'buy');
  assert.equal(r.rows[id].stage.pivot,10);
  assert.equal(r.samples,6);
});
test('different sessions, absent feeds and benchmark mismatch are not confirmations',()=>{
  const data=sources();
  data.stage.bench=yesterday;
  data.sx.market.day=yesterday;
  data.flow.snapshot.at=yesterday+'T14:55:00';
  for(const input of [data,{}])assert.deepEqual(evidence(date,[id],input).rows[id],{stage:null,patterns:null,funds:null});
});
test('排除未衔接的股票和同日已被替换的收盘版本',()=>{
  const s=sources();s.updated=date+'T15:30:00';s.sx.market.shared=s.updated;
  s.sx.market.excluded=['600000'];
  assert.equal(evidence(date,[id],s).rows[id].patterns,null);
  s.sx.market.excluded=[];
  assert.deepEqual(evidence(date,[id],s).rows[id].patterns,['高旗形']);
  s.updated=date+'T15:50:00';
  assert.equal(evidence(date,[id],s).rows[id].patterns,null);
});
test('unverified and historical triggers never appear as current breakouts',()=>{
  const data=sources();
  data.stage.focus=[];
  let row=evidence(date,[id],data).rows[id];
  assert.equal(row.stage.unverified,true);
  assert.equal(row.stage.pivot,null);
  data.stage.members.get(id).sig_date=yesterday;
  row=evidence(date,[id],data).rows[id];
  assert.equal(row.stage.signal,null);
  assert.equal(row.stage.unverified,false);
  assert.equal(row.stage.phase,'S2');
});
test('同一交易日的联合证据必须有同版收盘凭据，独立资金观测不受影响',()=>{
  const s=sources();
  s.revision='active';s.updated='new time';s.sx.market.shared='old time';
  for(const revision of [undefined,'prior']){
    s.stage.revision=s.sx.market.revision=revision;
    const r=evidence(date,[id],s);
    assert.deepEqual(r.rows[id],{stage:null,patterns:null,funds:{inflow:0,net:3}});
    assert.equal(r.scanDate,null);
    assert.equal(r.stageDate,null);
  }
  s.stage.revision=s.sx.market.revision=s.revision;
  const row=evidence(date,[id],s).rows[id];
  assert.deepEqual(row.patterns,['高旗形']);
  assert.equal(row.stage.signal,'buy');
});
