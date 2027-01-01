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
    await p.goto(base);
    const nav=p.locator('#mainNav');
    const link=key=>nav.locator('a[href="#'+key+'"]');
    assert.deepEqual(await nav.locator('a').allTextContents(),['今日','选股','自选','持仓']);
    assert.equal(await p.locator('#theme,#shortcuts').count(),0);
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
    await p.goBack();await p.waitForSelector('#sectionNav a[href="#picks"][aria-current]');
    await p.goForward();await p.waitForSelector('#sectionNav a[href="#test"][aria-current]');
    const groups={home:['home','pulse','flow'],picks:['picks','strong-start','ai','sequoia','serenity','stage','test'],watch:['watch','lab','radar'],holdings:[]};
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
        assert.deepEqual(await p.locator('#sectionNav a').evaluateAll(a=>a.map(n=>n.hash.slice(1))),groups[key]);
      }
    }
    await link('watch').click();await p.click('#sectionNav a[href="#radar"]');
    await p.waitForSelector('#thresholdForm');
    await p.goto(pathToFileURL(resolve(__dirname,'../../index.html')).href);
    for(const [key,tools] of Object.entries(groups)){
      await link(key).click();
      for(const sub of tools){
        await p.click('#sectionNav a[href="#'+sub+'"]');
        await p.waitForSelector('#sectionNav a[href="#'+sub+'"][aria-current]');
        assert.equal(await nav.locator('[aria-current]').getAttribute('href'),'#'+key);
        if(sub==='strong-start')assert.match(await p.innerText('#content'),/离线.*启动看板/);
      }
    }
    assert.match(await p.locator('#portfolio').innerText(),/离线快照不含持仓/);
    assert.equal(await p.locator('#newPosition').isDisabled(),true);
    assert.deepEqual(errors,[]);
    console.log('PASS: 4 main tabs, keyboard, history, nested tools, breadth, six screen widths and offline navigation.');
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
