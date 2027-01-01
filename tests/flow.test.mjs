import {test} from 'node:test';
import assert from 'node:assert/strict';
import {flowSnapshot,createFlowMonitor,priceTape,fetchFlows,createQuoteService} from '../src/flow.mjs';

const morning='2026-12-21T09:30:12';
test('采样覆盖只按交易时段已结束的分钟核对，午休和离线缺口不补造',async()=>{
  let stamp=morning;
  const monitor=await createFlowMonitor({now:()=>stamp,stocks:()=>[],load:async()=>null,loadClose:async()=>null,
    save:async()=>{},fetchData:async()=>input(stamp)});
  const coverage=()=>monitor.status().coverage;
  assert.equal(coverage(),null);
  await monitor.tick();
  stamp='2026-12-21T09:31:00';
  assert.deepEqual(coverage(),{samples:1,expected:1});
  await monitor.tick();
  assert.deepEqual(coverage(),{samples:1,expected:1});
  stamp='2026-12-21T12:30:00';
  assert.deepEqual(coverage(),{samples:2,expected:121});
  stamp='2026-12-21T13:00:03';
  assert.deepEqual(coverage(),{samples:2,expected:121});
  stamp='2026-12-21T15:10:00';
  assert.deepEqual(coverage(),{samples:2,expected:242});
  stamp='2026-12-22T10:01:00';
  assert.deepEqual(coverage(),{samples:null,expected:31});
  stamp='2026-12-26T16:00:00';
  assert.equal(coverage(),null);
});
function input(time=morning){
  const ids=Array.from({length:12},(_,i)=>'sh'+(600000+i));
  const rows=[...ids,'sh000001'].map((id,i)=>({f13:1,f12:id.slice(2),f14:id,
    f2:10,f3:2,f64:100+i,f70:i===0?100:10,f62:i===0?-120:i,f124:Date.parse(time+'+08:00')/1000}));
  return {ids,rows};
}

const sina=(id,stamp,patch={})=>{
  const v=Object.assign(Array(33).fill(''),{0:'Test',1:9.9,2:9.8,3:10,4:11,5:9,8:30001,9:300000,
    30:stamp.slice(0,10),31:stamp.slice(11)},patch);
  return 'var hq_str_'+id+'="'+v.join(',')+'";';
};
const qq=(id,stamp,patch={})=>{
  const v=Object.assign(Array(35).fill(''),{1:'Test',2:id.slice(2),3:10,4:9.8,5:9.9,6:300,
    30:stamp.replace(/\D/g,''),33:11,34:9},patch);
  return 'v_'+id+'="'+v.join('~')+'";';
};
test('持仓、盯盘、节点共用新鲜报价，合并补采，隔离竞价和私有代码',async()=>{
  let time=morning,auction=0;
  const calls=[],a='sh600000',b='sh600001',c='sh600002';
  const tape=priceTape({ids:[a,b,c],rows:[{f2:10,f3:2,f5:300,f14:'样本',f17:9.9,f18:9.8,
    f124:Date.parse(time+'+08:00')/1000,f12:a.slice(2),f13:1}]},time);
  const get=createQuoteService({now:()=>time,live:()=>({tape}),auction:async()=>{auction++;return new Map()},
    request:async url=>{
      calls.push(url);
      if(url.includes('gtimg'))return new Response(qq(c,time,{6:0}));
      if(calls.length===1)return new Response(sina(a,time,{3:11})+sina(b,time)+sina(c,time,{8:0}));
      if(calls.length===3)return new Response(sina(a,time,{3:11}));
      return new Response(sina(a,time,{8:0})+sina(b,morning));
    }});
  const [held,watch,node]=await Promise.all([get([a,b]),get([b,c]),get([a,b],true)]);
  assert.deepEqual(calls,['https://hq.sinajs.cn/list='+b+','+c,'https://qt.gtimg.cn/q='+c]);
  assert.equal(held.get(a).source,'东方财富');assert.equal(held.get(a).price,10);
  assert.equal(held.get(b),watch.get(b));assert.equal(node.get(b).source,'新浪');
  assert.equal(node.get(b).lots,300.01);assert.equal(node.get(b).open,9.9);assert.equal(held.get(a).previous,9.8);
  assert.ok(!watch.has(c));assert.ok(!tape.stocks[b]);
  time='2026-12-21T09:30:27';
  assert.equal((await get([a])).get(a).price,11);assert.equal(calls.length,3);
  time='2026-12-21T09:30:42';assert.equal((await get([a])).size,0);
  time='2026-12-22T09:20:10';await get([b],true);assert.equal(auction,1);
  time='2026-12-22T09:30:10';assert.equal((await get([b])).size,0);
  await assert.rejects(get(['bad-code']));
});

