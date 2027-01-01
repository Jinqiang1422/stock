import test from 'node:test';
import assert from 'node:assert/strict';
import {limits,crossSection,observe,health,outcome} from '../src/pulse.mjs';

const date=n=>'2026-03-'+String(n).padStart(2,'0');
function row(i,pct,props={}){
  const close=10+pct/10;
  return {id:'sz0000'+String(i).padStart(2,'0'),name:'样本'+i,sector:i<5?'软件':'硬件',pct,close,high:close,volume:100,amount:200,...props};
}
const daysOf=(n,fn)=>Array.from({length:n},(_,i)=>crossSection(date(i+1),Array.from({length:10},(_,k)=>fn(i,k))));

test('涨跌停估计按分取整，区分市场与特殊证券',()=>{
  assert.equal(limits('sh600000','普通',3.5,10.062893,3.5).up,true);
  assert.equal(limits('sz300001','创业',11,10,11).up,false);
  assert.equal(limits('sh688001','科创',8,-20,10).down,true);
  assert.equal(limits('bj920000','北交',13,30,13).up,true);
  assert.deepEqual(limits('sh600000','*ST测试',11,10,11),{});
  assert.deepEqual(limits('sz300001','N测试',12,20,12),{});
  assert.equal(limits('sh600000','普通',10,0).touch,null);
});
test('赚钱效应只按前日入组，缺失行情不计作持平；情绪 8 项完整',()=>{
  const prev=crossSection(date(1),[row(0,10),row(1,10),row(2,10),row(3,0),row(4,0)],['sz000001']);
  const today=crossSection(date(2),[row(0,10),row(1,-10),row(3,10),row(4,3,{high:11}),row(5,-1)]);
  const p=observe([prev,today]);
  assert.deepEqual(p.groups[0],{total:3,n:2,avg:0,win:50});
  assert.equal(p.groups[5].avg,-10);
  assert.equal(p.trend.at(-1).raw[3],33.33);
  assert.equal(p.trend.at(-1).raw[4],50);
  assert.equal(p.trend.at(-1).raw[6],0);
  assert.equal(p.trend.at(-1).used,90); // the previous industry no longer has five listings
  const complete=observe([prev,crossSection(date(2),[row(0,10),row(1,-10),row(2,0),row(3,10),row(4,3,{high:11})])]);
  assert.equal(complete.trend.at(-1).used,100);
  assert.equal(complete.trend.at(-1).score,Math.round((50*20+60*15+100*2/3*15+100*2/3*10+100/3*10+60*10+50*10)/100));
  assert.equal(outcome(null,today),null);
  assert.equal(outcome([],today).avg,null);
});
test('缺快照不评分，不跨日推断，历史情绪按共同因子对比',()=>{
  const days=daysOf(3,(i,k)=>row(k,k===0?10:1,{amount:i===2?200:undefined,high:i===2?12:undefined}));
  const p=observe(days);
  assert.equal(p.trend[0].score,null);
  assert.equal(p.trend[1].raw[3],null);
  assert.equal(p.trend[2].raw[6],null);
  assert.equal(p.delta,0);
  assert.equal(p.groups[2],null);
  assert.equal(p.groups[3],null);
  assert.equal(p.groups[5],null);
  assert.equal(p.sectors.length,0);
  assert.equal(observe([]),null);
});
test('突破排除今天的暴涨，使用昨天之前 5 日均量，缺量不冒充零',()=>{
  const days=daysOf(22,(i,k)=>row(k,i===21?k===0?-8:10:k<2?1:-1,{volume:i===20&&k===0?150:100}));
  const p=observe(days);
  assert.deepEqual(p.groups[2],{n:2,total:2,avg:1,win:50});
  assert.deepEqual(p.groups[3],{n:1,total:1,avg:-8,win:0});
  assert.equal(observe(days.slice(1)).groups[2],null);
  for(const s of days[19].all)s.volume=null;
  assert.equal(observe(days).groups[3],null);
});
test('行业复合超额与领先个股可追溯，缺失因子不按零计分',()=>{
  const days=daysOf(10,(i,k)=>row(k,(i%2===0?-2:2)+(k===0?3:k<5?0:-1),{amount:k===0?500:100}));
  const f=new Map([['sz000000',{profit:3,growth:5,revenueGrowth:6,disclosed:date(8)}]]);
  const p=observe(days,f,[{date:date(8),title:'软件政策'},{date:date(11),title:'软件新消息'}]);
  const g=p.sectors[0];
  assert.equal(g.name,'软件');assert.equal(g.wins,5);assert.equal(g.recovery,100);
  assert.deepEqual(g.topics,['软件政策']);assert.equal(g.reports,1);assert.equal(g.growing,1);
  assert.equal(g.excess.length,3);assert.ok(g.excess.every(r=>r>0));assert.equal(g.repeats,10);
  assert.equal(g.leaders[0].id,'sz000000');assert.equal(g.leaders[0].role,'核心领先');assert.equal(g.leaders[0].used,100);
  assert.equal(g.leaders[1].used,85);assert.equal(g.leaders[1].factors[5],null);
  assert.equal(g.leaders[0].factors.length,7);assert.equal(g.leaders[0].factors[5],100);
  assert.equal(observe(days.slice(1),f).sectors.length,0);
});
test('预警分开统计交易笔数、交易日和选股信号；排除未来平仓',()=>{
  const trades=Array.from({length:20},(_,i)=>({exit:date(i+1),net:i<12?1:-2}));
  trades.push({exit:date(23),net:100});
  const curve=Array.from({length:21},(_,i)=>({date:date(i+1),net:i?i===1?10:4:0,benchmark:i?10:0}));
  const signals=Array.from({length:20},()=>({avg:1,benchmark:2}));
  const h=health({end:date(21),trades,curve},signals);
  assert.equal(h.win10,20);assert.equal(h.avg,-.2);assert.equal(h.ratio,.5);
  assert.equal(h.streak,8);assert.equal(h.next,1);assert.equal(h.edge,-1);
  assert.equal(h.dd,-5.45);assert.equal(h.excess,-6);assert.equal(h.reasons.length,7);
  assert.equal(h.status,'多项预警');
});
test('不足窗口不按完整窗口预警，空仓及缺回测明示',()=>{
  const end=date(21),curve=Array.from({length:21},(_,i)=>({date:date(i+1),net:0,benchmark:0}));
  const trades=[{exit:date(1),net:-2}];
  const h=health({trades,end,curve},[{avg:null,benchmark:0}]);
  assert.equal(h.idle,true);assert.equal(h.n,1);assert.equal(h.status,'样本不足');
  assert.equal(h.ratio,null);assert.equal(h.next,null);assert.deepEqual(h.reasons,[]);
  assert.equal(health(null),null);
});

