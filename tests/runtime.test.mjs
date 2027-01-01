import {archive,evaluate} from '../src/research-history.mjs';
import {createStudio} from '../src/studio.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,cp,mkdir,rm,readFile,writeFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {once} from 'node:events';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createServer} from 'node:net';
import {setTimeout as wait} from 'node:timers/promises';
import {requestCache,revision} from '../src/snapshots.mjs';
import {priceIndex} from '../src/review.mjs';
import {closeRows,closeBatch} from '../src/market.mjs';
import {alignBars} from '../src/strategy.mjs';
import market from './fixtures/market.mjs';

test('parallel misses share one load and errors do not poison future requests',async()=>{
  const get=requestCache(2);
  let attempts=0;
  const load=async()=>{if(++attempts===1)throw Error('unavailable');return 42};
  const failed=await Promise.allSettled(Array.from({length:100},()=>get('A',load)));
  assert.equal(failed.filter(r=>r.status==='rejected').length,100);
  assert.equal(attempts,1);
  assert.equal(await get('A',load),42);
  assert.equal(await get('A',load),42);
  assert.equal(attempts,2);
});
test('bounded cache respects access order, expiration and concurrent load limit',async()=>{
  const get=requestCache(2);
  let n=0;
  const load=()=>++n;
  const jobs=[get('A',load),get('B',load)];
  await assert.rejects(get('C',load),/请求过多/);
  await Promise.all(jobs);
  assert.equal(await get('A',load),1);
  await get('C',load);
  assert.equal(await get('B',load),4);
  const expired=requestCache(1,0);
  assert.equal(await expired('X',load),5);
  assert.equal(await expired('X',load),6);
});
test('simulation indexes only symbols requested and leaves the input unchanged',()=>{
  const row=['2026-12-15',12],series=new Map([['A',[row]],['unused',null]]);
  const index=priceIndex(series);
  assert.equal(index('A').get(row[0]),row);
  assert.equal(index('A'),index('A'));
  assert.equal(index('missing').size,0);
  assert.equal(series.size,2);
});
test('逐股核验日期、盘后时刻、收盘和成交，重试仅限失败批次',async()=>{
  const date='2026-12-28';
  const values=[{SECURITY_CODE:'920000',SECURITY_NAME_ABBR:'样本',TRADE_DATE:date,
    CLOSE_PRICE:11,CHANGE_RATE:10,FREE_SHARES_A:50000,PE_TTM:10,BOARD_NAME:'测试'}];
  const quote=(patch={})=>{
    const q=Object.assign(Array(33).fill(''),{1:10,2:10,3:11,4:11,5:9,8:1205,9:12345.67,30:date,31:'15:00:01'},patch);
    return 'var hq_str_bj920000="'+q.join(',')+'";';
  };
  let calls=0;
  const [s]=await closeBatch(values,date,async()=>new Response(++calls===1?'':quote()));
  assert.equal(calls,2);
  assert.equal(s.turn,2.41);assert.equal(s.amountYuan,12345.67);
  assert.equal(s.sector,'测试');assert.equal(s.volume,1205);
  const bars=[[date,10,11,11,9,12,null,null,8]];
  const last=alignBars(bars,s,date).at(-1);
  assert.equal(last[5],12.05);assert.equal(last[8],10);assert.equal(bars[0][8],8);
  for(const patch of [{30:'2026-12-25'},{31:'14:59:59'},{3:10},{2:9},{8:''},{5:12},{9:-1}]){
    assert.throws(()=>closeRows(values,quote(patch),date));
  }
  assert.throws(()=>closeRows(values,quote()+quote(),date));
  assert.throws(()=>alignBars(bars,{...s,volume:120500},date));
  const [paused]=closeRows([{...values[0],CHANGE_RATE:0}],quote({1:0,2:11,3:0,4:0,5:0,8:0,9:0}),date);
  assert.equal(paused.traded,false);assert.equal(paused.close,11);assert.equal(paused.high,null);
  assert.throws(()=>alignBars(bars,paused,date));
});

