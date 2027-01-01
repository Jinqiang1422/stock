const {chromium}=require('playwright');
const {readFileSync}=require('node:fs');
const assert=require('node:assert/strict');
(async()=>{
  const {run}=await import('../../src/dsa/channels.mjs');
  const {createBridge}=await import('../../src/dsa/bridge.mjs');
  const bridge=createBridge(),browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    const p=await browser.newPage({viewport:{width:390,height:830}}),errors=[],requests=[],calls=[];
    p.setDefaultTimeout(18000);p.on('pageerror',e=>errors.push(e.message));
    await p.route('**/*',route=>{requests.push(route.request().url());return route.abort()});
    const id='sh600000',date='2026-12-31',stock={id,name:'模拟样本',close:11,previous:10,pct:10,traded:true,
      sector:'<img src="https://bad.invalid">',amountYuan:2e8};
    await p.exposeFunction('queryLocal',(op,input)=>{
      calls.push(op);
      return run({op,input,stocks:new Map([[id,stock]]),snapshot:{date},now:()=>date+'T15:20:00',preview:true,
        diagnostics:()=>({worker:bridge.status()}),python:(operation,payload)=>bridge.call('channels',operation,payload)});
    });
    await p.setContent('<main class="desk"><section id="el" class="dsa"></section></main>');
    await p.addStyleTag({content:readFileSync('public/style.css','utf8')});
    const studio=readFileSync('public/studio.js','utf8');
    const helpers=studio.slice(studio.indexOf('const dTable='),studio.indexOf('const dPct='));
    await p.addScriptTag({content:helpers+`const esc=x=>String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');\n`+
      readFileSync('public/dsa/channels.js','utf8')+`({el:document.querySelector('#el'),id:'sh600000',call:queryLocal,signal:new AbortController().signal,
        db:{date:'2026-12-31',stocks:[{id:'sh600000'}]},esc,code:s=>s.slice(2),dCard,dNote})`});
    assert.deepEqual(calls,[]);
    await p.click('[data-preview] button');await p.getByText('公开消息 · 未发送').waitFor();
    assert.equal(await p.locator('details').count(),6);
    await p.locator('summary').filter({hasText:'邮件'}).click();
    assert.match(await p.locator('details[open] pre').textContent(),/<html/);
    assert.equal(await p.locator('iframe,img,[data-output] style').count(),0);
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await p.fill('[name=symbol]','000000');await p.click('[data-preview] button');
    await p.getByText('请输入收盘快照中存在的六位股票代码。').waitFor();assert.equal(await p.locator('details').count(),0);
    for(const [label,answer] of [['行情','收盘 11.00 元'],['研究','日线不足'],['市场复盘','有效成交'],['历史报告','不读取正式'],
      ['批量研究','不在收盘快照中'],['任务状态','在途任务'],['帮助','本机命令帮助']]){
      await p.getByRole('button',{name:label,exact:true}).click();await p.click('[data-chat] button.primary');
      await p.locator('[data-log] article:first-child').filter({hasText:answer}).waitFor();
    }
    assert.equal(await p.locator('img').count(),0);
    await p.fill('[name=text]','/history clear');await p.press('[name=text]','Enter');
    await p.locator('[data-log] > p').filter({hasText:'六位股票代码'}).waitFor();
    await p.click('[type=reset]');assert.equal(await p.locator('[data-log]').innerText(),'');
    assert.deepEqual(calls,['preview',...Array(8).fill('command')]);
    assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
    console.log('PASS 390px · 六渠道、邮件源码、七个命令示例、拒绝会话清除、清空本页、零网络请求');
  }finally{bridge.close();await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
