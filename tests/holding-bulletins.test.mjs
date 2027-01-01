import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHoldingBulletins} from '../src/holding-bulletins.mjs';

const day='2027-01-04',a='sh600000',b='sz000001',c='bj920001';
const notice=(id=a,title='关于中标的公告',n=1,date=day)=>({
  title,date,url:`https://data.eastmoney.com/notices/detail/${id.slice(2)}/AN${n}.html`
});
function fixture(getNews,ids=[a]){
  const env={stamp:day+'T09:30:00',holdings:ids.map(id=>({id}))};
  const service=createHoldingBulletins({positions:()=>env.holdings,now:()=>env.stamp,getNews});
  return {env,...service};
}

test('只发单个公开代码，持仓去重，范围变更立即更新，不返回持仓详情',async()=>{
  const calls=[];
  const {env,tick,status}=fixture(async(...args)=>{calls.push(args);return [notice(args[0])]});
  const p={id:a,name:'测试股份',cost:10.56,bought:day};
  env.holdings=[p,p,{id:'sh000001'},{id:b,qty:0},{id:a+'&cost=9'},null];
  assert.equal(status().state,'idle');
  await tick();
  assert.deepEqual(calls,[[a]]);
  const result=status();
  assert.deepEqual(result,{state:'ok',at:env.stamp,rows:[{id:a,at:env.stamp,items:[{...notice(),kind:'利好线索'}]}]});
  result.rows[0].items[0].title='被外部修改';
  assert.equal(status().rows[0].items[0].title,notice().title);
  env.holdings=[p,{id:b}];
  assert.equal(status().state,'partial');
  await tick();
  env.holdings.reverse();await tick();
  assert.deepEqual(calls,[[a],[b]]);
  env.holdings=[p];assert.deepEqual(status().rows.map(r=>r.id),[a]);
  env.holdings=[];assert.deepEqual(status(),{state:'idle',at:null,rows:[]});
  env.holdings=[p];await tick();assert.deepEqual(calls,[[a],[b],[a]]);
});

test('北京时间按交易日含午间、盘后至18:00查询，同一代码间隔15分钟',async()=>{
  const calls=[];
  const {env,tick,status}=fixture(async id=>{calls.push(env.stamp);return [notice(id)]});
  for(const stamp of ['2027-01-01T10:00:00','2027-01-02T10:00:00',...[
    '09:29:59','09:30:00','09:44:59','09:45:00','12:15:00','16:30:00','18:00:00','18:15:00'
  ].map(t=>day+'T'+t)]){env.stamp=stamp+'.000Z';await tick()}
  assert.deepEqual(calls.map(s=>s.slice(11,19)),['09:30:00','09:45:00','12:15:00','16:30:00','18:00:00']);
  assert.equal(status().state,'error');
  assert.match(status().rows[0].error,/过期/);
  assert.equal(status().rows[0].archive.length,1);
  env.stamp='2027-01-05T09:00:00';
  assert.deepEqual(status().rows[0].archive,[]);
  assert.deepEqual(status().rows[0].items,[]);
  env.stamp='2027-01-05T09:30:00';await tick();assert.equal(status().state,'ok');
});

test('限并发、重入不重复，排队和在途期间清仓均不复活，补查新持仓',async()=>{
  const gate=Promise.withResolvers(),calls=[];
  const ids=[a,b,c,'sz300001','sz300002','sh600001'];
  const {env,tick,status}=fixture(async id=>{calls.push(id);await gate.promise;return [notice(id)]},ids);
  const first=tick();
  assert.equal(status().state,'loading');
  assert.ok(calls.length>0&&calls.length<=3);
  const started=[...calls];
  await tick();assert.deepEqual(calls,started);
  env.holdings=[{id:b},{id:'sh600009'}];
  assert.deepEqual(status().rows.map(r=>r.id),[b,'sh600009']);
  gate.resolve();await first;
  assert.deepEqual(calls,[...new Set([...started,b,'sh600009'])]);
  assert.equal(status().state,'ok');
  assert.deepEqual(status().rows.map(r=>r.id),[b,'sh600009']);
});

test('七个自然日含当日，排除跨年过期及未来日期，按日期倒序、原文去重',async()=>{
  const recent=notice(),oldest=notice(a,'股东大会决议',2,'2026-12-29');
  const {tick,status}=fixture(async()=>[oldest,notice(a,'减持',3,'2026-12-28'),recent,recent,notice(a,'增持',4,'2027-01-05')]);
  await tick();
  assert.deepEqual(status().rows[0].items,[{...recent,kind:'利好线索'},{...oldest,kind:'待核实'}]);
});