async function fixture(t){
  const cwd=await mkdtemp(join(tmpdir(),'zhishi-preview-'));
  t.after(()=>rm(cwd,{recursive:true,force:true,maxRetries:3}));
  for(const file of ['src','public','server.mjs']){
    await cp(new URL('../'+file,import.meta.url),join(cwd,file),{recursive:true});
  }
  await mkdir(join(cwd,'data'));
  const snapshot=structuredClone(market);
  snapshot.stocks[0].name='</script><script>bad()</script>';
  snapshot.privateNote='DO_NOT_EXPORT';
  await writeFile(join(cwd,'data/market.json'),JSON.stringify(snapshot));
  return cwd;
}
test('offline build repairs a damaged cache, excludes private fields and rejects missing quotes',async t=>{
  const cwd=await fixture(t);
  const build=()=>promisify(execFile)(process.execPath,['server.mjs','--build'],{cwd});
  const file=join(cwd,'index.html'),cache=join(cwd,'data/pulse-cache.json');
  await build();
  const first=await readFile(file,'utf8');
  assert.doesNotMatch(first,/DO_NOT_EXPORT|<script>bad/);
  const bad=JSON.parse(await readFile(cache,'utf8'));
  bad.result.total=123456;
  await writeFile(cache,JSON.stringify(bad));
  await build();
  assert.equal(await readFile(file,'utf8'),first);
  assert.notEqual(JSON.parse(await readFile(cache,'utf8')).result.total,123456);
  await rm(join(cwd,'data/market.json'));
  await assert.rejects(build());
  assert.equal(await readFile(file,'utf8'),first);
  assert.ok(!(await readdir(join(cwd,'data'))).some(f=>f.endsWith('.tmp')));
});
test('preview handles concurrent bars, invalid input, private APIs and HTML revalidation', {timeout:15000},async t=>{
  const cwd=await fixture(t);
  const socket=createServer().listen(0,'127.0.0.1');
  await once(socket,'listening');
  const port=socket.address().port;
  await new Promise(resolve=>socket.close(resolve));
  const child=spawn(process.execPath,['server.mjs','--preview'],{cwd,env:{...process.env,PORT:String(port)}});
  try{
    await once(child.stdout,'data');
    const origin='http://127.0.0.1:'+port;
    const home=await fetch(origin);
    const html=await home.text();
    const offline=await readFile(join(cwd,'index.html'),'utf8');
    const data=(raw,id)=>JSON.parse(raw.split(`id="${id}">`)[1].split('</script>')[0]);
    const page=data(html,'snapshot'),full=data(offline,'snapshot');
    assert.equal(page.viewId,full.viewId);
    assert.deepEqual(page.picks,full.picks);
    assert.doesNotMatch(html,/DO_NOT_EXPORT|<script>bad/);
    assert.ok(!full.files&&!offline.includes('src="/assets/'));
    const asset=async url=>{
      const response=await fetch(origin+url);
      assert.equal(response.status,200);
      assert.match(response.headers.get('cache-control'),/private.*immutable/);
      assert.equal(response.headers.get('cross-origin-resource-policy'),'same-origin');
      const text=await response.text();
      assert.doesNotMatch(text,/DO_NOT_EXPORT|<script>bad/);
      return text;
    };
    const script=await asset(html.match(/src="(\/assets\/[^" ]+\.js)"/)[1]);
    assert.ok(offline.includes(script));
    assert.deepEqual(JSON.parse(await asset(page.files.stocks)),full.stocks);
    assert.deepEqual(JSON.parse(await asset(page.files.pulse)),full.pulse);
    assert.deepEqual(JSON.parse(await asset(page.files.backtest)),data(offline,'backtest'));
    assert.equal((await fetch(origin+'/assets/'+'0'.repeat(64)+'.json')).status,409);
    assert.equal((await fetch(origin+'/assets/market.json')).status,404);
    const headers={'If-None-Match':home.headers.get('etag')};
    assert.equal((await fetch(origin,{headers})).status,304);
    const bars=await Promise.all(Array.from({length:32},async()=>{
      const res=await fetch(origin+'/api/stock/sh600000');
      assert.equal(res.headers.get('cache-control'),'no-store');
      return res.json();
    }));
    assert.equal(bars[0].bars.length,280);
    assert.ok(bars.every(v=>v.date===market.date));
    assert.equal((await fetch(origin+'/api/stock/invalid')).status,404);
    const post=body=>fetch(origin+'/api/evidence',{method:'POST',headers:{origin,'X-Local':'1','Content-Type':'application/json'},body});
    assert.equal((await fetch(origin+'/api/positions')).status,403);
    assert.equal((await fetch(origin+'/api/serenity')).status,403);
    const feed=()=>fetch(origin+'/api/serenity',{method:'POST',headers:{origin,'X-Local':'1','Content-Type':'application/json'},body:'{}'});
    assert.equal((await (await feed()).json()).missing,true);
    await mkdir(join(cwd,'data/serenity'));
    const journal=join(cwd,'data/serenity/seen.json');
    const entry={id:'123',url:'https://x.com/aleabitoreddit/status/123',time:'2026-12-29T01:00:00Z',
      summary:'测试',analysis:market.stocks[1].name+' 600001 600002',privateNote:'DO_NOT_EXPORT',
      evidence:['https://www.sse.com.cn/','javascript:alert(1)']};
    await writeFile(journal,JSON.stringify({account:'aleabitoreddit',posts:[entry,entry,
      {...entry,url:'https://x.com/other/status/123'},
      {...entry,id:'124',url:'https://x.com/aleabitoreddit/status/124',time:'2026-12-29T10:00:00+08:00',codes:['600002']}]}));
    const report=await (await feed()).json();
    assert.deepEqual(report.posts.map(p=>p.ids),[['sh600002'],['sh600001']]);
    assert.doesNotMatch(JSON.stringify(report),/DO_NOT_EXPORT|javascript:/);
    assert.equal(report.pending,1);
    assert.equal(report.accounts[1].missing,true);
    await mkdir(join(cwd,'data/wjwyztb'));
    const second=join(cwd,'data/wjwyztb/seen.json');
    const wu={...entry,id:'125',url:'https://x.com/wjwyztb/status/125',time:'2026-12-29T11:00:00+08:00'};
    await writeFile(second,JSON.stringify({account:'WJWYZTB',posts:[wu,wu,entry]}));
    const combined=await (await feed()).json();
    assert.deepEqual(combined.posts.map(p=>p.account),['WJWYZTB','aleabitoreddit','aleabitoreddit']);
    assert.deepEqual(combined.accounts.map(a=>a.pending),[1,1]);
    assert.doesNotMatch(JSON.stringify(combined),/DO_NOT_EXPORT/);
    await writeFile(journal,'{');
    const partial=await (await feed()).json();
    assert.equal(partial.accounts[0].failed,true);
    assert.deepEqual(partial.posts.map(p=>p.id),['125']);
    await writeFile(second,'{');
    assert.equal((await feed()).status,503);
    assert.equal((await post('{')).status,400);
    assert.equal((await post('a'.repeat(2049))).status,413);
    assert.equal((await post('{"date":"2000-01-01"}')).status,409);
    const status=await (await fetch(origin+'/api/status')).json();
    assert.equal(status.calendarThrough,'2027-12-31');
    assert.deepEqual(status.archive,{state:'preview'});
    const call=(name,body='{}',headers={})=>fetch(origin+'/api/'+name,{method:'POST',
      headers:{origin,'X-Local':'1','Content-Type':'application/json',...headers},body});
    for(const name of ['update','studio','positions','feishu','live']){
      assert.equal((await call(name,'{}',{origin:'https://example.org'})).status,403);
      assert.equal((await call(name,'{}',{'X-Local':'0'})).status,403);
      assert.equal((await call(name,'{}',{'Content-Type':'text/plain'})).status,403);
    }
    assert.equal((await call('unknown')).status,404);
    assert.equal((await call('feishu','{"op":"unknown"}')).status,400);
    assert.equal((await call('feishu','{"op":"status"}')).status,200);
    assert.equal((await call('status')).status,403);
    assert.equal((await call('live',JSON.stringify({text:'测'.repeat(700)}))).status,413);
    assert.equal((await call('positions','a'.repeat(48001))).status,413);
    assert.equal((await call('aistock4a','a'.repeat(96001))).status,413);
    assert.equal((await call('checkpoints').then(r=>r.json())).archive.state,'preview');
    assert.match(status.revision,/^[a-f0-9]{64}$/);
    assert.match(html,new RegExp(status.viewId));
    const current={date:status.date,revision:status.revision,decisionId:status.decisionId};
    assert.equal((await call('strong-start',JSON.stringify({...current,op:'invalid'}))).status,400);
    const watch=await call('strong-start',JSON.stringify({...current,op:'scan'}));
    assert.equal(watch.status,200);
    assert.match((await watch.json()).problem,/只读/);
    for(const key of ['revision','decisionId']){
      assert.equal((await call('strong-start',JSON.stringify({...current,op:'scan',[key]:'old'}))).status,409);
      assert.equal((await post(JSON.stringify({...current,[key]:'old',ids:['sh600000']}))).status,409);
    }
    const fetchBars=revision=>fetch(origin+'/api/bars/sh600000',{headers:{'X-Revision':revision,'X-Decision':status.decisionId}});
    assert.equal((await fetchBars('old')).status,409);
    const simple=await (await fetchBars(status.revision)).json();
    assert.equal(simple.analysis,undefined);
    assert.deepEqual(simple.bars,bars[0].bars);
    const archives=async()=>revision((await readdir(join(cwd,'data'))).map(f=>join(cwd,'data',f)));
    const before=await archives();
    for(const [path,input] of [['studio',{op:'chat'}],['studio',{op:'ocr'}],['studio',{op:'heat',groups:[]}],['positions',{op:'import'}],['dsa',{group:'deep',op:'history'}]]){
      assert.equal((await call(path,JSON.stringify({...current,...input}))).status,400,path+' '+input.op);
    }
    const large=JSON.stringify({...current,op:'reviewModel',prompt:'a'.repeat(48001)});
    assert.equal((await call('studio',large)).status,413);
    for(const path of ['ai-screen','research','pulse','studio']){
      const r=await fetch(origin+'/api/'+path,{method:'POST',headers:{origin,'X-Local':'1','Content-Type':'application/json'},
        body:JSON.stringify({...current,id:'sh600000',revision:'obsolete'})});
      assert.equal(r.status,409);
    }
    await writeFile(join(cwd,'public/style.css'),'body{color:red}');
    await wait(300);
    const changed=await fetch(origin,{headers});
    assert.equal(changed.status,200);
    assert.equal(await archives(),before);
    assert.match(await changed.text(),/body\{color:red\}/);
    assert.equal((await fetch(origin+'/api/status')).status,200);
    assert.equal((await fetch(origin+'/api/live')).status,403);
    const live=body=>fetch(origin+'/api/live',{method:'POST',headers:{origin,'X-Local':'1','Content-Type':'application/json'},body});
    const preview=await (await live('{}')).json();
    assert.equal(preview.phase,'preview');
    assert.equal(preview.tape,null);
    const sources=await (await live('{"sources":true}')).json();
    assert.deepEqual(sources.archive,status.archive);
    assert.equal(sources.calendarThrough,status.calendarThrough);
    assert.equal(sources.close,market.date);
    assert.equal(sources.total,market.stocks.length);
    assert.doesNotMatch(JSON.stringify(sources),/DO_NOT_EXPORT|positions|watchlist|webhook/i);
  }finally{
    if(child.exitCode===null){child.kill();await once(child,'exit')}
  }
});

