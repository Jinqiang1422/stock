const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const url='http://127.0.0.1:'+(process.env.PORT||5218)+'/';
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
  const p=await browser.newPage({viewport:{width:1320,height:980}}),errors=[];
  p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(8000);
  const manual=[];
  p.on('request',r=>{if(/\/api\/(studio|dsa|ai-screen|strong-start|technical|aistock4a|sequoia)$/.test(r.url()))manual.push(r.url())});
  const res=p.waitForResponse(r=>r.url().endsWith('/api/decisions')&&r.ok());
  await p.goto(url);const data=await (await res).json();
  const board=p.locator('#decisionBoard');await board.locator('.sb-info').waitFor();
  assert.equal(data.preview,true);assert.ok(data.watch.length<=5);
  assert.equal(await board.locator('article').count(),new Set([...data.plan,...data.watch].map(r=>r.id)).size);
  assert.deepEqual(manual,[]);
  assert.equal(await board.locator('.sb-verdict strong').innerText(),data.verdict);
  assert.equal(await p.locator('#sectionNav a,#viewNav a').count(),0);
  assert.ok(await p.locator('#marketDetails #checkpoints').isHidden());
  assert.equal(await p.locator('.decision').count(),0);
  assert.equal(await board.locator('a[href="#picks"]').count(),1);
  assert.equal(await board.locator('.sb-head').count(),Number(!!data.plan.length)+Number(!!data.watch.length));
  assert.equal(((await board.innerText()).match(/新仓上限/g)||[]).length,Number(!data.blocked&&Number.isFinite(data.cap)));
  assert.equal(await board.locator('.sb-info summary').innerText(),'自动筛选依据');
  assert.ok(await p.locator('#marketDetails .breadth').isHidden());
  for(const r of [...data.plan,...data.watch]){
    const card=board.locator(`[data-symbol="${r.id}"]`);
    assert.equal(await card.locator('.sb-label').innerText(),r.label);
    assert.ok((await card.locator('.sb-reason').innerText()).includes(r.reason[0]));
    assert.equal(await card.locator('.sb-next').innerText(),r.next);
    assert.equal(await card.locator('details[open]').count(),0);
  }
  console.log(data.funnel,data.plan.map(r=>[r.name,r.label]),data.watch.map(r=>[r.name,r.label]),data.missing);
  if(process.env.B_SCREEN)await p.screenshot({path:'research/dsa-check/B-home.png'});
  await board.locator('.sb-info summary').click();await board.getByText(/近 7 日已查 X 账号/).waitFor();
  for(const width of [320,390,768,980,1440]){
    await p.setViewportSize({width,height:820});assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
    assert.equal(await p.locator('.heading .stamp:visible,.sb-close-date:visible').count(),1);
  }
  const first=data.watch[0]??data.plan[0];
  if(first){
    const stock=board.locator(`[data-symbol="${first.id}"]`);
    await stock.locator('summary').click();await stock.getByRole('link',{name:'技术明细'}).waitFor();
    await stock.locator('.star').click();await p.click('#mainNav a[href="#watch"]');
    await board.locator(`[data-proof="mine-${first.id}"]`).waitFor({state:'attached'});
    assert.equal(await board.locator(`[data-symbol="${first.id}"]`).count(),1);
    await p.locator(`[data-watch="${first.id}"] .star`).click();
    await board.locator('.sb-info').waitFor();assert.equal(await board.locator('[data-proof^="mine-"]').count(),0);
    if(data.watch.length)assert.equal(await board.locator(`[data-symbol="${first.id}"]`).count(),1);
  }
  await p.route('**/api/decisions',r=>r.fulfill({json:{...data,plan:[],watch:[],blocked:'策略待核验',verdict:'策略待核验'}}));
  await p.goto(url);await board.locator('.sb-verdict strong').filter({hasText:'策略待核验'}).waitFor();
  assert.equal(await board.locator('.sb-head,article').count(),0);
  assert.doesNotMatch(await board.innerText(),/新仓上限|强势行业试仓/);
  await p.route('**/api/decisions',r=>r.fulfill({status:409,json:{problem:'过期'}}));
  await p.reload();await board.getByText(/请勿沿用过期结论/).waitFor();
  assert.equal(await board.locator('article').count(),0);assert.deepEqual(errors,[]);
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