test('拒绝错股、非原站链接、伪造标题及无效日期，有合格项仍提示核验缺口',async()=>{
  const item=notice(a,'测试股份：业绩预增公告');
  const {env,tick,status}=fixture(async()=>[item,notice(b),null,
    {...item,url:'javascript:alert(1)'},{...item,url:item.url.replace('eastmoney.com','eastmoney.com.invalid')},
    {...item,url:item.url+'?code=600000'},{...item,url:item.url.replace('AN1','bad')},
    notice(a,'业绩预增',12,'2026-12-32'),...['   ',null,{},'<img>中标','其他股份：中标','000001 中标公告','测试股份：证券代码000001中标','测试股份：'].map((t,i)=>notice(a,t,i+2))]);
  env.holdings[0].name='测试股份';
  await tick();
  assert.equal(status().state,'partial');assert.ok(status().rows[0].error);
  assert.deepEqual(status().rows[0].items,[{...item,kind:'利好线索'}]);
});

test('仅给标题线索，否定、撤销、终止减持等不判成确定方向',async()=>{
  const groups={
    利好线索:['中标通知书','业绩预增公告','关于股东增持股份的公告','关于回购股份的公告'],
    利空线索:['股东减持股份预披露','高管增持后减持','业绩预亏公告','收到立案告知书','终止重大合同'],
    待核实:['关于未中标的公告','不减持承诺','股东无增持计划','增持计划未实施','终止减持计划','中标候选人公示','终止回购股份','取消回购股份','回购注销限制性股票','澄清中标传闻','股东大会决议']
  };
  const titles=Object.values(groups).flat();
  const {tick,status}=fixture(async()=>titles.map((t,i)=>notice(a,t,i)));
  await tick();
  for(const [kind,expected] of Object.entries(groups)){
    assert.deepEqual(status().rows[0].items.filter(i=>i.kind===kind).map(i=>i.title),expected);
  }
});

test('空数据、异常与失败均不报平安，不泄漏异常内容，失败节流并允许下轮恢复',async()=>{
  let count=0,healthy=false;
  const {env,tick,status}=fixture(async id=>{
    count++;
    if(healthy)return [notice(id)];
    if(id===a)return [];
    if(id===b)throw Error('private');
    return null;
  },[a,b,c]);
  await tick();await tick();
  assert.equal(count,3);assert.equal(status().state,'error');
  assert.ok(status().rows.every(r=>r.error&&!r.items.length));
  assert.doesNotMatch(JSON.stringify(status()),/private/);
  healthy=true;env.stamp=day+'T09:45:00';await tick();assert.equal(status().state,'ok');
  healthy=false;env.stamp=day+'T10:00:00';await tick();assert.equal(status().state,'error');
  assert.ok(status().rows.every(r=>r.error&&!r.items.length));
});

test('清仓后重新持有同一代码，不沿用清仓前的在途结果',async()=>{
  const gate=Promise.withResolvers();
  let count=0;
  const {env,tick,status}=fixture(async id=>++count===1?gate.promise:[notice(id,'股东减持公告',2)]);
  const first=tick();
  env.holdings=[];assert.deepEqual(status(),{state:'idle',at:null,rows:[]});
  env.holdings=[{id:a}];await tick();
  gate.resolve([notice()]);await first;
  assert.equal(count,2);
  assert.deepEqual(status().rows[0].items.map(item=>item.kind),['利空线索']);
});

test('个股请求失败不影响其他股票，收盘窗口结束后不再请求新持仓',async()=>{
  const calls=[];
  const {env,tick,status}=fixture(async id=>{
    calls.push(id);
    if(id===b)throw Error('断网');
    return [notice(id)];
  },[a,b]);
  env.stamp=day+'T18:00:00';await tick();
  assert.equal(status().state,'partial');
  assert.equal(status().rows[0].items.length,1);assert.match(status().rows[1].error,/失败/);
  env.stamp=day+'T18:01:00';env.holdings=[{id:c}];await tick();
  assert.deepEqual(calls,[a,b]);assert.equal(status().state,'idle');
  assert.ok(status().rows[0].error);
});
