const {chromium}=require('playwright');
const assert=require('node:assert/strict');

(async()=>{
  const {pageFor}=await import('../../src/dashboard.mjs');
  const {holdingVerdict}=await import('../../src/holding-verdict.mjs');
  const date='2026-12-16',data={date,targetDate:'2026-12-17',stocks:[],indices:[],schedule:[],picks:[]};
  const {html}=await pageFor({payload:{DATA:JSON.stringify(data),TEST:'null'}});
  const rows=['sh600000','sz000001'].map((id,i)=>({
    id,name:i?'样本乙':'样本甲',qty:200,available:i?0:100,cost:10,upper:11,lower:9.5,bought:date,
    quote:{time:date+'T10:05:01',price:9.45},mark:{date,time:'10:05:01',price:9.45},
    observation:{key:id,held:i?1:3,plan:{reason:i?'乙的计划':'甲的计划',days:4,invalid:'收盘跌破前低 <img src=x>'}}
  }));
  const trades=rows.map(({id,name})=>({id,name,side:'buy',date,price:10,qty:100,fee:0,balance:200,roundKey:id,reason:name+'的当时理由'}));
  const book={asOf:date+'T10:05:02',rows,trades,active:true,bound:true,summary:{}};
  const market={date,industry:'银行',trend:true,hot:true,flow:'大单净流入上榜 <script>bad()</script>',technical:'x'.repeat(190)};
  const b=await chromium.launch({channel:'msedge',headless:true});
  try{
    const page=await b.newPage(),errors=[];
    page.setDefaultTimeout(5000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.clock.install();
    await page.route('**/*',route=>{
      const path=new URL(route.request().url()).pathname;
      if(path==='/')return route.fulfill({body:html,contentType:'text/html'});
      if(path==='/api/positions'){
        assert.equal(route.request().postDataJSON().op,'status');
        const portfolio=structuredClone(book);
        for(const [i,p] of portfolio.rows.entries())p.verdict=holdingVerdict(p,{portfolio,evidence:i?null:market});
        return route.fulfill({json:portfolio});
      }
      return route.fulfill({json:{phase:'closed',now:book.asOf}});
    });
    await page.goto('http://localhost/#holdings');
    const a=page.locator('[data-stock="sh600000"].holdingFocus'),other=page.locator('[data-stock="sz000001"].holdingFocus');
    const verdict=a.locator('.holdingVerdict');
    assert.match(await verdict.innerText(),/操作复核.*止损.*可卖 100 股[\s\S]*下一条件[\s\S]*失效条件.*收盘跌破前低 <img src=x>/);
    assert.match(await other.locator('.holdingVerdict').innerText(),/暂不可执行.*T\+1/);
    assert.match(await other.locator('.holdingVerdict summary').innerText(),/5 分钟线待确认.*行业待核实.*资金待核实/);
    await a.getByText('操作记录与消息',{exact:true}).click();
    await verdict.locator('summary').click();
    assert.match(await a.locator('.holdingTrades').innerText(),/样本甲的当时理由/);
    assert.match(await verdict.innerText(),/甲的计划[\s\S]*银行.*大单净流入上榜 <script>/);
    assert.doesNotMatch(await other.textContent(),/甲的计划|大单净流入上榜/);
    assert.equal(await verdict.locator('img,script').count(),0);
    for(const width of [1280,901,850,390,360]){
      await page.setViewportSize({width,height:840});
      const fit=await page.locator('.holdingsTable .scroll, .holdingVerdict, .holdingVerdict details[open]').evaluateAll(nodes=>nodes.every(n=>n.scrollWidth<=n.clientWidth+1));
      assert.ok(fit,'持仓复核溢出 '+width);
    }
    book.active=false;book.asOf='2026-12-19T10:05:02';
    await page.clock.fastForward(16000);
    await verdict.getByText(/休市/).first().waitFor();
    assert.doesNotMatch(await verdict.innerText(),/考虑退出|大单净流入上榜/);
    assert.ok(await a.locator('.holdingTrades').isVisible());
    assert.ok(await verdict.locator('details[open]').isVisible());
    assert.match(await a.locator('.holdingLast').innerText(),/样本甲的当时理由/);
    assert.deepEqual(errors,[]);
    console.log('持仓复核通过：分股、触价、可卖限制、文本转义、窄屏、休市刷新与交易记录保留。');
  }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
