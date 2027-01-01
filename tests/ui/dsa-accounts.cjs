const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {spawnSync}=require('node:child_process');
(async()=>{
  const {run}=await import('../../src/dsa/accounts.mjs');
  const snapshot={date:'2026-12-31',strategy:{cap:15}};
  const stocks=new Map([['sh600000',{name:'合成',close:12,pct:1,sector:'银行'}]]);
  let state;
  const storage=()=>({load:async()=>state,save:async s=>{state=s}});
  const python=async(op,payload)=>{
    const code="import sys,json; sys.path[:0]=['integrations/dsa','research/dsa-upstream']; import accounts; print(json.dumps(accounts.run(*json.load(sys.stdin))))";
    const p=spawnSync('data/dsa/venv/Scripts/python.exe',['-B','-X','utf8','-c',code],{encoding:'utf8',input:JSON.stringify([op,payload])});
    assert.equal(p.status,0,p.stderr);return JSON.parse(p.stdout);
  };
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    const p=await browser.newPage({viewport:{width:390,height:860}}),errors=[];
    p.setDefaultTimeout(15000);
    p.on('pageerror',e=>errors.push(e.message));
    await p.exposeFunction('send',(op,input)=>run({op,input,snapshot,stocks,storage,python,preview:true}));
    const studio=readFileSync('public/studio.js','utf8');
    const helpers=studio.slice(studio.indexOf('const dTable='),studio.indexOf('const dPct='));
    await p.setContent('<div id="el"></div>');
    await p.addScriptTag({content:helpers+`const esc=x=>String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');\n`+
      readFileSync('public/dsa/accounts.js','utf8')+'({el:document.querySelector("#el"),call:send,signal:new AbortController().signal,esc,dTable,dCard,dNote,dMetrics})'});
    const create=p.locator('form[data-op=create]'),confirm=p.locator('[data-confirm]');
    await create.locator('input').fill('<b>合成</b>');await create.locator('button').click();
    await p.locator('[data-cancel]').click();assert.equal(state,undefined);
    await create.locator('input').fill('<img src=x>');await create.locator('button').click();
    await confirm.click();
    const cash=p.locator('form[data-op=initial]');await cash.locator('[name=amount]').fill('5000');
    await cash.locator('button').click();await confirm.click();
    await p.locator('[data-tab=edit]').click();
    const csv=p.locator('form[data-op=csv]');
    await csv.locator('[type=file]').setInputFiles({name:'test.csv',mimeType:'text/csv',buffer:Buffer.from('日期,交易方向,证券代码,成交股数,成交价,流水号,手续费,印花税\n20261231,买入,600000,100,10,001,5,0')});
    await csv.locator('button').click();await confirm.click();
    await p.getByText(/导入完成/).waitFor();assert.equal(state.accounts[0].events.length,2);
    for(const tab of ['risk','history','flow','hold'])await p.locator(`[data-tab=${tab}]`).click();
    assert.equal(await p.locator('img').count(),0);assert.deepEqual(errors,[]);
    console.log('PASS 独立页面，窄屏、取消、开户、初始化、CSV 解析与确认、风险和净值切换');
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
