'use strict';
const $=q=>document.querySelector(q),all=q=>Array.from(document.querySelectorAll(q));
const paths={search:'<circle cx="10.6" cy="10.6" r="7.4"/><path d="m16 16 5 5"/>',moon:'<path d="M20.9 13.1A9 9 0 0 1 10.8 3a9.1 9.1 0 1 0 10.1 10.1Z"/>',sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1"/>',star:'<path d="M12 2.6 15 9l7 .8-5.15 4.87L18.2 21 12 17.7 5.8 21l1.35-6.33L2 9.8 9 9Z"/>',calendar:'<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7.5 3v4m9-4v4M3 10h18m-13 5h1m3 0h1"/>',refresh:'<path d="M20 10a8 8 0 0 0-14-3L3 10m0-6v6h6M4 14a8 8 0 0 0 14 3l3-3m0 6v-6h-6"/>',info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9v.2"/>',book:'<path d="M3 4q4-2 9 1 5-3 9-1v15q-4-2-9 1-5-3-9-1zM12 5v15"/>',arrow:'<path d="m9 5 7 7-7 7"/>',x:'<path d="m6 6 12 12M18 6 6 18"/>',target:'<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',trend:'<path d="m2 17 7-7 4 4 8-9m-6 0h6v6"/>',shield:'<path d="m12 2 8 3v6q0 7-8 11-8-4-8-11V5zM9 12l2 2 4-5"/>',spark:'<path d="M10 3c1.4 6.6 2.4 7.6 9 9-6.6 1.4-7.6 2.4-9 9-1.4-6.6-2.4-7.6-9-9 6.6-1.4 7.6-2.4 9-9ZM19 1v6m-3-3h6m-3 13v5m-2.5-2.5h5"/>',chart:'<path d="M4 20V10m8 10V4m8 16v-7" stroke-width="3"/>',expand:'<path d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5"/>',plus:'<path d="M4 12h16M12 4v16"/>',down:'<path d="m5 9 7 7 7-7"/>'};
const ico=(name,size=18)=>`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${paths[name]}</svg>`;
all('[data-i]').forEach(e=>e.innerHTML=ico(e.dataset.i));
function load(k,f){try{return JSON.parse(localStorage.getItem('zhishi-'+k))??f}catch{return f}}
function store(k,v){try{localStorage.setItem('zhishi-'+k,JSON.stringify(v))}catch{notice('当前浏览器仅能临时保存设置')}}
const esc=t=>String(t).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const fix=(n,d=2)=>(Math.round((Number(n)+Math.sign(n)*1e-9)*10**d)/10**d).toFixed(d),pct=n=>(n>0?'+':'')+fix(n)+'%',color=n=>n>0?'up':n<0?'down':'neutral';
let searchIndex;
const lookup=Object.create(null);
for(const stock of db.stocks)lookup[stock.id]=stock;
function matchStocks(q,limit){
 if(/^\d{6}$/.test(q)){
   const exact=lookup['sh'+q]||lookup['sz'+q]||lookup['bj'+q];
   if(exact)return [exact];
 }
 if(!searchIndex){
   searchIndex=db.stocks.map(stock=>({stock,name:stock.name.toLowerCase()}));
 }
 const matches=[];
 for(const {stock,name} of searchIndex){
   if(stock.id.includes(q)||name.includes(q))matches.push(stock);
   if(matches.length===limit)break;
 }
 return matches;
}
const name=id=>esc(lookup[id].name),code=id=>id.slice(2),exchange=id=>({sh:'沪',sz:'深',bj:'京'})[id.slice(0,2)];
const fullCode=id=>`<span class="code"><i class="${id.slice(0,2)}">${exchange(id)}</i>${code(id)}</span>`;
const online=location.protocol.startsWith('http');
let saved=new Set(load('watch',[]).filter(id=>db.files?.stocks||lookup[id])),selected=db.picks[0],view='home',period=60,modalId='',toastTimer,updating=false;
const cnClock=()=>new Date(Date.now()+28800000).toISOString();
const target=new Date(db.targetDate),iso=target.toISOString().slice(0,10),targetText=`${target.getUTCMonth()+1}月${target.getUTCDate()}日 周${'日一二三四五六'[target.getUTCDay()]}`;
const old=()=>cnClock()>=iso+'T15:00';
let renderedAt;
function notice(txt){const e=$('#toast');clearTimeout(toastTimer);e.textContent=txt;e.hidden=false;toastTimer=setTimeout(()=>e.hidden=true,3000)}
function spark(vals,id,stock=false){
  const w=stock?130:98,h=stock?53:41,p=stock?5:2,min=Math.min(...vals),max=Math.max(...vals),dy=max-min||1;
  const points=vals.map((v,i)=>[+(p+(w-p*2)*i/Math.max(1,vals.length-1)).toFixed(2),+(p+(max-v)/dy*(h-p*2)).toFixed(2)]);
  const path='M'+points.join(' L');
  return `<svg aria-hidden="true" viewBox="0 0 ${w} ${h+3}" class="spark"><defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="currentColor" stop-opacity="${stock?.24:.18}"/><stop offset="100%" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs><path d="${path} V${h+2}H${p}Z" fill="url(#${id})"/><path d="${path}" stroke="currentColor" stroke-width="${stock?1.95:1.45}" fill="none" stroke-linejoin="round" stroke-linecap="round"/>${stock?`<circle cx="${w-p}" cy="${points.at(-1)[1]}" r="3.4" fill="currentColor" stroke="var(--card)" stroke-width="1.2"/>`:''}</svg>`;
}
function paintIndices(indices){$('#market').innerHTML=indices.map((s,i)=>`<button class="index ${color(s.pct)}" data-action="index" data-id="${i}" title="${esc(s.name)} · 查看分时走势"><div><div class="iname">${esc(s.name)}</div><div class="ivalue">${fix(s.close)} <small>${pct(s.pct)}</small></div></div>${s.line.length<2?'':spark(s.line.filter((_,j)=>j%3===0||j===s.line.length-1).map(p=>p[1]),'ix'+i)}</button>`).join('')}
function star(id){const on=saved.has(id),text=(on?'移出自选':'加入自选');return `<button class="iconbtn star ${on?'on':''}" aria-pressed="${on}" data-action="star" data-id="${id}" title="${text}" aria-label="${text} ${name(id)}">${ico('star',21)}</button>`}
function top(title,sub,actions=''){
 return `<div class="heading"><div class="line"><h1>${title}</h1>${sub?`<span class="date">${ico('calendar',16)} ${sub}</span>`:''}</div><div class="line controls">${actions}<button class="stamp" data-action="sources" title="数据来源与更新 · ${esc(db.updated||db.date)}"><b></b>${db.date.slice(5)} 收盘</button><button data-action="refresh" aria-label="刷新行情" title="刷新行情" class="iconbtn refresh" ${updating?'disabled':''}>${ico('refresh',17)}</button><span class="sep"></span><button class="method" data-action="method">${ico('book',16)} 选股逻辑</button></div></div>`;
}
const loading=new Map();
function loadPart(key){
  if(!loading.has(key)){
    const file=db.files[key];
    const job=fetch(file,{signal:AbortSignal.timeout(12000)}).then(async response=>{
      if(!response.ok)throw Error('本期数据已更新或读取失败，请刷新页面。');
      const data=await response.json();
      if(key==='stocks'){
        db.stocks=unpack(data);
        searchIndex=null;
        for(const stock of db.stocks)lookup[stock.id]=stock;
        saved=new Set([...saved].filter(id=>lookup[id]));
      }else db[key]=data;
      delete db.files[key];
    }).finally(()=>loading.delete(key));
    loading.set(key,job);
  }
  return loading.get(key);
}
let navigation=0;
function render(){
  const seq=++navigation;
  leaveStudio();
  observer.disconnect();
  leaveSerenity();
  leaveTechnical();
  detailController?.abort();
  renderedAt=cnClock().slice(0,10)+'-'+old();
  const {page,id,title}=selectPage();
  view=['lab','ai','radar'].includes(page)?'lab':page;
  $('#stale').innerHTML=old()?`<p class="warning">当前为 ${db.date} 历史快照，参考价已过期。${online?'请刷新行情获取新分析。':'请运行启动脚本更新行情。'}</p>`:'';
  $('#market').hidden=!['home','pulse'].includes(view);
  const initial=['home','picks'].includes(page)||page==='technical'&&!id;
  const parts=page==='test'?['backtest']:initial?[]:['stocks'];
  if(['pulse','ai','lab'].includes(page))parts.push('pulse');
  const files=parts.filter(key=>db.files?.[key]);
  if(files.length){
    const panel=$('#content');
    panel.innerHTML='<p class="lab-note">正在读取本期数据…</p>';
    Promise.all(files.map(loadPart)).then(()=>{if(seq===navigation)render()},()=>{
      if(seq!==navigation)return;
      panel.innerHTML='<p class="lab-note">本期数据已更新或读取失败。<button class="link">刷新页面</button></p>';
      panel.querySelector('button').onclick=()=>{
        if(page==='lab'&&id)history.replaceState(null,'','#lab-'+id);
        location.reload();
      };
    });
    return;
  }
  if(page.startsWith('desk-')){view='desk';void studioPage({key:page.slice(5),id,title});return}
  if(view==='technical'){renderTechnical(id);return}
  if(view==='serenity'){serenityPage();return}
  if(view==='flow'){flowPage();return}
  if(view==='pulse'){pulsePage();return}
  if(view==='lab'){lab(page,id,title);return}
  if(view==='holdings'){holdings();return}
  if(view==='home')today(); else if(view==='picks')dailyPicks(); else if(view==='watch')watch(); else test();
}
const validPlan=()=>!old()&&!db.incomplete&&!db.strategy.problem;
function today(){
 $('#content').innerHTML=top('自动选股',targetText)+
   `<section id="decisionBoard" class="surface sb-board">正在汇总选股结论…</section>`+(online?'':planOverview())+
   `<button type="button" class="link" data-action="sources" id="dataHealth"></button>
   ${pulseBrief()}<details class="surface homeMore" id="marketDetails"><summary>市场与开仓条件 · 监控时间</summary><div>
   <section class="breadth">${breadthPanel()}</section>
   <section class="checkpoints" id="checkpoints"></section>${strategyBanner()}${policyPanel(db.strategy)}</div></details>`;
 void refreshDecisions();
 showCheckpoints();
 showHealth();
 void refreshSchedule();
}
function archiveText(a,detail=false){
 if(!a)return '';
 const info=[];
 if(a.state==='failed')info.push('归档失败，将自动重试'+(detail?' · '+(a.failedAt||'').replace('T',' '):''));
 if(a.state==='unverified')info.push('基准交易日待核验');
 if(a.state==='pending')info.push('收盘待核验，暂未归档');
 if(a.count)info.push('缺档 '+a.count+' 个交易日'+(detail?'（'+(a.count>10?'最近 10 日：':'')+a.missing.join('、')+'）':''));
 if(detail&&a.last)info.push('最近归档 '+a.last+' · '+a.samples+' 条');
 if(detail&&a.state==='preview')info.push('预览模式不写入');
 if(detail&&a.state==='checking')info.push('正在核对');
 return info.join(' · ');
}
function showHealth(state){
 const notes=[];
 if(db.incomplete||db.strategy.problem)notes.push('收盘数据待核验');
 if(state?.decisionId&&state.decisionId!==db.decisionId)notes.push('决策已更新，请刷新');
 if(db.strategy.unknown||db.strategy.policy?.missing?.length)notes.push('公告或政策待核验');
 if(!online)notes.push('离线快照');
 else if(state?.warning)notes.push('监控状态待核验');
 const archiveWarning=archiveText(state?.archive);
 if(archiveWarning)notes.push('研究信号'+archiveWarning);
 if(iso>db.calendarThrough)notes.push('交易日历待更新');
 if(state?.flowCoverage&&(state.flowCoverage.samples==null||state.flowCoverage.samples<state.flowCoverage.expected))notes.push(flowCoverageText(state.flowCoverage));
 if(!db.backtestEnd)notes.push('暂无可用回测');
 else if(db.backtestEnd<db.date)notes.push('回测截至 '+db.backtestEnd);
 const button=$('#dataHealth');
 button.hidden=!notes.length;
 button.textContent=notes.length?'数据检查 · '+notes.join(' · ')+'  →':'';
}
async function refreshSchedule(){
 const el=$('#checkpoints');
 if(!online||!el||view!=='home')return;
 try{
   const state=await api('checkpoints',{});
   if(el.isConnected){showCheckpoints(state);showHealth(state)}
 }catch{if(el.isConnected){const failed={warning:'监控状态暂不可用'};showCheckpoints(failed);showHealth(failed)}}
}
setInterval(()=>{if(!document.hidden)void refreshSchedule()},15000);
function dailyPicks(){
 const label=old()?'历史精选':iso===cnClock().slice(0,10)?'今日精选':iso===new Date(Date.now()+115200000).toISOString().slice(0,10)?'明日精选':'下个交易日精选';
 $('#content').innerHTML=top(label,(iso>db.calendarThrough?'预计 ':'')+targetText)+`<div class="pick-summary">${planOverview()}<div class="picks" ${selected&&validPlan()?'':'hidden'}>${(validPlan()?db.picks:[]).map((id,i)=>{
 const s=lookup[id],a=db.analysis[id];
 return `<article class="surface pick ${selected===id?'selected':''}" data-id="${id}"><button class="card-hit" data-action="select" data-id="${id}" aria-label="查看${name(id)}分析" aria-pressed="${selected===id}"></button><div class="line titleline"><span class="badge b${i}">0${i+1}</span><h2>${name(id)}</h2>${fullCode(id)}${star(id)}</div>
 <div class="entry"><div><div class="muted">参考买入价</div><strong><small>¥</small>${validPlan()?fix(a.buy):'—'}</strong></div><div class="mini" title="近 30 个交易日收盘价">${spark(db.history[id].slice(-30).map(b=>b[2]),'st'+i,true)}</div></div>
 ${liveTag(id)}<div class="bottom"><div>收盘价 <b>${fix(s.close)}</b> <span class="${color(s.pct)}">${pct(s.pct)}</span></div><div>ATR 占比 <b class="blue">${fix(a.atrPct)}%</b></div></div></article>`}).join('')}</div></div><div id="analysis"></div>${trackingView(db.tracking)}<details class="surface homeMore" id="selectionRules"><summary>市场环境与选股依据</summary><div>${strategyBanner()}${policyPanel(db.strategy)}</div></details>`;
 const r=db.strategy;
 if(validPlan()&&r.originalPicks){
   const names=ids=>ids.map(labelStock).join('、')||'空仓';
   const trial=(r.trialSectors||[]).map(s=>`${esc(s.sector)}近 5 日领先 ${fix(s.total)} 个百分点，${s.wins} 天跑赢市场，当日上涨占比 ${fix(s.breadth,1)}%`).join('。');
   $('#selectionRules > div').insertAdjacentHTML('afterbegin',`<div id="dailyCompare" class="net-check"><h3>新旧精选对照</h3><p>低波动优先 · 上限 ${r.cap}% · ${names(db.picks)}<br>原版按评分 · 上限 ${r.originalCap??r.cap}% · ${names(r.originalPicks)}</p>${trial?`<p>${trial}。</p>`:''}<p>只跟踪新版信号。${db.tracking?.gap?'上一交易日跟踪版本未核验，模拟跟踪从本期开始。':''}<a class="link" href="#test">比较组合回测</a></p></div>`);
 }
 const variant=r.robustPicks;
 if(validPlan()&&variant&&db.picks.join()!==variant.join()){
   $('#selectionRules > div').insertAdjacentHTML('afterbegin',`<div class="net-check"><h3>剔除最佳一笔 · 研究对照</h3><p>若要求去掉单股历史最佳一笔后仍盈利，按低波动优先筛选将得到 ${variant.map(labelStock).join('、')||'空名单'}。仅作敏感性检查，正式精选和仓位上限保持不变。<a class="link" href="#test">查看回测</a></p></div>`);
 }
 if(selected&&validPlan())detail();
}
document.addEventListener('click',e=>{if(e.target.closest('#modal a[href^="#desk-"]'))$('#modal').close()});
function researchLinks(id){
  return `<div class="d-links"><a class="link" href="#desk-screen-${id}">单股条件</a> · <a class="link" href="#desk-decisions-${id}">决策跟踪</a></div>`;
}
function chartBox(id){return `<div class="surface chartbox"><div class="line chartHead"><h2>${name(id)}</h2>${fullCode(id)}<div class="ranges">${[20,60,120].map(n=>`<button data-id="${n}" data-action="period" class="${period===n?'active':''}">${n}日</button>`).join('')}</div><button class="iconbtn expand" data-action="expand" aria-label="放大行情图" title="放大行情图">${ico('expand',17)}</button></div><div class="legend"></div><div class="plot" data-stock="${id}"></div></div>`}
function detail(){
 const a=db.analysis[selected],s=lookup[selected],n=a.trades.length,wins=a.hits;
 const items=[
   ['trend',esc(a.sector),`行业涨幅领先全市场 ${fix(a.strength)} 个百分点。归母净利同比 ${pct(a.growth)}，PE ${fix(a.pe)} 倍。`],
   ['target','交易计划',`按 ${fix(a.buy)} 元成交，初始止损 <b class="down">${fix(a.lower)}</b> 元。触及 <b class="up">${fix(a.upper)}</b> 元后，次日起按持有高点回撤 4% 跟踪。按实际成交成本重算。`],
   ['shield','仓位与退出',`单股上限 ${a.weight}%，同行业仅一只。买入次日起检查，持有满 20 个交易日按收盘价模拟退出。${a.withoutBest<=0&&Number.isFinite(a.withoutBest)?'<b>去掉最佳一笔后，历史模拟不再盈利。</b>':''}`]
 ];
 $('#analysis').innerHTML=`<div class="analysis">${chartBox(selected)}<aside class="surface insight"><div class="line"><h2>${ico('spark',21)} 入选解读</h2><button class="link" data-action="score">评分详情 ${ico('arrow',14)}</button></div><div class="reasons">${items.map(([ic,t,d])=>`<div class="reason ${ic}"><span>${ico(ic,18)}</span><div><h3>${t}</h3><p>${d}</p></div></div>`).join('')}</div><button class="recap" data-action="backtest">${ico('chart',17)} 准入模拟 · ${n} 笔，止盈 ${wins} / 止损 ${a.stops} ${ico('arrow',15)}</button><a class="link" href="#desk-report-${selected}">为什么入选？查看决策报告 →</a>${researchLinks(selected)}<button class="link studyPick" data-action="study" data-id="${selected}">财报与公告 →</button></aside></div>
 <details class="surface homeMore" open><summary>交叉验证 · ${name(selected)}</summary><div id="studyEvidence">${online?evidenceSlot(selected):'请打开联网看板核验。'}</div></details>`;
 if(online)void attachEvidence($('#studyEvidence'));
 drawAll();
}
function watch(){
 $('#content').innerHTML=top('自选观察','')+`<section id="decisionBoard" class="surface sb-board">正在核对自选与系统观察…</section><div class="surface list"><div class="listhead"><h2>自选股票 <span class="muted">${saved.size}</span></h2><button class="link" data-action="add">${ico('plus',17)} 添加股票</button></div>${saved.size?`<div class="scroll"><table><thead><tr>${['股票',liveSummary().liveLabel||'收盘价','涨跌幅','最高','最低','成交额','自选'].map(v=>`<th>${v}</th>`).join('')}</tr></thead><tbody>${[...saved].map(id=>{return `<tr data-watch="${id}"><td><button class="stocklink" data-action="stock" data-id="${id}">${name(id)} ${fullCode(id)}</button>${technicalHint(id)} <a class="link" href="#desk-screen-${id}">核验</a></td>${watchQuote(id)}<td>${star(id)}</td></tr>`}).join('')}</tbody></table></div>`:`<div class="empty">${ico('star',38)}<h2>还没有自选股票</h2><p>搜索股票，或点击精选卡片上的星标加入自选。</p><button class="primary" data-action="add">搜索股票</button></div>`}</div>`;
 void refreshDecisions();
 if(saved.size)void attachEvidence($('#content'));
}
const policyKinds={statement:'稳市表态',easing:'支持措施',purchase:'已确认增持',tightening:'融资收紧'};
function policyPanel(r){
 const p=r.policy;
 if(!p)return '<div class="surface strategy-note">政策数据待更新，请刷新行情。</div>';
 const study=p.study;
 const items=[...p.pending,...p.events];
 const row=e=>`<li><span>${esc(e.date.slice(5))} · ${esc(e.source)}</span><b>${p.pending.includes(e)?'下期纳入':policyKinds[e.kind]}</b><a href="${esc(e.url)}" target="_blank" rel="noopener noreferrer">${esc(e.title)} ↗</a></li>`;
 const checks=[['站上20日线',r.last>r.average],['20日均线上行',r.rising],['5日涨幅≥2%',r.week>=2],['上涨占比≥55%',r.breadth>=55]];
 const count=checks.filter(([,ok])=>ok).length;
 const stats=study?.actions;
 return `<section class="surface policy-panel">
  <header><h2>政策与开仓时机</h2><strong class="blue">${esc(p.summary)}</strong></header>
  <p>近 20 个交易日，${p.purchase?'已检出汇金或证金增持 ETF 的明确披露':'所查来源未确认汇金或证金增持 ETF'}。反弹条件满足 ${count} / 4 项。${p.baseCap!==(r.originalCap??r.cap)?`政策调整后，新仓上限由 ${p.baseCap}% 调至 ${r.originalCap??r.cap}%。`:''}</p>
  ${p.missing.length?`<p class="down">${esc(p.missing.join('、'))}数据缺失，暂停政策提前试仓。</p>`:''}
  ${stats?`<p>历史上，支持措施或确认增持后，沪深 300 在 ${study.horizon} 个交易日后累计上涨至少 10% 的有 ${stats.hits} / ${stats.outcomes.length} 期。样本有限，无法可靠估计本轮牛市概率。</p>`:''}
  <details><summary>政策原文与反弹条件${items.length?` · ${items.length} 条`:''}</summary>
   <p>${checks.map(([text,ok])=>`${ok?'✓':'未满足'} ${text}`).join('　')}</p>
   <p>证监会要闻截至 15:10。沪深交易所新闻仅标日期，下一交易日收盘起计入。</p>
   <ul>${items.map(row).join('')}</ul>
  </details></section>`;
}
function policyReview(b){
 const study=b.policyStudy;
 if(!study)return '<p class="explain">该回测缺少政策事件统计，请重新运行回测。</p>';
 const tableRows=[['仅大盘择时',b.technical],['正式策略',b],['放宽试仓条件',b.easingTrial]];
 const outcomes=study.actions.outcomes;
 return `<div class="net-check"><h3>政策信号与后续行情</h3>
  <p>${study.start} 至 ${study.end}，按首次可用收盘价起算，沪深 300 在 ${study.horizon} 个交易日后涨幅达到 10% 的次数，含稳市表态为 ${study.support.hits} / ${study.support.outcomes.length}，仅支持措施或确认增持为 ${study.actions.hits} / ${outcomes.length}。两组各自跳过重叠期，排除未满期事件，样本可能交叉。历史频数仅描述指数表现。</p>
  <p>${b.comparison?'两组择时对照均沿用新版排序与退出，关闭行业试仓及新增的单日急跌过滤。每组独立回放。':''}正式策略与仅大盘择时有 ${b.technical.changed.length} 天仓位上限不同。放宽版允许仅凭支持措施加反弹确认提前试仓，与正式策略有 ${b.easingTrial.changed.length} 天上限不同。</p>
  <div class="scroll"><table><thead><tr><th>择时规则</th><th>净收益</th><th>最大回撤</th><th>${b.comparison?'跟踪退出':'止盈'} / 止损</th><th>期末持仓</th></tr></thead><tbody>${tableRows.map(([name,x])=>`<tr><td>${name}</td><td>${pct(x.net)}</td><td>${pct(x.drawdown)}</td><td>${x.hits} / ${x.stops}</td><td>${x.open}</td></tr>`).join('')}</tbody></table></div>
  <details class="policy-samples"><summary>支持措施与增持样本</summary>${outcomes.map(o=>`<p>${o.date} 至 ${o.end} · ${pct(o.gain)} · <a class="blue" href="${esc(o.url)}" target="_blank" rel="noopener noreferrer">${esc(o.title)} ↗</a></p>`).join('')}</details></div>`;
}
function strategyBanner(){
 const r=db.strategy;
 if(r.problem) return `<div class="surface strategy-note">${esc(r.problem)}，暂停新增候选。</div>`;
 return `<section class="surface strategy-banner">
    <div><span>大盘环境</span><strong class="${r.cap?'blue':'down'}">${esc(r.label)}</strong></div>
    <div><span>沪深 300 / 60 日均线</span><strong>${fix(r.last)} / ${fix(r.medium)}</strong></div>
    <div><span>市场上涨占比</span><strong>${fix(r.breadth,1)}%</strong></div>
    <div><span>沪深 300 近 5 日</span><strong class="${color(r.week)}">${pct(r.week)}</strong></div>
    <div><span>新仓组合上限</span><strong>${r.cap}%</strong></div>
 </section>`;
}
const exitName={profit:'止盈',trail:'跟踪退出',loss:'止损',timeout:'到期'};
function trackingView(track){
 if(track?.unavailable)return '<p class="warning">精选跟踪记录待核验</p>';
 if(!track?.rows.length)return '<details class="surface homeMore"><summary>往期精选跟踪</summary><p>当前没有正在跟踪的模拟交易。</p></details>';
 const state=p=>p.state==='closed'?exitName[p.reason]+' · '+pct(p.net):p.state==='missing'?'行情缺失，停止推算':p.state==='unfilled'?'未成交':p.tracking?'跟踪中':'未启动跟踪';
 return `<section class="surface list" id="swingTrack"><div class="listhead"><h2>往期精选跟踪</h2></div>
 <div class="scroll"><table><thead><tr><th>信号日</th><th>股票</th><th>模拟成交</th><th>持有日</th><th>状态</th><th>下期保护价</th></tr></thead><tbody>
 ${track.rows.map(p=>`<tr><td>${esc(p.signal)}</td><td>${esc(p.name)}</td><td>${p.fill?fix(p.fill):'—'}</td><td>${p.age??'—'}</td><td>${state(p)}</td><td>${p.state==='open'?(p.age>=20?'顺延退出':fix(p.lower)):'—'}</td></tr>`).join('')}</tbody></table></div>
 <p class="explain">每个信号独立模拟，收盘后更新。未计组合仓位限制，与实际持仓及其提醒分开。</p></section>`;
}
function equityChart(curve){
 const compared=curve.every(p=>Number.isFinite(p.original));
 const values=curve.flatMap(p=>[p.net,p.benchmark,p.matched,...(compared?[p.original]:[])]);
 const hi=Math.max(1,...values),lo=Math.min(-1,...values);
 const y=value=>12+142*(hi-value)/(hi-lo);
 const line=field=>curve.map((p,i)=>`${(720*i/Math.max(1,curve.length-1)).toFixed(2)},${y(p[field]).toFixed(2)}`).join(' ');
 const returns=line('net');
 return `<div class="equity"><div class="chart-key"><b>${compared?'新版':'组合净收益'}</b>${compared?'<span class="oldCurve">原版</span>':''}<span>沪深 300</span><span>同仓位指数</span></div>
 <svg viewBox="0 0 720 168" role="img" aria-label="组合与沪深300累计收益曲线">
 <defs><linearGradient id="returnsFill" x2="0" y2="1"><stop stop-color="var(--blue)" stop-opacity=".16"/><stop offset="1" stop-color="var(--blue)" stop-opacity="0"/></linearGradient></defs>
 <polygon points="0,164 ${returns} 720,164" fill="url(#returnsFill)"/>
 <path d="M0 ${y(0)} H720" stroke="var(--line)" stroke-dasharray="5 4"/>
 <polyline points="${line('benchmark')}" fill="none" stroke="var(--muted)" stroke-width="2"/>
 <polyline points="${line('matched')}" fill="none" stroke="var(--down)" stroke-dasharray="4 3" stroke-width="1.8"/>
 ${compared?`<polyline points="${line('original')}" fill="none" stroke="#ae7b36" stroke-width="2"/>`:''}
 <polyline points="${returns}" fill="none" stroke="var(--blue)" stroke-width="2.5"/></svg>
 <div class="line"><span>${curve[0].date}</span><span>${curve.at(-1).date}</span></div></div>`;
}
const backtestYuan=new Intl.NumberFormat('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2,signDisplay:'exceptZero'});
const pnlText=v=>Number.isFinite(v)?backtestYuan.format(v):'—';
const backtestValue=(v,fmt=pct)=>Number.isFinite(v)?fmt(v):'—';
const backtestTable=(head,body)=>`<div class="scroll"><table><thead><tr>${head.map(x=>`<th>${x}</th>`).join('')}</tr></thead><tbody>${body.map(row=>`<tr>${row.map(x=>`<td>${x}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
function capitalReview(b){
 const n=b.comparison?.current;
 if(!n||!('realizedPnl' in n))return '';
 const points=v=>backtestValue(v,x=>(x>0?'+':'')+fix(x));
 const count=v=>backtestValue(v,String);
 return `<section class="net-check" id="capitalReview"><h3>资金盈亏 · 正式策略模拟</h3>
 ${metricList([['平仓净盈亏（元）',pnlText(n.realizedPnl)],['金额盈利因子',backtestValue(n.moneyProfitFactor,fix)],['单笔等权均值',backtestValue(n.meanNet)],['委托成交率',backtestValue(n.executionRate,x=>fix(x)+'%')]])}
 <p>平仓贡献 ${points(n.realizedContribution)} 个百分点，期末浮动贡献 ${points(n.openContribution)} 个百分点。</p>
 <details><summary class="link">按信号日查看盈亏与委托去向</summary>
 ${backtestTable(['信号日环境','净盈亏（元）','贡献（百分点）','平仓','盈利','单笔均值','交易日','有精选','委托'],
   b.comparison.environments.map(g=>[esc(g.tag),pnlText(g.realizedPnl),points(g.realizedContribution),g.closed,g.wins,backtestValue(g.average),g.days,g.signals,g.orders]))}
 <p>推荐 ${count(n.recommended)} 笔，下单前受限 ${count(n.screenedOut)} 笔，期末待执行 ${count(b.pending)} 笔。进入执行日 ${count(n.executed)} 笔，其中成交 ${count(n.filled)} 笔，资金或起买股数不足 ${count(n.restricted)} 笔，其他未成交 ${count(b.unfilled)} 笔。</p>
 <p>成交率按进入执行日的委托计算。各组贡献为平仓净盈亏除以初始本金，分项四舍五入后合计可能有尾差。金额盈利因子为平仓总盈利除以总亏损绝对值，没有亏损时显示 —。单笔均值对每笔净收益率等权计算。</p>
 </details></section>`;
}
function researchView(research,current){
 if(!research?.score||!research.limited)return '<p>缺少可核验的独立回放，暂不展示排序和限仓实验。</p>';
 const books=[['正式策略',current],['仅改综合分排序',research.score],['仅降低仓位上限至 15%',research.limited]];
 return `<details id="researchCompare"><summary class="link">单独改变排序或仓位 · 研究方案未启用</summary>
 ${backtestTable(['独立模拟','净收益','最大回撤','平均仓位','平仓','金额盈利因子'],books.map(([label,v])=>[label,backtestValue(v.net),backtestValue(v.drawdown),backtestValue(v.meanExposure,x=>fix(x)+'%'),backtestValue(v.closed,String),backtestValue(v.moneyProfitFactor,fix)]))}
 <p>综合分排序保留强行业试仓日的原顺序。限仓方案沿用正式名单，新仓组合上限最多 15%，每只最多占上限的三分之一，不强制减仓。两组沿用正式择时和动态退出。</p></details>`;
}
function comparisonView(b){
 const c=b.comparison;
 if(!c)return '<p class="warning">原版历史结果，尚未按新版重算。</p>';
 const {original:o,current:n}=c;
 const pp=v=>(v>0?'+':'')+fix(v)+' 个百分点';
 const table=backtestTable,short=backtestValue;
 const variants=[['原版',o],['仅改低波动排序',c.lowVol],['再加试仓及急跌暂停',c.timing],['完整新版',n]];
 const metrics=[['年化收益','annualized',pct],['同仓位指数','matched',pct],['同仓位超额','overMatched',pp],['平均仓位','meanExposure',pct],['空仓天数','flatDays',String],['委托成交率','executionRate',x=>fix(x)+'%'],['平均持有日','meanAge',fix],['盈亏比','payoff',fix],['金额盈利因子','moneyProfitFactor',fix],['收益率盈利因子','profitFactor',fix],['最差单笔','worst',pct],['最长连亏','maxLossRun',String]];
 const trial=c.environments.find(x=>x.tag==='强行业试仓');
 const names=ids=>ids.map(code).map(esc).join(' / ')||'—';
 return `<section class="net-check" id="swingCompare"><h3>新版与原版 · 净收益相差 ${pp(n.net-o.net)}</h3>
 ${table(['改动顺序','净收益','最大回撤','平仓','胜率'],variants.map(([name,v])=>[name,pct(v.net),pct(v.drawdown),v.closed,short(v.winRate)]))}
 <p>${trial?`强行业试仓平仓 ${trial.closed} 笔，盈利 ${trial.wins} 笔。`:'本期未触发强行业试仓。'}仅关闭行业试仓时组合收益为 ${pct(c.noTrial.net)}。同一历史区间用于比较和选定规则，缺少独立样本外验证。</p>
 <details><summary class="link">风险、分段与成本压力测试</summary>
 ${table(['同区间独立模拟','原版','新版'],[
 ...metrics.map(([label,key,fmt])=>[label,short(o[key],fmt),short(n[key],fmt)]),
 ...(b.windows||[]).map(w=>[w.start+' 至 '+w.end,pct(w.original.net)+' · '+w.original.closed+' 笔',pct(w.net)+' · '+(w.hits+w.stops+w.timeout)+' 笔']),
 ...c.costs.map(x=>['每笔往返扣 '+fix(x.fee)+' 个百分点',pct(x.original),pct(x.current)])])}
 <p>各段从空仓独立起算。按实际日历天数折算年化，不满 90 天不展示。成本测试固定信号，按各自成本重新撮合。各期可能有未平仓交易。</p>
 ${'realizedPnl' in n?'':table(['信号日环境','交易日','有精选','委托','平仓','盈利','单笔均值'],c.environments.map(g=>[esc(g.tag),g.days,g.signals,g.orders,g.closed,g.wins,short(g.average)]))}
 </details>
 ${researchView(c.research,n)}
 <details><summary class="link">核对 ${c.changes.length} 天名单或顺序变化及原版成交</summary>
 ${table(['日期','原版','新版'],c.changes.map(d=>[d.date,names(d.before),names(d.after)]))}
 ${table(['原版股票','信号日','买入','卖出','原因','净收益'],c.originalTrades.map(t=>[esc(t.name),t.signal,t.date+' · '+fix(t.fill),t.exit+' · '+fix(t.sell),exitName[t.reason],pct(t.net)]))}
 </details></section>`;
}
function robustnessView(b){
 if(!b.robustness)return '';
 const {baseline,filtered,changes}=b.robustness;
 const delta=filtered.net-baseline.net;
 const fields=[['组合净收益','net',pct],['最大回撤','drawdown',pct],['同仓位沪深 300','matched',pct],['平均仓位','meanExposure',pct],
   ['已平仓','closed',String],['成交率（不计资金及起买股数限制）','fillRate',x=>fix(x)+'%'],['净盈利胜率','winRate',pct],['平均盈亏比','payoff',fix],['收益率盈利因子','profitFactor',fix],['最长连亏','maxLossRun',String],['平均持有天数','meanAge',fix]];
 const names=ids=>ids.map(code).map(esc).join(' / ')||'空缺';
 return `<div id="robustCheck" class="net-check"><h3>去掉最佳一笔，选股结果会变吗？</h3>
   <p>要求单股历史模拟去掉最赚钱的一笔后，剩余交易平均净收益仍为正。再按当前排序和行业限制重选，共 ${changes.length} 天名单变化。组合净收益 ${pct(baseline.net)} → ${pct(filtered.net)}，相差 ${delta>0?'+':''}${fix(delta,3)} 个百分点。仅作研究，未替换正式精选。</p>
   <details><summary class="link">比较风险、分段表现与换股记录</summary>
   <div class="scroll"><table><thead><tr><th>同区间独立模拟</th><th>正式精选</th><th>剔除最佳一笔</th></tr></thead><tbody>
   ${fields.map(([title,key,fmt])=>`<tr><td>${title}</td>${[baseline,filtered].map(r=>`<td>${r[key]==null?'—':fmt(r[key])}</td>`).join('')}</tr>`).join('')}
   ${(b.windows||[]).map(w=>`<tr><td>${w.start} 至 ${w.end}</td><td>${pct(w.net)} · 平仓 ${w.hits+w.stops+w.timeout} 笔</td><td>${pct(w.robust.net)} · 平仓 ${w.robust.closed} 笔</td></tr>`).join('')}
   ${changes.map(d=>`<tr><td>${d.date}</td><td>${names(d.before)}</td><td>${names(d.after)}</td></tr>`).join('')}
   </tbody></table></div><p>成交率按有结果的模拟委托计算，不含仓位限制和期末待执行。盈亏比为平均盈利与平均亏损绝对值之比，盈利因子按各笔净收益率的正负合计计算。各段独立空仓起算。请结合平仓笔数判断，空仓期间没有交易样本。</p></details></div>`;
}
function portfolioView(b){
 if(!b) return '<p class="explain">暂无可用的组合回测。运行 node stock.mjs backtest --days 243 后刷新看板。</p>';
 const rate=value=>value==null?'—':fix(value,1)+'%';
 const windows=(b.windows||[]).map(w=>`<tr><td>${w.start} 至 ${w.end}</td><td>${pct(w.net)}</td><td>${pct(w.benchmark)}</td><td>${pct(w.drawdown)}</td><td>${w.hits} / ${w.stops} / ${w.timeout}</td><td>${w.flatDays}</td></tr>`).join('');
 return `<div class="listhead"><h2>逐日组合回测</h2><span class="muted">${b.start} 至 ${b.end} · ${b.sessions} 个交易日</span></div>
 ${metricList([['组合净收益',pct(b.net)],['沪深 300',pct(b.benchmark)],['超额收益',fix(b.excess)+' 个百分点'],['最大回撤',pct(b.drawdown)]])}
 ${equityChart(b.curve)}
 ${capitalReview(b)}
 ${comparisonView(b)}
 ${robustnessView(b)}
 ${(() => {
  const r=b.review?.summary;
  if(!r)return '';
  const rate=r.stopRecoveryRate==null?'—':fix(r.stopRecoveryRate,1)+'%';
  const observed=r.observedStops,stopCount=n=>observed?n+' 笔':'—';
  return '<div class="review-summary"><div class="listhead"><h3>交易复盘摘要</h3><span class="muted">持有期仅计可确认波动。止损 '+r.stops+' 笔，其中 '+observed+' 笔有后续交易日行情。</span></div>'+metricList([['平均最大有利波动',r.meanMfe==null?'—':pct(r.meanMfe)],['平均最大不利波动',r.meanMae==null?'—':pct(r.meanMae)],['止损后回到成本',stopCount(r.recoveredAfterStop+' / '+observed)],['止损后达到 +10%',stopCount(r.targetAfterStop)],['止损后跌至 −10% 或更低',stopCount(r.deepLossAfterStop)],['止损后恢复率',rate]])+'</div>';
})()}
 ${metricList([['已平仓 / 盈利',`${b.trades.length} / ${b.wins} 笔`],[b.comparison?'跟踪退出占比':'止盈率',rate(b.hitRate)],['止损率',rate(b.stopRate)],['净盈利胜率',rate(b.winRate)]])}
 <p class="explain">${b.comparison?'触发跟踪退出':'按价格触发止盈'} ${b.hits} 笔，止损 ${b.stops} 笔，到期 ${b.timeout} 笔。扣费后净收益达到 10% 的有 ${b.trades.filter(t=>t.net>=10).length} 笔。期末持仓 ${b.open} 笔。${b.comparison?.current?.executed==null?`未成交 ${b.unfilled} 笔，仓位或资金限制 ${b.blocked} 笔，待执行 ${b.pending} 笔。`:''}按组合前一日收盘仓位配置沪深 300 的模拟收益为 ${pct(b.matched)}，其余资金计零息。平均仓位 ${rate(b.meanExposure)}，收盘空仓 ${b.flatDays} 天。缺失候选日线 ${b.missing} 条，持仓缺价 ${b.suspended} 次。</p>
 ${b.netTarget?`<div class="net-check"><h3>原版对照 · 扣费后赚 10%</h3><p>按原版名单和原版择时，将止盈价调到成本上方 10.15%，向上取整到分，止损仍按 −5%。独立回放共平仓 ${b.netTarget.closed} 笔，其中 ${b.netTarget.reached} 笔净收益达到 10%，止损 ${b.netTarget.stops} 笔，组合收益 ${pct(b.netTarget.net)}，最大回撤 ${pct(b.netTarget.drawdown)}。持仓提醒仍按价格涨幅 10% 触发。</p></div>`:''}
 ${policyReview(b)}
 ${windows?`<div class="scroll"><table><thead><tr><th>各段独立起算</th><th>组合</th><th>沪深 300</th><th>回撤</th><th>${b.comparison?'跟踪退出':'止盈'} / 止损 / 到期</th><th>空仓天数</th></tr></thead><tbody>${windows}</tbody></table></div>`:''}
 <p class="explain">初始资金 100 万元，收盘逐日计价，现金收益按零计。按当时已披露财报及公告重选，按日线模拟成交，往返成本 0.15%。分段从空仓重算。弱市低仓位也会产生正超额。历史财报修订、行业重分类与日内成交顺序均可能影响结果。</p>
 ${(() => {
  const rows=(b.recommendations||[]).slice().reverse();
  if(!rows.length)return '';
  return '<details class="trade-log" open><summary>推荐追踪</summary><div class="scroll"><table><thead><tr><th>信号日</th><th>股票</th><th>评分</th><th>参考买入</th><th>状态</th><th>成交价</th><th>退出原因</th><th>净收益</th></tr></thead><tbody>'+rows.map(r=>'<tr><td>'+r.signalDate+'</td><td>'+esc(r.name)+'</td><td>'+fix(r.score,1)+'</td><td>'+fix(r.reference)+'</td><td>'+esc(r.status)+'</td><td>'+(r.fill==null?'—':fix(r.fill))+'</td><td>'+esc(exitName[r.reason]||r.reason||'—')+'</td><td class="'+color(r.net)+'">'+(r.net==null?'—':pct(r.net))+'</td></tr>').join('')+'</tbody></table></div></details>';
})()} <details class="trade-log"><summary>逐日候选与下单记录</summary><div class="scroll"><table><thead><tr><th>信号日</th><th>新仓上限</th><th>近20日政策</th><th>入选顺序与准入分</th><th>模拟委托代码</th></tr></thead><tbody>${[...b.decisions].reverse().map(d=>`<tr><td>${d.date}</td><td>${d.cap}%${d.sectorTrial?' · 强行业试仓':''}</td><td>${d.policy?.map(k=>policyKinds[k]).join(" / ")||"—"}</td><td>${d.picks.map(s=>esc(s.name)+' '+fix(s.score,1)+(s.atrPct!=null?' / ATR '+fix(s.atrPct)+'%':'')).join(' · ')||'—'}</td><td>${d.orders.map(code).join(' / ')||'—'}</td></tr>`).join('')}</tbody></table></div></details>
 <details class="trade-log" open><summary>已平仓明细</summary><div class="scroll"><table><thead><tr><th>股票</th><th>信号日</th><th>买入日</th><th>成交价</th><th>卖出日</th><th>卖出价</th><th>退出原因</th><th>净收益</th><th>净盈亏（元）</th></tr></thead><tbody>${[...b.trades].reverse().map(t=>`<tr><td>${esc(t.name)}</td><td>${t.signal}</td><td>${t.date}</td><td>${fix(t.fill)}</td><td>${t.exit}</td><td>${fix(t.sell)}</td><td>${exitName[t.reason]}${t.ambiguous?'（同日双触）':''}</td><td class="${color(t.net)}">${pct(t.net)}</td><td class="${color(t.pnl)}">${pnlText(t.pnl)}</td></tr>`).join('')}</tbody></table></div></details>`;
}
function test(){
 $('#content').innerHTML=top('策略回测','')+`<section class="surface list backtest">${portfolioView(db.backtest)}</section>`;
}
function draw(plot){
 const id=plot.dataset.stock,bars=db.history[id]||recentBars.get(id),w=plot.clientWidth,h=plot.clientHeight;
 if(!bars?.length||w<100||!h)return;
 const n=Math.min(period,bars.length),s=bars.slice(-n),start=bars.length-n;
 const r=w-48,step=(r-3)/n,X=i=>3+(i+.5)*step;
 const levels=[5,10,20].map((len,j)=>({len,col:['#f6a02c','#4778f7','#ab70e7'][j],values:s.map((k,i)=>start+i+1<len?null:bars.slice(start+i+1-len,start+i+1).reduce((v,d)=>v+d[2],0)/len)}));
 const vals=levels.flatMap(l=>l.values).filter(v=>v!=null),buy=validPlan()&&db.picks.includes(id)?db.analysis[id].buy:null;
 const low=Math.min(...s.map(k=>k[4]),...vals,buy??Infinity),high=Math.max(...s.map(k=>k[3]),...vals);
 const span=(high-low||1)*1.12,top=high+span*.055,base=h-27,ph=h*.66,Y=v=>10+ph*(top-v)/span;
 const vol=Math.max(1,...s.map(k=>k[5])),cw=Math.max(1,step*.64);
 let svg=`<svg width="${w}" height="${h}" aria-label="${name(id)}近${n}个交易日前复权日K及成交量" role="img">`;
 const line=(a,b,c,d,cl='grid',more='')=>`<path d="M${a} ${b}L${c} ${d}" class="${cl}" ${more}/>`;
 const label=(x,y,t,anchor='start')=>`<text x="${x}" y="${y}" text-anchor="${anchor}">${t}</text>`;
 for(let j=0;j<=4;j++){
   const y=10+j*ph/4,val=top-j*span/4;
   svg+=line(0,y,r,y);if(!buy||Math.abs(Y(buy)-y)>15)svg+=label(w-1,y+4,fix(val),'end');
 }
 const count=w<480?4:6;
 for(let j=0;j<count;j++){
   const i=Math.round(j*(n-1)/(count-1));svg+=label(j===0?0:j===count-1?r:X(i),h-5,s[i][0].slice(5).replace('-','/'),j===0?'start':j===count-1?'end':'middle');
 }
 svg+=line(0,base,r,base)+label(w-1,base-2,'成交量','end');
 s.forEach(([,o,c,hi,lo,v],i)=>{
   const x=X(i),cl=c>=o?'up':'down',vh=(base-ph-28)*v/vol;
   svg+=`<g class="${cl}">${line(x,Y(hi),x,Y(lo),'wick')}<rect x="${x-cw/2}" y="${Math.min(Y(o),Y(c))}" width="${cw}" height="${Math.max(1.3,Math.abs(Y(c)-Y(o)))}" fill="currentColor" rx=".45"/><rect x="${x-cw/2}" y="${base-vh}" width="${cw}" height="${vh}" fill="currentColor" opacity=".53" rx=".5"/></g>`;
 });
 levels.forEach(({col,values})=>{const ps=values.map((v,i)=>v===null?'':X(i)+','+Y(v)).join(' ');svg+=`<polyline fill="none" stroke="${col}" points="${ps}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>`});
 if(buy){const y=Y(buy);svg+=line(0,y,r,y,'guide')+`<rect x="${w-47}" y="${y-10}" width="47" height="20" rx="4" fill="var(--blue)"/><text x="${w-23.5}" y="${y+4}" text-anchor="middle" style="fill:white">${fix(buy)}</text>`}
 plot.innerHTML=svg+`<g class="cross" visibility="hidden">${line(0,0,0,base,'hair')}</g></svg><div class="tip" hidden></div>`;
 const legend=plot.previousElementSibling;
 const setLegend=i=>legend.innerHTML=levels.map(l=>`<span style="color:${l.col}">MA${l.len} ${l.values[i]===null?'—':fix(l.values[i])}</span>`).join('')+(buy?'<span class="blue"><i></i>参考买入价</span>':'');
 setLegend(n-1);
 const tip=plot.querySelector('.tip'),cross=plot.querySelector('.cross');
 plot.onpointermove=e=>{
   const x=e.clientX-plot.getBoundingClientRect().left,i=Math.min(n-1,Math.max(0,Math.floor((x-3)/step))),[date,o,c,hi,lo,v]=s[i];
   setLegend(i);cross.setAttribute('visibility','visible');cross.setAttribute('transform',`translate(${X(i)},0)`);
   tip.hidden=false;tip.style.left=(x<w/2?w-tip.offsetWidth-12:6)+'px';
   tip.innerHTML=`<b>${date}</b>${[['开盘',fix(o)],['收盘',fix(c)],['最高',fix(hi)],['最低',fix(lo)],['成交量',fix(v/10000)+' 万手']].map(([k,v])=>`<div>${k}<b>${v}</b></div>`).join('')}`;
 };
 plot.onpointerleave=()=>{tip.hidden=true;cross.setAttribute('visibility','hidden');setLegend(n-1)};
}
const observer=new ResizeObserver(entries=>entries.forEach(e=>draw(e.target)));
function drawAll(){observer.disconnect();all('.plot').forEach(e=>{observer.observe(e);draw(e)})}
function dialog(title,html,wide=false){
 const m=$('#modal');m.classList.toggle('wide',wide);$('#sheet').innerHTML=`<div class="modalTitle"><h2>${title}</h2><button class="iconbtn" data-action="close" aria-label="关闭">${ico('x',22)}</button></div>${html}`;
 if(!m.open)m.showModal();m.scrollTop=0;drawAll();
}
$('#modal').onclick=e=>{if(e.target===$('#modal'))$('#modal').close()};
$('#modal').onclose=()=>{modalId='';$('#sheet').innerHTML='';drawAll()};
function method(){
 dialog('选股逻辑与数据来源',`<div class="doc"><h3>何时暂停开仓</h3><p>常规开仓要求沪深 300 站上 60 日均线，20 日均线高于 5 日前。上涨占比低于 35%、指数单日跌幅达到 2% 或 5 日跌幅达到 3%，或指数在 20 日线下且 5 日涨幅不为正时暂停。谨慎期新仓组合上限 15%，常规期 45%，已有仓位占用额度。每只上限为组合上限的三分之一，每行业最多一只。</p>
 <h3>弱市强行业试仓</h3><p>常规及政策择时均暂停时，要求未触发急跌暂停，政策来源齐全且无融资收紧，沪深 300 高于 20 日线、近 5 日上涨、市场上涨占比至少 55%。仅限初筛前 60 只中，当日行业上涨占比至少 70%、平均涨幅领先市场至少 1.5 个百分点，近 5 日每天至少 5 只样本、至少 3 天跑赢且每天领先幅度合计至少 3 个百分点的行业。组合上限 15%，单股 5%。</p>
 <h3>政策如何影响择时</h3><p>核对近 20 个交易日的上交所热点动态、深交所本所要闻和证监会要闻。交易所按相关标题筛查正文。稳市表态和融资放宽作为观察依据。融资保证金上调期间，新仓上限收紧至最多 15%。</p>
 <p>政策提前试仓须有汇金或证金已增持 ETF 的明确披露、来源完整且无收紧信号。沪深 300 须站上 20 日线、20 日均线上行、近 5 日涨幅至少 2%，全市场上涨占比至少 55%。此时允许在未突破 60 日线时试仓，组合上限 15%。单一来源缺失时按原有大盘条件判断，并执行已知的收紧限制。</p>
 <p>新闻只标日期或晚于 15:10 时从下一交易日收盘计入。按公开日统计，新闻分类有遗漏，实际资金买入时间可能早于披露。以沪深 300 在 60 个交易日后的涨幅达到 10% 观察中期行情。近期事件尚待满期，历史频数难以推断政策因果。</p>
 <h3>财报、行业与公告</h3><p>按当日东方财富估值列表，剔除 ST、退、N/C 开头及价格低于 4 元的股票，日涨幅 0.2% 至 6%。财报披露日须早于信号日，要求归母净利与增速为正、营收同比非负、经营现金流为正、滚动市盈率在 0 至 60 倍之间。行业至少 5 只，平均表现不落后全市场且上涨占比至少 40%。按流通市值取前 60 只，剔除近 14 日至 15:10 公告标题含减持、预亏、立案等风险词或公告待核验者。</p>
 <h3>技术评分</h3><p>至少 120 根日线，日内最低价乘成交股数至少 2 亿，换手率 0.35% 至 15%（不含上限）。收阳并站上 20 日线，5 日涨幅不超过 8%，14 日平均真实波幅占比不超过 4%。近 240 个信号日需至少 5 笔不重叠的技术模拟平仓，平均净收益为正，止损占比不高于一半。保留原版 +10% / −5% 技术模拟作为准入依据。综合分至少 65，再按 14 日 ATR 除以收盘价从低到高排序，同值按市场代码排序，最多选 3 只。</p>
 <h3>成交和退出</h3><p>下一交易日限价为收盘价减 0.25 倍 ATR，至少减 0.01 元。低开取开盘价。跳过买入日除权、停牌、一字和未触价。初始止损取实际成交价减信号日 2 倍 ATR 与成本的 95% 中较高者，向上取整到分。触及成本的 110% 后，下一交易日起按此前持有高点回撤 4% 跟踪，保护价只上移。盘中限价成交当日仅以收盘价确认高点，按开盘成交则用最高价。买入日计第 1 日，次日起可卖。先查前一日确定的保护价，跳空低开按开盘价，满 20 日收盘退出，停牌、一字顺延。个人持仓提醒仍按原有固定阈值。每笔收益扣 0.15 个百分点。组合按日收盘计价，除权按参考价近似再投资。</p>
 <p>盘中行情和资金榜每分钟采集东方财富数据，缺失或延迟时以标注日期为准。持仓和盯盘复用新鲜行情，按需从新浪补采，腾讯备用。收盘快照按东方财富股票池与新浪成交核验，指数分时取自腾讯。行业、估值、财报及公告等另按各自来源和披露日更新。历史数据可能事后修订。触价不能保证成交，实际亏损可能超过 5%。</p></div>`);
}
function score(){
 const a=db.analysis[selected];
 const rows=[['历史止盈',30,0,`${a.trades.length} 笔中 ${a.hits} 笔先止盈`],['止损控制',25,1,`${a.stops} 笔先止损，计数经小样本平滑`],['趋势',15,2,`近 5 日 ${pct(a.gain)}`],['行业强度',10,3,`${esc(a.sector)} 领先 ${fix(a.strength)} 个百分点`],['基本面',10,4,`${a.period} 财报于 ${a.disclosed} 披露，归母净利同比 ${pct(a.growth)}`],['波动控制',10,5,`ATR 占比 ${fix(a.atrPct)}%`]];
 dialog(name(selected)+' · 评分详情',`<div class="doc"><h3>准入评分 ${fix(a.score,1)} / 100</h3><p>按 ATR 占比 ${fix(a.atrPct)}% 排序，信号日 ATR 为 ${fix(a.atr,3)} 元。原版技术模拟平均净收益 ${pct(a.net)}，去掉最好一笔后 ${a.withoutBest==null?'样本不足':pct(a.withoutBest)}。这项检查不参与评分。</p>${rows.map(([label,weight,i,desc])=>`<div class="factor"><b>${label}（${weight}%）</b><strong>${a.factors[i]}</strong><div><i style="width:${a.factors[i]}%"></i></div><p>${desc}</p></div>`).join('')}</div>`);
}
function indexDetail(i){
 const s=shownIndex(i);dialog(esc(s.name)+' · 分时走势',`<div class="doc"><h2 class="${color(s.pct)}">${fix(s.close)}　${pct(s.pct)}</h2><p>${s.sampled?esc(s.date)+' · 本机采样 '+s.line[0][0]+' 至 '+s.line.at(-1)[0]:db.date+'　昨收 '+fix(s.prev)}　最高 ${fix(Math.max(...s.line.map(p=>p[1])))}　最低 ${fix(Math.min(...s.line.map(p=>p[1])))}</p><div class="bigindex ${color(s.pct)}">${spark(s.line.map(p=>p[1]),'bigindex')}</div>${s.sampled?'':`<div class="axis">09:30<span>11:30 / 13:00</span>15:00</div>`}</div>`)
}
const recentBars=new Map();
async function stock(id){
 $('#results').hidden=true;$('#query').value='';modalId=id;
 const s=lookup[id];dialog(`${name(id)} ${fullCode(id)}`,`<div class="stocksummary"><h2 class="${color(s.pct)}">${fix(s.close)}　${pct(s.pct)}</h2><div class="line"><button class="link" data-action="study" data-id="${id}">个股投研</button>${star(id)}</div></div>${liveTag(id)}${researchLinks(id)}<div class="brief">${db.date} ${s.volume===0?'当日无成交，价格仅供估值参考':`收盘　开盘 ${fix(s.open)}　最高 ${fix(s.high)}　最低 ${fix(s.low)}　换手 ${numberText(s.turn,'%')}`}</div><div id="subchart" class="doc">正在读取日线…</div>`,true);
 try{
   if(s.volume===0){$('#subchart').textContent='暂无当日成交日线。';return}
   if(!db.history[id]&&!recentBars.has(id)){
     if(!online)throw Error();
     const res=await fetch('/api/bars/'+id,{headers:{'X-Revision':db.revision,'X-Decision':db.decisionId},signal:AbortSignal.timeout(30000)});
     if(res.status===409){if(modalId===id&&$('#subchart'))$('#subchart').textContent='收盘数据已更新，请刷新页面。';return}
     const r=await res.json();
     if(modalId!==id)return;
     if(!r.bars?.length||r.date!==db.date||r.revision!==db.revision||r.decisionId!==db.decisionId)throw Error();
     if(recentBars.size>=24)recentBars.delete(recentBars.keys().next().value);
     recentBars.set(id,r.bars);
   }
   if(modalId!==id||!$('#subchart'))return;
   $('#subchart').innerHTML=chartBox(id);drawAll();
 }catch{if(modalId===id&&$('#subchart'))$('#subchart').textContent=online?'该股暂无可核验的日线，仅显示收盘快照。':'离线快照仅包含精选股日线。运行启动脚本可查询其他股票。'}
}
const query=$('#query'),results=$('#results');
function search(){
 const q=query.value.trim().toLowerCase();
 if(q&&db.files?.stocks){
   results.hidden=false;results.textContent='正在读取股票列表…';
   const current=()=>!results.hidden&&query.value.trim().toLowerCase()===q;
   loadPart('stocks').then(()=>{if(current())search()},()=>{
     if(current())results.textContent='股票列表读取失败，请刷新页面。';
   });
   return;
 }
 const rows=q?matchStocks(q,8):db.picks.map(id=>lookup[id]);
 results.hidden=false;results.innerHTML=`<div class="hint">${q?rows.length?'搜索结果 · ↑ ↓ 选择，回车查看':'未找到匹配的股票':'本期精选'}</div>`+rows.map(s=>`<div class="result"><button data-action="stock" data-id="${s.id}">${name(s.id)} ${fullCode(s.id)}<b data-search-price="${s.id}" class="${color(s.pct)}">${fix(s.close)}</b></button>${star(s.id)}</div>`).join('');paintSearchPrices();
}
query.oninput=search;
query.onfocus=()=>{
 if(db.files?.stocks)void loadPart('stocks').catch(()=>{});
 search();
};
query.onkeydown=e=>{
 if(e.isComposing)return;
 if(e.key==='Escape'){results.hidden=true;query.blur();return}
 if(results.hidden)return;
 const rows=all('#results .result');
 if(!rows.length)return;
 const current=rows.findIndex(row=>row.classList.contains('current'));
 if(e.key==='Enter'){
   e.preventDefault();
   rows[Math.max(0,current)].querySelector('[data-action="stock"]').click();
 }else if(e.key==='ArrowUp'||e.key==='ArrowDown'){
   e.preventDefault();
   const delta=e.key==='ArrowUp'?-1:1;
   const index=current<0?(delta>0?0:rows.length-1):(current+delta+rows.length)%rows.length;
   rows[current]?.classList.remove('current');
   rows[index].classList.add('current');
   rows[index].scrollIntoView({block:'nearest'});
 }
};
document.addEventListener('keydown',e=>{if(e.key==='/'&&!$('#modal').open&&!e.target.closest('input,textarea,select,[contenteditable]')&&!e.ctrlKey&&!e.metaKey&&!e.altKey){e.preventDefault();query.focus()}});
async function update(){
 if(updating)return;
 if(!online){dialog('更新行情','<div class="doc"><p>当前是离线快照。双击项目文件夹内的「启动看板.cmd」，即可打开支持联网更新的版本。</p></div>');return}
 if(await pollPrices())return notice($('#liveInfo').textContent); updating=true;if($('.refresh'))$('.refresh').disabled=true;
 try{
  const r=await fetch('/api/update',{method:'POST',headers:{'X-Local':'1','Content-Type':'application/json'},body:'{}'});if(!r.ok)throw Error();const {date,updated,viewId}=await r.json();
  if(viewId&&viewId!==db.viewId || date>db.date || (updated && updated!==db.updated) || !db.strategy.policy || db.strategy.policy.missing.length || db.strategy.problem || db.strategy.unknown)location.reload();else notice('暂无更新，当前为 '+db.date+' 收盘数据');
 }catch{notice('未获取到完整收盘行情，保留 '+db.date+' 快照')}
 finally{updating=false;if($('.refresh'))$('.refresh').disabled=false}
}
document.addEventListener('click',e=>{
 if(!e.target.closest('#search'))results.hidden=true;
 const btn=e.target.closest('[data-action]');if(!btn)return;
 const id=btn.dataset.id;
 switch(btn.dataset.action){
 case 'select':selected=id;selectPage();all('.pick').forEach(p=>{p.classList.toggle('selected',p.dataset.id===id);p.querySelector('.card-hit').setAttribute('aria-pressed',p.dataset.id===id)});detail();if(innerWidth<761)$('#analysis').scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'start'});break;
 case 'star':{
  if(saved.has(id)){
    saved.delete(id);
    const seen=load('watch-observed',{});
    if(seen?.[id]){delete seen[id];store('watch-observed',seen)}
  }else saved.add(id);
  store('watch',[...saved]);
  all(`.star[data-id="${id}"]`).forEach(el=>el.outerHTML=star(id));if(view==='watch'&&!db.files?.stocks)watch();notice(name(id)+(saved.has(id)?' 已加入自选':' 已移出自选'));break}
 case 'period':period=+id;all('.ranges button').forEach(b=>b.classList.toggle('active',b.dataset.id===id));drawAll();break;
 case 'expand':if($('#modal').open){$('#modal').close()}else dialog('行情走势',chartBox(selected),true);break;
 case 'method':method();break;
 case 'sources':showSources();break;
 case 'feishu':pushPanel();break;
 case 'close':$('#modal').close();break;
 case 'score':score();break;
 case 'backtest':location.hash='test';break;
 case 'add':query.focus();break;
 case 'stock':stock(id);break;
 case 'study':study(id);break;
 case 'index':indexDetail(+id);break;
 case 'refresh':update();break;
 }
});
function route(){
 if(view==='technical'&&$('#technical-tools')&&(activeTechnicalTool()||location.hash==='#technical'&&$('#technical-detail')))mountTechnicalTools();
 else render();
 scrollTo(0,0);
 if(location.hash==='#feishu'){history.replaceState(null,'',location.pathname+'#home');pushPanel()}
}
$('#researchMenu').onclick=openResearchMenu;
window.onhashchange=route;
function keepDeskOpen(){
 if(view!=='desk')return false;
 if(!$('#deskRefresh')){
   $('#stale').insertAdjacentHTML('beforeend','<p class="warning">快照或交易时段已更新，当前研究仍使用原数据。完成编辑后请 <button class="link" id="deskRefresh">重新加载</button></p>');
   $('#deskRefresh').onclick=()=>location.reload();
 }
 return true;
}
let checkingStatus=false;
setInterval(async()=>{
 if(document.hidden||checkingStatus)return;
 if(renderedAt!==cnClock().slice(0,10)+'-'+old()&&!keepDeskOpen())render();
 if(!online)return;
 checkingStatus=true;
 try{const s=await (await fetch('/api/status',{signal:AbortSignal.timeout(8000)})).json();
  if((s.viewId&&s.viewId!==db.viewId||s.date>db.date||s.date===db.date&&s.updated>db.updated)&&!$('#modal').open&&!keepDeskOpen()&&!document.activeElement.matches('input,textarea,select'))location.reload();
  else if(view==='technical'&&s.date===db.date)await refreshTechnical();
  else if((view==='watch'||view==='holdings')&&s.date===db.date)await attachEvidence($('#content'));
  else if((view==='lab'||view==='picks')&&s.date===db.date){
    const root=$('#studyEvidence')||$('#aiSelection');
    if(root)await attachEvidence(root);
  }
 }catch{}finally{checkingStatus=false}
},60000);