test('热门行业上升股：按涨跌幅还原均线，不受历史原价除权跳变影响，不依赖代表股前五或财报评分',()=>{
  const days=daysOf(21,(i,k)=>row(k,k===0?2:k<5?1:0,{close:i<10?100:10,amount:k===0?900:100}));
  const p=observe(days,new Map([['sz000000',{disclosed:date(22),profit:2,growth:10,revenueGrowth:2}]]));
  assert.deepEqual(p.focus,{industries:1,checked:1,rising:1,active:1});
  const g=p.sectors.find(s=>s.hot),[r]=g.risers;
  assert.equal(g.covered,0);assert.equal(g.week,6.15);assert.equal(r.id,'sz000000');
  assert.equal(r.week,10.41);assert.equal(r.month,48.59);assert.equal(r.ma5,9.62);assert.equal(r.ma20,8.34);
  assert.equal(observe(days.slice(1)).focus.rising,0);
  for(const s of days.at(-1).all)s.amount=null;
  const sparse=observe(days).sectors.find(s=>s.hot);
  assert.equal(sparse.leaders.length,0);assert.equal(sparse.risers[0].active,null);
});

test('相对抗跌不是热门，弱势反弹或收盘跌破短均线不是上升股',()=>{
  const bear=observe(daysOf(21,(_,k)=>row(k,k<5?-1:-2)));
  assert.equal(bear.sectors[0].phase,'持续领先');assert.equal(bear.focus.industries,0);
  const narrow=observe(daysOf(21,(_,k)=>row(k,k===0?6:k<5?-0.2:-1)));
  assert.equal(narrow.focus.industries,0);
  for(const pct of [i=>i<15?-3:2,i=>i===20?-5.5:3]){
    const p=observe(daysOf(21,(i,k)=>row(k,k===0?pct(i):k<5?1:-2)));
    assert.equal(p.focus.checked,1);assert.equal(p.focus.rising,0);
  }
});

test('停牌、缺日、特殊股和无效价格不进入上升股，不能拿缺失日当平盘',()=>{
  for(const props of [{traded:false},{volume:0},{amount:0},{name:'*ST样本'},{name:'N样本'},{pct:null},{close:Infinity}]){
    const p=observe(daysOf(21,(i,k)=>row(k,k===0?2:k<5?1:0,i===4&&k===0?props:{})));
    assert.equal(p.focus.industries,1);assert.equal(p.focus.checked,0);assert.equal(p.focus.rising,0);
  }
});
