const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const base='http://127.0.0.1:'+(process.env.PORT||5188);
(async()=>{
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    const page=await browser.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(15000);
    for(const path of ['research','unlocks'])await page.route('**/api/'+path,r=>r.fulfill({status:503,json:{problem:'测试替代外部请求'}}));
    const openAiScreen=async()=>{
      await page.click('#mainNav a[href="#home"]');
      await page.click('#researchMenu');
      await page.click('.desk-directory a[href="#ai"]');
    };
    await page.goto(base+'/#lab');
    await openAiScreen();
    await page.waitForURL('**/#ai');
    await page.locator('.ai-list').waitFor();
    const stable=page.locator('[data-ai-mode="stable"]'),baseMode=page.locator('[data-ai-mode="base"]');
    assert.equal(await stable.getAttribute('aria-pressed'),'true');
    await baseMode.click();
    assert.equal(await baseMode.getAttribute('aria-pressed'),'true');
    await stable.click();
    assert.equal(await stable.getAttribute('aria-pressed'),'true');
    const count=await page.locator('.ai-stock').count();
    assert.ok(count<=3);
    if(count){
      const card=page.locator('.ai-stock').first();
      await card.locator('.evidence a[href="#flow"]').waitFor();
      assert.equal(await page.locator('.ai-stock .evidence a').count(),count*5);
      await card.locator('summary').click();
      assert.equal(await card.locator('.ai-factor').count(),9);
      await card.locator('.star').click();
      assert.equal(await card.locator('.star').getAttribute('aria-pressed'),'true');
    }
    await page.click('.ai-more summary');
    if(await page.locator('.ai-check').count()){
      await page.click('.ai-check summary');
      assert.ok(await page.locator('#aiTrials tbody tr').count()<=60);
      assert.equal(await page.locator('.ai-compare').count(),1);
      const n=await page.locator('.ai-check table:not(#aiTrials) tbody tr').count();
      assert.ok(n>0&&n<=5);
    }
    for(const width of [1440,880,390,360]){
      await page.setViewportSize({width,height:850});
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
    }
    if(count){
      await page.locator('.ai-stock .stocklink').first().click();
      await page.locator('#studyResult').waitFor();
      await page.locator('#studyEvidence a[href="#stage"]').waitFor();
      await page.goBack();await page.locator('.ai-list').waitFor();
    }
    await page.click('#mainNav a[href="#watch"]');await page.waitForURL('**/#watch');
    if(count){
      const link=page.locator('[data-watch] a[data-evidence]').first();
      await link.filter({hasText:/收盘 · 启动 .*阶段 .*形态/}).waitFor();
      const id=await link.getAttribute('data-evidence');
      await link.click();
      await page.waitForURL('**/#technical-'+id);
      assert.equal(await page.inputValue('#techSearch'),id.slice(2));
    }
    await page.route('**/api/ai-screen',r=>r.fulfill({status:503,json:{problem:'需要补齐历史'}}),{times:1});
    await openAiScreen();await page.locator('#aiFill').waitFor();
    await page.click('#aiRetry');await page.locator('.ai-list').waitFor();
    const date=await page.evaluate(()=>db.date);
    await page.clock.install({time:new Date(Date.parse(date)+8*86400000)});
    await page.reload();await page.locator('.ai-list').waitFor();
    assert.match(await page.innerText('#aiStatus'),/已过期/);
    assert.deepEqual(errors,[]);
    console.log('PASS: AI ranking, research links, factors, watchlist, validation, layout, missing data and expiry.');
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
