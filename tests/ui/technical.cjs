const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const base='http://127.0.0.1:'+(process.env.PORT||5188)+'/';

(async()=>{
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    const p=await browser.newPage(),errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    p.setDefaultTimeout(8000);
    let scans=0,mode='failure',ids;
    await p.route('**/api/**',async route=>{
      const request=route.request();
      if(!request.url().endsWith('/api/technical'))return route.fulfill({status:503,json:{problem:'隔离外部接口'}});
      const {date,revision,decisionId,op}=request.postDataJSON();
      if(mode==='failure')return route.fulfill({status:503,json:{problem:'扫描读取失败'}});
      if(op==='refresh'){scans++;mode='running'}
      const ready=mode==='done',running=mode==='running';
      const stage={ready:true,date,indices:[{name:'测试指数',asOf:date,sub:'S2标准'}],sectors:[]};
      const sources={stage,start:{ready:true,date,missing:[ids[1]]},scan:{ready,running,date:ready?date:'2023-01-16'}};
      const rows=ids.map(id=>({id,patterns:ready?[]:null,tags:[],reason:'观察',next:'复核收盘'}));
      rows[0]={id:ids[0],volumeChange:25,stage:{phase:'S2标准',rs60:4.7},focus:{sig:'buy',sig_date:'2023-01-17',vol_ratio:1.8,pivot:20},
        start:{stage:'S4',sector:'行业甲',startDate:date,startRatio:2.76,reason:'站回五日线'},
        patterns:ready?['海龟突破']:null,tags:['watch','pullback'],funds:{net:0,inflow:4},reason:'回调确认',next:'核对关键点'};
      rows[1]={...rows[1],stage:{phase:'S4'},tags:['risk'],reason:'处于下跌阶段'};
      await route.fulfill({json:{date,revision,decisionId,rows,sources,samples:40,flowAt:date+'T14:55:00',
        warning:'资金采样不足，未覆盖全天。',scanDate:ready?date:null}});
      if(running)mode='done';
    });
    await p.goto(base+'#picks');
    await p.fill('#query','600519');
    await p.locator('#results [data-id="sh600519"]').first().waitFor();
    await p.keyboard.press('Escape');
    ids=await p.evaluate(()=>db.stocks.slice(0,41).map(s=>s.id));
    await p.click('#researchMenu');
    await p.click('.desk-directory a[href="#technical"]');
    await p.getByText('扫描读取失败').waitFor();
    assert.equal(await p.locator('#technical-tools a').count(),3);
    mode='partial';
    await p.getByRole('button',{name:'重试读取'}).click();
    const rows=p.locator('#techRows article');
    await rows.first().waitFor();
    assert.equal(scans,0);
    assert.equal(await rows.count(),40);
    await p.getByText(/加载更多 · 40/).click();
    assert.equal(await rows.count(),41);
    assert.match(await p.innerText('#techSources'),/形态扫描 待核验 · 2023-01-16/);
    assert.match(await p.innerText('#techSources'),/资金采样不足.*截至.*14:55:00/);
    assert.match(await rows.first().innerText(),/放量突破 · 2023-01-17/);
    assert.match(await rows.first().innerText(),/净流入 0 次/);
    assert.match(await rows.first().innerText(),/较前日 \+25\.00%/);
    assert.match(await rows.nth(1).innerText(),/下跌/);
    assert.doesNotMatch(await rows.nth(1).innerText(),/未入池|净流入 0 次/);
    for(const [label,id] of [['风险预警',ids[1]],['回调确认',ids[0]],['重点观察',ids[0]]]){
      await p.getByRole('button',{name:label+' 1'}).click();
      assert.equal(await rows.count(),1);
      assert.match(await rows.first().innerText(),new RegExp(id.slice(2)));
    }
    await p.fill('#techSearch','无此股票');
    await p.getByText('没有匹配的股票。').waitFor();
    await p.fill('#techSearch','行业甲');
    await rows.first().getByRole('button',{name:/分析依据/}).click();
    const detail=rows.first().locator('.tech-detail');
    assert.match(await detail.innerText(),/50 日均量.*1.80 倍/);
    assert.match(await detail.innerText(),/前 5 日均量.*2.760 倍/);
    await rows.first().getByRole('button',{name:/加入自选/}).click();
    await p.getByRole('button',{name:'补齐扫描'}).click();
    await p.getByText(/形态扫描更新中/).waitFor();
    await detail.getByText('海龟突破').waitFor();
    assert.equal(scans,1);
    assert.equal(await p.inputValue('#techSearch'),'行业甲');
    assert.equal(await rows.count(),1);
    await rows.first().getByRole('button',{name:/移出自选/}).click();
    for(const width of [1440,1080,920,760,390,360,320]){
      await p.setViewportSize({width,height:800});
      assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
    }
    await p.getByRole('link',{name:'形态扫描'}).click();
    await p.getByRole('link',{name:/收起明细/}).click();
    assert.equal(await p.inputValue('#techSearch'),'行业甲');
    await detail.getByRole('button',{name:'个股投研'}).click();
    await p.waitForURL('**/#lab');
    await p.goto(base+'#technical-'+ids[0]);
    await rows.first().waitFor();
    assert.equal(await p.inputValue('#techSearch'),ids[0].slice(2));
    assert.equal(await rows.count(),1);
    await p.goto(base+'#technical-sh000000');
    await p.getByText(/未列入本期已核验/).waitFor();
    assert.deepEqual(errors,[]);
    console.log('PASS: technical candidates, filters, stale data, evidence, watchlist, refresh, tools, mobile and research');
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
