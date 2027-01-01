const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const base='http://127.0.0.1:'+(process.env.PORT||5188);
(async()=>{
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    const p=await browser.newPage(),errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    p.setDefaultTimeout(5000);
    const day='2026-12-29',time='10:01:00',at=day+'T'+time;
    const q={time,price:15.25,pct:2.5,high:16,low:14,amount:234000000,lots:150000};
    const market=Object.fromEntries(['sh000001','sz399001','sz399006','sh000300'].map(id=>
      [id,{...q,line:[['10:00',15],['10:01',15.25]]}]));
    const tape={day,at,total:1,covered:1,stocks:{sh600519:q},market};
    let state={phase:'active',now:at,tape};
    await p.route('**/api/**',route=>{
      const path=new URL(route.request().url()).pathname;
      const flowCoverage={samples:16,expected:31};
      const archive={state:'gap',last:'2026-12-28',samples:0,count:1,missing:['2026-12-24']};
      if(path==='/api/checkpoints')return route.fulfill({json:{flowCoverage,archive}});
      if(path==='/api/live'){
        const input=route.request().postDataJSON();
        if(input.sources)return route.fulfill({json:{now:at,close:'2026-12-28',total:5000,updated:at,
          scan:'2026-12-25',provider:'tickflow',daily:true,flowCoverage,archive,missing:['沪市份额']}});
        assert.deepEqual(Object.keys(input).filter(key=>key!=='at'),[]);
        return route.fulfill({json:state});
      }
      return route.fulfill({status:503,json:{problem:'offline fixture'}});
    });
    await p.goto(base);
    await p.locator('#liveInfo').waitFor();
    await p.fill('#query','600519');
    await p.locator('#results [data-id="sh600519"]').first().waitFor();
    await p.keyboard.press('Escape');
    const close=await p.evaluate(()=>db.stocks.find(s=>s.id==='sh600519').close);
    assert.match(await p.locator('#liveInfo').innerText(),/东方财富 .*10:01:00/);
    assert.match(await p.locator('#market').innerText(),/15\.25/);
    await p.locator('#marketDetails > summary').click();
    assert.match(await p.locator('.breadth').innerText(),/现价 · 1 只/);
    await p.locator('#dataHealth').filter({hasText:'资金采样不足 16 / 31 次'}).click();
    await p.locator('.source-row').first().waitFor();
    assert.match(await p.locator('#dataHealth').innerText(),/研究信号缺档 1 个交易日/);
    assert.match(await p.locator('#sourceList').innerText(),/缺档 1 个交易日（2026-12-24） · 最近归档 2026-12-28 · 0 条/);
    assert.match(await p.locator('#sourceList').innerText(),/已核对至 2027-12-31/);
    assert.match(await p.locator('#sourceList').innerText(),/2026-12-25 · 早于主快照/);
    assert.match(await p.locator('#sourceList').innerText(),/资金采样不足 16 \/ 31 次/);
    await p.keyboard.press('Escape');
    await p.locator('.stamp').click();
    await p.locator('.source-row').first().waitFor();
    assert.doesNotMatch(await p.locator('#sourceList').innerText(),/国家队跟踪|量化筛选/);
    await p.keyboard.press('Escape');
    await p.locator('#market button').first().click();
    assert.match(await p.locator('#modal').innerText(),/本机采样/);
    await p.keyboard.press('Escape');
    await p.fill('#query','600519');
    assert.equal(await p.locator('[data-search-price]').innerText(),'15.25');
    await p.locator('.result .star').click();
    await p.click('#mainNav a[href="#watch"]');
    const row=p.locator('[data-watch="sh600519"]');
    assert.match(await row.innerText(),/2\.34 亿/);
    for(const width of [1440,390,320]){
      await p.setViewportSize({width,height:850});
      assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
    }
    await row.locator('.stocklink').click();
    assert.match(await p.locator('#modal .live-quote').innerText(),/15\.25/);
    await p.click('#modal [data-action="study"]');
    await p.waitForSelector('#studyEvidence');
    assert.match(await p.locator('#labBody .live-quote').innerText(),/10:01:00/);
    const input=p.locator('#symbolForm input');
    await input.fill('600000');
    const poll=async()=>{const reply=p.waitForResponse('**/api/live');
      await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));await reply};
    state={phase:'active',now:day+'T10:02:00',tape:{...tape,at:day+'T10:02:00',stocks:{sh600519:{...q,time:'10:02:00',price:15.55}}}};
    await poll();await p.locator('.live-quote').filter({hasText:'15.55'}).waitFor();
    assert.equal(await input.inputValue(),'600000');
    state={phase:'active',now:day+'T10:03:31',unchanged:true};
    await poll();await p.locator('.live-quote').filter({hasText:'暂无有效报价'}).waitFor();
    state={phase:'closed',now:day+'T15:30:00',tape:null};
    await poll();await p.locator('#liveInfo').waitFor({state:'hidden'});
    assert.equal(await p.evaluate(()=>db.stocks.find(s=>s.id==='sh600519').close),close);
    assert.deepEqual(errors,[]);
    console.log('PASS: intraday indices, breadth, search, watchlist, research, expiry and close isolation');
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
