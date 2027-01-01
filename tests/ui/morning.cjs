const {chromium}=require('playwright');
const assert=require('node:assert/strict');

(async()=>{
 const {pageFor}=await import('../../src/dashboard.mjs');
 const day='2026-12-31',data={date:day,targetDate:'2027-01-04',stocks:[],indices:[],schedule:[],picks:[]};
 const {html}=await pageFor({payload:{DATA:JSON.stringify(data),TEST:'null'}});
 const event={title:'业绩预告 <img src=x>',url:'https://www.cninfo.com.cn/test',source:'示例',date:day,
  publishedAt:null,observedAt:day+'T09:12:23',observedUrl:'https://www.sse.com.cn/test',fetchedAt:day+'T09:20:03',
  scope:'公司直接影响',kind:'待核实',view:'预计同比增长',hypothesis:'订单增长',impact:'利润待核实',
  support:'订单',counter:'回款未确认',priced:'未知',confidence:'低',advice:'持有观察',invalid:'订单取消',next:'核对财报'};
 const row={id:'sz000001',name:'示例',cost:9.1234,qty:200,available:100,price:null,previous:10,previousDate:'2026-12-30',
  daily:null,floating:null,dailyRealized:0,realized:50,held:3,weight:null,upper:10.03,lower:8.67,
  plan:{days:5,reason:'客户扩产',invalid:'取消合同'},conclusion:'待核实',advice:'观察，不足以形成操作建议',
  basis:'盘口待核实',invalid:'公告更正',next:'观察量价',events:[event,{...event,url:'javascript:alert(1)',observedUrl:null}]};
 const morning={state:'closed',message:'今日休市',nextDay:'2027-01-04',report:null};
 const archive={day,replay:true,start:'2026-12-30T09:20:00',cutoff:day+'T09:20:00',generatedAt:day+'T09:20:04',
   summary:['系统风险待核实'],missing:['盘口'],rows:[row]};
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
  const page=await browser.newPage();
  page.setDefaultTimeout(4000);
  await page.clock.install();
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
   const path=new URL(route.request().url()).pathname;
   if(path==='/')return route.fulfill({body:html,contentType:'text/html'});
   if(path==='/api/positions'){
    const input=route.request().postDataJSON();
    if(input.op==='morning-history'){
      assert.equal(input.day,day);
      return route.fulfill({json:archive});
    }
    assert.equal(input.op,'status');
    return route.fulfill({json:{asOf:'2027-01-01T10:00:00',rows:[],trades:[],summary:{},bound:true,morning}});
   }
   return route.fulfill({json:{phase:'closed',now:'2027-01-01T10:00:00'}});
  });
  await page.goto('http://localhost/#holdings');
  const panel=page.locator('#morning');
  assert.match(await panel.innerText(),/休市.*2027-01-04/);
  const newRow={...row,name:'新持仓',id:'sh600000',pending:'待核查',events:[]};
  morning.archive={day,replay:true};
  morning.report={day:'2027-01-01',rows:[newRow],summary:[],missing:[]};
  await page.clock.fastForward(16000);
  await panel.locator(':scope > summary').click();
  assert.match(await panel.innerText(),/新持仓 600000/);
  assert.doesNotMatch(await panel.innerText(),/示例 000001/);
  await panel.locator('#morningHistory').click();
  await page.locator('#morningArchive .morningEvent').first().waitFor();
  assert.match(await page.locator('#morningArchive').innerText(),/示例 000001/);
  await page.keyboard.press('Escape');
  morning.state='changed';
  morning.report={...archive,replay:false,rows:[row,newRow]};
  await page.clock.fastForward(16000);
  await panel.locator('table').waitFor();
  assert.deepEqual(await panel.locator('[data-stock]').evaluateAll(els=>els.map(e=>e.dataset.stock)),[row.id,newRow.id]);
  assert.match(await panel.innerText(),/系统风险待核实[\s\S]*示例 000001/);
  assert.match(await panel.innerText(),/0\.00 \/ \+50\.00/);
  assert.equal(await panel.locator('[data-label="浮动盈亏"]').innerText(),'—');
  assert.match(await panel.innerText(),/取消合同/);
  await panel.locator('details summary').first().click();
  assert.match(await panel.innerText(),/发布 待核实.*索引可见 2026-12-31 09:12:23/);
  assert.match(await panel.innerText(),/回款未确认/);
  assert.equal(await panel.locator('img').count(),0);
  assert.deepEqual(await panel.locator('a').evaluateAll(links=>links.map(a=>a.href)),[event.url,event.observedUrl]);
  morning.message='休市，稍后核查';
  await page.clock.fastForward(16000);
  await panel.getByText(/休市，稍后核查/).waitFor();
  await panel.getByText('回款未确认').first().waitFor();
  for(const width of [1280,375]){
   await page.setViewportSize({width,height:850});
   assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth&&el.querySelector('.scroll').scrollWidth<=el.querySelector('.scroll').clientWidth));
  }
  Object.assign(row,{price:10.12,quoteTime:day+'T09:19:58',quoteSource:'竞价样本',floating:199.32,daily:24});
  await page.clock.fastForward(16000);
  await panel.getByText('09:19:58 · 竞价样本').waitFor();
  assert.equal(await panel.locator('[data-label="浮动盈亏"]').textContent(),'+199.32');
  assert.equal(await panel.locator('[data-label="当日盈亏"]').textContent(),'+24.00');
  assert.deepEqual(errors,[]);
  console.log('09:20 休市、历史回放、盈亏、原文链接、刷新及窄屏渲染通过');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
