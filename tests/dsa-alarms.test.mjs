import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {run,tick} from '../src/dsa/alarms.mjs';
import {createBridge} from '../src/dsa/bridge.mjs';

const a='sh600000',b='sz000001',day='2026-12-31';
const draft={scope:'watch',period:'live',threshold:10,direction:'up',cooldown:5};
const bridge=createBridge();
after(()=>bridge.close());
const integration=existsSync('research/dsa-upstream/src/services/alert_service.py')&&existsSync('data/dsa/venv/Scripts/python.exe')?test:test.skip;
function harness(){
  const st={now:day+'T10:01:00',holdings:[a],quotes:{},accounts:[],writes:0};
  function quote(id,price=11,time=st.now.slice(11)){
    st.quotes[id]={name:'样本',previous:10,price,time,lots:200};
  }
  quote(a);quote(b);
  const snapshot={date:'2026-12-30',revision:'one'};
  const ctx={snapshot,market:()=>snapshot,now:()=>st.now,stocks:new Map([a,b].map(id=>[id,{id,close:11,previous:10,pct:10,traded:true}])),
    storage:name=>({load:async()=>name==='dsa-accounts'?{version:1,accounts:st.accounts}:st.state,
      save:async data=>{assert.equal(name,'dsa-alarms');st.state=structuredClone(data);st.writes++}}),
    monitor:{positions:()=>st.holdings.map(id=>({id}))},flow:{live:()=>({phase:'active',tape:{day,stocks:st.quotes}})},
    python:(op,payload)=>bridge.call('alarms',op,payload),notify:()=>assert.fail('不应发送通知')};
  const call=(op,input={})=>run({...ctx,op,input});
  return {ctx,st,call,quote};
}
test('规则默认暂停，拒绝非法阈值、范围与越权删除，预览不后台运行',async()=>{
  const {ctx,call,st}=harness();
  for(const bad of [{scope:'other'},{threshold:0},{threshold:NaN},{period:'five'},{cooldown:1.5},{scope:'account',account:1}])await assert.rejects(call('create',{...draft,...bad}));
  assert.equal(st.writes,0);
  await call('create',draft);await assert.rejects(call('create',draft));
  assert.equal((await call('status')).rules[0].enabled,false);
  await assert.rejects(call('remove',{ruleId:1}));
  await call('enable',{ruleId:1});assert.equal((await tick({...ctx,preview:true})).checked,0);
  await call('remove',{ruleId:1,confirm:true});assert.deepEqual(st.state.rules,[]);
});
integration('自选随页面更新，模拟绝不写入，按规则和股票独立冷却，暂停恢复保留历史',async()=>{
  const {ctx,call,st,quote}=harness();
  const sim=await call('test',{...draft,watch:[a,a]});
  assert.equal(sim.rows.length,1);assert.equal(sim.rows[0].status,'simulated');assert.equal(st.writes,0);
  await call('create',draft);await call('enable',{ruleId:1});
  assert.equal((await tick(ctx)).checked,0);
  await call('watch',{watch:[a]});assert.equal(st.state.history.length,1);
  const saved=structuredClone(st.state),writes=st.writes;
  const testResult=await call('test',{ruleId:1,watch:[a,b]});
  assert.equal(testResult.rows[0].until,day+'T10:06:00');assert.deepEqual(st.state,saved);assert.equal(st.writes,writes);
  st.now=day+'T10:02:00';quote(a);quote(b);
  await call('watch',{watch:[a,b]});assert.deepEqual(st.state.last[1].rows.map(r=>r.status),['cooldown','triggered']);
  await call('pause',{ruleId:1});assert.equal((await call('watch',{watch:[a]})).checked,0);
  await call('enable',{ruleId:1});await call('watch',{watch:[a]});assert.equal(st.state.last[1].rows[0].status,'cooldown');
  st.now=day+'T10:06:00';quote(a);await call('watch',{watch:[a]});assert.equal(st.state.history.length,3);
  assert.equal(st.state.last[1].count,1);assert.match(st.state.history[0].notification,/未发送/);
  await call('remove',{ruleId:1,confirm:true});assert.equal(st.state.history.length,3);
});
integration('仅真实持仓和账户剩余持股参与，超龄、未来、午休及过期收盘行情不触发',async()=>{
  const {ctx,st,call,quote}=harness();
  const buy={kind:'trade',day:'2026-12-24',symbol:b.slice(2),price:10,quantity:100,fee:0,tax:0,side:'buy'};
  st.accounts=[{id:1,name:'界面显示',events:[{kind:'initial',amount:2000,day:buy.day},buy]}];
  const create=async(rule,id)=>{await call('create',{...draft,...rule});await call('enable',{ruleId:id})};
  await create({scope:'holdings'},1);await create({scope:'account',account:1},2);
  await tick(ctx);assert.deepEqual(st.state.history.map(x=>x.id),[b,a]);
  st.accounts[0].events.push({...buy,side:'sell',day:'2026-12-28'});st.holdings=[b];
  quote(b,11,'10:00:44');await tick(ctx);
  assert.equal(st.state.last[1].rows[0].status,'skipped');assert.equal(st.state.last[2].count,0);
  assert.ok(st.state.errors.length);assert.equal(st.state.history.length,2);
  quote(a,11,'10:01:06');const single={...draft,scope:'single',symbol:a};
  assert.equal((await call('test',single)).rows[0].status,'skipped');
  st.now=day+'T11:40:00';assert.equal((await call('test',single)).rows[0].status,'skipped');
  assert.equal((await call('test',{...single,period:'daily'})).rows[0].status,'simulated');
  st.now=day+'T15:20:00';assert.equal((await call('test',{...single,period:'daily'})).rows[0].status,'skipped');
  ctx.snapshot.date=day;
  await create({...single,period:'daily'},3);await tick(ctx);assert.equal(st.state.history.length,3);
  assert.equal((await tick(ctx)).checked,0);
});
integration('持仓五分钟只接受已结束且有有效实时报价的原技术信号',async()=>{
  const {ctx,st,call}=harness();
  const row={id:a,technical:{slot:day+'T10:05:00',kind:'sell',label:'卖出',reason:'已确认'},quote:{time:st.now,price:9,previous:10}};
  ctx.monitor.request=async input=>{assert.deepEqual(input,{op:'status'});return {rows:[row]}};
  const rule={scope:'holdings',period:'five',direction:'sell',cooldown:10};
  assert.equal((await call('test',rule)).rows[0].status,'skipped');
  row.technical.slot=day+'T10:00:00';assert.equal((await call('test',rule)).rows[0].status,'simulated');
  row.quote.time=day+'T10:00:44';assert.equal((await call('test',rule)).rows[0].status,'skipped');
  assert.equal(st.writes,0);
});
integration('检查过程中正式持仓被清空时废弃该范围，不影响单股判断',async()=>{
  const {ctx,st,call}=harness();
  await call('create',{...draft,scope:'holdings'});await call('enable',{ruleId:1});
  await call('create',{...draft,scope:'single',symbol:b});await call('enable',{ruleId:2});
  const python=ctx.python;
  ctx.python=async(op,payload)=>{const response=await python(op,payload);if(op==='evaluate')st.holdings=[];return response};
  await tick(ctx);
  assert.deepEqual(st.state.history.map(h=>h.id),[b]);assert.match(st.state.last[1].reason,/持仓已变化/);
});
