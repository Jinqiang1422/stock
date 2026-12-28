const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const {resolve}=require('node:path');
(async()=>{
  const {flowSnapshot}=await import('../../src/flow.mjs');
  const ids=Array.from({length:11},(_,i)=>'sh'+(600000+i));
  const sample=(at,previous)=>flowSnapshot({ids,rows:[...ids,'sh000001'].map((id,i)=>({
    f13:1,f12:id.slice(2),f14:'示例'+i,f2:12,f3:1,f64:100+i,f70:i===0&&previous?100:10,
    f62:i===0?-10:i,f124:Date.parse(at+'+08:00')/1000
  }))},at,previous);
  const snapshot=sample('2026-12-21T10:01:10',sample('2026-12-21T10:00:10'));
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    const page=await browser.newPage(),errors=[];
    page.setDefaultTimeout(5000);
    page.on('pageerror',e=>errors.push(e.message));
    let state={active:true,snapshot,warning:''};
    await page.route('**/api/flow',r=>r.fulfill({json:state}));
    await page.goto('http://127.0.0.1:'+(process.env.PORT||5188)+'/');
    await page.locator('.flow-link').click();
    const leaders=page.locator('#flowBoard section tbody tr');
    await leaders.first().waitFor();
    assert.equal(await leaders.count(),10);
    assert.match(await leaders.first().innerText(),/示例0/);
    assert.equal(await page.locator('#flowBoard section .flow-trend svg').count(),9);
    await page.locator('#flowBoard summary').click();
    assert.match(await page.locator('#flowBoard details tbody').innerText(),/示例1/);
    await page.locator('[data-flow=net]').click();
    assert.match(await leaders.first().innerText(),/示例10/);
    for(const width of [1440,1080,780,390,360]){
      await page.setViewportSize({width,height:800});
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
    }
    await page.locator('nav a[href="#home"]').click();
    await page.locator('.flow-link').waitFor();
    state={active:false,snapshot:null,warning:''};
    await page.locator('#mainNav [data-group="market"] summary').click();
    await page.locator('nav a[href="#flow"]').click();
    await page.locator('#flowBoard .empty').waitFor();
    assert.equal(await leaders.count(),0);
    const close=JSON.parse(JSON.stringify(snapshot));
    close.closing=true;
    delete close.samples;
    for(const group of Object.values(close.tracked))for(const [id,row] of Object.entries(group)){
      if(!row.rank)delete group[id];
      else {delete row.trend;delete row.hits;delete row.first}
    }
    state.close=close;
    await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    await leaders.first().waitFor();
    assert.equal(await leaders.count(),10);
    assert.match(await page.locator('#flowStatus').innerText(),/收盘资金榜/);
    assert.equal(await leaders.first().locator('td').count(),5);
    assert.doesNotMatch(await page.locator('#flowBoard').innerText(),/undefined|NaN/);
    await page.goto(pathToFileURL(resolve(__dirname,'../../index.html')).href+'#flow');
    assert.match(await page.locator('#flowStatus').innerText(),/离线页/);
    assert.deepEqual(errors,[]);
    console.log('PASS: flow rankings, dropped stocks, trends, navigation, five widths and offline view.');
  }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
