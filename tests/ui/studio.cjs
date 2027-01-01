const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const base='http://127.0.0.1:'+process.env.PORT+'/';
(async()=>{
  assert.ok(process.env.PORT&&process.env.PORT!=='5188','请使用隔离预览服务');
  const browser=await chromium.launch({channel:'msedge',headless:true});
  const page=await browser.newPage({viewport:{width:375,height:810}}),errors=[];
  page.setDefaultTimeout(7500);
  page.on('pageerror',e=>errors.push(e.stack));
  try{
    await page.clock.install();
    await page.goto(base+'#desk-review');
    const call=(part,input)=>page.evaluate(async([part,input])=>{
      const r=await fetch('/api/'+part,{method:'POST',headers:{'Content-Type':'application/json','X-Local':'1'},body:JSON.stringify({date:db.date,decisionId:db.decisionId,revision:db.revision,...input})});
      return r.json();
    },[part,input]);
    const config=await call('studio',{op:'config'});
    assert.equal(config.preview,true);
    const stock=await page.evaluate(()=>db.stocks.find(s=>s.id===db.picks[0])||db.stocks[0]);
    const {lenses}=await import('../../src/lens.mjs');
    const calls=[];let available=false,configId='fixture',risk,archive;
    await page.route('**/api/studio',async route=>{
      const input=route.request().postDataJSON();let result;
      if(input.op==='config')result={model:available,vision:available,modelName:'test-model',configId,preview:true};
      if(input.op==='reviewModel'){
        assert.equal(input.configId,configId);calls.push(input);result={answer:'模拟回复 '+calls.length};
      }
      if(input.op==='report')result={...lenses([]),stock,events:[],selected:false};
      if(input.op==='news')result={items:[],at:input.date+'T15:00:00'};
      if(input.op==='risk')result=risk;
      if(input.op==='history'&&archive)result={archive,rows:[],board:[]};
      if(input.op==='world')result={quotes:[],etf:[],macro:[]};
      if(input.op==='growth')result={period:'2026-09-30',previousPeriod:'2026-06-30',covered:1,total:1,missing:0,matches:[{...stock,marketCap:55,pe:20,operatingGrowth:30,previousGrowth:10,growthAcceleration:20}]};
      if(!result)return route.continue();
      const {date,revision,decisionId}=input;await route.fulfill({json:{date,revision,decisionId,...result}});
    });
    const body=page.locator('#deskBody');
    async function go(key,text){
      await page.evaluate(key=>{location.hash='desk-'+key},key);
      await body.getByText(text,{exact:false}).first().waitFor();
      const width=await page.evaluate(()=>document.documentElement.scrollWidth);
      assert.ok(width<=376,`${key} mobile width ${width}`);
    }
    await go('review','为什么是它');
    const menu=page.getByRole('button',{name:'工具箱',exact:true});
    await menu.focus();await page.keyboard.press('Enter');
    const directory=page.getByRole('dialog',{name:'工具箱'});
    await directory.getByRole('heading',{name:'工具箱'}).waitFor();
    assert.equal(await directory.locator('a[aria-current]').innerText(),'入选复盘');
    const tools=await directory.locator('a[href^="#desk-"]').evaluateAll(links=>links.map(a=>a.hash.split('-')[1]));
    assert.deepEqual(tools.sort(),'news world brief review report growth history alerts risk channels decisions feeds health rotation screen'.split(' ').sort());
    await page.keyboard.press('Escape');
    await directory.waitFor({state:'hidden'});
    assert.ok(await menu.evaluate(el=>el===document.activeElement));
    const other=await page.evaluate(id=>db.stocks.find(s=>s.id!==id).id,stock.id);
    await go('news-'+other,'政策与公开信息');
    for(const width of [320,360,375,390,768,1024,1440]){
      await page.setViewportSize({width,height:810});
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
      assert.ok(await body.getByLabel('研究股票').isVisible());
    }
    await page.setViewportSize({width:375,height:810});
    await menu.click();
    assert.ok((await directory.locator('.desk-directory p').innerText()).includes(other.slice(2)));
    await directory.getByRole('link',{name:'决策报告'}).click();
    await page.waitForURL('**/#desk-report-'+other);
    await body.getByText('策略对照',{exact:false}).first().waitFor();
    assert.equal(await body.getByLabel('研究股票').inputValue(),other.slice(2));
    assert.equal(await page.locator('#viewNav [aria-current]').innerText(),'决策报告');
    assert.equal(await page.locator('a[href^="#desk-chips"]').count(),0);
    await page.goBack();await body.getByText('政策与公开信息',{exact:false}).waitFor();
    await page.goForward();await body.getByText('策略对照',{exact:false}).first().waitFor();
    await page.locator('#sectionNav').getByRole('link',{name:'盯盘预警'}).click();
    await page.locator('#viewNav').getByRole('link',{name:'智能预警'}).click();
    assert.equal(await body.getByLabel('股票代码').inputValue(),other.slice(2));
    await go('report-'+stock.id,'策略对照');
    assert.equal(await body.locator('.d-grid').last().locator('article').count(),20);
    await go('growth','只初筛候选');await body.locator('[data-gr]').click();
    await page.click('#growthExample');assert.match(await page.locator('#growthReview output').textContent(),/5\.00 倍/);
    await page.keyboard.press('Escape');
    await go('history','逐笔观察');
    archive={state:'failed',failedAt:'2026-12-31T15:10:00'};
    await body.locator('#dWindow').selectOption('60');
    await body.getByText(/归档失败，将自动重试/).waitFor();
    assert.doesNotMatch(await body.innerText(),/逐笔观察/);
    archive={state:'ok',last:'2026-12-31',samples:0,count:0};
    await body.locator('#dWindow').selectOption('20');
    await body.getByText(/最近归档 2026-12-31 · 0 条/).waitFor();
    assert.match(await body.innerText(),/逐笔观察/);
    await page.goto(base+'#desk-heat-'+stock.id);
    await page.waitForURL('**/#pulse');
    await page.locator('#psFocus').waitFor();
    assert.equal(await page.locator('a[href^="#desk-heat"],#deskBody').count(),0);
    await go('news','没有近期记录');await go('world','ETF 轮动观察');
    await go('risk','组合最大回撤');assert.match(await body.textContent(),/暂无持仓/);
    risk={asOf:'2026-12-15',summary:{value:2000},items:[{id:stock.id,date:'2026-12-15',value:2000,qty:100,price:20,lower:null}],pairs:[]};
    await go('risk-'+stock.id,'风险线待核验');
    assert.equal(await body.getByText('到风险线的额外损失').locator('..').locator('b').innerText(),'—');
    assert.doesNotMatch(await body.innerText(),/undefined|NaN/);
    await go('brief','保存时间');assert.equal(await body.locator('input[name=time]').count(),6);
    await go('alerts','启用规则');await body.getByLabel('阈值').fill('10');
    await body.getByText('启用规则').click();await body.locator('[data-del-rule]').click();
    await body.locator('[data-del-rule]').waitFor({state:'detached'});
    for(const old of ['imports','deep','chat']){
      await page.goto(base+'#desk-'+old+'-'+other);
      await page.waitForURL('**/#watch');
      await page.waitForSelector('#mainNav a[href="#watch"][aria-current]');
    }
    assert.equal(calls.length,0);available=true;
    await go('report-'+stock.id,'生成六维复核');assert.equal(calls.length,0);
    await body.getByText('生成六维复核').click();await body.getByText('模拟回复 1').waitFor();
    assert.equal(calls[0].consent,'codex');assert.equal(calls[0].id,stock.id);
    assert.equal(calls[0].messages,undefined);
    await go('report-sz999999','股票不在当前快照中');
    await go('alerts-'+stock.id,'启用规则');
    const symbol=body.getByLabel('股票代码');
    await symbol.fill('123456');await symbol.blur();
    await page.route('**/api/status',r=>r.fulfill({json:{viewId:'new-version'}}));
    await page.clock.fastForward(61000);await page.getByRole('button',{name:'重新加载'}).waitFor();
    assert.equal(await symbol.inputValue(),'123456');
    assert.deepEqual(errors,[]);console.log('PASS: 16 research tools, mobile, growth scenario, alerts, retired links and review consent.');
  }catch(e){console.error(errors,await page.url(),(await page.locator('#content').innerText()).slice(0,380));throw e}
  finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
