import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {createAistock,stageSummary,stageCurrent,sectorRadar} from '../src/aistock4a.mjs';

const day='2026-12-24',old='2026-11-27';
test('阶段更新同时检查市场快照和信号日期，半途退出可补跑',()=>{
  const pool={date:day,signals_as_of:day};
  assert.ok(stageCurrent(day,{date:day},pool));
  for(const p of [null,{...pool,date:old},{...pool,signals_as_of:old}])
    assert.ok(!stageCurrent(day,{date:day},p));
  assert.ok(!stageCurrent(day,{date:old},pool));
});
test('行业资金雷达保留行业代码与行业涨跌幅，不按个股过滤',()=>{
  const row={code:'pt01801102',name:'测试',main:100,main5:50,main20:60,chg:-1};
  const radar={date:day,rows:[row]};
  assert.deepEqual(sectorRadar(radar,day).rows,[row]);
  assert.equal(sectorRadar(radar,old),null);
});
function example(){
  const code='sh600000',close=11;
  const member={code,close,sub:'S2发展',sig:'buy',sig_date:day,pivot:10.5,stop:10,cost:7};
  const stock={code,close,stage:2,grade:'A',date:day,type:'buy',quality:83,pivot:10.5,price:10.8,stop:10,vol_ratio:2.1,related:true};
  return [
    {date:day,indices:[{code:'sh000001'}]},
    {sh000300:{nodes:[{date:day}]},sh000001:{nodes:[{date:day}]},pt1:{nodes:[{date:old}]}},
    [{code:'pt1',has_chart:true},{code:'pt2',has_chart:false}],
    {date:day,signals_as_of:day,window_from:'2026-12-11',items:[stock]},
    [{name:'银行',analyzed:1,as_of:day,members:[member]}],
    [{id:code,close}],
    new Map([[code,{dates:[day],bars:[[10,close]],signals:[{...stock}]}]])
  ];
}
async function writeStage(dir){
  const [market,raw,sectors,pool,[group],,charts]=example();
  raw.sh000300.nodes[0].close=100;
  for(const [name,data] of Object.entries({'snapshot/market':market,'raw/klines':raw,
    'snapshot/sectors':sectors,'snapshot/focus_pool':pool,'snapshot/members/_index':{pt1:{}},
    'snapshot/members/pt1':group,'snapshot/charts/sh600000':charts.get('sh600000')})){
    const file=join(dir,name+'.json');
    await mkdir(dirname(file),{recursive:true});
    await writeFile(file,JSON.stringify(data));
  }
}
test('同日新版本使用独立目录，任务过期或中断不覆盖上次完整结果，重启只复用同版结果',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'zhishi-stage-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const legacy=join(dir,'store');
  await writeStage(legacy);
  await writeFile(join(legacy,'holdings.json'),'private');
  let snapshot={date:day,plan:{close:100},stocks:example()[5],revision:'first'},runs=0;
  const opts={dir,installed:()=>true,now:()=>day+'T16:00:00',market:()=>snapshot,
    positions:()=>[{id:'sh600000'}],refresh:async (s,status,work)=>{
      runs++;
      for(const name of ['holdings.json','snapshot/members/pt1.json','snapshot/charts/sh600000.json']){
        await assert.rejects(readFile(join(work,name)),{code:'ENOENT'});
      }
      const seed=JSON.parse(await readFile(join(work,'raw/klines.json')));
      assert.deepEqual(seed.sh000300?.nodes??[],[]);
      if(s.revision==='broken')throw Error('interrupted');
      await writeStage(work);
      if(s.revision==='switched')snapshot={...s,revision:'broken'};
    }};
  let app=createAistock(opts);
  const status=()=>app({op:'status',personal:true});
  const update=async()=>{
    await app({op:'daily'});
    for(let i=0;i<200;i++){
      const r=await status();
      if(!r.status.running)return r;
      await wait(5);
    }
    assert.fail('timeout');
  };
  assert.equal((await status()).personal,undefined);
  assert.equal((await update()).data.revision,'first');
  assert.equal((await status()).personal.rows[0].sig,'buy');
  app=createAistock(opts);
  await update();assert.equal(runs,1);
  snapshot={...snapshot,revision:'switched'};
  for(const expected of [2,3]){
    const stale=await update();
    assert.equal(runs,expected);
    assert.equal(stale.data.revision,'first');
    assert.ok(stale.status.failed.length);
    assert.equal(stale.personal,undefined);
  }
  snapshot={...snapshot,revision:'final'};
  assert.equal((await update()).data.revision,'final');
  assert.equal(await readFile(join(legacy,'holdings.json'),'utf8'),'private');
});
test('行业日线使用自身日期，过滤无图的静态阶段，保留上游信号字段',()=>{
  const s=stageSummary(...example());
  assert.equal(s.indices[0].asOf,day);
  assert.equal(s.sectors.length,1);
  assert.equal(s.sectors[0].asOf,old);
  assert.equal(s.focus[0].industry,'银行');
  assert.equal(s.focus[0].vol_ratio,2.1);
  assert.equal(s.focus[0].quality,83);
  assert.equal(s.focus[0].cost,undefined);
  assert.equal(s.focus[0].related,undefined);
  assert.equal(s.members.get('sh600000').cost,undefined);
});
test('行业成分股、基准、关注池过期或收盘不符时不做跨日匹配',()=>{
  for(const mutate of [
    a=>a[4][0].as_of=old,
    a=>a[1].sh000300.nodes[0].date=old,
    a=>a[3].signals_as_of=old,
    a=>a[3].items[0].date=old,
    a=>a[3].items[0].close=10,
    a=>a[5][0].close=12,
    a=>a[5][0].traded=false,
    a=>a[4][0].members[0].close=null,
    a=>a[3].items[0].grade='C',
    a=>a[6].clear(),
    a=>a[6].get('sh600000').signals[0].pivot=9,
    a=>a[6].get('sh600000').dates[0]=old,
    a=>a[6].get('sh600000').bars[0][1]=9
  ]){
    const a=example();mutate(a);
    assert.ok(!stageSummary(...a).focus?.length);
  }
  assert.equal(stageSummary(null),null);
});
test('去重后保留较新破位，卖点不要求 A/B 评级，未入池个股仍可匹配',()=>{
  const a=example();
  const first=a[4][0].members[0];
  a[4].push({...a[4][0],members:[{...first,sig:'sell'},{code:'sz000001',close:12}]});
  first.sig_date=old;
  a[5].push({id:'sz000001',close:12});
  Object.assign(a[3].items[0],{type:'sell',grade:'-',stage:4,stop:null});
  a[6].get('sh600000').signals[0]={...a[3].items[0]};
  const s=stageSummary(...a);
  assert.equal(s.universe,2);
  assert.equal(s.focus[0].sig,'sell');
  assert.equal(s.focus[0].stop,null);
  assert.ok(s.members.has('sz000001'));
});

