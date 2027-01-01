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
  const entry='突破前高\n小仓试买 <观察> & 跟踪',add='加'.repeat(200);
  assert.equal(await p.getAttribute('#posReason','maxlength'),'200');
  assert.ok(await p.locator('#posReason').evaluate(el=>el.required));
  await p.fill('#planDays','3');
  await p.fill('#planInvalid','收盘跌破前低');
  await p.fill('#posReason',entry);
  await submit('10','100','2026-12-14','5');
  await totals(['1,300.00','0.00','+295.00','0.00','+295.00']);
  assert.match(await p.innerText('.holdingsTable h2'),/1 只待记录/);
  assert.match(await p.innerText('.holdingsTable .observeSummary'),/认错条件 收盘跌破前低/);
  await p.locator('.observeSummary a[href="#technical-sh600000"]').filter({hasText:/收盘 · 启动 .*阶段 .*形态/}).waitFor();
  await click('[data-observe]');
  assert.equal(await p.inputValue('#planReason'),entry);
  assert.equal(await p.inputValue('#planInvalid'),'收盘跌破前低');
  assert.equal(await p.locator('.observeChoice :checked').count(),0);
  await click('#observationForm .primary');
  assert.ok(await p.locator('#observationForm').isVisible());
  await click('[value="hold"]');
  await p.fill('#dailyReason','回踩有支撑 <观察> & 跟踪');
  await click('#observationForm .primary');
  await p.getByText('修改今日观察').waitFor();
  assert.match(await p.innerText('.holdingsTable h2'),/已全部记录/);
  assert.match(await p.innerText('.holdingJournal'),/回踩有支撑 <观察> & 跟踪/);
  assert.match(await p.innerText('.holdingJournal'),/到期复核/);
  await click('[data-observe]');
  assert.ok(await p.locator('[value="hold"]').isChecked());
  await click('[value="exit"]');
  await p.fill('#dailyReason','失去支撑，计划退出');
  await p.fill('#planDays','4');
  await click('#observationForm .primary');
  await p.locator('.observeSummary').filter({hasText:'计划退出'}).waitFor();
  await totals(['1,300.00','0.00','+295.00','0.00','+295.00']);
  await click('[data-buy]');assert.equal(await p.inputValue('#posReason'),'');
  assert.ok(await p.locator('#entryPlan').isHidden());
  await p.fill('#posReason',add);await submit('12','100','2026-12-15','5');
  await click('[data-sell]');await p.fill('#posReason','分批退出');await submit('13','201',day,'3',false);
  assert.match(await p.innerText('#posError'),/可卖/);
  assert.equal(await p.inputValue('#posReason'),'分批退出');
  await submit('13','50',day,'3');
  await totals(['1,950.00','+94.50','+292.50','+94.50','+387.00']);
  assert.deepEqual((await p.locator('.holdingsTable th').allTextContents()).slice(4,7),['浮动盈亏','当日实现盈亏','累计已实现盈亏']);
  assert.equal(await p.innerText('td[data-label="浮动盈亏"] b'),'+292.50');
  assert.equal(await p.innerText('td[data-label="当日实现盈亏"]'),'+94.50');
  assert.equal(await p.innerText('td[data-label="累计已实现盈亏"]'),'+94.50');
  assert.equal(await p.locator('.pnlSummary b').nth(1).innerText(),'+197.00');
  await click('[data-pr="day"]');
  assert.match(await p.innerText('#prDetails'),/197[.]00/);
  assert.match(await p.innerText('#prDetails'),/当日实现 [＋+]94[.]50/);
  assert.equal(await p.locator('[data-pr="risk"]').count(),0);
  await click('[data-pr="rounds"]');assert.match(await p.innerText('#prDetails'),/清仓后/);
  await click('[data-pr="day"]');
  assert.ok(await p.locator('#tradeFilter').isHidden());
  await click('#ledgerDetails summary');
  await p.selectOption('#tradeFilter',id);
  await p.locator('.ledger .tradeHint').waitFor();
  const reasons=p.locator('.tradeReason td span:last-child');
  assert.deepEqual(await p.locator('.ledger td[data-label="方向"]').allTextContents(),['卖出','买入','建仓']);
  assert.deepEqual(await reasons.allTextContents(),['分批退出',add,entry]);
  for(const width of [1280,1080,960,850,780,390,360]){
    await p.setViewportSize({width,height:830});
    if(process.env.LEDGER_SCREEN_DIR && [1280,390].includes(width)){
      await p.screenshot({path:join(process.env.LEDGER_SCREEN_DIR,'positions-'+width+'.png'),fullPage:true});
    }
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
    assert.ok(await p.locator('.holdingsTable .scroll').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'持仓表横向溢出 '+width);
    assert.ok(await reasons.evaluateAll(items=>items.every(el=>el.parentElement.scrollWidth<=el.parentElement.clientWidth+1)));
  }
  await click('[data-correct]');assert.equal(await p.inputValue('#posReason'),'分批退出');
  await p.fill('#posReason','减仓控制风险');await submit('12','50',day,'3');
  await totals(['1,950.00','+44.50','+292.50','+44.50','+337.00']);
  await click('[data-sell]');await submit('9','150',day,'5');
  await p.locator('#firstPosition').waitFor();
  await p.reload();await totals(['0.00','-268.00','0.00','-268.00','-268.00']);
  await click('[data-pr="day"]');
  assert.match(await p.innerText('#prDetails'),/当日实现 -268[.]00/);
  await click('.journalHistoryLink');
  await p.locator('#journalHistory article').waitFor();
  assert.match(await p.innerText('#journalHistory'),/已归档/);
  assert.match(await p.innerText('#journalHistory'),/不再持有/);
  assert.equal(await p.locator('#journalHistory article').count(),1);
  await p.getByText('查看最初计划').click();
  assert.match(await p.innerText('#journalHistory'),/预期持有 · 3 个交易日/);
  await p.keyboard.press('Escape');
  await click('[data-pr="rounds"]');await click('[data-rounds="0"]');
  assert.match(await p.innerText('#prDetails'),/1 轮 · 0 盈 [/] 1 亏/);
  assert.match(await p.innerText('#prDetails'),/-268.00/);
  assert.equal(await p.locator('[data-void]').count(),4);
  await click('#ledgerDetails summary');
  assert.deepEqual(await reasons.allTextContents(),['减仓控制风险',add,entry]);
  p.on('dialog',dialog=>dialog.accept());await click('[data-void]');
  await totals(['1,950.00','+44.50','+292.50','+44.50','+337.00']);
  assert.match(await p.innerText('#prDetails'),/清仓后/);
  monitor=await createMonitor({storage:{load:async()=>[{id,cost:10,name:stock.name,bought:'2026-12-14'}],save:async()=>{}},
      stocks:()=>[stock],marketDate:()=>day,now:()=>day+'T18:00:00',bound:async()=>true});
  await p.reload();await totals(['—','0.00','—','0.00','—']);
  assert.equal(await p.textContent('td[data-label="当日实现盈亏"]'),'—');
  await click('[data-observe]');
  assert.equal(await p.inputValue('#planReason'),'');
  await p.fill('#planReason','补录逻辑');
  await p.fill('#planDays','10');
  await p.fill('#planInvalid','订单被取消');
  await click('[value="hold"]');
  await p.fill('#dailyReason','履约正常');
  await click('#observationForm .primary');
  await p.getByText('修改今日观察').waitFor();
  await click('[data-opening]');await p.fill('#posQty','100');await p.fill('#posReason','补录建仓');await click('#posForm .primary');
  await totals(['1,300.00','0.00','+300.00','0.00','+300.00']);
  assert.match(await p.innerText('.holdingJournal'),/履约正常/);
  await click('#ledgerDetails summary');assert.deepEqual(await reasons.allTextContents(),['补录建仓']);
  await click('[data-correct]');await p.fill('#posReason','');await click('#posForm .primary');
  await reasons.waitFor({state:'detached'});
  monitor=await createMonitor({storage:{load:async()=>[{id,cost:13,name:stock.name,bought:day}],save:async()=>{}},
    stocks:()=>[stock],marketDate:()=>day,now:()=>day+'T10:00:04',bound:async()=>false,
    getQuotes:async()=>new Map([[id,{time:day+'T10:00:02',price:13,source:'新浪'}]])});
  await monitor.tick();await p.reload();
  await p.locator('.monitorLine').filter({hasText:'有效报价 1 / 1'}).waitFor();
  const priceCell=p.locator('td[data-label="现价 / 市值"]');
  assert.match(await priceCell.innerText(),/新浪/);
  assert.match(await priceCell.innerText(),/10:00:02/);
  await click('[data-observe]');assert.match(await p.innerText('.observeFacts'),/新浪/);
  await p.keyboard.press('Escape');
  const other={id:'sz000001',name:'平安银行',close:11};
  monitor=await createMonitor({storage:{load:async()=>null,save:async()=>{}},stocks:()=>[stock,other],
    marketDate:()=>day,now:()=>day+'T18:00:00',bound:async()=>true});
  for(const [revision,item] of [stock,other].entries()){
    const plan={reason:item.name+'买入依据',days:2,invalid:'收盘跌破前低'};
    const result=await monitor.request({op:'trade',revision,id:item.id,side:'buy',date:'2026-12-14',price:10,qty:100,reason:plan.reason,plan});
    assert.equal(result.problem,undefined);
  }
  await p.reload();await p.locator('.holdingsTable h2').filter({hasText:'2 只待记录'}).waitFor();
  assert.equal(await p.locator('[data-observe]').count(),2);
  for(const item of [stock,other]){
    const group=p.locator('.holdingsTable tbody').filter({has:p.locator('[data-buy="'+item.id+'"]')});
    assert.equal(await group.locator('tr + .holdingJournal [data-observe]').getAttribute('data-observe'),item.id);
    assert.ok((await group.innerText()).includes(item.name+'买入依据'));
  }
  await click('[data-observe="sz000001"]');
  assert.equal(await p.inputValue('#planReason'),'平安银行买入依据');
  await click('[value="hold"]');await p.fill('#dailyReason','量价稳定');await click('#observationForm .primary');
  await p.locator('.holdingsTable h2').filter({hasText:'1 只待记录'}).waitFor();
  assert.match(await p.innerText('.holdingJournal:has([data-observe="sh600000"])'),/浦发银行买入依据/);
  assert.match(await p.innerText('.holdingJournal:has([data-observe="sz000001"])'),/量价稳定/);
  await click('[data-history="sz000001"]');await p.locator('#journalHistory article').waitFor();
  assert.doesNotMatch(await p.innerText('#journalHistory'),/浦发银行/);
  await p.keyboard.press('Escape');
  for(const width of [1280,390,360]){
    await p.setViewportSize({width,height:830});
    const boxes=await p.locator('.holdingsTable tbody:first-of-type tr').evaluateAll(rows=>rows.map(r=>r.getBoundingClientRect().width));
    assert.ok(await p.locator('.observeLine').evaluateAll((items,w)=>items.every(el=>el.clientWidth>=w-52),boxes[0]),'观察区未铺满持仓行 '+width);
    if(process.env.LEDGER_SCREEN_DIR)await p.locator('.holdingsTable').screenshot({path:join(process.env.LEDGER_SCREEN_DIR,'merged-'+width+'.png')});
  }
  await click('[data-observe="sh600000"]');await click('[value="exit"]');
  await p.fill('#dailyReason','x'.repeat(200));await click('#observationForm .primary');
  await p.locator('.holdingsTable h2').filter({hasText:'已全部记录'}).waitFor();
  for(const width of [1280,1080,960,850,780,390,360]){
    await p.setViewportSize({width,height:830});
    assert.ok(await p.locator('.holdingsTable .scroll, .observeLine, .observeSummary').evaluateAll(items=>items.every(el=>el.scrollWidth<=el.clientWidth+1)),'观察内容溢出 '+width);
  }
  assert.deepEqual(errors,[]);
  console.log('PASS: legacy entry, buy, add, sell, oversell guard, filters, corrections, close, undo, seven widths. All positions in memory.');
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
