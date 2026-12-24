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
    await page.route('**/api/stock/*',r=>r.fulfill({json:{}}));
    await page.goto(url);
    await page.locator('.homeMore > summary').click();
    await page.locator('.ps-brief').click();
    await page.locator('#psHealth').waitFor();
    assert.equal(await page.locator('.ps-page h2').count(),5);
    assert.equal(await page.locator('.ps-grid tbody tr').count(),6);
    for(const width of [1440,1280,1211,1080,960,816,780,761,600,390,360]){
      await page.setViewportSize({width,height:960});
      if([1440,390].includes(width))await page.screenshot({path:resolve(root,`data/screenshots/pulse-${width}.png`),fullPage:true});
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
      if(width>760)assert.ok(await page.evaluate(()=>document.querySelector('nav').getBoundingClientRect().right<=document.querySelector('.tools').getBoundingClientRect().left+1));
    }
    await page.locator('#theme').click();
    if(await page.locator('[data-ps]').count()>1){
      await page.locator('#psMore').click();
      assert.equal(await page.locator('[data-ps]').count(),await page.locator('#psSector option').count());
      await page.locator('[data-ps="1"]').click();
      assert.equal(await page.locator('#psSector').inputValue(),'1');
      await page.selectOption('#psSector','0');
      if(await page.locator('#psRows .stocklink').count()){
        await page.locator('#psRows .stocklink').first().click();
        await page.locator('.ps-stock').waitFor();await page.keyboard.press('Escape');
      }
    }
    await page.locator('nav a[href="#home"]').click();
    await page.locator('.homeMore > summary').click();
    await page.locator('.ps-brief').waitFor();
    assert.deepEqual(errors,[]);
    console.log('PASS: market observations, rankings, details, theme and responsive layout');
  }finally{await b.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