async function pushPanel(op='status',input={}){
 if(!online){dialog('飞书推送','<div class="doc"><p>离线快照不能发送消息。请双击「启动看板.cmd」，在联网看板里设置飞书推送。</p></div>');return}
 if(op==='status')dialog('飞书推送','<div class="doc" id="fsPanel">正在读取本机设置…</div>');
 const panel=$('#fsPanel');if(!panel)return;
 panel.querySelectorAll('button').forEach(b=>b.disabled=true);
 const result=panel.querySelector('[role="status"]');if(result)result.textContent=op==='disable'?'正在解除绑定…':'正在核对发送状态…';
 let state;
 try{
   const res=await fetch('/api/feishu',{method:'POST',headers:{'Content-Type':'application/json','X-Local':'1'},body:JSON.stringify({op,...input})});
   state=await res.json();
   if(!res.ok||state.problem){throw Error(state.problem||'无法读取设置，请重新启动看板。')}
 }catch(err){
   (result||panel).textContent=err.message==='Failed to fetch'?'无法连接本地服务，请重新启动看板。':err.message;
   panel.querySelectorAll('button').forEach(b=>b.disabled=false);return;
 }
 if(!panel.isConnected)return;
 const {ready,enabled,lastSent,date,preview,error}=state;
 const sent=lastSent===date;
 const message=error||(!enabled?(op==='disable'?'已停用，并移除本机保存的机器人地址和密钥。':'尚未连接飞书群。'):sent?`飞书已接收 ${date} 的选股消息。`:lastSent?`上次推送：${lastSent}`:'已绑定，等待当天收盘数据。');
 panel.innerHTML=`<div class="pushHeader"><h3>交易日收盘后自动发送</h3><span class="${error?'up':enabled?'down':'muted'}">${error?'需检查':enabled?'已启用':'未启用'}</span></div>
 <p>北京时间 15:10 起，当天行情核验完成后发送一次。请保持本地看板服务运行，休市或行情过期不发送。</p>
 <div role="status" class="${error?'up':''}">${esc(message)}</div>
 <details class="pushPreview"><summary>${date} 收盘建议预览${ready?'':'（仅供查看）'}</summary><pre>${esc(preview)}</pre></details>
 ${enabled?`<div class="pushBtns">${ready&&!sent?'<button type="button" class="primary" id="retryPush">重试本期推送</button>':''}<button type="button" id="disablePush">停用并解除绑定</button></div>`:''}
 <details class="pushSetup" ${enabled?'':'open'}><summary>${enabled?'更换机器人或更新签名':'连接飞书群'}</summary>
 <p>飞书群右上角「…」→ 设置 → 群机器人 → 添加机器人 → 自定义机器人。如使用关键词，请设置「知势」。</p>
 <form id="fsSetup" method="post" autocomplete="off"><label>机器人 Webhook 地址<input type="password" required name="hook" autocomplete="new-password" maxlength="220" placeholder="粘贴飞书自定义机器人的地址"></label>
 <label>签名密钥 <span class="muted">（仅开启签名校验时填写）</span><input type="password" name="secret" autocomplete="new-password" maxlength="256" placeholder="未启用签名校验可留空"></label>
 <p>地址与密钥由本机 Windows 账户加密保存。发送每日精选和已登记持仓的触发提醒，不发送自选列表。${ready?'保存时会向目标群发送本期建议，已送达的同一机器人不重复发送。':'保存后从下一次有效收盘开始推送。'}</p>
 <button class="primary">${ready?'保存并发送本期建议':'保存并启用推送'}</button></form></details>`;
 panel.querySelector('form').onsubmit=e=>{
   e.preventDefault();const form=e.currentTarget;
   const hook=form.elements.hook.value.trim(),secret=form.elements.secret.value.trim();
   if(!/^https:\/\/open\.feishu\.cn\/open-apis\/bot\/v2\/hook\/[a-zA-Z0-9_-]{16,128}$/.test(hook)){
     form.elements.hook.setCustomValidity('请使用飞书自定义机器人的完整 Webhook 地址');form.elements.hook.reportValidity();form.elements.hook.oninput=()=>form.elements.hook.setCustomValidity('');return;
   }
   form.reset();pushPanel('enable',{hook,secret});
 };
 if($('#disablePush'))$('#disablePush').onclick=()=>{if(confirm('停用每日推送，并清除本机保存的机器人地址和密钥？'))pushPanel('disable')};
 if($('#retryPush'))$('#retryPush').onclick=()=>{if(confirm('请先确认群里没有本期消息，以免重复发送。继续重试吗？'))pushPanel('retry')};
}
