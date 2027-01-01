const {chromium}=require('playwright');
const {readFileSync}=require('node:fs');
const assert=require('node:assert/strict');
(async()=>{
  const {run}=await import('../../src/dsa/alarms.mjs');
  const {createBridge}=await import('../../src/dsa/bridge.mjs');
  const bridge=createBridge(),browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    const p=await browser.newPage({viewport:{width:390,height:830}}),errors=[];
    p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(16000);
    const id='sh600000',day='2026-12-31',stock={id,name:'模拟样本'},calls=[];
    let state;
    await p.exposeFunction('send',(op,input={})=>{
      calls.push(op);
      return run({op,input,storage:key=>({load:async()=>key==='dsa-alarms'?state:null,save:async s=>{state=s}}),
        now:()=>day+'T10:00:00',stocks:new Map([[id,stock]]),snapshot:{date:'2026-12-30'},
        flow:{live:()=>({phase:'active',tape:{day,stocks:{[id]:{price:12,lots:50,previous:10,time:'09:59:58',name:'模拟样本'}}}})},
        python:(operation,payload)=>bridge.call('alarms',operation,payload)});
    });
    await p.setContent('<section id="el"></section>');
    const studio=readFileSync('public/studio.js','utf8');
    const helpers=studio.slice(studio.indexOf('const dTable='),studio.indexOf('const dPct='));
    await p.addScriptTag({content:helpers+`const control=new AbortController();
      const esc=x=>String(x).replaceAll('&','&amp;').replaceAll('<','&lt;');
      window.setInterval=(fn,ms)=>{window.poll=fn;return ms};window.clearInterval=()=>{window.poll=null};\n`+
      readFileSync('public/dsa/alarms.js','utf8')+`({el:document.querySelector('#el'),id:'sh600000',call:send,signal:control.signal,
      db:{stocks:[{id:'sh600000',name:'模拟样本'}]},saved:new Set(['sh600000']),esc,code:s=>s.slice(2),dCard,dTable,dNote,dMetrics,deskStock:esc})`});
    await p.selectOption('[name=scope]','watch');
    await p.click('button[value=test]');await p.getByText('模拟命中',{exact:true}).waitFor();
    assert.equal(state,undefined);
    await p.click('button[value=create]');await p.click('[data-op=enable]');await p.locator('[data-op=pause]').waitFor();
    await p.evaluate(()=>window.poll());assert.equal(state.history.length,1);
    await p.click('[data-op=last]');await p.getByText('本地触发',{exact:true}).waitFor();
    await p.click('[data-op=pause]');await p.locator('[data-op=enable]').waitFor();
    await p.evaluate(()=>window.poll());assert.equal(calls.filter(x=>x==='watch').length,1);
    p.once('dialog',d=>d.accept());await p.click('[data-op=remove]');
    await p.getByText('已删除本地规则。',{exact:true}).waitFor();assert.equal(state.rules.length,0);
    assert.equal(await p.evaluate(()=>{control.abort();return window.poll}),null);
    assert.deepEqual(errors,[]);console.log('PASS 390px 页面，模拟、暂停保存、启用、轮询、自选本地触发、暂停、删除、离页停止');
  }finally{bridge.close();await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