test('only a complete candidate can replace the active view, and offline export retries safely',async t=>{
  const cwd=await fixture(t);
  const {pathToFileURL}=await import('node:url');
  const load=file=>import(pathToFileURL(join(cwd,'src',file+'.mjs')));
  const {publish}=await load('dashboard');
  const {readMarket}=await load('publication');
  const manifest=async()=>JSON.parse(await readFile(join(cwd,'data/active.json')));
  const snapshot=JSON.parse(await readFile(join(cwd,'data/market.json')));
  const a=await publish(snapshot,null);
  const first=await manifest();
  assert.equal(first.viewId,a.viewId);
  assert.doesNotMatch(await readFile(join(cwd,'data',first.marketFile),'utf8'),/DO_NOT_EXPORT/);
  const changed=structuredClone(snapshot);
  changed.stocks[0].amount++;
  await rm(join(cwd,'index.html'));
  await mkdir(join(cwd,'index.html'));
  const b=await publish(changed,a.viewId);
  assert.notEqual(b.revision,a.revision);
  assert.equal((await readMarket()).revision,b.revision);
  await assert.rejects(publish(snapshot,a.viewId),/已更新/);
  await rm(join(cwd,'index.html'),{recursive:true});
  await publish(await readMarket(),b.viewId);
  assert.match(await readFile(join(cwd,'index.html'),'utf8'),new RegExp(b.viewId));
  await assert.rejects(publish({...changed,stocks:[]},b.viewId));
  assert.equal((await manifest()).viewId,b.viewId);
  await writeFile(join(cwd,'data',(await manifest()).marketFile),'{}');
  assert.equal((await readMarket()).revision,a.revision);
  await publish(await readMarket(),a.viewId);
  assert.equal((await manifest()).viewId,a.viewId);
  await writeFile(join(cwd,'data',first.marketFile),'{}');
  assert.equal((await readMarket()).revision,a.revision);
  await writeFile(join(cwd,'data/market.json'),JSON.stringify(changed));
  await assert.rejects(readMarket(),/校验失败/);
});