test('阶段任务互斥且发布后仍显示未完成的数据源，真实空列表不算缺失',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'zhishi-stage-lock-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const hold=Promise.withResolvers(),started=Promise.withResolvers();
  const snapshot={date:day,plan:{close:100},stocks:example()[5],revision:'same'};
  let calls=0;
  const opts={dir,installed:()=>true,now:()=>day+'T16:00:00',market:()=>snapshot,
    refresh:async (s,status,work)=>{
      calls++;started.resolve();await hold.promise;
      await writeStage(work);status.failed.push('行业日线');
      await mkdir(join(work,'screener'));
      await writeFile(join(work,'screener',day+'.json'),JSON.stringify({date:day,items:[]}));
    }};
  const a=createAistock(opts),b=createAistock(opts);
  async function idle(job){
    for(let i=0;i<200;i++){
      const r=await job({op:'status'});if(!r.status.running)return r;
      await wait(5);
    }
    assert.fail('更新超时');
  }
  await a({op:'refresh'});await started.promise;
  try{
    await b({op:'refresh'});
    assert.match((await idle(b)).status.failed.join('、'),/另一个进程/);
    assert.equal(calls,1);
  }finally{hold.resolve();await idle(a)}
  const {data,status}=await createAistock(opts)({op:'status'});
  assert.equal(data.revision,'same');assert.ok(status.failed.includes('行业日线'));
  assert.ok(status.failed.includes('资金雷达'));assert.ok(!status.failed.includes('量能异动'));
});
