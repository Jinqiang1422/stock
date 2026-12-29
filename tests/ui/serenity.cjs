const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');

(async()=>{
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    const page=await browser.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(5000);
    let feed={accounts:[{account:'aleabitoreddit',name:'Serenity',checkedAt:'2026-04-20T12:30:00+08:00',pending:1,count:2},
      {account:'WJWYZTB',name:'乌江望月',checkedAt:new Date().toISOString(),pending:0,count:1}],posts:[]};
    const post={account:'aleabitoreddit',time:'2026-04-20T03:00:00Z',url:'https://x.com/aleabitoreddit/status/123',
      type:'回复',summary:'<b>测试观点</b>',analysis:'测试分析',ids:['sh600000'],evidence:['https://www.sse.com.cn/']};
    feed.posts.push(post,{...post,ids:[],summary:'无关联'},
      {...post,account:'WJWYZTB',url:'https://x.com/WJWYZTB/status/125',summary:'第二个账号',ids:['sz002045']});
    await page.route('**/api/**',r=>r.request().url().endsWith('/api/serenity')&&feed?
      r.fulfill({json:feed}):r.fulfill({status:503,json:{problem:'测试隔离'}}));
    await page.goto('http://127.0.0.1:'+(process.env.PORT||5188)+'/#serenity');
    await page.waitForSelector('.sx-post');
    assert.match(await page.innerText('#sxProblem'),/待核对 1/);
    assert.equal(await page.locator('.sx-post h2 b').count(),0);
    assert.match(await page.innerText('.sx-meta'),/11:00/);
    for(const width of [320,390,850,1080,1440]){
      await page.setViewportSize({width,height:800});
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
    }
    assert.equal(await page.locator('.sx-post').count(),3);
    await page.click('[data-account="WJWYZTB"]');
    assert.equal(await page.locator('.sx-post').count(),1);
    assert.equal(await page.locator('.sx-meta a').first().getAttribute('href'),'https://x.com/WJWYZTB');
    assert.equal(await page.locator('#sxProblem').isVisible(),false);
    assert.equal(await page.locator('[data-sx="sz002045"]').count(),1);
    await page.click('[data-sx="sz002045"]');
    await page.click('[data-account="aleabitoreddit"]');
    assert.equal(await page.locator('[data-sx="sz002045"]').count(),0);
    assert.equal(await page.locator('.sx-post').count(),2);
    await page.click('#sxRelated');
    assert.equal(await page.locator('.sx-post').count(),1);
    await page.click('[data-sx]');
    await page.click('.sx-stocks .star');
    await page.waitForSelector('.sx-stocks .star[aria-pressed=true]');
    feed.posts.unshift({...post,summary:'补入的新记录'});
    feed.accounts[0].count++;
    await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    await page.waitForSelector('.sx-post h2:text("补入的新记录")');
    assert.equal(await page.locator('.sx-post').count(),2);
    assert.equal(await page.locator('.sx-stocks .star[aria-pressed=true]').count(),2);
    await page.click('#sxSelected');
    assert.equal(await page.locator('.sx-post').count(),3);
    await page.click('[data-account=""]');
    assert.equal(await page.locator('.sx-post').count(),4);
    feed=null;
    await page.click('#sxReload');
    await page.waitForSelector('#sxProblem:text("保留上次结果")');
    await page.locator('.sx-stocks .stocklink').first().click();
    await page.waitForSelector('#studyEvidence [data-evidence="sh600000"]');
    await page.goto(pathToFileURL(resolve(__dirname,'../../index.html')).href+'#serenity');
    await page.waitForSelector('#sxChecked:text("离线页")');
    assert.deepEqual(errors,[]);
    console.log('PASS Serenity filters, watch, refresh, recovery, research, offline and five widths');
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