test('simultaneous publishers cannot overwrite a newer close, even on the same day',async t=>{
  const cwd=await fixture(t);
  const {pathToFileURL}=await import('node:url');
  const {publish}=await import(pathToFileURL(join(cwd,'src/dashboard.mjs')));
  const {identify,readMarket}=await import(pathToFileURL(join(cwd,'src/publication.mjs')));
  const a=await publish(market,null);
  const before=await identify(market);
  const stamp=await identify({...market,updated:'2026-12-15T17:00:00'});
  assert.equal(stamp.revision,before.revision);
  assert.equal(stamp.decisionId,before.decisionId);
  const amended=structuredClone(market);
  amended.plan.notices.sh600000='risk';
  const b=await identify(amended);
  assert.equal(b.revision,before.revision);
  assert.notEqual(b.decisionId,before.decisionId);
  const other=structuredClone(market);
  other.stocks[1].amount++;
  const results=await Promise.allSettled([publish(amended,a.viewId),publish(other,a.viewId)]);
  const wins=results.filter(r=>r.status==='fulfilled');
  assert.equal(wins.length,1);
  assert.match(results.find(r=>r.status==='rejected').reason.message,/已更新/);
  const chosen=wins[0].value;
  assert.equal((await readMarket()).decisionId,chosen.decisionId);
  assert.match(await readFile(join(cwd,'index.html'),'utf8'),new RegExp(chosen.viewId));
  await rm(join(cwd,'public/style.css'));
  await assert.rejects(publish(market,chosen.viewId));
  assert.equal((await readMarket()).decisionId,chosen.decisionId);
});

