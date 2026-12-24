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
    const menu=group=>nav.locator('[data-group="'+group+'"] summary');
    const link=key=>nav.locator('a[href="#'+key+'"]');
    const tools=()=>p.locator('.tool-links a').evaluateAll(links=>links.map(a=>a.hash.slice(1)));
    const defaults=['flow','ai','stage','radar'];
    assert.deepEqual(await tools(),defaults);
    const observed=await p.evaluate(()=>{
      const rows=db.stocks.filter(s=>s.volume>0&&Number.isFinite(s.pct));
      const bars=Array.from(document.querySelectorAll('.breadth-bars strong'),el=>Number(el.textContent));
      return [bars.reduce((a,b)=>a+b,0),rows.length,bars[4],rows.filter(s=>s.pct===0).length];
    });
    assert.equal(observed[0],observed[1]);
    assert.equal(observed[2],observed[3]);
    await menu('market').focus();
    await p.keyboard.press('ArrowDown');
    assert.equal(await p.locator(':focus').getAttribute('href'),'#pulse');
    await p.keyboard.press('ArrowUp');
    assert.equal(await p.locator(':focus').getAttribute('href'),'#national');
    await p.keyboard.press('Escape');
    assert.ok(await menu('market').evaluate(el=>el===document.activeElement));
    await menu('select').click();
    await menu('research').click();
    assert.equal(await nav.locator('details[open]').count(),1);
    await p.click('h1');
    assert.equal(await nav.locator('details[open]').count(),0);
    await p.click('#editTools');
    for(const key of defaults)await p.click('[data-tool="'+key+'"]');
    assert.ok(await p.isDisabled('#saveTools'));
    const custom=['watch','screen','holdings','test','lab','national'];
    for(const key of custom)await p.click('[data-tool="'+key+'"]');
    assert.ok(await p.isDisabled('[data-tool=ai]'));
    await p.click('#saveTools');
    await p.reload();
    assert.deepEqual(await tools(),custom);
    for(const width of [320,800,980,1280]){
      await p.setViewportSize({width,height:830});
      assert.ok(await p.locator('.tool-links a').evaluateAll(cards=>cards.every(a=>a.scrollWidth<=a.clientWidth)));
      assert.equal(await p.locator('.tool-links a').evaluateAll(cards=>new Set(cards.map(a=>a.offsetTop)).size),width<760?3:2);
    }
    await p.click('.tool-links a[href="#screen"]');
    await p.waitForSelector('#filters');
    await p.reload();
    await p.waitForSelector('#filters');
    await p.click('#sectionNav a[href="#test"]');
    await p.waitForURL('**/#test');
    await p.goBack();await p.waitForSelector('#filters');
    await p.goForward();await p.waitForSelector('#sectionNav a[href="#test"][aria-current]');
    await link('home').click();
    await p.click('#editTools');await p.click('#resetTools');await p.click('#saveTools');
    assert.deepEqual(await tools(),defaults);
    for(const width of [320,360,390,800,1080,1440]){
      await p.setViewportSize({width,height:830});
      await p.fill('#query','600519');
      await p.waitForSelector('#results .result');
      assert.ok(await p.locator('#results').evaluate(el=>el.getBoundingClientRect().left>=0));
      await menu('select').click();
      assert.ok(await link('stage').isVisible());
      assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
      await link('screen').click();
      await p.waitForSelector('#filters');
      assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
      assert.equal(await p.locator('#sectionNav a').evaluateAll(links=>new Set(links.map(a=>a.offsetTop)).size),1);
      await link('home').click();await p.waitForSelector('#shortcuts');
    }
    await menu('research').click();await link('radar').click();
    await p.waitForSelector('#thresholdForm');
    await p.goto(pathToFileURL(resolve(__dirname,'../../index.html')).href);
    const groups={market:['pulse','flow','national'],select:['ai','screen','sequoia','stage','test'],research:['lab','radar','unlocks'],direct:['watch','holdings','home']};
    for(const [group,keys] of Object.entries(groups)){
      for(const key of keys){
        if(group!=='direct')await menu(group).click();
        await link(key).click();
        await p.waitForSelector('#mainNav a[href="#'+key+'"][aria-current]',{state:'attached'});
        assert.equal(await nav.locator('details[open]').count(),0);
        assert.equal(await p.isVisible('#sectionNav'),group!=='direct');
        if(key!=='home')assert.equal(await p.title(),'知势 · '+await p.innerText('h1'));
      }
    }
    assert.deepEqual(errors,[]);
    console.log('PASS: 14 destinations, keyboard, history, shortcuts, breadth, six screen widths and offline navigation.');
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