test('逐股切换腾讯，不接受过期、超前、重复、无成交或价格异常的报价',async()=>{
  const ids=['sz000001','sh688981','bj920001','sz300750','sh600519','sh600000','sz002594','sh600001'];
  const [a,b,c,d,e,f,g,h]=ids,now=()=> '2026-12-21T10:00:30',calls=[];
  const get=createQuoteService({now,request:async url=>{
    calls.push(url);
    if(url.includes('sina'))return new Response(sina(a,now())+sina(b,now(),{31:'10:00:14'})+
      sina(c,now(),{31:'10:00:36'})+sina(d,now(),{8:0})+sina(e,now(),{4:9})+sina(f,now(),{3:10.111})+
      sina(g,now())+sina(g,now())+sina(h,now(),{30:'2026-12-18'}));
    return new Response(qq(a,now(),{3:11})+qq(b,now(),{6:12345})+qq(c,now())+qq(d,now(),{6:0})+
      qq(e,morning)+qq(f,now(),{4:0})+qq(g,now(),{30:'20261221100036'})+qq(h,now(),{2:'000001'}));
  }});
  const result=await get(ids);
  assert.deepEqual([...result.keys()],[a,b,c]);assert.equal(result.get(a).price,10);
  assert.equal(result.get(b).source,'腾讯');assert.equal(result.get(b).lots,123.45);
  assert.equal(calls[1],'https://qt.gtimg.cn/q='+ids.slice(1).join(','));
});

test('主源超时切换，双源失败不重放旧价，恢复后重新走新浪',async()=>{
  const id='sh600000';let stamp=morning,mode=0;
  const get=createQuoteService({now:()=>stamp,request:async url=>{
    if(mode===2)return new Response(sina(id,stamp));
    if(url.includes('sina'))throw Error('timeout');
    return mode===0?new Response(qq(id,stamp)):new Response('',{status:503});
  }});
  assert.equal((await get([id])).get(id).source,'腾讯');
  mode=1;stamp='2026-12-21T09:30:25';assert.equal((await get([id])).size,0);
  mode=2;assert.equal((await get([id])).get(id).source,'新浪');
});

test('午休及盘后优先核验时段结束价，未拿到时保留暂估依据',async()=>{
  const id='sh600000';
  for(const [stamp,prior,end] of [['11:32:00','11:29:59','11:30:00'],['15:15:00','14:59:50','15:00:00']]){
    const at=t=>'2026-12-21T'+t;
    for(const valid of [true,false]){
      const get=createQuoteService({now:()=>at(stamp),request:async url=>new Response(url.includes('sina')?
        sina(id,at(prior)):qq(id,at(valid?end:'10:00:00'),{3:9.8}))});
      const q=(await get([id])).get(id);
      assert.equal(q.time,at(valid?end:prior));assert.equal(q.price,valid?9.8:10);
    }
  }
});

test('大单与超大单按买入额合计，净流入独立排序，指数不参与',()=>{
  const s=flowSnapshot(input(),morning);
  assert.equal(s.market.length,1);
  for(const list of Object.values(s.tracked)){
    assert.equal(Object.keys(list).length,10);
    assert.ok(!list.sh000001);
  }
  assert.equal(s.tracked.inflow.sh600000.rank,1);
  assert.equal(s.tracked.inflow.sh600000.quote.inflow,200);
  assert.ok(!s.tracked.net.sh600000);
  assert.equal(s.tracked.net.sh600011.rank,1);
  const data=input();data.rows.forEach(q=>q.f62=-1);
  assert.deepEqual(flowSnapshot(data,morning).tracked.net,{});
});