test('强制刷新绕过同日估值旧档，核验后统一候选池和后续读取',async t=>{
  const cwd=await fixture(t);
  const {pathToFileURL}=await import('node:url');
  const load=name=>import(pathToFileURL(join(cwd,'src',name+'.mjs')));
  const {refresh}=await load('market');
  const {cached,valuations}=await load('history');
  const {reportKeys}=await load('strategy');
  const day=market.date;
  t.mock.method(Date,'now',()=>Date.parse(day+'T16:00:00+08:00'));
  const days=market.history.sh600000.slice(-60).map(([date])=>({date,close:4000}));
  const rows=Array.from({length:4000},(_,i)=>({SECURITY_CODE:String(600000+i),SECURITY_NAME_ABBR:'样本',
    TRADE_DATE:day,CLOSE_PRICE:10.1,CHANGE_RATE:1,FREE_SHARES_A:1e8,PE_TTM:10,BOARD_NAME:'样本行业'}));
  await cached('values-'+day,async()=>rows);
  await cached('benchmark-'+day,async()=>days);
  await cached('policy-v4-'+days[0].date+'-'+day,async()=>({start:days[0].date,end:day,events:[],missing:[]}));
  for(const {key,period} of reportKeys(day,day))await cached(key,async()=>rows.map(r=>[r.SECURITY_CODE,
    {period,disclosed:'2026-10-01',profit:1,growth:5,revenueGrowth:5,cashPerShare:1}]));
  let reads=0;
  t.mock.method(globalThis,'fetch',async url=>{
    if(url.includes('minute/query?')){
      const id=url.split('=').pop(),date=day.replaceAll('-','');
      const q={1:id,3:4000,4:4000,30:date+'150000',32:0};
      return Response.json({data:{[id]:{qt:{[id]:q},data:{date,data:['1500 4000 1']}}}});
    }
    if(url.includes('hq.sinajs.cn')){
      const q=Object.assign(Array(33).fill(''),{1:10,2:10,3:10.1,4:10.1,5:10,8:10000,9:100500,30:day,31:'15:01:00'});
      return new Response(url.split('=').pop().split(',').map(id=>'var hq_str_'+id+'="'+q.join(',')+'";').join('\n'));
    }
    if(url.includes('RPT_VALUEANALYSIS_DET')){
      reads++;
      return Response.json({result:{pages:1,count:rows.length,data:rows}});
    }
    throw Error('非预期数据请求');
  });
  rows[0].PE_TTM=70;
  const result=await refresh(true,{last:{date:day,unified:1}});
  assert.equal(result.stocks[0].pe,70);
  assert.equal(result.plan.pool.some(s=>s.id==='sh600000'),false);
  assert.equal((await valuations(day))[0].PE_TTM,70);
  assert.equal(reads,1);
  rows.pop();
  await assert.rejects(refresh(true,{last:result}),/覆盖不足/);
  assert.equal((await valuations(day)).length,4000);
});

