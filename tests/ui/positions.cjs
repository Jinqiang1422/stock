const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {join}=require('node:path');
(async()=>{
 const {createMonitor}=await import('../../src/monitor.mjs');
 const {analyzePortfolio}=await import('../../src/portfolio.mjs');
 const b=await chromium.launch({channel:'msedge',headless:true});
 try{
  const p=await b.newPage({viewport:{width:1280,height:900}});
  p.setDefaultTimeout(5000);
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  const id='sh600000',stock={id,name:'浦发银行',close:13},day='2026-12-16';
  let saved=null;
  let monitor=await createMonitor({
    storage:{load:async()=>saved,save:async v=>{saved=v}},
    stocks:()=>[stock],marketDate:()=>day,now:()=>day+'T18:00:00',bound:async()=>true
  });
  await p.route('**/api/unlocks',r=>r.fulfill({json:{start:day,end:'2027-01-14',updated:day+'T18:00:00',source:'测试',events:[]}}));
  await p.route('**/api/positions',async route=>{
    const data=await monitor.request(route.request().postDataJSON());
    if(data.rows)data.review=analyzePortfolio(data,{day,previousDate:'2026-12-15',previous:new Map([['600000',12]]),sectorDate:day,sectors:new Map([['600000','银行']])});
    data.checkpoints={day,active:true,live:true,rows:Array.from({length:7},(_,i)=>i===0?
      {state:'done',summary:'持仓核对 1 只',at:'09:30:03',lines:['示例 · 未触及阈值']}:
      {state:i<1?'missed':'pending'})};
    await route.fulfill({json:data});
  });
  const base='http://127.0.0.1:'+(process.env.PORT||5188);
  for(const path of ['/#holdings','/?view=positions','/index.html?view=positions','/index.html?view=positions#holdings']){
    await p.goto('about:blank');
    const response=await p.goto(base+path);
    assert.equal(response.status(),200,path);
    assert.match(response.headers()['content-type'],/^text\/html/);
    await p.locator('#firstPosition').waitFor();
    assert.equal(await p.locator('nav a.active').getAttribute('href'),'#holdings');
  }
  await p.reload();await p.locator('#firstPosition').waitFor();
  assert.ok(await p.locator('#nodeList').isHidden());
  await p.locator('#nodeToggle').click();
  assert.equal(await p.locator('#nodeList article').count(),7);
  assert.equal(await p.locator('#nodeList .next time').innerText(),'09:45');
  await p.locator('#nodeList summary').click();
  assert.match(await p.locator('#nodeList details p').innerText(),/未触及阈值/);
  await p.locator('#nodeToggle').click();assert.ok(await p.locator('#nodeList').isHidden());
  await p.locator('#nodeToggle').click();assert.ok(await p.locator('#nodeList').isVisible());
  await p.locator('nav a[href="#home"]').click();await p.locator('.decision').waitFor();
  await p.locator('nav a[href="#holdings"]').click();await p.locator('#firstPosition').waitFor();
  const click=s=>p.locator(s).first().click();
  async function submit(price,qty,date,fee,success=true){
    await p.fill('#posCost',price);await p.fill('#posQty',qty);await p.fill('#posDate',date);await p.fill('#posFee',fee);
    await click('#posForm .primary');
    if(success)await p.locator('#posForm').waitFor({state:'hidden'});
    else await p.locator('#posError:not(:empty)').waitFor();
  }
  async function totals(expected){
    await p.waitForFunction(values=>JSON.stringify([...document.querySelectorAll('.pnlSummary b')].filter((_,i)=>i!==1).map(n=>n.innerText))===JSON.stringify(values),expected);
  }
  await click('#newPosition');await p.fill('#posSymbol','600000');await click('#posOptions button');
  await submit('10','100','2026-12-14','5');
  await totals(['1,300.00','+295.00','0.00','+295.00']);
  await click('[data-buy]');await submit('12','100','2026-12-15','5');
  await click('[data-sell]');await submit('13','201',day,'3',false);
  assert.match(await p.innerText('#posError'),/可卖/);
  await submit('13','50',day,'3');
  await totals(['1,950.00','+292.50','+94.50','+387.00']);
  assert.equal(await p.locator('.pnlSummary b').nth(1).innerText(),'+197.00');
  await click('[data-pr="day"]');
  assert.match(await p.innerText('#prDetails'),/197[.]00/);
  assert.equal(await p.locator('[data-pr="risk"]').count(),0);
  await click('[data-pr="rounds"]');assert.match(await p.innerText('#prDetails'),/清仓后/);
  await click('[data-pr="day"]');
  assert.ok(await p.locator('#tradeFilter').isHidden());
  await click('#ledgerDetails summary');
  await p.selectOption('#tradeFilter',id);
  await p.locator('.ledger .tradeHint').waitFor();
  for(const width of [1280,1080,960,850,780,390,360]){
    await p.setViewportSize({width,height:830});
    if(process.env.LEDGER_SCREEN_DIR && [1280,390].includes(width)){
      await p.screenshot({path:join(process.env.LEDGER_SCREEN_DIR,'positions-'+width+'.png'),fullPage:true});
    }
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
  }
  await click('[data-correct]');await submit('12','50',day,'3');
  await totals(['1,950.00','+292.50','+44.50','+337.00']);
  await click('[data-sell]');await submit('9','150',day,'5');
  await p.locator('#firstPosition').waitFor();
  await p.reload();await totals(['0.00','0.00','-268.00','-268.00']);
  await click('[data-pr="rounds"]');await click('[data-rounds="0"]');
  assert.match(await p.innerText('#prDetails'),/1 轮 · 0 盈 [/] 1 亏/);
  assert.match(await p.innerText('#prDetails'),/-268.00/);
  assert.equal(await p.locator('[data-void]').count(),4);
  await click('#ledgerDetails summary');
  p.on('dialog',dialog=>dialog.accept());await click('[data-void]');
  await totals(['1,950.00','+292.50','+44.50','+337.00']);
  assert.match(await p.innerText('#prDetails'),/清仓后/);
  monitor=await createMonitor({storage:{load:async()=>[{id,cost:10,name:stock.name,bought:'2026-12-14'}],save:async()=>{}},
      stocks:()=>[stock],marketDate:()=>day,now:()=>day+'T18:00:00',bound:async()=>true});
  await p.reload();await totals(['—','—','0.00','—']);
  await click('[data-opening]');await p.fill('#posQty','100');await click('#posForm .primary');
  await totals(['1,300.00','+300.00','0.00','+300.00']);
  assert.deepEqual(errors,[]);
  console.log('PASS: legacy entry, buy, add, sell, oversell guard, filters, corrections, close, undo, seven widths. All positions in memory.');
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
