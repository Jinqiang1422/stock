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
 await p.locator('[data-run]').waitFor(); console.log('picks',await p.locator('[data-out] tbody').first().locator('tr').count());
 await p.getByText('逐股因子与风险',{exact:true}).click();await check();
 await p.click('[data-do=history]');await p.click('[data-do=detail]');await p.click('[data-run]');
 await p.waitForSelector('#pool');assert.equal(await p.inputValue('#mode'),'local');assert.equal(await p.inputValue('#pool'),'batch');
 await p.fill('#count','2');await p.click('[data-op=start]');await p.locator('[data-op=save]').nth(1).waitFor();await check();console.log('local reports OK');
 await p.click('[data-op=save]');await p.uncheck('#mine');await p.waitForSelector('[data-history] [data-op=delete]');
 for(const type of ['md','png']){const event=p.waitForEvent('download');await p.locator(`[data-history] [data-op=${type}]`).first().click();const dl=await event;assert.equal(await dl.failure(),null);console.log(type,'OK')}
 await p.locator('[data-history] [data-op=track]').first().click();
 await p.getByText(/尚未保存。请核对动作/).waitFor();assert.match(await p.inputValue('[name=thesis]'),/收盘/);
 assert.equal(await p.inputValue('[name=score]'),'');await check();console.log('draft OK');
 const id=p.url().split('-').at(-1);
 await p.goto(base+'#desk-deep-'+id);await p.waitForSelector('#pool');await p.selectOption('#pool','');await p.click('[data-op=start]');
 await p.locator('[data-jobs] [data-op=save]').nth(2).waitFor();await p.locator('[data-jobs] [data-op=save]').first().click();
 await p.locator('[data-compare] summary').click();assert.equal(await p.locator('[data-diff] article').count(),2);await check();console.log('compare OK');
 await p.goto(base+'#desk-chips-sz000001');
 for(const [op,text] of [['industry','同日收盘匹配'],['funds','最新连续净流入'],['cost','估算均价'],['dragon','最近上榜']]){
 await p.click(`[data-op=${op}]`);await p.locator('[data-out]').filter({hasText:text}).waitFor();await check();console.log(op,'OK')}
 }catch(e){console.log('errors',errors,await p.locator('#deskBody [role=status]').allTextContents(),(await p.locator('#deskBody [data-out]').allTextContents()).join('').slice(0,100));throw e}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