test('同日撤销精选时跟踪失败，次日及重建均拒绝失效委托',async t=>{
  const cwd=await fixture(t);
  const {pathToFileURL}=await import('node:url');
  const {publish,prepareView}=await import(pathToFileURL(join(cwd,'src/dashboard.mjs')));
  const {cached}=await import(pathToFileURL(join(cwd,'src/history.mjs')));
  const input=structuredClone(market),day=input.date;
  input.unified=1;
  input.plan.version=3;
  for(let i=input.stocks.length;i<4000;i++)input.stocks.push({...input.stocks[0],id:'sh'+(600000+i)});
  for(const s of input.stocks)Object.assign(s,{traded:true,volume:30027900,previous:s.close-.05});
  await cached('benchmark-'+day,async()=>[{date:'2026-12-14'},{date:day}]);
  const first=await publish(input,null);
  assert.equal(first.picks.length,3);
  const file=join(cwd,'data/swing-'+day+'.json'),old=await readFile(file);
  const tomorrow=structuredClone(input);
  tomorrow.date=tomorrow.plan.date='2026-12-16';
  for(const s of tomorrow.indices)s.date=tomorrow.date;
  for(const s of tomorrow.stocks)Object.assign(s,{previous:s.close,low:s.close-.2,open:s.close-.1,high:s.close+.03,pct:0});
  await cached('benchmark-'+tomorrow.date,async()=>[{date:day},{date:tomorrow.date}]);
  const valid=await prepareView(tomorrow);
  assert.deepEqual(valid.tracking.rows.map(r=>r.state),['open','open','open']);
  assert.equal(valid.tracking.gap,false);
  await rm(join(cwd,'data/replay/benchmark-'+day+'.gz'));
  for(const id of Object.keys(input.plan.notices))input.plan.notices[id]='risk';
  const revised=await publish(input,first.viewId);
  assert.deepEqual(revised.picks,[]);
  assert.equal(revised.tracking.unavailable,true);
  const invalidated=JSON.parse(await readFile(file));
  assert.equal(invalidated.decisionId,revised.decisionId);
  assert.deepEqual(invalidated.pending,[]);
  // Simulate interruption between pointer commit and export of the replacement archive.
  await writeFile(file,old);
  const next=await publish(tomorrow,revised.viewId);
  assert.deepEqual(next.tracking.rows,[]);
  assert.equal(next.tracking.gap,true);
  const retry=await publish(tomorrow,next.viewId);
  assert.deepEqual(retry.tracking.rows,[]);
  assert.equal(retry.tracking.gap,true);
});