test('共用一轮采集，价格独立校验，不保存全市场分时报价',async()=>{
  let stamp=morning,calls=0,stored;
  const job=await createFlowMonitor({
    stocks:()=>[],universeDate:()=>'2026-12-18',now:()=>stamp,load:async()=>null,
    save:async s=>{stored=s},fetchData:async()=>{
      calls++;
      const data=input(stamp);
      for(const q of data.rows)Object.assign(q,{f5:200,f6:2e5,f15:11,f16:9});
      if(calls===1)data.rows[0].f64='-';
      return data;
    }
  });
  await Promise.all([job.tick(),job.tick()]);
  assert.equal(calls,1);
  assert.equal(job.status().snapshot,null);
  assert.equal(job.live().tape.covered,12);
  assert.deepEqual(job.live().tape.stocks.sh600000,{price:10,pct:2,time:'09:30:12',lots:200,amount:2e5,high:11,low:9});
  stamp='2026-12-21T09:31:12';await job.tick();
  assert.equal(stored.samples,1);
  assert.ok(!stored.stocks);
  assert.equal(job.live().tape.market.sh000001.line.length,2);
  stamp='2026-12-21T09:33:00';assert.equal(job.live().tape,null);
  stamp='2026-12-21T11:30:10';await job.tick();
  stamp='2026-12-21T11:45:00';assert.equal(job.live().phase,'lunch');assert.ok(job.live().tape);
  stamp='2026-12-21T13:00:01';assert.equal(job.live().tape,null);
  stamp='2026-12-21T15:00:10';await job.tick();
  stamp='2026-12-21T15:05:00';assert.equal(job.live().phase,'closing');assert.ok(job.live().tape);
  stamp='2026-12-22T09:30:01';assert.equal(job.live().tape,null);
});
test('当日分时不混入昨日报价、停牌或缺失数据',()=>{
  const data=input();
  data.rows[0].f5=12;
  data.rows[1].f5=0;
  Object.assign(data.rows[2],{f5:15,f124:data.rows[2].f124-86400});
  const s=priceTape(data,morning);
  assert.equal(s.covered,1);
  assert.equal(s.stocks.sh600000.amount,null);
  assert.equal(s.stocks.sh600000.high,null);
  assert.equal(s.stocks.sh600002,undefined);
  assert.equal(priceTape(data,'2026-12-21T12:00:00'),null);
});
test('盘后只读当日已核验的价格，保持盘中采样和盘后截面隔离',async()=>{
  const day=morning.slice(0,10),now=()=>day+'T16:00:00';
  const raw=input(day+'T15:05:00');
  const data={date:day,indices:[{id:'sh000001',close:10}],stocks:raw.ids.map(id=>({id,close:10,volume:200}))};
  let saved=null,fetches=0;
  const start=(load=async()=>null)=>createFlowMonitor({now,universeDate:()=>day,stocks:()=>data.stocks,load,
    fetchData:async()=>{fetches++;return raw},loadClose:async()=>saved,saveClose:async row=>{saved=row}});
  const job=await start();
  await job.afterClose({...data,date:'2026-12-18'});
  assert.equal(fetches,0);
  await Promise.all([job.afterClose(data),job.afterClose(data)]);
  assert.equal(fetches,1);
  const {snapshot,close}=job.status();
  assert.equal(snapshot,null);
  assert.equal(close.samples,undefined);
  assert.ok(close.closing);
  assert.equal(close.tracked.net.sh600011.rank,1);
  assert.ok(!('hits' in close.tracked.net.sh600011));
  const again=await start();
  await again.afterClose(data);
  const withSamples=await start(async()=>flowSnapshot(input(),morning));
  await withSamples.afterClose(data);
  assert.equal(withSamples.status().close,null);
  assert.equal(fetches,1);
  saved=null;
  for(const patch of [{f2:11},{f124:raw.rows[1].f124-86400},{f124:raw.rows[1].f124+3600}]){
    raw.rows[0]={...raw.rows[1],f12:'600000',...patch};
    await assert.rejects((await start()).afterClose(data),/覆盖/);
    assert.equal(saved,null);
  }
});
test('临时异常只重试当前行情批次，不重放已成功的批次',async()=>{
  const stocks=Array.from({length:4000},(_,i)=>({id:'sh'+(600000+i)}));
  const calls=[];
  const result=await fetchFlows(stocks,async url=>{
    calls.push(url);
    if(calls.length===2)throw Error('timeout');
    return {ok:true,json:async()=>({rc:0,data:{diff:[{}]}})};
  });
  assert.equal(result.rows.length,8);
  assert.equal(calls.length,9);
  assert.equal(calls[1],calls[2]);
  assert.notEqual(calls[0],calls[2]);
});

