import test from 'node:test';
import assert from 'node:assert/strict';
import {replay,valuePortfolio} from '../src/ledger.mjs';
import {analyzePortfolio,portfolioReview} from '../src/portfolio.mjs';
import {levels} from '../src/monitor.mjs';
const day='2026-12-16',prior='2026-12-15',id='sh600000',b='sz000001';
const entry=(side,date,qty,price,fee=0,symbol=id)=>({id:symbol,name:symbol,side,date,qty,price,fee});
const context={day,previousDate:prior,previous:new Map([['600000',12],['000001',15]]),sectorDate:day,sectors:new Map([['600000','银行'],['000001','银行']])};
function book(entries,prices={[id]:13,[b]:14}){
  const ledger=replay(entries),positions=[...ledger.accounts.values()].filter(a=>a.qty).map(a=>({id:a.id,name:a.name,...levels(a.cost)}));
  const stocks=Object.entries(prices).map(([id,close])=>({id,close}));
  return valuePortfolio(positions,ledger,stocks,day,day);
}
test('当日加仓与减仓按前一交易日持股计算，费用只扣一次，锁定新股数',()=>{
  const r=analyzePortfolio(book([entry('buy',prior,100,9,5),entry('buy',day,50,12,2),entry('sell',day,80,14,3)]),context);
  assert.equal(r.daily,910-1200-600+1120-5);
  assert.equal(r.lines[0].locked,50);assert.equal(r.rounds.length,0);
  assert.equal(r.lines[0].weight,100);
});
test('清仓当日仍计贡献，分次卖出归一轮，重新买入单列，按日内录入顺序回放',()=>{
  const entries=[entry('opening',prior,100,10),entry('sell',day,40,12,1),entry('sell',day,60,14,3)];
  const r=analyzePortfolio(book(entries),context);
  assert.equal(r.daily,116);assert.equal(r.lines[0].closed,true);assert.equal(r.topWeight,null);
  assert.equal(r.rounds[0].profit,316);assert.equal(r.rounds[0].count,3);assert.equal(r.rounds[0].fees,4);assert.ok(r.rounds[0].opening);
  const again=analyzePortfolio(book([...entries,entry('buy',day,100,15,2)]),context);
  assert.equal(again.daily,-86);assert.equal(again.rounds.length,1);assert.equal(again.toStop,0);
  assert.equal(again.lines[0].status,'已到止损线');
  const done=book([...entries,entry('buy',day,100,15,2),entry('sell','2026-12-17',100,14,2)]);
  assert.deepEqual(analyzePortfolio(done,context).rounds.map(x=>x.profit),[-104,316]);
});
test('同业合并，按持股市值排序，已越线不抵消其他持仓的到线回撤',()=>{
  const r=analyzePortfolio(book([entry('buy',prior,100,10),entry('buy',prior,200,16,0,b)]),context);
  assert.equal(r.daily,-100);assert.equal(r.value,4100);assert.equal(r.groups.length,1);
  assert.equal(r.groups[0].weight,100);assert.equal(r.lines[0].id,b);
  assert.equal(r.toStop,350);assert.equal(r.lines[1].status,'已到止盈线');
});
test('缺股数、估值、前收或同日补录期初时不填零，不把旧行情算进今天',()=>{
  const current=book([entry('buy',prior,100,10)]);
  const r=analyzePortfolio(current,{...context,previous:new Map(),sectors:new Map()});
  assert.equal(r.daily,null);assert.equal(r.groups[0].name,null);assert.equal(r.lines[0].reason,'缺前收盘价');
  current.rows[0].mark.date=prior;
  const stale=analyzePortfolio(current,context);
  assert.equal(stale.daily,null);assert.equal(stale.toStop,null);assert.equal(stale.groups.length,0);
  assert.equal(analyzePortfolio(book([entry('opening',day,100,10)]),context).daily,null);
  assert.equal(analyzePortfolio({rows:[{id,qty:null}],trades:[]},context).daily,null);
  assert.equal(analyzePortfolio(book([entry('buy',day,100,10,2)]),{...context,previous:new Map()}).daily,298);
});
test('盘中只接受相邻交易日的前收，本地历史缺失仍保留交易复盘',async()=>{
  const data={...book([entry('buy',prior,100,10)]),asOf:day+'T10:15:00'};
  const snap={date:prior,stocks:[{id,close:12}]};
  assert.equal((await portfolioReview(data,snap)).daily,100);
  assert.equal((await portfolioReview(data,{...snap,date:'2026-12-14'})).daily,null);
});