test('研究台写入确认与行情读取分开。保存期间刷新，只拒绝过时的查询',async()=>{
  const before={date:'2026-12-23',stocks:[],revision:'r1',decisionId:'a'};
  for(const action of ['add','schedule','remove','equity','log',undefined]){
    let snapshot=before;
    const automation={request:async()=>{
      snapshot={...before,date:'2026-12-24',revision:'r2',decisionId:'b'};
      return {version:2};
    }};
    const app=createStudio({market:()=>snapshot,automation});
    const result=await app.request({op:'automation',action,edit:action==='equity'?'append':undefined});
    if(!action||action==='log')assert.equal(result,null);
    else assert.deepEqual(result,{version:2,date:before.date,revision:'r1',decisionId:'a'});
  }
});
test('同日失效的研究信号在次日重读时不再参加统计，保留前一个有效交易日',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'zhishi-history-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=join(dir,'signals.json');
  const old={date:'2026-12-22',decisionId:'previous',samples:[]};
  const day={date:'2026-12-23',decisionId:'before',samples:[{id:'sz000001',tags:['每日精选']}]};
  const next={date:'2026-12-24',decisionId:'next',stocks:[],plan:{pool:[]},strategy:{}};
  for(const invalid of [{plan:{incomplete:true}},{plan:{},strategy:{problem:'待核验'}},{plan:null}]){
    await writeFile(file,JSON.stringify([old,day]));
    await archive({...day,...invalid,decisionId:'revised'},file);
    await archive(next,file);
    const days=JSON.parse(await readFile(file,'utf8'));
    assert.deepEqual(days.map(x=>x.date),[old.date,next.date]);
    assert.equal(evaluate(days,[old,day,next],new Map()).rows.length,0);
  }
});

test('技术选股前日成交量跟随清单与行情修订，旧版本或坏文件不得沿用',async t=>{
  const cwd=await fixture(t);
  const {pathToFileURL}=await import('node:url');
  const {technicalService}=await import(pathToFileURL(join(cwd,'src/technical-service.mjs')));
  const day='2026-12-14',date='2026-12-15',id='sh600000',revision='r';
  const snapshot={date,revision,decisionId:'today',plan:{sessionDates:[day,date]},stocks:[{id,volume:1500,previous:10}]};
  const previous={date:day,revision:'y1',decisionId:'old'};
  const file=join(cwd,'data/pulse-'+day+'.json');
  const writePointer=priorSwing=>writeFile(join(cwd,'data/active.json'),JSON.stringify({date,priorSwing}));
  const writeQuotes=volume=>writeFile(file,JSON.stringify({...previous,quotes:{[id]:[10,11,1,volume]}}));
  const service=technicalService({market:()=>snapshot,aistock:async()=>null,
    strongScan:{request:async()=>({result:{date,revision,rows:[{id,stage:'S2'}],missing:[]}})}});
  const change=async()=>(await service(snapshot)).rows[0].volumeChange;
  await writePointer(previous);await writeQuotes(1000);
  assert.equal(await change(),50);
  assert.equal(await change(),50);
  await writePointer({...previous,revision:'y2'});
  assert.equal(await change(),null);
  await writePointer(previous);await writeQuotes(1200);
  assert.equal(await change(),25);
  await writeFile(file,'invalid');
  assert.equal(await change(),null);
  await writeQuotes(1500);
  assert.equal(await change(),0);
});