test('出榜继续更新、回榜保留首次时间、趋势最多 15 次且不跨日',()=>{
  const first=flowSnapshot(input(),morning),next='2026-12-21T09:31:12';
  const data=input(next);data.rows[0].f70=0;
  let s=flowSnapshot(data,next,first);
  const out=s.tracked.inflow.sh600000;
  assert.equal(out.rank,null);assert.equal(out.priorRank,1);
  assert.deepEqual(out.trend,[200,100]);assert.equal(out.hits,1);
  for(let i=32;i<50;i++){
    const at='2026-12-21T09:'+i+':12';s=flowSnapshot(input(at),at,s);
  }
  const back=s.tracked.inflow.sh600000;
  assert.equal(back.first,'09:30');assert.equal(back.rank,1);assert.equal(back.hits,19);assert.equal(back.trend.length,15);
  const tomorrow='2026-12-22T10:00:00';
  const reset=flowSnapshot(input(tomorrow),tomorrow,s);
  assert.equal(reset.samples,1);assert.equal(reset.tracked.inflow.sh600000.first,'10:00');
});

test('过滤时间错误、缺失资金和非交易时段，覆盖不足不发布',()=>{
  for(const patch of [{f124:0},{f124:input().rows[0].f124+60},{f64:'-'},{f2:0},{f70:-1}]){
    const data=input();Object.assign(data.rows[0],patch);
    assert.throws(()=>flowSnapshot(data,morning),/覆盖/);
  }
  assert.throws(()=>flowSnapshot(input(),'2026-12-21T09:32:00'),/覆盖/);
  for(const at of ['2026-12-21T12:00:00','2026-12-21T15:01:00','2026-12-20T13:08:00']){
    assert.throws(()=>flowSnapshot(input(at),at),/非交易/);
  }
});

test('只在交易时段按分钟运行，重启去重、失败留存、恢复后续采',async()=>{
  let time=morning,saved=null,calls=0,fail=false;
  const start=()=>createFlowMonitor({stocks:()=>[],now:()=>time,load:async()=>saved,save:async s=>{saved=s},
    fetchData:async()=>{calls++;if(fail)throw Error();return input(time)}});
  let job=await start();await Promise.all([job.tick(),job.tick()]);
  job=await start();await job.tick();assert.equal(calls,1);
  time='2026-12-21T09:31:01';fail=true;await job.tick();assert.match(job.status().warning,/缺失/);
  assert.equal(job.status().snapshot.at,morning);
  time='2026-12-21T11:31:00';await job.tick();assert.equal(calls,2);assert.ok(!job.status().active);
  time='2026-12-21T13:00:01';fail=false;await job.tick();assert.equal(job.status().warning,'');
  assert.equal(saved.samples,2);
  time='2026-12-22T08:00:00';await job.tick();assert.equal(calls,3);assert.equal(job.status().snapshot,null);
  assert.equal(job.forClose('2026-12-22'),null);
  assert.equal(job.forClose('2026-12-21').snapshot.samples,2);
  assert.match(job.forClose('2026-12-21').warning,/采样不足/);
});

test('采集中切换收盘股票池时丢弃旧任务，不混入盘中报价和资金榜',async()=>{
  let version='before',writes=0;
  const job=await createFlowMonitor({stocks:()=>[],now:()=>morning,universeRevision:()=>version,
    load:async()=>null,loadClose:async()=>null,save:async()=>{writes++},
    fetchData:async()=>{version='after';return input(morning)}});
  await job.tick();
  assert.equal(job.status().snapshot,null);
  assert.equal(job.live().tape,null);
  assert.equal(writes,0);
});
