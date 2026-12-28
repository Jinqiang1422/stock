const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {resolve}=require('node:path');
const root=resolve(__dirname,'../..');
const screenshots=resolve(root,'data/screenshots');
(async()=>{
 const b=await chromium.launch({channel:'msedge',headless:true});
 try{
  const p=await b.newPage({viewport:{width:1440,height:980}});
  const problems=[];p.on('pageerror',e=>{console.log(e);problems.push(e.toString())});
  await p.goto('http://127.0.0.1:'+(process.env.PORT||5188)+'/');
  await p.screenshot({path:resolve(screenshots,'desktop.png'),fullPage:true});
  p.setDefaultTimeout(3000);
  const policy=require('../../data/market.json').plan?.risk?.policy;
  if(policy){
    await p.locator('.homeMore > summary').click();
    await p.locator('.policy-panel summary').click();
    assert.equal(await p.locator('.policy-panel li a').count(),policy.events.length+policy.pending.length);
    await p.locator('.policy-panel summary').click();
  }
  const count=await p.locator('.card-hit').count();
  assert.ok(count<=3);
  if(count){
  await p.locator('.card-hit').nth(Math.min(1,count-1)).click();
  assert.equal(await p.locator('.pick.selected h2').innerText(),await p.locator('.chartbox h2').innerText());
  await p.locator('[data-action="period"]').last().click();await p.locator('.plot svg').waitFor();
  await p.locator('.expand').click();await p.locator('dialog .plot svg').waitFor();await p.keyboard.press('Escape');
  await p.locator('[data-action="score"]').click();assert.equal(await p.locator('.factor').count(),6);await p.keyboard.press('Escape');
  await p.locator('.recap').click();await p.locator('tbody tr').first().waitFor();
  }else{
    await p.locator('.plan-empty').waitFor();
    await p.locator('.plan-empty a').click();
  }
  await p.locator('h1').filter({hasText:'策略回测'}).waitFor();
  if(require('node:fs').existsSync(resolve(root,'data/backtest.json'))){
    await p.locator('.equity svg').waitFor();
    const backtest=require('../../data/backtest.json');
    if(backtest.comparison){
      const panel=p.locator('#swingCompare');
      assert.match(await panel.innerText(),/完整新版/);
      assert.equal(await panel.locator(':scope > .scroll tbody tr').count(),4);
      await panel.locator('summary').first().click();
      assert.match(await panel.innerText(),/盈利因子/);
      assert.match(await panel.innerText(),/往返扣 0.50/);
      await panel.locator('summary').last().click();
      assert.equal(await panel.locator('details').last().locator('tbody').last().locator('tr').count(),backtest.comparison.originalTrades.length);
      assert.doesNotMatch(await panel.innerText(),/NaN|undefined/);
      assert.equal(await p.locator('.equity polyline').count(),4);
      await p.locator('[data-action="method"]').first().click();
      assert.match(await p.innerText('#sheet'),/弱市强行业试仓/);
      assert.match(await p.innerText('#sheet'),/回撤 4%/);
      await p.keyboard.press('Escape');
    }
    if(backtest.robustness){
      await p.locator('#robustCheck summary').click();
      await p.locator('#robustCheck tbody tr').first().waitFor();
      assert.match(await p.innerText('#robustCheck'),/盈利因子/);
    }
    const study=require('../../data/backtest.json').policyStudy;
    if(study){
      await p.locator('.policy-samples summary').click();
      assert.equal(await p.locator('.policy-samples p').count(),study.actions.outcomes.length);
    }
    const log=p.locator('.trade-log').filter({hasText:'逐日候选与下单记录'});
    await log.locator('summary').click();
    await log.locator('tbody tr').first().waitFor();
    for(const width of [1280,780,390,360]){
      await p.setViewportSize({width,height:830});
      assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
    }
    await p.setViewportSize({width:1440,height:980});
    await p.screenshot({path:resolve(screenshots,'portfolio.png')});
  }
  assert.equal(await p.locator('nav > a').count(),3);
  await p.locator('#mainNav [data-group="market"] summary').click();
  await p.locator('nav a[href="#national"]').click();
  await p.locator('#ntBody').waitFor();
  if(await p.locator('#ntFund').count()){
    await p.locator('[data-nt="funds"]').click();
    assert.equal(await p.locator('#ntDetails tbody tr').count(),await p.locator('#ntFund option').count());
    await p.locator('[data-nt-day]').last().click();
    assert.equal(await p.locator('#ntDetails tbody tr').count(),20);
    await p.setViewportSize({width:360,height:830});
    for(const tab of ['daily','funds','buys','stocks']){
      await p.locator('[data-nt="'+tab+'"]').click();
      assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),360);
    }
    if(await p.locator('#ntSearch').count()){
      await p.fill('#ntSearch','未知股票代码');
      assert.equal(await p.locator('#ntRows tbody tr').count(),0);
      await p.fill('#ntSearch','');
    }
    await p.setViewportSize({width:1440,height:980});
  }
  await p.locator('#mainNav a[href="#watch"]').click();await p.locator('.primary').click();await p.fill('#query','600519');await p.locator('.result .star').click();await p.locator('.stocklink').waitFor();
  await p.locator('#mainNav a[href="#home"]').click();await p.locator(count?'.pick.selected':'.plan-empty').waitFor();
  await p.reload(); await p.locator(count?'.pick.selected':'.plan-empty').waitFor();
  for(let w of [1280,1080,960,780,600,390,360]){
   await p.setViewportSize({width:w,height:830});
   if(w===390||w===1080)await p.screenshot({path:resolve(screenshots,`screen${w}.png`),fullPage:true});
   assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),w);
  }
  await p.goto(require('node:url').pathToFileURL(resolve(root,'index.html')).href);
  assert.equal(await p.locator('.card-hit').count(),count);
  const day=require('../../data/market.json').date;
  await p.clock.install({time:new Date(day+'T22:00:00+08:00')});
  await p.reload();
  assert.equal(await p.locator('.warning').count(),0);
  await p.clock.fastForward(8*86400000);
  await p.locator('.warning').waitFor();
  assert.equal(await p.locator('h1').innerText(),'历史精选');
  assert.equal(problems.length,0);
  console.log('PASS: charts, detail, simulation, watchlist, search, seven layout widths, offline snapshot and expiry.');
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});



