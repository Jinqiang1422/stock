import test from 'node:test';
import assert from 'node:assert/strict';
import {makePush,due,sendTo,validConfig,buildText} from '../src/feishu.mjs';
import {report} from '../src/model.mjs';
import data from './fixtures/market.mjs';
const d=report(data),now=()=>d.date+'T16:00:00';
const input={hook:'https://open.feishu.cn/open-apis/bot/v2/hook/00000000-0000-0000-0000-000000000000',secret:'sample-only'};
function memory(){let value=null;return {load:async()=>value,save:async x=>{value=x}}}
test('精选推送使用新版保护价和跟踪规则，不混入原版对照名单',()=>{
 const msg=buildText({...d,strategy:{...d.strategy,originalPicks:['sh999999']}});
 assert.match(msg,/2 倍 ATR/);
 assert.match(msg,/跟踪启动价/);
 assert.doesNotMatch(msg,/999999/);
});
test('只允许飞书自定义机器人地址；签名发送，不泄露密钥',async()=>{
 assert.equal(validConfig({...input,hook:input.hook.replace('.cn/','.cn.other/')}),false);
 assert.equal(validConfig({...input,hook:input.hook+'?x=1'}),false);
 assert.equal(await sendTo(input,buildText(d),async (url,init)=>{
  assert.equal(url,input.hook);assert.equal(init.redirect,'error');const body=JSON.parse(init.body);
  assert.equal(body.msg_type,'text');assert.equal(body.sign.length,44);assert.ok(!init.body.includes(input.secret));
  for(const id of d.picks)assert.ok(body.content.text.includes(d.analysis[id].buy.toFixed(2)));
  return {ok:true,json:async()=>({code:0})};
 }), '');
});
test('禁发过期与盘中数据；并发或重启不重发；可解除绑定', async()=>{
 let calls=0;const storage=memory(),send=async()=>{calls++;return ''};
 const push=await makePush(storage,send,now);
 assert.equal(due(d,d.date+'T15:09:59'),false);assert.equal(due(d,'2099-01-01T17:00:00'),false);
 await push(d);assert.equal(calls,0);
 const [res]=await Promise.all([push(d,'enable',input),push(d),push(d,'retry')]);
 assert.equal(res.lastSent,d.date);assert.equal(JSON.stringify(res).includes(input.hook),false);
 const again=await makePush(storage,send,now);await again(d);assert.equal(calls,1);
 await again(d,'disable');assert.equal(await storage.load(),null);
});
test('发送结果不明时不重复群发，用户可以手动重试',async()=>{
 let n=0;const push=await makePush(memory(),async()=>{if(!n++)throw Error('timeout');return ''},now);
 assert.match((await push(d,'enable',input)).error,/未确认/);await push(d);assert.equal(n,1);
 assert.equal((await push(d,'retry')).lastSent,d.date);assert.equal(n,2);
});
test('暂停时只说明原因，省略买卖方案',()=>{
 const msg=buildText({...d,picks:[],strategy:{cap:0,reasons:['趋势偏弱']}});
 assert.match(msg,/暂停开仓。\n趋势偏弱/);
 assert.doesNotMatch(msg,/ATR|跟踪启动价/);
});

test('超时后同日修订和重新保存同一机器人均不重复发送，保留原决策号',async()=>{
  const storage=memory();
  let sends=0;
  const start=()=>makePush(storage,async()=>{sends++;throw Error('timeout')},now);
  await (await start())({...d,decisionId:'a'},'enable',input);
  const push=await start();
  await push({...d,decisionId:'b'});
  await push({...d,decisionId:'b'},'enable',input);
  assert.equal(sends,1);
  assert.equal((await storage.load()).attemptDecisionId,'a');
});
