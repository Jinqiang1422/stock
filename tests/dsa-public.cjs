const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
 if(process.env.PORT!=='5219'||process.env.DSA_PUBLIC_TEST!=='1')throw Error('isolated preview only');
 const b=await chromium.launch({channel:'msedge',headless:true});
 const p=await b.newPage({viewport:{width:390,height:824}}),base='http://127.0.0.1:5219/',errors=[];
 p.setDefaultTimeout(35000);p.on('pageerror',e=>errors.push(e.message));
 const check=async()=>{assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert.deepEqual(errors,[])};
 try{
 await p.goto(base+'#desk-screen-sz000001');await p.getByText(/预览仅在内存保存/).waitFor();
 await p.selectOption('[data-choice]','balanced_alpha');await p.click('[data-do=screen]');
 await p.getByText('逐股因子与风险',{exact:true}).click();await check();
 await p.click('[data-do=history]');await p.click('[data-do=detail]');
 await p.getByText('逐股因子与风险',{exact:true}).waitFor();
 assert.equal(await p.locator('a[href^="#desk-deep"]').count(),0);await check();
 for(const op of ['industry','funds','cost','dragon']){
   const result=await p.evaluate(async op=>{
     const res=await fetch('/api/dsa',{method:'POST',headers:{'X-Local':'1','Content-Type':'application/json'},
       body:JSON.stringify({date:db.date,revision:db.revision,decisionId:db.decisionId,group:'chips',id:'sz000001',op})});
     if(!res.ok)throw Error('筹码后台查询失败 '+op+' '+res.status);
     return res.json();
   },op);
   if(op==='industry')assert.ok(result.covered>0);
   else if(op==='cost')assert.ok(result.estimate?.avg_cost>0);
   else assert.ok(Array.isArray(result.rows));
   console.log(op,'OK');
 }
 }catch(e){console.log('errors',errors,await p.locator('#deskBody [role=status]').allTextContents(),(await p.locator('#deskBody [data-out]').allTextContents()).join('').slice(0,100));throw e}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
