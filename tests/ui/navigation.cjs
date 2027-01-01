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
    assert.deepEqual(await nav.locator('a').allTextContents(),['今日','选股','自选','持仓']);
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
    await link('picks').click();
    await p.locator('.pick-summary').waitFor();
    await link('watch').click();
    await p.getByText('正在读取本期数据…').waitFor();
    await link('home').click();
    await p.locator('.breadth').waitFor();
    await p.fill('#query','贵州');
    await p.fill('#query','600519');
    release.resolve();
    await p.locator('#results [data-id="sh600519"]').first().waitFor();
    assert.deepEqual(requests,[files.stocks,files.stocks]);
    await p.locator('.breadth').waitFor();
    await p.fill('#query','贵州茅台');
    await p.locator('#results [data-id="sh600519"]').first().waitFor();
    await p.keyboard.press('Escape');
    const observed=await p.evaluate(()=>{
      const rows=db.stocks.filter(s=>s.volume>0&&Number.isFinite(s.pct));
      const bars=Array.from(document.querySelectorAll('.breadth-bars strong'),el=>Number(el.textContent));
      return [bars.reduce((a,b)=>a+b,0),rows.length,bars[4],rows.filter(s=>s.pct===0).length];
    });
    assert.equal(observed[0],observed[1]);
    assert.equal(observed[2],observed[3]);
    await link('picks').focus();await p.keyboard.press('Enter');
    await p.waitForSelector('#sectionNav a[href="#picks"][aria-current]');
    await p.click('#sectionNav a[href="#test"]');
    await p.waitForURL('**/#test');
    await p.locator('.backtest').waitFor();
    assert.deepEqual(requests,[files.stocks,files.stocks,files.backtest]);
    await p.goBack();await p.waitForSelector('#sectionNav a[href="#picks"][aria-current]');
    await p.goForward();await p.waitForSelector('#sectionNav a[href="#test"][aria-current]');
    const groups={
      home:[['home','desk-health','desk-channels'],['pulse','desk-heat','desk-world'],['flow'],['desk-news','desk-brief','desk-feeds']],
      picks:[['picks','desk-review'],['technical'],['ai','desk-growth','desk-screen'],['serenity'],['test','desk-history','desk-decisions','desk-rotation']],
      watch:[['watch','desk-imports'],['lab','desk-report','desk-chat','desk-chips','desk-deep'],['radar','desk-alerts','desk-alarms']],
      holdings:[['holdings','desk-accounts'],['desk-risk']]
    };
    const labels={
      home:['概览','市场观察','主力资金','资讯简报'],
      picks:['每日精选','技术选股','条件选股','X 观察','策略复盘'],
      watch:['自选管理','个股投研','盯盘预警'],
      holdings:['我的持仓','组合风险']
    };
    for(const width of [320,360,390,800,1080,1440]){
      await p.setViewportSize({width,height:830});
      await link('home').click();await p.waitForSelector('.breadth');
      await p.fill('#query','600519');
      await p.waitForSelector('#results .result');
      assert.ok(await p.locator('#results').evaluate(el=>el.getBoundingClientRect().left>=0));
      for(const key of Object.keys(groups)){
        await link(key).click();
        await p.waitForSelector('#mainNav a[href="#'+key+'"][aria-current]');
        assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width,key+' '+width);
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
      assert.equal(await p.locator('#sectionNav a[aria-current]').innerText(),'技术选股');
      assert.equal(await p.locator('#viewNav').isVisible(),false);
      assert.equal(await p.locator('#content h1').count(),1);
    }
    await p.goto(base+'#positions');await p.waitForSelector('#portfolio');
    await p.goto(pathToFileURL(resolve(__dirname,'../../index.html')).href);
    for(const [key,tools] of Object.entries(groups)){
      await link(key).click();
      for(const [index,modes] of tools.entries()){
        const group=p.locator('#sectionNav a').nth(index);
        await group.click();
        await p.waitForSelector('#sectionNav a[aria-current]:nth-child('+(index+1)+')');
        assert.equal(await p.locator('#viewNav').isVisible(),modes.length>1);
        for(const [n,sub] of modes.entries()){
          if(modes.length>1){
            const mode=p.locator('#viewNav a').nth(n);
            await mode.click();
            await p.waitForSelector('#viewNav a[aria-current]:nth-child('+(n+1)+')');
          }
          assert.equal(new URL(p.url()).hash.replace(/-(sh|sz|bj)\d{6}$/,''),'#'+sub);
          assert.equal(await nav.locator('[aria-current]').getAttribute('href'),'#'+key);
          assert.equal(await p.locator('#sectionNav [aria-current]').innerText(),labels[key][index]);
          if(sub==='technical')assert.match(await p.innerText('#content'),/离线/);
          if(sub.startsWith('desk-'))assert.match(await p.innerText('#deskBody'),/联网研究台/);
        }
      }
    }
    await link('holdings').click();await p.waitForSelector('#portfolio');
    assert.match(await p.locator('#portfolio').innerText(),/离线快照不含持仓/);
    assert.equal(await p.locator('#newPosition').isDisabled(),true);
    assert.deepEqual(errors,[]);
    console.log('PASS: 4 main tabs, keyboard, history, nested tools, breadth, six screen widths and offline navigation.');
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
