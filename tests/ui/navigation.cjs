const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const base='http://127.0.0.1:'+(process.env.PORT||5188)+'/';

(async()=>{
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    const p=await browser.newPage();
    const errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    p.setDefaultTimeout(6000);
    await p.route('**/api/**',r=>r.fulfill({status:503,json:{problem:'测试隔离本机账户'}}));
    const requests=[];
    p.on('request',req=>{if(req.url().endsWith('.json'))requests.push(new URL(req.url()).pathname)});
    await p.goto(base);
    const nav=p.locator('#mainNav');
    const link=key=>nav.locator('a[href="#'+key+'"]');
    const menu=p.getByRole('button',{name:'工具箱',exact:true});
    const directory=p.getByRole('dialog',{name:'工具箱'}).locator('.desk-directory');
    const plan=directory.getByRole('link',{name:'交易计划',exact:true});
    const unscoped=hash=>hash.replace(/-(sh|sz|bj)\d{6}$/,'');
    const insideViewport=links=>links.every(a=>{
      const {left,right}=a.getBoundingClientRect();
      return left>=0&&right<=innerWidth;
    });
    async function checkSelection(){
      assert.equal(await nav.locator('[aria-current]').getAttribute('href'),'#home');
      for(const selector of ['#sectionNav','#viewNav']){
        assert.ok(await p.locator(selector).evaluate(el=>el.hidden));
        assert.ok(await p.locator(selector).isHidden());
        assert.equal(await p.locator(selector).innerHTML(),'');
      }
    }
    async function openTools(active){
      await checkSelection();
      await menu.press('Enter');
      const current=directory.locator('a[aria-current="page"]');
      assert.equal(unscoped(await current.getAttribute('href')),'#'+active);
    }
    assert.deepEqual(await nav.locator('a').allTextContents(),['选股','自选观察','持仓']);
    await checkSelection();
    assert.equal(await p.title(),'知势 · 选股');
    assert.equal(await menu.innerText(),'工具箱');
    assert.equal(await menu.getAttribute('aria-haspopup'),'dialog');
    assert.ok(await menu.locator('svg[aria-hidden="true"]').isVisible());
    assert.ok(await p.locator('#decisionBoard').isVisible());
    assert.equal(await p.locator('#theme,#shortcuts').count(),0);
    const files=await p.evaluate(()=>db.files);
    assert.deepEqual(requests,[]);
    const release=Promise.withResolvers();
    await p.route('**'+files.stocks,async route=>{
      if(requests.length===1)return route.fulfill({status:409,body:'{}'});
      await release.promise;await route.continue();
    });
    await link('watch').click();
    await p.getByRole('button',{name:'刷新页面'}).waitFor();
    await link('home').press('Enter');
    await p.locator('#decisionBoard').waitFor();
    await openTools('home');
    assert.equal(await directory.locator('[aria-current]').innerText(),'自动选股');
    await plan.click();
    await p.locator('.pick-summary').waitFor();
    await link('watch').click();
    await p.getByText('正在读取本期数据…').waitFor();
    await link('home').click();
    await p.locator('#decisionBoard').waitFor();
    await p.fill('#query','贵州');
    await p.fill('#query','600519');
    release.resolve();
    await p.locator('#results [data-id="sh600519"]').first().waitFor();
    assert.deepEqual(requests,[files.stocks,files.stocks]);
    await p.locator('#decisionBoard').waitFor();
    await p.fill('#query','贵州茅台');
    await p.locator('#results [data-id="sh600519"]').first().waitFor();
    await p.keyboard.press('Escape');
    assert.ok(await p.locator('.breadth').isHidden());
    await p.click('#marketDetails > summary');await p.locator('.breadth').waitFor();
    const observed=await p.evaluate(()=>{
      const rows=db.stocks.filter(s=>s.volume>0&&Number.isFinite(s.pct));
      const bars=Array.from(document.querySelectorAll('.breadth-bars strong'),el=>Number(el.textContent));
      return [bars.reduce((a,b)=>a+b,0),rows.length,bars[4],rows.filter(s=>s.pct===0).length];
    });
    assert.equal(observed[0],observed[1]);
    assert.equal(observed[2],observed[3]);
    await openTools('home');
    await plan.press('Enter');
    await p.waitForURL('**/#picks');
    await p.locator('.pick-summary').waitFor();
    await openTools('picks');
    await directory.getByRole('link',{name:'策略回测'}).click();
    await p.waitForURL('**/#test');
    await p.locator('.backtest').waitFor();
    assert.deepEqual(requests,[files.stocks,files.stocks,files.backtest]);
    await p.goBack();await p.locator('.pick-summary').waitFor();
    await openTools('picks');await p.keyboard.press('Escape');
    await p.goForward();await p.locator('.backtest').waitFor();
    await openTools('test');await p.keyboard.press('Escape');
    const groups={
      home:[['home','picks','desk-review'],['technical','ai','desk-growth','desk-screen'],
        ['pulse','flow','desk-world'],['desk-news','desk-brief','desk-feeds','serenity'],
        ['test','desk-history','desk-decisions','desk-rotation'],['desk-health','desk-channels']],
      watch:[['watch'],['lab','desk-report'],['radar','desk-alerts']],
      holdings:[['holdings'],['desk-risk']]
    };
    const labels={
      home:['每日精选','选股工具','市场观察','资讯','复盘','设置'],
      watch:['自选管理','个股投研','盯盘预警'],
      holdings:['我的持仓','组合风险']
    };
    for(const width of [320,360,390,800,1080,1440]){
      await p.setViewportSize({width,height:830});
      await link('home').click();await p.waitForSelector('#decisionBoard');
      await p.fill('#query','600519');
      await p.waitForSelector('#results .result');
      assert.ok(await p.locator('#results').evaluate(el=>el.getBoundingClientRect().left>=0));
      for(const key of Object.keys(groups)){
        await link(key).click();
        await p.waitForSelector('#mainNav a[href="#'+key+'"][aria-current]');
        assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width,key+' '+width);
        if(key==='home'){
          await openTools('home');
          assert.deepEqual(await directory.locator('section h3').allTextContents(),[...labels.home,'自选观察','持仓']);
          assert.ok(await p.locator('#mainNav a,#researchMenu,.desk-directory a').evaluateAll(insideViewport),`工具箱 ${width}`);
          await p.keyboard.press('Escape');
          continue;
        }
        assert.deepEqual(await p.locator('#sectionNav a').allTextContents(),labels[key]);
        assert.equal(await p.locator('#sectionNav a').evaluateAll(a=>new Set(a.map(n=>n.offsetTop)).size),1,key+' '+width);
      }
    }
    await link('watch').click();await p.click('#sectionNav a[href="#radar"]');
    await p.waitForSelector('#thresholdForm');
    await p.route('**'+files.pulse,r=>r.fulfill({status:409,body:'{}'}),{times:1});
    await p.fill('#query','600519');
    await p.click('#results [data-action="stock"][data-id="sh600519"]');
    await p.click('#modal [data-action="study"]');
    await p.getByRole('button',{name:'刷新页面'}).click();
    await p.waitForURL('**/#lab-sh600519');
    await p.locator('#studyEvidence').waitFor();
    await p.locator('#viewNav').getByRole('link',{name:'决策报告'}).click();
    await p.waitForURL('**/#desk-report-sh600519');
    await p.locator('#sectionNav').getByRole('link',{name:'盯盘预警'}).click();
    await p.waitForSelector('#thresholdForm');
    assert.equal(await p.locator('#symbolForm input').inputValue(),'600519');
    await p.locator('#viewNav').getByRole('link',{name:'智能预警'}).click();
    await p.waitForURL('**/#desk-alerts-sh600519');
    await p.goBack();await p.waitForSelector('#thresholdForm');
    await p.goBack();await p.waitForSelector('#viewNav a[aria-current][href="#desk-report-sh600519"]');
    await p.goto(base+'#lab-sz999999');
    await p.getByText(/股票不在当前快照中/).waitFor();
    assert.equal(await p.locator('#studyResult').count(),0);
    for(const [hash,selector] of [['strong-start','#strongStart'],['sequoia','#sx'],['stage','#stageBoard']]){
      await p.goto(base+'#'+hash);
      await p.waitForSelector('#technical-detail '+selector);
      await openTools('technical');
      assert.equal(await directory.locator('section:has([aria-current]) h3').innerText(),'选股工具');
      assert.equal(await directory.locator('a[aria-current]').innerText(),'技术选股');
      await p.keyboard.press('Escape');
      assert.equal(await p.locator('#content h1').count(),1);
    }
    await p.goto(base+'#positions');await p.waitForSelector('#portfolio');
    assert.equal(await nav.locator('[aria-current]').getAttribute('href'),'#holdings');
    await p.goto(base+'?view=picks');await p.waitForSelector('.pick-summary');
    assert.equal(await p.title(),'知势 · 交易计划');
    await checkSelection();
    await p.setViewportSize({width:320,height:830});
    await p.goto(pathToFileURL(resolve(__dirname,'../../index.html')).href);
    await p.locator('#decisionBoard a[href="#picks"]').click();
    await p.locator('.pick-summary').waitFor();
    await openTools('picks');
    for(const [index,modes] of groups.home.entries()){
      const group=directory.locator('section').nth(index);
      assert.equal(await group.locator('h3').innerText(),labels.home[index]);
      assert.equal(await group.locator('a').count(),modes.length);
      assert.ok(await group.locator('a').evaluateAll(insideViewport),labels.home[index]);
      for(const [n,sub] of modes.entries()){
        await group.locator('a').nth(n).click();
        await directory.waitFor({state:'hidden'});
        await p.waitForURL(url=>unscoped(url.hash)==='#'+sub);
        if(sub==='technical')assert.match(await p.innerText('#content'),/离线/);
        if(sub.startsWith('desk-'))assert.match(await p.innerText('#deskBody'),/联网研究台/);
        await openTools(sub);
      }
    }
    await p.keyboard.press('Escape');
    for(const key of ['watch','holdings']){
      const tools=groups[key];
      await link(key).click();
      for(const [index,modes] of tools.entries()){
        const group=p.locator('#sectionNav a').nth(index);
        await group.click();
        await p.waitForSelector('#sectionNav a[aria-current]:nth-child('+(index+1)+')');
        assert.equal(await p.locator('#viewNav').isVisible(),modes.length>1);
        assert.ok(await p.locator('#mainNav a,#sectionNav a,#viewNav a').evaluateAll(insideViewport),labels[key][index]);
        for(const [n,sub] of modes.entries()){
          if(modes.length>1){
            const mode=p.locator('#viewNav a').nth(n);
            await mode.click();
            await p.waitForSelector('#viewNav a[aria-current]:nth-child('+(n+1)+')');
          }
          assert.equal(unscoped(new URL(p.url()).hash),'#'+sub);
          assert.equal(await nav.locator('[aria-current]').getAttribute('href'),'#'+key);
          assert.equal(await p.locator('#sectionNav [aria-current]').innerText(),labels[key][index]);
          if(sub.startsWith('desk-'))assert.match(await p.innerText('#deskBody'),/联网研究台/);
        }
      }
    }
    for(const old of ['desk-imports-sz300628','desk-deep-sz300628','desk-chat','desk-chips-sz300628','desk-alarms-sz002212']){
      await p.evaluate(hash=>{location.hash=hash},old);
      await p.waitForURL(url=>url.hash==='#watch');
      await p.waitForSelector('#mainNav a[href="#watch"][aria-current]');
      assert.equal(await p.locator('#viewNav').isVisible(),false);
    }
    await p.evaluate(()=>{location.hash='desk-heat'});
    await p.waitForURL(url=>url.hash==='#pulse');
    await p.waitForSelector('#psFocus');
    assert.equal(await p.locator('a[href^="#desk-heat"]').count(),0);
    await p.evaluate(()=>{location.hash='desk-accounts-sz300628'});
    await p.waitForURL(url=>url.hash==='#holdings');
    await p.waitForSelector('#portfolio');
    assert.ok(await p.locator('#viewNav').isHidden());
    assert.match(await p.locator('#portfolio').innerText(),/离线快照不含持仓/);
    assert.equal(await p.locator('#newPosition').isDisabled(),true);
    assert.deepEqual(errors,[]);
    console.log('PASS: 3 main tabs, legacy routes, keyboard, history, toolbox, watch and holdings menus, breadth, six screen widths and 320px offline navigation.');
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
