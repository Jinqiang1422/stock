import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {createBridge} from '../src/dsa/bridge.mjs';
import {run} from '../src/dsa/channels.mjs';

const bridge=createBridge(),id='sh600000',date='2026-12-31';
after(()=>bridge.close());
const integration=existsSync('research/dsa-upstream/bot/dispatcher.py')&&existsSync('data/dsa/venv/Scripts/python.exe')?test:test.skip;
function harness(){
  const stock={id,name:'测试行情',close:11,previous:10,pct:10,date,traded:true,amountYuan:1e8,sector:'样本行业',pe:20,pb:1,turn:2,secret:'私人数据'};
  const stocks=new Map([[id,stock],...Array.from({length:4},(_,i)=>{
    const code='sz00000'+(i+1);return [code,{...stock,id:code,name:'样本'+i,close:10,pct:0}];
  })]);
  const history=Array.from({length:65},(_,i)=>{
    const day=new Date(Date.parse(date)-(64-i)*86400000).toISOString().slice(0,10);
    return [day,10,i===64?11:10,11,9,1000,0,0,10];
  });
  const snapshot={date,decisionId:'latest',plan:{},history:{[id]:history},indices:[
    {date,name:'样本指数',time:'1500',pct:3,amountYuan:9e8},{date:'2026-12-30',name:'过期指数',time:'1500',pct:9}],secret:'私人数据'};
  const calls=[],forbidden=()=>assert.fail('不得调用私人存储、行情、任务或模型');
  const ctx={snapshot,stocks,storage:forbidden,monitor:{positions:forbidden},flow:{live:forbidden},loadBars:forbidden,
    codex:{ask:forbidden,config:forbidden},loadArchive:forbidden,now:()=>date+'T15:10:00',
    diagnostics:()=>({worker:{running:true,queued:2,extra:'私人数据'},events:{account:'私人数据'}}),
    python:(op,payload)=>{calls.push([op,payload]);return bridge.call('channels',op,payload)}};
  const call=(op,input)=>run({...ctx,op,input:{group:'channels',op,date,decisionId:'latest',revision:'version',...input}});
  return {ctx,stock,stocks,calls,call,command:text=>call('command',{text})};
}

test('拒绝发信、配置、任意内容、非收盘或未核验的行情，不进入 Python',async()=>{
  const {ctx,stock,call,calls}=harness();
  for(const op of ['send','config','start','notify','enable','execute'])await assert.rejects(call(op,{id}));
  for(const extra of [{url:'https://bad.invalid'},{text:'替换'},{receivers:['x']},{token:'test'},{send:true},{id:'600000'}])await assert.rejects(call('preview',{id,...extra}));
  for(const text of ['https://bad.invalid','/s\n/m','x'.repeat(121),null])await assert.rejects(call('command',{text}));
  await assert.rejects(call('command',{text:'/s',account:1}));
  const original={...stock};
  for(const changes of [{date:'2026-12-30'},{previous:0},{close:null},{traded:false},{pct:null},{pct:9}]){
    Object.assign(stock,original,changes);await assert.rejects(call('preview',{id}));
  }
  Object.assign(stock,original);ctx.now=()=>date+'T14:59:59';await assert.rejects(call('preview',{id}));
  assert.deepEqual(calls,[]);
});

integration('通过项目工作进程构建六路公开行情样稿，只投影五字段',async()=>{
  const {call,calls}=harness(),data=await call('preview',{id});
  assert.deepEqual(calls,[['preview',{code:'600000',name:'测试行情',date,close:11,pct:10}]]);
  assert.deepEqual(data.rows.map(r=>r.channel),['feishu','wechat','telegram','discord','slack','email']);
  assert.equal(data.sent,false);assert.ok(data.rows.every(r=>r.sent===false&&r.enabled===false&&r.bytes>0));
  assert.doesNotMatch(JSON.stringify(data),/私人数据/);assert.match(data.body,/2026-12-31.*\n[\s\S]+11.00 元/);
});

integration('原始个股、深研和批量命令：复权、样本去重、数据不足及跨日保护',async()=>{
  const {command,ctx}=harness();
  const simple=(await command('/查 600000')).reply;
  assert.match(simple,/收盘 11.00 元/);assert.doesNotMatch(simple,/私人数据|MA20/);
  const research=(await command('/research 600000')).reply;
  assert.match(research,/前复权日线：5 日 10.00%/);assert.match(research,/8.00 个百分点/);
  assert.equal((await command('/analyze 600000 详细')).reply,research);
  const batch=(await command('/b 600000 000001 600000 920001')).reply;
  assert.equal(batch.match(/600000/g).length,1);assert.match(batch,/000001/);assert.match(batch,/920001 · 不在收盘快照中/);
  ctx.snapshot.history[id].at(-1)[0]='2027-01-04';assert.match((await command('深研 600000')).reply,/日线不足/);
});

integration('市场复盘剔除停牌、错日及缺失金额，不把指数相加',async()=>{
  const {command,stocks}=harness();
  stocks.set('sz000005',{...stocks.get(id),id:'sz000005',traded:false});
  stocks.get('sz000001').amountYuan=null;
  const {reply}=await command('大盘');
  assert.match(reply,/涨 1 · 平 4 · 跌 0/);assert.match(reply,/有效成交 5\/6/);
  assert.match(reply,/4.00 亿元（4\/5/);assert.match(reply,/样本指数 3.00%/);assert.doesNotMatch(reply,/过期指数/);
  assert.match(reply,/样本行业 2.00%/);
});

integration('历史只读公开归档，排除未来、同日撤销和私人字段，预览服务隔离',async()=>{
  const {ctx,command}=harness();
  ctx.preview=true;assert.match((await command('/history 600000')).reply,/不读取正式/);
  ctx.preview=false;
  const day=(date,decisionId,close)=>({date,decisionId,samples:[{id,close,pe:5,secret:'私人数据'}]});
  let days=[day('2026-12-30','before',10),day(date,'revoked',11),day('2027-01-04','future',12)];
  ctx.loadArchive=async()=>days;
  const {reply}=await command('/历史 600000');
  assert.match(reply,/10.00 元/);assert.doesNotMatch(reply,/11.00 元|12.00 元|私人数据/);
  days[1].decisionId='latest';assert.match((await command('/history 600000')).reply,/11.00 元/);
  ctx.snapshot.plan.incomplete=true;assert.doesNotMatch((await command('/history 600000')).reply,/11.00 元/);
  days=[];assert.match((await command('/history 600000')).reply,/没有可核验/);
});

integration('命令帮助和本机任务状态不暴露配置，拒绝清除会话、账户、交易和外部命令',async()=>{
  const {command}=harness();
  assert.match((await command('帮助')).reply,/\/history 六位代码/);
  const status=await command('/s');assert.match(status.reply,/在途任务 2/);assert.doesNotMatch(status.reply,/私人数据/);
  for(const text of ['/trade 600000','/history clear','/watchlist','/chat 股票','/ask 600000','/batch','/status 余额'])await assert.rejects(command(text));
});
