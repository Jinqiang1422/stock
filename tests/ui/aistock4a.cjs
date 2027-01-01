const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const base='http://127.0.0.1:'+(process.env.PORT||5188);

(async()=>{
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    const page=await browser.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(16000);
    await page.route('**/api/research',r=>r.fulfill({status:503,json:{problem:'测试替代外部请求'}}));
    await page.route('**/api/update',r=>r.abort());
    await page.route('**/api/aistock4a',async route=>{
      const body=route.request().postDataJSON();
      assert.equal(body.op,'status');
      if(body.personal){
        const res=await route.fetch({postData:{op:'status'}});
        const json=await res.json();
        json.personal={held:['sh600000'],rows:[{code:'sh600000'}]};
        await route.fulfill({json});
      }else await route.continue();
    });
    await page.goto(base+'/#pulse');
    await page.click('a[href="#stage-sector"]');
    await page.waitForSelector('#technical-detail [data-stage=sector][aria-pressed=true]');
    await page.goto(base+'/#flow');
    await page.click('a[href="#stage-radar"]');
    await page.waitForSelector('#technical-detail [data-stage=radar][aria-pressed=true]');
    await page.click('#mainNav a[href="#home"]');
    await page.click('#researchMenu');
    await page.click('.desk-directory a[href="#technical"]');
    await page.click('#technical-tools a[href="#stage"]');
    await page.waitForSelector('#technical-detail #stageTable table');
    assert.equal(await page.locator('[data-stage]').count(),8);
    const dashboard=page.locator('.stage-intro a').first();
    assert.equal(await dashboard.count(),0);
    assert.equal(await page.locator('[data-stage=dragon]').isVisible(),false);
    for(const tab of ['sell','sector','radar','moves','dragon','first','personal','buy']){
      if(tab==='dragon')await page.locator('#stageBoard').getByText('短线研究',{exact:true}).click();
      await page.click('[data-stage="'+tab+'"]');
      await page.waitForSelector('[data-stage="'+tab+'"][aria-pressed=true]');
      await page.waitForSelector('#stageTable tbody tr');
      if(tab==='personal')assert.match(await page.locator('#stageTable').innerText(),/未覆盖/);
      for(const width of [1440,880,390,360]){
        await page.setViewportSize({width,height:850});
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width,tab);
      }
    }
    await page.locator('[data-grade]').first().click();
    assert.equal(await page.locator('#modal tbody tr').count(),6);
    await page.keyboard.press('Escape');
    await page.fill('#stageSearch','ZZZ未匹配');
    assert.equal(await page.locator('#stageTable tbody tr').count(),0);
    await page.fill('#stageSearch','');
    await page.locator('#stageTable .star').first().click();
    assert.equal(await page.locator('#stageTable .star').first().getAttribute('aria-pressed'),'true');
    await page.locator('#stageTable .stocklink').first().click();
    await page.waitForURL('**/#lab');
    await page.goBack();
    await page.waitForSelector('#stageTable table');
    await page.route('**/api/aistock4a',r=>r.fulfill({json:{installed:false}}));
    await page.reload();
    await page.getByText(/未安装 AIStock4A/).waitFor();
    assert.deepEqual(errors,[]);
    console.log('AIStock4A browser integration OK');
  }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
