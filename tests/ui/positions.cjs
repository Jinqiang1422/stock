const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {join}=require('node:path');
(async()=>{
 const {createMonitor}=await import('../../src/monitor.mjs');
 const {analyzePortfolio}=await import('../../src/portfolio.mjs');
 const b=await chromium.launch({channel:'msedge',headless:true});
 try{
  await holdingFocus(b);
  const p=await b.newPage({viewport:{width:1280,height:900}});
  p.setDefaultTimeout(5000);
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  const id='sh600000',stock={id,name:'浦发银行',close:13},day='2026-12-16';
  if(process.argv.includes('--synthetic')){
    const {pageFor}=await import('../../src/dashboard.mjs');
    const {schedule}=await import('../../src/checkpoints.mjs');
    const data={date:day,targetDate:'2026-12-17',stocks:[[id,stock.name,13]],indices:[],schedule,picks:[],strategy:{cap:0}};
    const {html}=await pageFor({payload:{DATA:JSON.stringify(data),TEST:'null'}});
    await p.route('**/*',route=>{
      const path=new URL(route.request().url()).pathname;
      if(path==='/'||path==='/index.html')return route.fulfill({body:html,contentType:'text/html'});
      if(path==='/api/evidence')return route.fulfill({json:{rows:{[id]:{patterns:[]}}}});
      return route.fulfill({json:{phase:'closed',now:day+'T18:00:00'}});
    });
  }
  let saved=null;
  let monitor=await createMonitor({
    storage:{load:async()=>saved,save:async v=>{saved=v}},
    stocks:()=>[stock],marketDate:()=>day,now:()=>day+'T18:00:00',bound:async()=>true
  });
  await p.route('**/api/unlocks',r=>r.fulfill({json:{start:day,end:'2027-01-14',updated:day+'T18:00:00',source:'测试',events:[]}}));
  await p.route('**/api/positions',async route=>{
    const data=await monitor.request(route.request().postDataJSON());
    if(data.rows)data.review=analyzePortfolio(data,{day,previousDate:'2026-12-15',previous:new Map([['600000',12]]),sectorDate:day,sectors:new Map([['600000','银行']])});
    data.checkpoints={day,active:true,live:true,rows:Array.from({length:10},(_,i)=>i===1?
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
  assert.equal(await p.locator('#nodeList article').count(),10);
  assert.deepEqual(await p.locator('#nodeList article time').allTextContents(),
    ['09:25','09:30','09:45','10:00','11:25','13:10','14:30','14:50','14:55','15:10']);
  assert.equal(await p.locator('#nodeList .next time').innerText(),'09:45');
  await p.locator('#nodeList summary').click();
  assert.match(await p.locator('#nodeList details p').innerText(),/未触及阈值/);
  await p.locator('#nodeToggle').click();assert.ok(await p.locator('#nodeList').isHidden());
  await p.locator('#nodeToggle').click();assert.ok(await p.locator('#nodeList').isVisible());
  await p.locator('nav a[href="#home"]').click();await p.locator('#decisionBoard').waitFor();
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
  await click('.holdingFocus summary');await click('.holdingFocus [data-correct]');
  assert.equal(await p.inputValue('#posReason'),'');await p.keyboard.press('Escape');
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

async function holdingFocus(browser){
 const {pageFor}=await import('../../src/dashboard.mjs');
 const day='2026-12-16',id='sh600000',other='sz000001',at=day+'T10:15:00';
 const data={date:day,targetDate:'2026-12-17',stocks:[],indices:[],schedule:[],picks:[]};
 const {html}=await pageFor({payload:{DATA:JSON.stringify(data),TEST:'null'}});
 const rows=[id,other].map((id,i)=>({id,name:i?'测试乙':'测试甲',bought:day,cost:10,qty:100,available:0,upper:11,lower:9.5,
   observation:{key:id,held:2,plan:{days:4,reason:'计划依据',invalid:'条件失效'},today:i?null:{decision:'hold',reason:'今日依据'}}}));
 const trade={id,name:'测试甲',roundKey:id,side:'buy',date:day,qty:100,price:10,fee:1,balance:100};
 const trades=[{...trade,side:'sell',reason:'减仓 <风险> & 观察',pnl:3},{...trade,id:other,roundKey:other,name:'测试乙'},
   {...trade,balance:200,reason:'分批追加'},{...trade,date:'2026-12-15',reason:'最初依据'},{...trade,roundKey:'past',reason:'上轮依据'},{...trade,roundKey:null,reason:'未知轮次'}];
 const event={kind:'利好',verified:true,title:'签订合同',scope:'公司直接影响',url:'https://example.org/notice',publishedAt:day+'T09:00:00',support:'合同原文'};
 const report={day,cutoff:day+'T09:20:00',summary:[],missing:['部分资料缺失'],rows:[
   {id,roundKey:id,conclusion:'利好、待核实',events:[event,{...event,verified:false,url:null,kind:'待核实',title:'未经核实'}]},
   {id:other,pending:'持仓或计划已变动',events:[event]}]};
 const portfolio={rows,trades,asOf:at,summary:{},bound:true,morning:{state:'changed',report}};
 const page=await browser.newPage();page.setDefaultTimeout(4000);
 try{
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.clock.install();
  await page.route('**/*',route=>{
   const path=new URL(route.request().url()).pathname;
   if(path==='/')return route.fulfill({body:html,contentType:'text/html'});
   if(path==='/api/positions'){
    assert.equal(route.request().postDataJSON().op,'status');
    return route.fulfill({json:portfolio});
   }
   return route.fulfill({json:{phase:'closed',now:at}});
  });
  await page.goto('http://localhost/#holdings');
  const a=page.locator(`.holdingFocus[data-stock="${id}"]`),b=page.locator(`.holdingFocus[data-stock="${other}"]`);
  assert.match(await a.locator('.holdingLast').innerText(),/卖出 100 股.*10 元.*当时理由.*减仓 <风险> & 观察/);
  assert.match(await b.locator('.holdingLast').innerText(),/未记录/);
  assert.doesNotMatch(await b.locator('.holdingLast').innerText(),/计划依据/);
  for(const group of [a,b])await group.locator('details > summary').first().click();
  assert.deepEqual(await a.locator('.holdingTrades article b').allTextContents(),['卖出 100 股','加仓 100 股','建仓 100 股']);
  assert.doesNotMatch(await a.innerText(),/上轮依据|未知轮次/);
  assert.match(await b.innerText(),/持仓或计划已变动/);
  assert.doesNotMatch(await b.innerText(),/签订合同/);
  assert.match(await a.innerText(),/数据未取得/);
  assert.equal(await page.locator('.morningEvent').count(),2);
  await a.getByText(/正文已核验.*利好/).click();
  assert.match(await a.innerText(),/线索待核实.*未经核实/);
  const item={title:'风险提示 <img src=x>',kind:'利空线索',date:day+' 10:10',url:'https://example.org/clue'};
  portfolio.bulletins={state:'partial',at,rows:[{id:other,error:'获取异常',items:[]},{id,at,items:[item,
    {...item,title:'中标',kind:'利好线索',url:'javascript:alert(1)'},{...item,kind:'待核实',title:'a'.repeat(200),url:'https://test:pwd@example.org'}]}]};
  await page.clock.fastForward(16000);
  await a.locator('.holdingHeadline').first().waitFor();
  assert.match(await a.innerText(),/合同原文/);
  assert.match(await a.innerText(),/10:15:00[\s\S]*利空线索.*风险提示.*10:10/);
  assert.match(await b.innerText(),/获取异常/);
  assert.equal(await a.locator('img').count(),0);
  assert.deepEqual(await a.locator('a').evaluateAll(links=>links.map(a=>a.href)),[event.url,item.url]);
  for(const width of [1280,1080,960,901,850,390,360]){
   await page.setViewportSize({width,height:850});
   assert.ok(await page.locator('.holdingsTable .scroll,.holdingFocus,.holdingGrid,.holdingNews,.holdingHeadline').evaluateAll(items=>items.every(n=>n.scrollWidth<=n.clientWidth+1)),'持仓展开溢出 '+width);
  }
  portfolio.bulletins={state:'error',at,rows:[{id,at,items:[],archive:[item],error:'已过期'}]};
  await page.clock.fastForward(16000);
  await a.getByText(/非实时核验结果/).waitFor();
  assert.match(await a.locator('summary').first().innerText(),/当日历史线索/);
  for(const [state,text] of [['loading','正在更新'],['error','获取失败'],['idle','等待获取'],['ok','本次已查来源未匹配标题']]){
   portfolio.bulletins={state,at,rows:[{id,at,items:[]}]};
   await page.clock.fastForward(16000);
   await a.locator('.holdingBulletins').getByText(text,{exact:false}).waitFor();
  }
  assert.deepEqual(errors,[]);
  console.log('持仓分股、本轮与同日顺序、理由隔离、盘前证据、标题状态、安全链接、刷新和七档宽度通过');
 }finally{await page.close()}
}
