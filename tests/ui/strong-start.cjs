const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const base='http://127.0.0.1:'+(process.env.PORT||5188)+'/';

(async()=>{
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    const page=await browser.newPage(),errors=[];
    page.setDefaultTimeout(8000);
    page.on('pageerror',e=>errors.push(e.message));
    let mode='error',scans=0;
    await page.route('**/api/**',async route=>{
      const req=route.request();
      if(!req.url().endsWith('/api/strong-start'))return route.fulfill({status:503,json:{problem:'其他接口隔离'}});
      const {op,date,revision,decisionId}=req.postDataJSON();
      if(mode==='error')return route.fulfill({status:503,json:{problem:'测试读取错误'}});
      if(op==='scan'){scans++;mode='running'}
      const result={date,since:date,updated:date+'T16:00:00',ruleVersion:'1.0',revision,
        funnel:{universe:30,gain:10,turn:5,verified:4,starts:2},missing:[{id:'sz000003',name:'测试',reason:'核验缺失'}],
        rows:Array.from({length:7},(_,i)=>({stage:'S'+(i+1),id:'sh60000'+i,name:'测试样本'+i,sector:'行业'+i,
          startDate:date,startRatio:2.42,startHigh:11,startPct:4,startTurn:5,close:10.2,pct:2,ma5:10,ma10:9,ma20:8,reason:'日线观察'}))};
      const running=mode==='running';
      await route.fulfill({json:{revision,decisionId,done:1,total:5,running,result:mode==='empty'||running?null:result}});
      if(running)mode='done';
    });
    await page.goto(base+'#picks');
    await page.click('#researchMenu');
    await page.click('.desk-directory a[href="#technical"]');
    await page.click('#technical-tools a[href="#strong-start"]');
    await page.locator('#technical-detail #strongRun').waitFor();
    await page.getByText('测试读取错误').waitFor();
    mode='empty';await page.click('#strongRun');
    await page.locator('#strongStatus').getByText(/暂无.*结果/).waitFor();
    await page.click('#strongRun');
    await page.getByText(/扫描中 · 1 \/ 5/).waitFor();
    await page.waitForSelector('.ss-row');
    assert.equal(scans,1);
    assert.equal(await page.locator('.ss-row').count(),7);
    await page.click('.ss-gaps summary');
    await page.getByText(/核验缺失/).waitFor();
    for(const width of [1440,920,390,320]){
      await page.setViewportSize({width,height:800});
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
    }
    for(let i=1;i<=7;i++){
      await page.click(`[data-strong-stage="S${i}"]`);
      assert.equal(await page.locator('.ss-row').count(),1);
      assert.equal(await page.locator('.ss-row [data-phase]').getAttribute('data-phase'),'S'+i);
    }
    await page.click('[data-strong-stage="all"]');
    await page.fill('#strongSearch','无此股票');
    assert.equal(await page.locator('.ss-row').count(),0);
    await page.fill('#strongSearch','行业0');
    await page.click('[data-strong-detail="sh600000"]');
    assert.match(await page.innerText('#modal'),/MA20/);
    await page.click('#modal [data-action=study]');
    await page.waitForURL('**/#lab');
    assert.deepEqual(errors,[]);
    console.log('PASS: strong start navigation, retry, progress, missing data, stages, search, details and research');
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
