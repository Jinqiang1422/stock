const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    const p=await browser.newPage(),errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    p.setDefaultTimeout(5000);
    const base='http://127.0.0.1:'+(process.env.PORT||5188);
    await p.goto(base+'/');
    await p.fill('#query','600519');
    await p.locator('#results [data-id="sh600519"]').first().waitFor();
    await p.keyboard.press('Escape');
    const [day,stocks]=await p.evaluate(()=>[db.date,db.stocks.slice(0,55).map(x=>x.id.slice(2))]);
    const state={installed:true,providers:['tickflow','baostock','akshare','tushare'],
      labels:{turtle:'海龟突破',rps:'RPS 强势股',private_placement:'定向增发'},
      market:{day,source:'tickflow',covered:5100,names:{},groups:[{key:'turtle',codes:stocks},{key:'rps',codes:stocks.slice(0,3)}]},
      notice:{day:'2023-01-16',marketDay:'2023-01-16',group:{key:'private_placement',codes:[stocks[6]]}},
      config:{source:'tickflow',fallbacks:[],daily:true,notify:'off'}};
    await p.route('**/api/sequoia',async r=>{
      const cmd=r.request().postDataJSON();
      if(cmd.op==='scan')state.busy={step:'turtle',started:day+'T16:30:00'};
      if(cmd.op==='configure')state.config=cmd;
      await r.fulfill({json:state});
    });
    await p.route('**/api/studio',r=>r.fulfill({status:503,json:{problem:'隔离外部请求'}}));
    await p.goto(base+'/#desk-news');
    await p.locator('a[href="#sequoia-private_placement"]').click();
    await p.locator('#technical-detail [data-sx=private_placement][aria-pressed=true]').waitFor();
    await p.locator('#mainNav a[href="#home"]').click();
    await p.click('#researchMenu');
    await p.click('.desk-directory a[href="#technical"]');
    await p.locator('#technical-tools a[href="#sequoia"]').click();
    const rows=p.locator('#technical-detail #sxRows tbody tr');
    await rows.first().waitFor();
    assert.equal(await rows.count(),40);
    await p.locator('#sxMore').click();
    assert.equal(await rows.count(),55);
    await p.locator('[data-sx=multi]').click();
    assert.equal(await rows.count(),3);
    await p.locator('#sxFilter').fill(stocks[0]);
    assert.equal(await rows.count(),1);
    await p.locator('#sxFilter').fill('');
    await p.locator('#sxSettings summary').click();
    await p.locator('.sxFallback').first().selectOption('baostock');
    await p.locator('#sxSave').click();
    await p.locator('#toast').waitFor();
    assert.deepEqual(state.config.fallbacks,['baostock']);
    for(const width of [1440,920,780,390,360]){
      await p.setViewportSize({width,height:800});
      assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
    }
    await p.locator('[data-sx=private_placement]').click();
    assert.equal(await rows.count(),1);
    assert.equal(await rows.first().locator('td').nth(1).innerText(),'—');
    assert.equal(await rows.first().locator('.sxTag').innerText(),'定向增发');
    await p.locator('#sxFilter').fill('无此股票');
    await p.locator('#sxRows .empty').waitFor();
    await p.locator('#sxRun').click();
    await p.locator('#sxRun:disabled').waitFor();
    assert.match(await p.locator('#sxStatus').innerText(),/海龟突破/);
    await p.locator('#technical-tools a[href="#stage"]').click();
    await p.locator('#technical-detail #stageBoard').waitFor();
    assert.equal(await p.locator('#sx').count(),0);
    let hold;
    const pending=new Promise(resolve=>{hold=resolve});
    await p.route('**/api/sequoia',route=>{hold(route)});
    const requested=p.waitForRequest('**/api/sequoia');
    await p.locator('#technical-tools a[href="#sequoia"]').click();
    await requested;
    const delayed=await pending;
    await p.locator('#technical-tools a[href="#technical"]').click();
    await p.locator('#technical-detail').waitFor({state:'detached'});
    await delayed.fulfill({json:state});
    await p.locator('#techSearch').waitFor();
    assert.equal(await p.locator('#sx').count(),0);
    assert.deepEqual(errors,[]);
    console.log('PASS Sequoia-X filters, pagination, settings, progress and five widths');
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
