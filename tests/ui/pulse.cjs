const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const root=resolve(__dirname,'../..');
(async()=>{
  const b=await chromium.launch({channel:'msedge',headless:true});
  try{
    const page=await b.newPage({viewport:{width:1440,height:1024}});
    page.setDefaultTimeout(4000);
    const errors=[];page.on('pageerror',err=>errors.push(err.message));
    const url=process.env.PORT?`http://127.0.0.1:${process.env.PORT}/`:pathToFileURL(resolve(root,'index.html')).href;
    // The rank card uses the snapshot; do not request external candle data in the UI test.
    await page.route('**/api/bars/*',r=>r.fulfill({json:{}}));
    await page.goto(url);
    await page.locator('.ps-brief').click();
    await page.locator('#psHealth').waitFor();
    assert.equal(await page.locator('.ps-page h2').count(),4);
    assert.equal(await page.locator('#psHealth').count(),1);
    for(const width of [1440,1280,1211,1080,960,816,780,761,600,390,360]){
      await page.setViewportSize({width,height:960});
      if([1440,390].includes(width))await page.screenshot({path:resolve(root,`data/screenshots/pulse-${width}.png`),fullPage:true});
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
      if(width>760)assert.ok(await page.evaluate(()=>document.querySelector('nav').getBoundingClientRect().right<=document.querySelector('.tools').getBoundingClientRect().left+1));
    }
    assert.match(await page.innerText('#psFocus'),/强势股观察/);
    assert.match(await page.innerText('.ps-intro'),/不是每日精选/);
    if(await page.locator('#psHot').count()){
      const stocks=page.locator('#psFocusRows tbody tr');
      const total=await stocks.count();
      const active=await stocks.filter({hasText:'活跃'}).count();
      await page.check('#psActive');assert.equal(await stocks.count(),active);
      await page.uncheck('#psActive');assert.equal(await stocks.count(),total);
      const limits=await stocks.filter({hasText:'估算涨停'}).count();
      await page.check('#psSkip');assert.equal(await stocks.count(),total-limits);
      await page.uncheck('#psSkip');assert.equal(await stocks.count(),total);
      if(total){
        const first=await stocks.first().locator('td').nth(1).innerText();
        const n=await stocks.locator('td:nth-child(2)').evaluateAll((els,name)=>els.filter(el=>el.innerText===name).length,first);
        await page.selectOption('#psHot',first);assert.equal(await stocks.count(),n);
        const id=await stocks.first().locator('.stocklink').getAttribute('data-id');
        const links=await stocks.first().locator('a').evaluateAll(links=>links.map(a=>a.hash));
        assert.deepEqual(links,process.env.PORT?['#technical-'+id,'#desk-report-'+id]:[]);
        assert.equal(await stocks.first().locator('.star').getAttribute('data-id'),id);
        await page.selectOption('#psHot','');assert.equal(await stocks.count(),total);
      }
    }
    if(await page.locator('[data-ps]').count()>1){
      await page.locator('#psMore').click();
      assert.equal(await page.locator('[data-ps]').count(),await page.locator('#psSector option').count());
      await page.locator('[data-ps="1"]').click();
      assert.equal(await page.locator('#psSector').inputValue(),'1');
      await page.selectOption('#psSector','0');
      if(await page.locator('#psRows .stocklink').count()){
        await page.locator('#psRows .stocklink').first().click();
        await page.locator('#modal .stocksummary').waitFor();await page.keyboard.press('Escape');
      }
    }
    await page.locator('nav a[href="#home"]').click();
    await page.locator('.ps-brief').waitFor();
    assert.deepEqual(errors,[]);
    console.log('PASS: market observations, industry leaders, details, risk warnings and responsive layout');
  }finally{await b.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
