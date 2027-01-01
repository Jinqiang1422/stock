const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const base='http://127.0.0.1:'+(process.env.PORT||5188)+'/';
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
 const p=await browser.newPage({viewport:{width:390,height:850}}),errors=[];
 p.setDefaultTimeout(23000);p.on('pageerror',e=>errors.push(e.message));
 const posts=[];p.on('request',r=>{if(r.url().endsWith('/api/dsa'))posts.push(r.postDataJSON().op)});
 await p.goto(base);await p.locator('#decisionBoard').waitFor();assert.deepEqual(posts,[]);
 for(const [key,target,selector] of [['accounts','holdings','#portfolio'],['chips','watch','#decisionBoard'],['alarms','watch','#decisionBoard']]){
   assert.equal(await p.evaluate(key=>Object.hasOwn(db.researchModules,key),key),false);
   for(const suffix of ['','-sz300628']){
     await p.goto(base+'#desk-'+key+suffix);
     await p.waitForURL('**/#'+target);await p.locator(selector).waitFor();
     assert.equal(await p.locator('#deskBody').count(),0);
   }
 }
 assert.deepEqual(posts,[]);
 const retired=await p.evaluate(async()=>{
   const res=await fetch('/api/dsa',{method:'POST',headers:{'X-Local':'1','Content-Type':'application/json'},
     body:JSON.stringify({date:db.date,revision:db.revision,decisionId:db.decisionId,group:'alarms',op:'status'})});
   return res.status;
 });
 assert.equal(retired,400);
 const pages={health:'#doctor',screen:'[data-choice]',rotation:'#symbolCheck',decisions:'#evaluate',feeds:'#indicator',channels:'.d-card'};
 for(const [key,sel] of Object.entries(pages)){
   await p.goto(base+'#desk-'+key+'-sh600000');await p.waitForSelector('#deskBody.dsa');
   const body=p.locator('#deskBody');
   try{await body.locator(sel).first().waitFor({state:'attached'})}catch(e){console.log(key,(await body.innerText()).slice(0,85));throw e}
   assert.equal(await p.locator('a[href^="#desk-accounts"],a[href^="#desk-chips"],a[href^="#desk-alarms"]').count(),0);
   if(key==='health'){await p.click('#doctor');await p.locator('#providers table').first().waitFor()}
   if(key==='rotation'){await p.click('#symbolCheck button');await p.locator('#symbolInfo').filter({hasText:'XSHG'}).waitFor()}
   if(key==='screen'){assert.equal(await p.locator('[data-choice] option').count(),12);await p.selectOption('[data-choice]','volume_breakout');await p.click('[data-do=history]');await p.getByText('历史查询').first().waitFor()}
   if(key==='decisions'){
     await p.locator('details summary').first().click();await p.fill('[name=score]','70');await p.fill('[name=source]','隔离验证');await p.fill('[name=thesis]','测试预览，不写账');await p.fill('[name=support]','公开试例');
     await p.click('[value=preview]');await p.locator('[data-preview] table').first().waitFor();
     if(process.env.PORT==='5219'){
       await p.click('[value=save]');await p.locator('[data-history] summary').first().waitFor();await p.click('#evaluate');await p.locator('[data-eval] table').first().waitFor();assert.match(await p.locator('[data-eval]').innerText(),/未成熟/);
     }
   }
   for(const width of [390,1280]){await p.setViewportSize({width,height:850});assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),key+' overflow '+width)}
   await p.setViewportSize({width:390,height:850});console.log('PASS',key);
 }
 assert.ok(!posts.some(x=>['start','probe','rerank','confirm'].includes(x)));assert.deepEqual(errors,[]);
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
