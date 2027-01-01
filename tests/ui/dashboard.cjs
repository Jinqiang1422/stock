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
  const closeDay=require('../../data/market.json').date;
  await p.clock.install({time:new Date(closeDay+'T22:00:00+08:00')});
  await p.goto('http://127.0.0.1:'+(process.env.PORT||5188)+'/');
  await p.screenshot({path:resolve(screenshots,'desktop.png'),fullPage:true});
  p.setDefaultTimeout(3000);
  const policy=require('../../data/market.json').plan?.risk?.policy;
  if(policy){
    await p.locator('#marketDetails > summary').click();
    await p.locator('.policy-panel summary').click();
    assert.equal(await p.locator('.policy-panel li a').count(),policy.events.length+policy.pending.length);
    await p.locator('.policy-panel summary').click();
  }
  const openPlan=async()=>{
    await p.click('#mainNav a[href="#home"]');
    await p.click('#researchMenu');
    await p.click('.desk-directory a[href="#picks"]');
  };
  await openPlan();await p.locator('.pick-summary .decision').waitFor();
  const count=await p.locator('.card-hit:visible').count();
  assert.ok(count<=3);
  if(count){
  await p.locator('.card-hit').nth(Math.min(1,count-1)).click();
  assert.equal(await p.locator('.pick.selected h2').innerText(),await p.locator('.chartbox h2').innerText());
  await p.locator('[data-action="period"]').last().click();await p.locator('.plot svg').waitFor();
  await p.locator('.expand').click();await p.locator('dialog .plot svg').waitFor();await p.keyboard.press('Escape');
  await p.locator('[data-action="score"]').click();assert.equal(await p.locator('.factor').count(),6);await p.keyboard.press('Escape');
  await p.locator('.recap').click();await p.waitForURL('**/#test');
  }else{
    await p.locator('.plan-empty').waitFor();
    await p.locator('.plan-empty a').click();
  }
  await p.locator('h1').filter({hasText:'策略回测'}).waitFor();
  if(require('node:fs').existsSync(resolve(root,'data/backtest.json'))){
    await p.locator('.equity svg').waitFor();
    const backtest=require('../../data/backtest.json');
    if(backtest.comparison){
      const capital=p.locator('#capitalReview');
      assert.equal(await capital.count(),1);
      assert.match(await capital.innerText(),/金额盈利因子/);
      await capital.locator('summary').first().click();
      assert.match(await capital.innerText(),/贡献（百分点）/);
      const executed=backtest.decisions.reduce((sum,d)=>sum+d.orders.length,0)-backtest.pending;
      assert.ok((await capital.innerText()).includes('进入执行日 '+executed+' 笔'));
      assert.equal(await capital.locator('tbody tr').count(),backtest.comparison.environments.length);
      const amounts=p.locator('.trade-log').filter({hasText:'已平仓明细'}).locator('tbody tr td:last-child');
      assert.equal(await amounts.count(),backtest.trades.length);
      for(const [i,t] of backtest.trades.slice().reverse().entries()){
        const actual=Number((await amounts.nth(i).innerText()).replaceAll(',',''));
        assert.ok(Math.abs(actual-t.fill*t.quantity*t.net/100)<0.005001);
      }
      assert.doesNotMatch(await capital.innerText(),/NaN|undefined/);
      const panel=p.locator('#swingCompare');
      assert.match(await panel.innerText(),/完整新版/);
      assert.equal(await panel.locator(':scope > .scroll tbody tr').count(),4);
      await panel.locator('summary').first().click();
      assert.match(await panel.innerText(),/盈利因子/);
      assert.match(await panel.innerText(),/往返扣 0.50/);
      if(await p.evaluate(()=>Boolean(db.backtest.comparison.research))){
        const research=panel.locator('#researchCompare');
        await research.locator('summary').click();
        assert.match(await research.innerText(),/研究方案未启用/);
        assert.equal(await research.locator('tbody tr').count(),3);
        assert.match(await research.innerText(),/仅改综合分排序/);
        assert.match(await research.innerText(),/仅降低仓位上限至 15%/);
      }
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
  assert.equal(await p.locator('#mainNav > a').count(),3);
  await p.locator('#mainNav a[href="#watch"]').click();await p.locator('.primary').click();await p.fill('#query','600519');await p.locator('.result .star').click();await p.locator('.stocklink').waitFor();
  await openPlan();await p.locator(count?'.pick.selected':'.plan-empty').waitFor();
  await p.reload(); await p.locator(count?'.pick.selected':'.plan-empty').waitFor();
  for(let w of [1280,1080,960,780,600,390,360]){
   await p.setViewportSize({width:w,height:830});
   if(w===390||w===1080)await p.screenshot({path:resolve(screenshots,`screen${w}.png`),fullPage:true});
   assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),w);
  }
  await p.goto(require('node:url').pathToFileURL(resolve(root,'index.html')).href+'#picks');
  assert.equal(await p.locator('.card-hit:visible').count(),count);
  await p.reload();
  assert.equal(await p.locator('.warning').count(),0);
  await p.clock.fastForward(8*86400000);
  await p.locator('.warning').waitFor();
  assert.equal(await p.locator('h1').innerText(),'历史精选');
  // Exercise a valid signal even when the local strategy is currently in cash.
  await p.route('**/api/evidence',route=>{
    const {ids,revision,decisionId}=route.request().postDataJSON();
    assert.ok(revision&&decisionId);
    return route.fulfill({json:{revision,decisionId,rows:Object.fromEntries(ids.map(id=>[id,{stage:null,patterns:[],funds:null}]))}});
  });
  await p.route('**/api/research',r=>r.fulfill({status:503,json:{problem:'测试隔离'}}));
  await p.clock.setFixedTime(new Date(closeDay+'T22:00:00+08:00'));
  const fixture='http://127.0.0.1:'+(process.env.PORT||5188)+'/';
  await p.route(fixture,async route=>{
    const response=await route.fetch();
    const html=await response.text();
    const tag='<script type="application/json" id="snapshot">';
    const start=html.indexOf(tag)+tag.length,end=html.indexOf('</script>',start);
    const db=JSON.parse(html.slice(start,end));
    db.incomplete=false;
    Object.assign(db.strategy,{cap:15,problem:null,originalPicks:[],reasons:[]});
    const id=db.stocks[0][0];
    db.picks=[id];
    db.history[id]=Array.from({length:60},()=>[db.date,10,10.1,10.2,9.8,1000]);
    db.analysis[id]={buy:10,lower:9.5,upper:11,weight:5,atr:0.15,atrPct:1.5,sector:'测试行业',strength:2,pe:10,growth:10,trades:[],hits:0,stops:0,score:70,gain:2,net:0,period:db.date,disclosed:db.date,factors:[40,50,60,70,80,90]};
    await route.fulfill({response,body:html.slice(0,start)+JSON.stringify(db)+html.slice(end)});
  });
  await p.goto(fixture);
  await openPlan();
  await p.locator('.card-hit').click();
  await p.locator('.plot svg').waitFor();
  await p.locator('#studyEvidence a[href="#flow"]').waitFor();
  assert.equal(await p.locator('#studyEvidence a').count(),5);
  assert.equal(await p.locator('#dailyCompare').count(),1);
  await p.click('[data-action="score"]');
  assert.equal(await p.locator('.factor').count(),6);
  await p.keyboard.press('Escape');
  await p.click('.studyPick');
  await p.waitForSelector('#studyResult');
  await p.evaluate(()=>{db.incomplete=true});
  await openPlan();
  await p.getByText('数据待核验',{exact:true}).waitFor();
  assert.equal(await p.locator('.card-hit,.studyPick').count(),0);
  assert.equal(problems.length,0);
  console.log('PASS: charts, detail, simulation, watchlist, search, seven layout widths, offline snapshot and expiry.');
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});



