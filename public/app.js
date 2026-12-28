'use strict';
const $=q=>document.querySelector(q),all=q=>Array.from(document.querySelectorAll(q));
const paths={search:'<circle cx="10.6" cy="10.6" r="7.4"/><path d="m16 16 5 5"/>',moon:'<path d="M20.9 13.1A9 9 0 0 1 10.8 3a9.1 9.1 0 1 0 10.1 10.1Z"/>',sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1"/>',star:'<path d="M12 2.6 15 9l7 .8-5.15 4.87L18.2 21 12 17.7 5.8 21l1.35-6.33L2 9.8 9 9Z"/>',calendar:'<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7.5 3v4m9-4v4M3 10h18m-13 5h1m3 0h1"/>',refresh:'<path d="M20 10a8 8 0 0 0-14-3L3 10m0-6v6h6M4 14a8 8 0 0 0 14 3l3-3m0 6v-6h-6"/>',info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9v.2"/>',book:'<path d="M3 4q4-2 9 1 5-3 9-1v15q-4-2-9 1-5-3-9-1zM12 5v15"/>',arrow:'<path d="m9 5 7 7-7 7"/>',x:'<path d="m6 6 12 12M18 6 6 18"/>',target:'<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',trend:'<path d="m2 17 7-7 4 4 8-9m-6 0h6v6"/>',shield:'<path d="m12 2 8 3v6q0 7-8 11-8-4-8-11V5zM9 12l2 2 4-5"/>',spark:'<path d="M10 3c1.4 6.6 2.4 7.6 9 9-6.6 1.4-7.6 2.4-9 9-1.4-6.6-2.4-7.6-9-9 6.6-1.4 7.6-2.4 9-9ZM19 1v6m-3-3h6m-3 13v5m-2.5-2.5h5"/>',chart:'<path d="M4 20V10m8 10V4m8 16v-7" stroke-width="3"/>',expand:'<path d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5"/>',plus:'<path d="M4 12h16M12 4v16"/>',down:'<path d="m5 9 7 7 7-7"/>'};
const ico=(name,size=18)=>`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${paths[name]}</svg>`;
all('[data-i]').forEach(e=>e.innerHTML=ico(e.dataset.i));
function load(k,f){try{return JSON.parse(localStorage.getItem('zhishi-'+k))??f}catch{return f}}
function store(k,v){try{localStorage.setItem('zhishi-'+k,JSON.stringify(v))}catch{notice('当前浏览器仅能临时保存设置')}}
const esc=t=>String(t).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const fix=(n,d=2)=>(Math.round((Number(n)+Math.sign(n)*1e-9)*10**d)/10**d).toFixed(d),pct=n=>(n>0?'+':'')+fix(n)+'%',color=n=>n>0?'up':n<0?'down':'neutral';
const lookup=Object.fromEntries(db.stocks.map(s=>[s.id,s]));
const name=id=>esc(lookup[id].name),code=id=>id.slice(2),exchange=id=>({sh:'沪',sz:'深',bj:'京'})[id.slice(0,2)];
const fullCode=id=>`<span class="code"><i class="${id.slice(0,2)}">${exchange(id)}</i>${code(id)}</span>`;
const online=location.protocol.startsWith('http');
let saved=new Set(load('watch',[]).filter(id=>lookup[id])),selected=db.picks[0],view='home',period=60,modalId='',toastTimer,updating=false;
const cnClock=()=>new Date(Date.now()+28800000).toISOString();
const target=new Date(db.targetDate),iso=target.toISOString().slice(0,10),targetText=`${target.getUTCMonth()+1}月${target.getUTCDate()}日 周${'日一二三四五六'[target.getUTCDay()]}`;
const old=()=>cnClock()>=iso+'T15:00';
let renderedAt;
function notice(txt){const e=$('#toast');clearTimeout(toastTimer);e.textContent=txt;e.hidden=false;toastTimer=setTimeout(()=>e.hidden=true,3000)}
function setTheme(dark){document.body.classList.toggle('night',dark);$('#theme').innerHTML=ico(dark?'sun':'moon',21);store('night',dark)}
setTheme(load('night',false));$('#theme').onclick=()=>setTheme(!document.body.classList.contains('night'));
function spark(vals,id,stock=false){
  const w=stock?130:98,h=stock?53:41,p=stock?5:2,min=Math.min(...vals),max=Math.max(...vals),dy=max-min||1;
  const points=vals.map((v,i)=>[+(p+(w-p*2)*i/Math.max(1,vals.length-1)).toFixed(2),+(p+(max-v)/dy*(h-p*2)).toFixed(2)]);
  const path='M'+points.join(' L');
  return `<svg aria-hidden="true" viewBox="0 0 ${w} ${h+3}" class="spark"><defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="currentColor" stop-opacity="${stock?.24:.18}"/><stop offset="100%" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs><path d="${path} V${h+2}H${p}Z" fill="url(#${id})"/><path d="${path}" stroke="currentColor" stroke-width="${stock?1.95:1.45}" fill="none" stroke-linejoin="round" stroke-linecap="round"/>${stock?`<circle cx="${w-p}" cy="${points.at(-1)[1]}" r="3.4" fill="currentColor" stroke="var(--card)" stroke-width="1.2"/>`:''}</svg>`;
}
$('#market').innerHTML=db.indices.map((s,i)=>`<button class="index ${color(s.pct)}" data-action="index" data-id="${i}" title="${s.name} · 查看分时走势"><div><div class="iname">${s.name}</div><div class="ivalue">${fix(s.close)} <small>${pct(s.pct)}</small></div></div>${spark(s.line.filter((_,j)=>j%3===0||j===s.line.length-1).map(p=>p[1]),'ix'+i)}</button>`).join('');
function star(id){const on=saved.has(id),text=(on?'移出自选':'加入自选');return `<button class="iconbtn star ${on?'on':''}" aria-pressed="${on}" data-action="star" data-id="${id}" title="${text}" aria-label="${text} ${name(id)}">${ico('star',21)}</button>`}
function top(title,sub,actions=''){
 return `<div class="heading"><div class="line"><h1>${title}</h1>${sub?`<span class="date">${ico('calendar',16)} ${sub}</span>`:''}</div><div class="line controls">${actions}<span class="stamp"><b></b>${db.date.slice(5)} 收盘数据</span><button data-action="refresh" aria-label="刷新行情" title="刷新行情" class="iconbtn refresh" ${updating?'disabled':''}>${ico('refresh',17)}</button><span class="sep"></span><button class="method" data-action="method">${ico('book',16)} 选股逻辑</button></div></div>`;
}
function render(){
  renderedAt=cnClock().slice(0,10)+'-'+old();
  const requested=location.hash.slice(1)||new URLSearchParams(location.search).get('view');
  const page=selectPage(requested);
  labTab=page==='lab'?'research':page;
  view=['lab','unlocks','ai','screen','radar'].includes(page)?'lab':page;
  $('#stale').innerHTML=old()?`<p class="warning">当前为 ${db.date} 历史快照，参考价已过期。${online?'请刷新行情获取新分析。':'请运行启动脚本更新行情。'}</p>`:'';
  $('#market').hidden=!['home','pulse'].includes(view);
  if(view==='stage'){stagePage();return}
  if(view==='sequoia'){sequoiaPage();return}
  if(view==='flow'){flowPage();return}
  if(view==='pulse'){pulsePage();return}
  if(view==='national'){nationalPage();return}
  if(view==='lab'){lab();return}
  if(view==='holdings'){holdings();return}
  if(view==='home')home(); else if(view==='watch')watch(); else test();
}
function home(){
 const label=old()?'历史精选':iso===cnClock().slice(0,10)?'今日精选':iso===new Date(Date.now()+115200000).toISOString().slice(0,10)?'明日精选':'下个交易日精选';
 $('#content').innerHTML=top(label,(iso>'2026-12-31'?'预计 ':'')+targetText)+homeOverview()+`<div class="picks" ${selected?'':'hidden'}>${db.picks.map((id,i)=>{
 const s=lookup[id],a=db.analysis[id];
 return `<article class="surface pick ${selected===id?'selected':''}" data-id="${id}"><button class="card-hit" data-action="select" data-id="${id}" aria-label="查看${name(id)}分析" aria-pressed="${selected===id}"></button><div class="line titleline"><span class="badge b${i}">0${i+1}</span><h2>${name(id)}</h2>${fullCode(id)}${star(id)}</div>
 <div class="entry"><div><div class="muted">参考买入价</div><strong><small>¥</small>${fix(a.buy)}</strong></div><div class="mini" title="近 30 个交易日收盘价">${spark(db.history[id].slice(-30).map(b=>b[2]),'st'+i,true)}</div></div>
 <div class="bottom"><div>收盘价 <b>${fix(s.close)}</b> <span class="${color(s.pct)}">${pct(s.pct)}</span></div><div>综合评分 <b class="blue">${fix(a.score,1)}</b></div></div></article>`}).join('')}</div><div id="analysis"></div><section id="shortcuts" aria-label="常用工具"></section><details class="surface homeMore"><summary>市场环境与选股依据</summary><div>${strategyBanner()}${pulseBrief()}${policyPanel(db.strategy)}</div></details>`;
 renderShortcuts();
 const variant=db.strategy.robustPicks;
 if(variant&&db.picks.join()!==variant.join()){
   $('.homeMore > div').insertAdjacentHTML('afterbegin',`<div class="net-check"><h3>剔除最佳一笔 · 研究对照</h3><p>若要求去掉单股历史最佳一笔后仍盈利，按原排名筛选将得到 ${variant.map(labelStock).join('、')||'空名单'}。仅作敏感性检查，正式精选和仓位上限保持不变。<a class="link" href="#test">查看回测</a></p></div>`);
 }
 if(selected)detail();
}
function chartBox(id){return `<div class="surface chartbox"><div class="line chartHead"><h2>${name(id)}</h2>${fullCode(id)}<div class="ranges">${[20,60,120].map(n=>`<button data-id="${n}" data-action="period" class="${period===n?'active':''}">${n}日</button>`).join('')}</div><button class="iconbtn expand" data-action="expand" aria-label="放大行情图" title="放大行情图">${ico('expand',17)}</button></div><div class="legend"></div><div class="plot" data-stock="${id}"></div></div>`}
function detail(){
 const a=db.analysis[selected],s=lookup[selected],n=a.trades.length,wins=a.hits;
 const items=[
   ['trend',esc(a.sector),`行业涨幅领先全市场 ${fix(a.strength)} 个百分点。归母净利同比 ${pct(a.growth)}，PE ${fix(a.pe)} 倍。`],
   ['target','交易计划',`若以 ${fix(a.buy)} 元成交，止盈 <b class="up">${fix(a.upper)}</b> 元，止损 <b class="down">${fix(a.lower)}</b> 元。按实际成交成本重算。`],
   ['shield','仓位与退出',`单股上限 ${a.weight}%，同行业仅一只。买入次日起检查，持有满 20 个交易日按收盘价模拟退出。${a.withoutBest<=0&&Number.isFinite(a.withoutBest)?'<b>去掉最佳一笔后，历史模拟不再盈利。</b>':''}`]
 ];
 $('#analysis').innerHTML=`<div class="analysis">${chartBox(selected)}<aside class="surface insight"><div class="line"><h2>${ico('spark',21)} 入选解读</h2><button class="link" data-action="score">评分详情 ${ico('arrow',14)}</button></div><div class="reasons">${items.map(([ic,t,d])=>`<div class="reason ${ic}"><span>${ico(ic,18)}</span><div><h3>${t}</h3><p>${d}</p></div></div>`).join('')}</div><button class="recap" data-action="backtest">${ico('chart',17)} 单股模拟 · ${n} 笔，止盈 ${wins} / 止损 ${a.stops} ${ico('arrow',15)}</button></aside></div>`;
 drawAll();
}
function watch(){
 $('#content').innerHTML=top('我的自选','')+`<div class="surface list"><div class="listhead"><h2>自选股票 <span class="muted">${saved.size}</span></h2><button class="link" data-action="add">${ico('plus',17)} 添加股票</button></div>${saved.size?`<div class="scroll"><table><thead><tr>${['股票','收盘价','涨跌幅','最高','最低','成交额','自选'].map(v=>`<th>${v}</th>`).join('')}</tr></thead><tbody>${[...saved].map(id=>{const s=lookup[id];return `<tr><td><button class="stocklink" data-action="stock" data-id="${id}">${name(id)} ${fullCode(id)}</button></td><td>${fix(s.close)}</td><td class="${color(s.pct)}">${pct(s.pct)}</td><td>${fix(s.high)}</td><td>${fix(s.low)}</td><td>${fix(s.amount/10000)} 亿</td><td>${star(id)}</td></tr>`}).join('')}</tbody></table></div>`:`<div class="empty">${ico('star',38)}<h2>还没有自选股票</h2><p>搜索股票，或点击精选卡片上的星标加入自选。</p><button class="primary" data-action="add">搜索股票</button></div>`}</div>`;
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
  <p>近 20 个交易日，${p.purchase?'已检出汇金或证金增持 ETF 的明确披露':'所查来源未确认汇金或证金增持 ETF'}。反弹条件满足 ${count} / 4 项。${p.baseCap!==r.cap?`政策调整后，新仓上限由 ${p.baseCap}% 调至 ${r.cap}%。`:''}</p>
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
  <p>本次组合回测中，正式策略与仅大盘择时有 ${b.technical.changed.length} 天仓位上限不同。放宽版允许仅凭支持措施加反弹确认提前试仓，与正式策略有 ${b.easingTrial.changed.length} 天上限不同。</p>
  <div class="scroll"><table><thead><tr><th>择时规则</th><th>净收益</th><th>最大回撤</th><th>止盈 / 止损</th><th>期末持仓</th></tr></thead><tbody>${tableRows.map(([name,x])=>`<tr><td>${name}</td><td>${pct(x.net)}</td><td>${pct(x.drawdown)}</td><td>${x.hits} / ${x.stops}</td><td>${x.open}</td></tr>`).join('')}</tbody></table></div>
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
const exitName={profit:'止盈',loss:'止损',timeout:'到期'};
function equityChart(curve){
 const values=curve.flatMap(p=>[p.net,p.benchmark,p.matched]);
 const hi=Math.max(1,...values),lo=Math.min(-1,...values);
 const y=value=>12+142*(hi-value)/(hi-lo);
 const line=field=>curve.map((p,i)=>`${720*i/(curve.length-1)},${y(p[field])}`).join(' ');
 return `<div class="equity"><div><b class="blue">组合净收益</b> · 沪深 300 · <span style="color:var(--down)">同仓位指数</span></div>
 <svg viewBox="0 0 720 168" role="img" aria-label="组合与沪深300累计收益曲线">
 <path d="M0 ${y(0)} H720" stroke="var(--line)" stroke-dasharray="5 4"/>
 <polyline points="${line('benchmark')}" fill="none" stroke="var(--muted)" stroke-width="2"/>
 <polyline points="${line('matched')}" fill="none" stroke="var(--down)" stroke-dasharray="4 3" stroke-width="1.8"/>
 <polyline points="${line('net')}" fill="none" stroke="var(--blue)" stroke-width="2.5"/></svg>
 <div class="line"><span>${curve[0].date}</span><span>${curve.at(-1).date}</span></div></div>`;
}
function robustnessView(b){
 if(!b.robustness)return '';
 const {baseline,filtered,changes}=b.robustness;
 const delta=filtered.net-baseline.net;
 const fields=[['组合净收益','net',pct],['最大回撤','drawdown',pct],['同仓位沪深 300','matched',pct],['平均仓位','meanExposure',pct],
   ['已平仓','closed',String],['成交率','fillRate',pct],['净盈利胜率','winRate',pct],['平均盈亏比','payoff',fix],['盈利因子','profitFactor',fix],['最长连亏','maxLossRun',String],['平均持有天数','meanAge',fix]];
 const names=ids=>ids.map(code).map(esc).join(' / ')||'空缺';
 return `<div id="robustCheck" class="net-check"><h3>去掉最佳一笔，选股结果会变吗？</h3>
   <p>要求单股历史模拟去掉最赚钱的一笔后，剩余交易平均净收益仍为正。再按原评分和行业限制重选，共 ${changes.length} 天名单变化。组合净收益 ${pct(baseline.net)} → ${pct(filtered.net)}，相差 ${delta>0?'+':''}${fix(delta,3)} 个百分点。仅作研究，未替换正式精选。</p>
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
 ${robustnessView(b)}
 ${(() => {
  const r=b.review?.summary;
  if(!r)return '';
  const rate=r.stopRecoveryRate==null?'—':fix(r.stopRecoveryRate,1)+'%';
  return '<div class="review-summary"><div class="listhead"><h3>交易复盘摘要</h3><span class="muted">基于实际成交后的 MFE / MAE 及止损后路径</span></div>'+metricList([['平均最大有利波动',r.meanMfe==null?'—':pct(r.meanMfe)],['平均最大不利波动',r.meanMae==null?'—':pct(r.meanMae)],['止损后回到成本',r.recoveredAfterStop+' / '+r.stops+' 笔'],['止损后达到 +10%',String(r.targetAfterStop)+' 笔'],['止损后继续跌超 −10%',String(r.deepLossAfterStop)+' 笔'],['止损后恢复率',rate]])+'</div>';
})()} ${equityChart(b.curve)}
 ${metricList([['已平仓 / 盈利',`${b.trades.length} / ${b.wins} 笔`],['止盈率',rate(b.hitRate)],['止损率',rate(b.stopRate)],['净盈利胜率',rate(b.winRate)]])}
 <p class="explain">按价格触发止盈 ${b.hits} 笔，止损 ${b.stops} 笔，到期 ${b.timeout} 笔。扣费后净收益达到 10% 的有 ${b.trades.filter(t=>t.net>=10).length} 笔。未成交 ${b.unfilled} 笔，仓位或资金限制 ${b.blocked} 笔，期末持仓 ${b.open} 笔，待执行 ${b.pending} 笔。按组合前一日收盘仓位配置沪深 300 的模拟收益为 ${pct(b.matched)}，其余资金计零息。平均仓位 ${rate(b.meanExposure)}，收盘空仓 ${b.flatDays} 天。缺失候选日线 ${b.missing} 条，持仓缺价 ${b.suspended} 次。</p>
 ${b.netTarget?`<div class="net-check"><h3>如果目标是扣费后赚 10%</h3><p>在同一批信号下，将止盈价调到成本上方 10.15%，向上取整到分，止损仍按 −5%。独立回放共平仓 ${b.netTarget.closed} 笔，其中 ${b.netTarget.reached} 笔净收益达到 10%，止损 ${b.netTarget.stops} 笔，组合收益 ${pct(b.netTarget.net)}，最大回撤 ${pct(b.netTarget.drawdown)}。持仓提醒仍按价格涨幅 10% 触发。</p></div>`:''}
 ${policyReview(b)}
 ${windows?`<div class="scroll"><table><thead><tr><th>各段独立起算</th><th>组合</th><th>沪深 300</th><th>回撤</th><th>止盈 / 止损 / 到期</th><th>空仓天数</th></tr></thead><tbody>${windows}</tbody></table></div>`:''}
 <p class="explain">初始资金 100 万元，收盘逐日计价，现金收益按零计。按当时已披露财报及公告重选，按日线模拟成交，往返成本 0.15%。分段从空仓重算。弱市低仓位也会产生正超额。历史财报修订、行业重分类与日内成交顺序均可能影响结果。</p>
 ${(() => {
  const rows=(b.recommendations||[]).slice().reverse();
  if(!rows.length)return '';
  return '<details class="trade-log" open><summary>推荐追踪</summary><div class="scroll"><table><thead><tr><th>信号日</th><th>股票</th><th>评分</th><th>参考买入</th><th>状态</th><th>成交价</th><th>退出原因</th><th>净收益</th></tr></thead><tbody>'+rows.map(r=>'<tr><td>'+r.signalDate+'</td><td>'+esc(r.name)+'</td><td>'+fix(r.score,1)+'</td><td>'+fix(r.reference)+'</td><td>'+esc(r.status)+'</td><td>'+(r.fill==null?'—':fix(r.fill))+'</td><td>'+esc(r.reason||'—')+'</td><td class="'+color(r.net)+'">'+(r.net==null?'—':pct(r.net))+'</td></tr>').join('')+'</tbody></table></div></details>';
})()} <details class="trade-log"><summary>逐日候选与下单记录</summary><div class="scroll"><table><thead><tr><th>信号日</th><th>新仓上限</th><th>近20日政策</th><th>入选顺序及评分</th><th>模拟委托代码</th></tr></thead><tbody>${[...b.decisions].reverse().map(d=>`<tr><td>${d.date}</td><td>${d.cap}%</td><td>${d.policy?.map(k=>policyKinds[k]).join(" / ")||"—"}</td><td>${d.picks.map(s=>esc(s.name)+' '+fix(s.score,1)).join(' · ')||'—'}</td><td>${d.orders.map(code).join(' / ')||'—'}</td></tr>`).join('')}</tbody></table></div></details>
 <details class="trade-log" open><summary>已平仓明细</summary><div class="scroll"><table><thead><tr><th>股票</th><th>信号日</th><th>买入日</th><th>成交价</th><th>卖出日</th><th>卖出价</th><th>退出原因</th><th>净收益</th></tr></thead><tbody>${[...b.trades].reverse().map(t=>`<tr><td>${esc(t.name)}</td><td>${t.signal}</td><td>${t.date}</td><td>${fix(t.fill)}</td><td>${t.exit}</td><td>${fix(t.sell)}</td><td>${exitName[t.reason]}${t.ambiguous?'（同日双触）':''}</td><td class="${color(t.net)}">${pct(t.net)}</td></tr>`).join('')}</tbody></table></div></details>`;
}
function test(){
 const single=selected?`<section class="surface list"><div class="listhead"><h2>单股技术信号模拟</h2></div>
 <div class="tabs">${db.picks.map(id=>`<button class="${id===selected?'active':''}" data-action="test" data-id="${id}">${name(id)}</button>`).join('')}</div>
 <p class="explain">仅对当前股票回放技术信号，按买入后先触及的可卖出价格统计，跳过重叠交易。</p>
 <div class="scroll"><table><thead><tr><th>买入日</th><th>成本</th><th>卖出日</th><th>退出原因</th><th>持有日数</th><th>净收益</th></tr></thead><tbody>${db.analysis[selected].trades.map(t=>`<tr><td>${t.date}</td><td>${fix(t.fill)}</td><td>${t.exit}</td><td>${exitName[t.reason]}</td><td>${t.age}</td><td class="${color(t.next)}">${pct(t.next)}</td></tr>`).join('')}</tbody></table></div></section>`:'';
 $('#content').innerHTML=top('策略回测','')+`<section class="surface list">${portfolioView(db.backtest)}</section>`+single;
}
function draw(plot){
 const id=plot.dataset.stock,bars=db.history[id],w=plot.clientWidth,h=plot.clientHeight;
 if(!bars?.length||w<100||!h)return;
 const n=Math.min(period,bars.length),s=bars.slice(-n),start=bars.length-n;
 const r=w-48,step=(r-3)/n,X=i=>3+(i+.5)*step;
 const levels=[5,10,20].map((len,j)=>({len,col:['#f6a02c','#4778f7','#ab70e7'][j],values:s.map((k,i)=>start+i+1<len?null:bars.slice(start+i+1-len,start+i+1).reduce((v,d)=>v+d[2],0)/len)}));
 const vals=levels.flatMap(l=>l.values).filter(v=>v!=null),buy=db.picks.includes(id)?db.analysis[id].buy:null;
 const low=Math.min(...s.map(k=>k[4]),...vals,buy??Infinity),high=Math.max(...s.map(k=>k[3]),...vals);
 const span=(high-low||1)*1.12,top=high+span*.055,base=h-27,ph=h*.66,Y=v=>10+ph*(top-v)/span;
 const vol=Math.max(...s.map(k=>k[5])),cw=Math.max(1,step*.64);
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
 dialog('选股逻辑与数据来源',`<div class="doc"><h3>何时暂停开仓</h3><p>常规开仓要求沪深 300 站上 60 日均线，20 日均线高于 5 日前。上涨占比低于 35%、指数 5 日跌幅达到 3%，或指数在 20 日线下且 5 日涨幅不为正时暂停。谨慎期新仓组合上限 15%，常规期 45%，已有仓位占用额度。每只上限为组合上限的三分之一，每行业最多一只。</p>
 <h3>政策如何影响择时</h3><p>核对近 20 个交易日的上交所热点动态、深交所本所要闻和证监会要闻。交易所按相关标题筛查正文。稳市表态和融资放宽作为观察依据。融资保证金上调期间，新仓上限收紧至最多 15%。</p>
 <p>提前试仓须有汇金或证金已增持 ETF 的明确披露、来源完整且无收紧信号。沪深 300 须站上 20 日线、20 日均线上行、近 5 日涨幅至少 2%，全市场上涨占比至少 55%。此时允许在未突破 60 日线时试仓，组合上限 15%。单一来源缺失时按原有大盘条件判断，并执行已知的收紧限制。</p>
 <p>新闻只标日期或晚于 15:10 时从下一交易日收盘计入。按公开日统计，新闻分类有遗漏，实际资金买入时间可能早于披露。以沪深 300 在 60 个交易日后的涨幅达到 10% 观察中期行情。近期事件尚待满期，历史频数难以推断政策因果。</p>
 <h3>财报、行业与公告</h3><p>按当日东方财富估值列表，剔除 ST、退、N/C 开头及价格低于 4 元的股票，日涨幅 0.2% 至 6%。财报披露日须早于信号日，要求归母净利与增速为正、营收同比非负、经营现金流为正、滚动市盈率在 0 至 60 倍之间。行业至少 5 只，平均表现不落后全市场且上涨占比至少 40%。按流通市值取前 60 只，剔除近 14 日至 15:10 公告标题含减持、预亏、立案等风险词或公告待核验者。</p>
 <h3>技术评分</h3><p>至少 120 根日线，日内最低价乘成交股数至少 2 亿，换手率 0.35% 至 15%（不含上限）。收阳并站上 20 日线，5 日涨幅不超过 8%，14 日平均真实波幅占比不超过 4%。近 240 个信号日需至少 5 笔不重叠的技术模拟平仓，平均净收益为正，止损占比不高于一半。综合分至少 65，最多选 3 只。</p>
 <h3>成交和退出</h3><p>下一交易日限价为收盘价减 0.25 倍 ATR，至少减 0.01 元。低开取开盘价。跳过买入日除权、停牌、一字和未触价。按成交成本 +10% 止盈、−5% 止损，买入当日计第 1 日，次日起可卖。开盘跳空按开盘价，同日双触且顺序未知优先止损，一字或停牌延后，满 20 日收盘退出。每笔收益扣 0.15 个百分点。组合按日收盘计价，除权按参考价近似再投资。</p>
 <p>行情来自新浪、腾讯，行业、估值、财报及公告来自东方财富。历史数据可能事后修订。触价不能保证成交，实际亏损可能超过 5%。</p></div>`);
}
function score(){
 const a=db.analysis[selected];
 const rows=[['历史止盈',30,0,`${a.trades.length} 笔中 ${a.hits} 笔先止盈`],['止损控制',25,1,`${a.stops} 笔先止损，计数经小样本平滑`],['趋势',15,2,`近 5 日 ${pct(a.gain)}`],['行业强度',10,3,`${esc(a.sector)} 领先 ${fix(a.strength)} 个百分点`],['基本面',10,4,`${a.period} 财报于 ${a.disclosed} 披露，归母净利同比 ${pct(a.growth)}`],['波动控制',10,5,`ATR 占比 ${fix(a.atrPct)}%`]];
 dialog(name(selected)+' · 评分详情',`<div class="doc"><h3>综合评分 ${fix(a.score,1)} / 100</h3><p>技术模拟平均净收益 ${pct(a.net)}，去掉最好一笔后 ${a.withoutBest==null?'样本不足':pct(a.withoutBest)}。这项检查不参与评分。</p>${rows.map(([label,weight,i,desc])=>`<div class="factor"><b>${label}（${weight}%）</b><strong>${a.factors[i]}</strong><div><i style="width:${a.factors[i]}%"></i></div><p>${desc}</p></div>`).join('')}</div>`);
}
function indexDetail(i){
 const s=db.indices[i];dialog(esc(s.name)+' · 分时走势',`<div class="doc"><h2 class="${color(s.pct)}">${fix(s.close)}　${pct(s.pct)}</h2><p>${db.date}　昨收 ${fix(s.prev)}　最高 ${fix(Math.max(...s.line.map(p=>p[1])))}　最低 ${fix(Math.min(...s.line.map(p=>p[1])))}</p><div class="bigindex ${color(s.pct)}">${spark(s.line.map(p=>p[1]),'bigindex')}</div><div class="axis">09:30<span>11:30 / 13:00</span>15:00</div></div>`)
}
async function stock(id){
 $('#results').hidden=true;$('#query').value='';modalId=id;
 const s=lookup[id];dialog(`${name(id)} ${fullCode(id)}`,`<div class="stocksummary"><h2 class="${color(s.pct)}">${fix(s.close)}　${pct(s.pct)}</h2><div class="line"><button class="link" data-action="study" data-id="${id}">个股投研</button>${star(id)}</div></div><div class="brief">${db.date}　开盘 ${fix(s.open)}　最高 ${fix(s.high)}　最低 ${fix(s.low)}　换手 ${fix(s.turn)}%</div>${pulseStock(id)}<div id="subchart" class="doc">正在读取日线…</div>`,true);
 try{
   if(!db.history[id]){
     if(!online)throw Error();
     const r=await (await fetch('/api/stock/'+id)).json();if(!r.bars?.length||r.date!==db.date)throw Error();db.history[id]=r.bars;
   }
   if(modalId!==id||!$('#subchart'))return;
   $('#subchart').innerHTML=chartBox(id);drawAll();
 }catch{if(modalId===id&&$('#subchart'))$('#subchart').textContent=online?'该股暂无可核验的日线，仅显示收盘快照。':'离线快照仅包含精选股日线。运行启动脚本可查询其他股票。'}
}
const query=$('#query'),results=$('#results');
function search(){
 const q=query.value.trim().toLowerCase();
 const rows=q?db.stocks.filter(s=>s.id.includes(q)||s.name.toLowerCase().includes(q)).slice(0,8):db.picks.map(id=>lookup[id]);
 results.hidden=false;results.innerHTML=`<div class="hint">${q?rows.length?'搜索结果':'未找到匹配的股票':'本期精选'}</div>`+rows.map(s=>`<div class="result"><button data-action="stock" data-id="${s.id}">${name(s.id)} ${fullCode(s.id)}<b class="${color(s.pct)}">${fix(s.close)}</b></button>${star(s.id)}</div>`).join('');
}
query.onfocus=query.oninput=search;
query.onkeydown=e=>{if(e.key==='Enter')results.querySelector('[data-action="stock"]')?.click();if(e.key==='Escape'){results.hidden=true;query.blur()}};
document.addEventListener('keydown',e=>{if(e.key==='/'&&!$('#modal').open&&!e.target.closest('input,textarea,select,[contenteditable]')&&!e.ctrlKey&&!e.metaKey&&!e.altKey){e.preventDefault();query.focus()}});
async function update(){
 if(updating)return;
 if(!online){dialog('更新行情','<div class="doc"><p>当前是离线快照。双击项目文件夹内的「启动看板.cmd」，即可打开支持联网更新的版本。</p></div>');return}
 updating=true;$('.refresh').disabled=true;
 try{
  const r=await fetch('/api/update',{method:'POST',headers:{'X-Local':'1'}});if(!r.ok)throw Error();const {date,updated}=await r.json();
  if(date>db.date || (updated && updated!==db.updated) || !db.strategy.policy || db.strategy.policy.missing.length || db.strategy.problem || db.strategy.unknown)location.reload();else notice('暂无更新，当前为 '+db.date+' 收盘数据');
 }catch{notice('未获取到完整收盘行情，保留 '+db.date+' 快照')}
 finally{updating=false;if($('.refresh'))$('.refresh').disabled=false}
}
document.addEventListener('click',e=>{
 if(!e.target.closest('#mainNav summary'))closeMenus();
 if(!e.target.closest('#search'))results.hidden=true;
 const btn=e.target.closest('[data-action]');if(!btn)return;
 const id=btn.dataset.id;
 switch(btn.dataset.action){
 case 'select':selected=id;all('.pick').forEach(p=>{p.classList.toggle('selected',p.dataset.id===id);p.querySelector('.card-hit').setAttribute('aria-pressed',p.dataset.id===id)});detail();if(innerWidth<761)$('#analysis').scrollIntoView({behavior:'smooth',block:'start'});break;
 case 'star':{
  if(saved.has(id))saved.delete(id);else saved.add(id);store('watch',[...saved]);
  all(`.star[data-id="${id}"]`).forEach(el=>el.outerHTML=star(id));if(view==='watch')watch();notice(name(id)+(saved.has(id)?' 已加入自选':' 已移出自选'));break}
 case 'period':period=+id;all('.ranges button').forEach(b=>b.classList.toggle('active',b.dataset.id===id));drawAll();break;
 case 'expand':if($('#modal').open){$('#modal').close()}else dialog('行情走势',chartBox(selected),true);break;
 case 'method':method();break;
 case 'feishu':pushPanel();break;
 case 'close':$('#modal').close();break;
 case 'score':score();break;
 case 'backtest':location.hash='test';break;
 case 'test':selected=id;test();break;
 case 'add':query.focus();break;
 case 'stock':stock(id);break;
 case 'study':study(id);break;
 case 'index':indexDetail(+id);break;
 case 'refresh':update();break;
 }
});
function route(){
 render();scrollTo(0,0);
 if(location.hash==='#feishu'){history.replaceState(null,'',location.pathname+'#home');pushPanel()}
}
window.onhashchange=route;
setInterval(async()=>{
 if(document.hidden)return;
 if(renderedAt!==cnClock().slice(0,10)+'-'+old())render();
 if(!online)return;
 try{const s=await (await fetch('/api/status')).json();if(s.date>db.date&&!$('#modal').open)location.reload();
  else if(view==='national'&&s.national&&s.national!==db.national?.updated&&!$('#ntRefresh')?.disabled)nationalPage(true)}catch{}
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


let portfolio=null,positionsVersion=0;
async function positionsApi(input){
 const resp=await fetch('/api/positions',{method:'POST',headers:{'Content-Type':'application/json','X-Local':'1'},body:JSON.stringify(input)});
 const result=await resp.json();
 if(!resp.ok||result.problem)throw Error(result.problem||'监控服务暂时不可用');
 return result;
}
function checkpointPanel(status){
 const state={off:'休市',pending:'待执行',running:'执行中',done:'已完成',skip:'跳过',partial:'部分数据',retry:'待重试',missing:'缺数据',missed:'已错过'};
 const next=status?.rows?.findIndex(r=>r.state==='pending')??-1;
 const label=!online?'离线 · 仅展示时间表':!status?.rows?'未运行':!status.active?'非交易日':status.live?'交易时段 · '+(next>=0?'下一节点 '+db.schedule[next].time:'每 15 秒检查止盈止损'):next>=0?'下一节点 '+db.schedule[next].time:'非交易时段';
 const list=db.schedule.map(({time,title},i)=>{
   const r=status?.rows?.[i];
   const info=r?.lines?.length?`<details data-node="${time}"><summary>${esc(r.summary)} · 展开明细</summary>${r.lines.map(text=>'<p>'+esc(text)+'</p>').join('')}</details>`:esc(r?.summary||'');
   return `<article class="${r?.state||''} ${i===next?'next':''}"><time>${time}</time><b>${title}</b><span>${r?state[r.state]:'—'}</span><div>${info}${r?.at?'<small>检查时间 '+esc(r.at)+'</small>':''}</div></article>`;
 }).join('');
 return `<div class="node-head"><h2>交易日监控时间表</h2><strong>${label}</strong><button class="link" id="nodeToggle" aria-controls="nodeList" aria-expanded="true">收起</button></div>
 <p>北京时间 · ${esc(status?.day||'交易日')} · 09:30–11:30、13:00–15:00 持续检查止盈与止损</p>
 ${status?.warning?'<p class="warning">'+esc(status.warning)+'</p>':''}
 <div id="nodeList"><div class="node-grid">${list}</div><p>竞价和早盘跟踪持仓、自动盯盘及有效精选。三次买入评估仅核对前日精选，尾盘观察不替代正式选股。结果仅本机可见，不自动下单。</p></div>`;
}
function showCheckpoints(status){
 const panel=$('#checkpoints');if(!panel)return;
 const key=JSON.stringify([status?.day,status?.rows,status?.live,status?.warning]);
 if(panel.renderKey===key)return;
 const open=new Set([...panel.querySelectorAll('details[open]')].map(e=>e.dataset.node));
 panel.innerHTML=checkpointPanel(status);panel.renderKey=key;
 const toggle=$('#nodeToggle'),list=$('#nodeList');
 function expand(on){list.hidden=!on;toggle.textContent=on?'收起':'展开';toggle.setAttribute('aria-expanded',String(on))}
 expand(load('nodeExpanded',false));toggle.onclick=()=>{store('nodeExpanded',list.hidden);expand(list.hidden)};
 for(const e of panel.querySelectorAll('details'))e.open=open.has(e.dataset.node);
}
function holdings(){
 $('#stale').innerHTML='';
 $('#content').innerHTML=`<div class="heading"><div class="line"><h1>持仓监控</h1><span class="date">本机服务</span></div><button id="newPosition" class="primary" disabled>${ico('plus',17)} 登记买入</button></div><section class="surface checkpoints" id="checkpoints"></section><section id="portfolio" aria-live="polite"></section>`;
 showCheckpoints();
 if(!online){$('#portfolio').innerHTML='<div class="surface empty">离线快照不含持仓信息。请双击「启动看板.cmd」使用盘中监控。</div>';return}
 $('#newPosition').onclick=()=>editPosition();refreshPositions();
}
async function refreshPositions(){
 const version=++positionsVersion,area=$('#portfolio');if(!area)return;
 try{
  const data=await positionsApi({op:'status'});
  if(!area.isConnected||positionsVersion!==version)return;
  portfolio=data;showCheckpoints(data.checkpoints);paintPositions();
  if(data.rows.length&&(!unlockData||Date.now()>=unlockExpiry||unlockData.start!==cnClock().slice(0,10)))void loadUnlocks().then(()=>{
    if(view==='holdings'&&area.isConnected&&version===positionsVersion)paintPositions();
  });
 }catch(e){if(area.isConnected&&positionsVersion===version){showCheckpoints({warning:'连接中断，无法确认节点状态。'});$('#newPosition').disabled=true;area.innerHTML=`<div class="warning">${esc(e.message==='Failed to fetch'?'未连接到监控服务，请重新启动看板。':e.message)}</div>`}}
}
const moneyFormat=new Intl.NumberFormat('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
const cashText=n=>Number.isFinite(n)?moneyFormat.format(n):'—';
const profitText=n=>n>0?'+'+cashText(n):cashText(n);
const tradeLabels={opening:'期初',buy:'买入',sell:'卖出'};
let tradeFilter='',tradeLimit=20;
function holdingRow(p){
 const legacy=p.qty==null;
 const ratio=legacy?(p.mark?(p.mark.price/p.cost-1)*100:null):p.returnPct;
 const priced=p.mark?`${fix(p.mark.price)}<small>${p.mark.time||p.mark.date.slice(5)+' 收盘'}</small>`:'—';
 const actions=legacy?`<button class="blue" data-opening="${p.id}">补录股数</button><button class="muted" data-remove="${p.id}">移除</button>`:
   `<button class="blue" data-buy="${p.id}">买入</button><button class="blue" data-sell="${p.id}">卖出</button>`;
 return `<tr><td><b>${esc(p.name)}</b><small>${code(p.id)} · ${p.bought}</small>${p.review?`<small>第 20 日复核 ${p.review}</small>`:''}</td>
 <td data-label="持有 / 可卖">${legacy?'<span class="muted">待补录</span>':p.qty+'<small>可卖 '+p.available+'</small>'}</td>
 <td data-label="每股成本">${p.cost}<small>${legacy?'':cashText(p.basis)+' 元'}</small></td>
 <td data-label="现价 / 市值">${priced}${!legacy&&p.value!=null?`<small>市值 ${cashText(p.value)}</small>`:''}</td>
 <td data-label="浮动盈亏"><b class="${color(p.floating)}">${profitText(p.floating)}</b>${ratio!=null?`<small class="${color(ratio)}">${pct(ratio)}</small>`:''}</td>
 <td data-label="已实现盈亏" class="${color(p.realized)}">${profitText(p.realized)}</td>
 <td data-label="止盈 / 止损"><span class="up">${fix(p.upper)}</span><small class="down">${fix(p.lower)}</small></td>
 <td>${actions}</td></tr>`;
}
function ledgerPanel(trades){
 const stocks=new Map(trades.map(t=>[t.id,t.name]));
 if(!stocks.has(tradeFilter))tradeFilter='';
 const shown=trades.filter(t=>!tradeFilter||t.id===tradeFilter);
 const subtotal=shown.reduce((sum,t)=>sum+Math.round(t.pnl*100),0)/100;
 return `<section class="surface list positionList ledger">
 <div class="listhead"><h2>交易明细 <span class="muted">${shown.length} 笔</span></h2>
 ${trades.length?`<select id="tradeFilter" aria-label="按股票筛选交易"><option value="">全部股票</option>${[...stocks].map(([id,n])=>`<option value="${id}" ${id===tradeFilter?'selected':''}>${esc(n)} ${code(id)}</option>`).join('')}</select>`:''}</div>
 ${tradeFilter?`<p class="tradeHint">该股累计已实现盈亏 <b class="${color(subtotal)}">${profitText(subtotal)} 元</b></p>`:''}
 ${shown.length?`<div class="scroll"><table><thead><tr><th>股票 / 成交日</th><th>方向</th><th>成交价</th><th>股数</th><th>成交额</th><th>税费</th><th>本笔盈亏</th><th>剩余股数 / 成本</th><th>操作</th></tr></thead>
 <tbody>${shown.slice(0,tradeLimit).map(t=>`<tr>
 <td><b>${esc(t.name)}</b> ${code(t.id)}<small>${t.date}</small></td>
 <td data-label="方向"><b class="${t.side==='sell'?'down':t.side==='buy'?'up':'muted'}">${tradeLabels[t.side]}</b></td>
 <td data-label="成交价">${t.price}</td><td data-label="股数">${t.qty}</td><td data-label="成交额">${cashText(t.amount)}</td>
 <td data-label="税费">${cashText(t.fee)}</td><td data-label="本笔盈亏" class="${color(t.pnl)}">${profitText(t.pnl)}</td>
 <td data-label="剩余股数 / 成本">${t.balance}<small>${t.avgCost??'已清仓'}</small></td>
 <td><button class="blue" data-correct="${t.key}">更正</button><button class="muted" data-void="${t.key}">撤销</button></td></tr>`).join('')}</tbody></table></div>
 ${shown.length>tradeLimit?'<button id="moreTrades" class="blue">加载更多交易</button>':''}`:'<p class="tradeHint">登记买入和卖出后，可在这里查看每笔成交、税费和盈亏。清仓后仍保留记录。</p>'}</section>`;
}
function signalPanel(rows,active,mark){
 if(!portfolio.technicalEnabled||!rows.length)return '';
 const notes=rows.map(p=>{
   const latest=Object.values(p.signals||{}).sort((a,b)=>b.at.localeCompare(a.at))[0];
   const s=p.technical;
   if(!s&&!latest)return '';
   const style=s?.kind==='sell'?'down':s?.kind==='add'?'up':'blue';
   return `<article><div><b>${esc(p.name)}</b> <span class="${style}">${esc(s?.label||'休市')}</span></div>
    <div>${s?`<p>${esc(s.reason)}</p><small>${esc(s.detail||'')}</small>`:''}
    ${latest?`<small>最近提醒 · ${esc(latest.quoteTime.replace('T',' '))} · ${esc(latest.label)} · ${mark[latest.state]}</small>`:''}</div></article>`;
 }).join('');
 return `<section class="surface list positionList intradaySignals"><div class="listhead"><h2>持仓技术信号</h2><span class="muted">5 分钟线 · 量价与 MACD</span></div>
 ${notes||'<p class="tradeHint">交易时段内自动检查，上午 09:35、下午 13:05 起使用本时段已收完的 K 线。</p>'}
 <p class="tradeHint">${active?'成交量与前 5 个交易日同一时段比较。':''}卖出、持有、继续买入分别按每股每日一次推送。大盘暂停开仓时不提示加仓。</p></section>`;
}
let reviewTab='',shock=3,roundWindow=20;
const weightText=n=>Number.isFinite(n)?fix(n,1)+'%':'—';
function reviewLines(r){
 const missing=r.lines.filter(x=>x.reason).length;
 return `<p>按当日贡献从低到高排列 · 前收盘日 ${r.previousDate||'暂缺'} · 已扣已录税费${missing?' · '+missing+' 只数据不全，暂不合计':''}</p>
 <div class="prLine prHead"><span>股票 / 市值占比</span><span>当日贡献（元）</span><span>距止损线</span><span>到线回撤（元）</span></div>
 ${r.lines.map(x=>`<div class="prLine"><span><b>${esc(x.name)}</b><small>${x.closed?'当日清仓':weightText(x.weight)+' · '+esc(x.sector||'行业未知')}${x.locked?' · 锁定 '+x.locked+' 股':''}</small></span>
 <span class="${color(x.pnl)}">${profitText(x.pnl)}${x.reason?'<small>'+esc(x.reason)+'</small>':''}</span>
 <span>${x.distance==null?'—':weightText(Math.max(0,x.distance))}${x.status?'<small class="'+(x.distance<=0?'down':'up')+'">'+x.status+'</small>':''}</span>
 <span>${cashText(x.toStop)}</span></div>`).join('')||'<p>当天无持仓或成交。</p>'}
 <p>当日贡献 = 现市值 − 前收盘持股市值 + 卖出额 − 买入额 − 当日税费。未计分红送转。到线回撤按现价跌至原止损线估算，已达线的部分记 0，仍可能继续亏损。未考虑跳空、滑点与卖出限制。</p>`;
}
function reviewGroups(r){
 if(!r.groups.length)return '<p>需要完整的同日持仓市值才能计算集中度。</p>';
 return `<div class="prControl"><span>单个行业下跌，其他持仓不变</span>${[1,3,5,10].map(n=>`<button data-shock="${n}" aria-pressed="${n===shock}">−${n}%</button>`).join('')}</div>
 ${r.groups.map(g=>`<div class="prGroup"><span><b>${esc(g.name||'行业未知')}</b><small>${esc(g.names.join('、'))}</small></span><span><b>${weightText(g.weight)}</b><i><em style="width:${g.weight}%"></em></i></span><span class="down">${g.name?profitText(-Math.round(g.value*shock)/100)+' 元':'—'}</span></div>`).join('')}
 <p>行业取自 ${r.sectorDate} 东方财富本地快照。占比按持股市值计算，不含现金。逐行模拟该行业单独下跌的影响，未知行业不做推算。</p>`;
}
function reviewRounds(all){
 if(!all.length)return '<p>清仓后会在这里显示完整买卖记录。分批卖出计入同一轮。</p>';
 const rounds=all.slice(0,roundWindow||all.length),wins=rounds.filter(t=>t.profit>0),losses=rounds.filter(t=>t.profit<0);
 const total=items=>items.reduce((s,t)=>s+Math.round(t.profit*100),0)/100;
 const gain=total(wins),loss=-total(losses);
 return `<div class="prControl">${[20,50,0].map(n=>`<button data-rounds="${n}" aria-pressed="${n===roundWindow}">${n?'近 '+n+' 轮':'全部'}</button>`).join('')}</div>
 <p>${rounds.length} 轮 · ${wins.length} 盈 / ${losses.length} 亏 / ${rounds.length-wins.length-losses.length} 平 · 胜率 ${weightText(wins.length*100/rounds.length)} · 平均盈亏比 ${gain&&loss?fix(gain/wins.length/(loss/losses.length)):'—'} · 净盈亏 <b class="${color(total(rounds))}">${profitText(total(rounds))} 元</b></p>
 <div class="prRounds">${rounds.map(t=>`<div class="prGroup"><span><b>${esc(t.name)}</b><small>${t.opening?'期初 · ':''}${t.start} 至 ${t.end}</small></span><span>${t.count} 笔<small>费用 ${cashText(t.fees)}</small></span><span class="${color(t.profit)}">${profitText(t.profit)} 元</span></div>`).join('')}</div>
 <p>从建仓到清仓算一轮，未清仓的部分卖出不计入。期初按补录成本起算。胜率含持平轮次，平均盈亏比为平均盈利除以平均亏损绝对值，样本缺一侧时留空。</p>`;
}
function portfolioPanel({review:r,reviewError}){
 if(!r)return reviewError?'<p class="warning">'+esc(reviewError)+'</p>':'';
 if(!r.lines.length&&!r.rounds.length)return '';
 const open=r.lines.filter(x=>!x.closed),leaders=open.filter(x=>x.weight>0).sort((a,b)=>b.weight-a.weight);
 const breached=open.filter(x=>x.distance!=null&&x.distance<=0).length;
 const incomplete=r.lines.filter(x=>x.reason).length;
 const largestSector=r.groups.find(g=>g.name);
 const panes={day:'盈亏明细',risk:'行业压力测试',rounds:'清仓复盘'};
 const content=reviewTab==='day'?reviewLines(r):reviewTab==='risk'?reviewGroups(r):reviewTab==='rounds'?reviewRounds(r.rounds):'';
 return `<section class="surface prPanel" id="portfolioReview"><div class="prTop"><h2>持仓复盘</h2><span>${r.day} · 按持股市值计算</span>${breached?'<strong class="down">'+breached+' 只已到止损线</strong>':''}</div>
 <div class="prStats"><div>当日盈亏（元）<b class="${color(r.daily)}">${profitText(r.daily)}</b></div>
 <div>最大持仓${leaders.length?' · '+esc(leaders[0].name):''}<b>${weightText(leaders[0]?.weight)}</b></div>
 ${open.length>3?'<div>前三只合计占比<b>'+weightText(r.topWeight)+'</b></div>':'<div>最大已知行业'+(largestSector?' · '+esc(largestSector.name):'')+'<b>'+weightText(largestSector?.weight)+'</b></div>'}
 <div>到止损线回撤（元）<b>${open.length?cashText(r.toStop):'—'}</b></div></div>
 ${incomplete?'<p class="prNote">'+incomplete+' 只股票缺少当日计算数据，盈亏合计暂缺。展开盈亏明细查看原因。</p>':''}
 <div class="prControl">${Object.entries(panes).map(([k,v])=>`<button data-pr="${k}" aria-expanded="${reviewTab===k}" aria-controls="prDetails">${v} ${reviewTab===k?'−':'+'}</button>`).join('')}</div>
 <div id="prDetails" ${content?'':'hidden'}>${content}</div></section>`;
}
function paintPositions(){
 const {active,bound,rows,lastCheck,warning,trades,summary:s,revision}=portfolio;
 const area=$('#portfolio');if(!area)return;
 if(!s){area.innerHTML='<p class="warning">请重启本机看板服务以使用交易记录。</p>';return}
 $('#newPosition').disabled=false;
 const records=rows.flatMap(p=>['profit','loss'].filter(k=>p[k]).map(k=>({...p[k],id:p.id,name:p.name,side:k}))).sort((a,b)=>b.at.localeCompare(a.at));
 const mark={sent:'飞书已接收',failed:'发送失败，触发持续时重试',unknown:'未确认送达，请检查群消息'};
 const status=!rows.length?'暂无持仓':active?'盘中检查中':'非监控时段';
 const markup=`<section class="surface pnlSummary"><div class="stats">
 ${[['持仓市值',s.value],['浮动盈亏',s.floating],['累计已实现盈亏',s.realized],['累计总盈亏',s.total]].map(([label,n],i)=>`<div><span>${label}（元）</span><b class="${i?color(n):''}">${i?profitText(n):cashText(n)}</b></div>`).join('')}</div>
 <div class="monitorLine"><span>${ico('chart',17)} ${status}${active&&lastCheck?' · '+esc(lastCheck.slice(11)):''}</span><span>每 15 秒检查 · 止盈 +10% / 止损 −5%</span><button class="link" data-action="feishu">飞书${bound?'已绑定':'未绑定'} ${ico('arrow',14)}</button></div></section>
 ${s.missing||s.unpriced?`<p class="warning">${s.missing?s.missing+' 只原持仓待补录股数。':''}${s.unpriced?s.unpriced+' 只持仓暂无有效估值。':''}市值、浮动盈亏和总盈亏待数据齐全后显示。</p>`:''}
 ${!bound?'<p class="warning">飞书尚未绑定，无法发送持仓提醒。</p>':''}${warning&&active?`<p class="warning">${esc(warning)}</p>`:''}
 ${portfolioPanel(portfolio)}
 <div class="surface list positionList"><div class="listhead"><h2>我的持仓 <span class="muted">${rows.length} 只</span></h2><span class="muted">手动记账 · 单位为元、股</span></div>
 ${!rows.length?`<div class="empty"><span class="signal blue">${ico('target',32)}</span><h2>${trades.length?'当前已清仓':'还没有登记持仓'}</h2><p>按已成交的价格和股数记账，自动计算成本、盈亏与提醒价。</p><button class="primary" id="firstPosition">登记买入</button></div>`:`<div class="scroll"><table><thead><tr><th>股票 / 最近买入</th><th>持有 / 可卖</th><th>每股成本</th><th>现价 / 市值</th><th>浮动盈亏</th><th>已实现盈亏</th><th>止盈 / 止损</th><th>操作</th></tr></thead><tbody>${rows.map(holdingRow).join('')}</tbody></table></div>`}</div>
 ${signalPanel(rows,active,mark)}
 ${rows.length?`<section class="surface list positionList unlockBox"><div class="listhead"><h2>持仓解禁日历</h2><a href="#unlocks" class="link">查看全市场 ${ico('arrow',14)}</a></div>${unlockSummary(rows.map(p=>p.id))}</section>`:''}
 ${ledgerPanel(trades)}
 ${rows.some(p=>p.signals)?`<section class="surface list positionList intradaySignals"><div class="listhead"><h2>技术提醒记录</h2><span class="muted">每类保留最近一次</span></div>
 ${rows.flatMap(p=>Object.values(p.signals||{}).map(r=>({...r,name:p.name}))).sort((a,b)=>b.at.localeCompare(a.at)).map(r=>`<article><div><b>${esc(r.name)}</b> · ${esc(r.label)}</div><div><p>${esc(r.reason)}</p><small>${esc(r.detail)}</small><small>${esc(r.quoteTime.replace('T',' '))} · 报价 ${fix(r.price)} 元 · ${mark[r.state]}</small></div></article>`).join('')}</section>`:''}
 ${records.length?`<div class="surface list positionList"><div class="listhead"><h2>最近触发记录</h2></div>${records.map(r=>`<div class="alertRow"><span class="${r.side==='profit'?'up':'down'}">${r.side==='profit'?'止盈':'止损'}</span><b>${esc(r.name)} · ${fix(r.price)} 元</b><span>${r.quoteTime.replace('T',' ')}</span><span>${mark[r.state]}</span></div>`).join('')}</div>`:''}
 <div class="surface positionNotes"><h3>记账与提醒规则</h3><p>按成交日期计算，同日按录入顺序。买入税费计入加权平均成本，卖出按比例结转成本并扣除卖出税费。累计总盈亏 = 已实现盈亏 + 浮动盈亏。未计未来卖出费用及分红送转。</p>
 <p>优先按当日有效报价估值，午休和收盘后可使用该时段末的报价，缺失时使用标明日期的收盘价。仅盘中有效报价触发飞书提醒，每股每日每个方向一次。需保持联网并运行服务，短暂触价可能漏报。</p>
 <p>交易记录加密保存在本机。不会向券商下单，飞书提醒不包含股数或交易明细。</p></div>`;
 if(area.innerHTML!==markup){
   const scrolls=[...area.querySelectorAll('.scroll')].map(el=>el.scrollLeft);
   const roundScroll=area.querySelector('.prRounds')?.scrollTop||0;
   area.innerHTML=markup;
   if(area.querySelector('.prRounds'))area.querySelector('.prRounds').scrollTop=roundScroll;
   area.querySelectorAll('.scroll').forEach((el,i)=>el.scrollLeft=scrolls[i]||0);
 }
 for(const button of area.querySelectorAll('.prControl button'))button.onclick=()=>{
   const {pr,shock:drop,rounds}=button.dataset;
   if(pr)reviewTab=reviewTab===pr?'':pr;
   if(drop)shock=Number(drop);
   if(rounds)roundWindow=Number(rounds);
   paintPositions();
   const selector=pr?'[data-pr="'+pr+'"]':drop?'[data-shock="'+drop+'"]':'[data-rounds="'+rounds+'"]';
   area.querySelector(selector)?.focus({preventScroll:true});
 };
 if($('#firstPosition'))$('#firstPosition').onclick=()=>editPosition();
 if($('#tradeFilter'))$('#tradeFilter').onchange=e=>{tradeFilter=e.target.value;tradeLimit=20;paintPositions()};
 if($('#moreTrades'))$('#moreTrades').onclick=()=>{tradeLimit+=20;paintPositions()};
 for(const side of ['opening','buy','sell'])area.querySelectorAll('[data-'+side+']').forEach(b=>b.onclick=()=>editPosition(rows.find(p=>p.id===b.dataset[side]),side));
 area.querySelectorAll('[data-correct]').forEach(b=>b.onclick=()=>{
   const t=trades.find(x=>x.key===b.dataset.correct);
   editPosition(t,t.side,t);
 });
 area.querySelectorAll('[data-void],[data-remove]').forEach(b=>b.onclick=async()=>{
   const t=trades.find(x=>x.key===b.dataset.void);
   const p=rows.find(x=>x.id===b.dataset.remove);
   if(!confirm(t?`撤销 ${t.name} ${t.date} 的${tradeLabels[t.side]}记录（${t.qty} 股）？后续持仓和盈亏将重新计算。`:`移除 ${p.name} 的原持仓并停止监控？此操作不记录卖出和盈亏。`))return;
   b.disabled=true;
   try{await positionsApi(t?{op:'void',key:t.key,id:t.id,revision}:{op:'remove',id:p.id,revision});notice(t?'已撤销并重新计算':'已移除原持仓')}
   catch(e){notice(e.message)}
   finally{await refreshPositions()}
 });
}
function editPosition(p,side='buy',original=null){
 const today=cnClock().slice(0,10),revision=portfolio.revision;
 const opening=side==='opening',selling=side==='sell';
 const title=original?'更正'+tradeLabels[side]+'记录':opening?'补录期初持仓':'登记'+tradeLabels[side];
 const hint=opening?'按原成本与买入日补录当时持有的股数，已含费用。期初记录之前的盈亏不计入。':
   original?'保存后将按日期重新计算后续交易和盈亏。':
   selling?`持有 ${p.qty} 股，今天可卖 ${p.available} 股。请按实际成交填写，清仓后保留交易明细。`:
   '只登记已成交的买入。税费可填佣金、印花税等费用合计，留空按 0 元计算。';
 dialog(title,`<form id="posForm" class="doc" method="post" autocomplete="off">
 <label>股票名称或代码<input id="posSymbol" placeholder="例如 600000 或 浦发银行" required maxlength="24" ${p?`value="${esc(p.name)} ${code(p.id)}" readonly`:''}></label><div id="posOptions" hidden></div>
 <div class="posPair"><label>${opening?'每股成本':'成交价'}（元）<input id="posCost" type="number" min="0.01" step="0.0001" max="999999.9999" required placeholder="每股价格" value="${original?.price??(opening?p.cost:'')}"></label>
 <label>${opening?'持仓':'成交'}股数（股）<input id="posQty" type="number" min="1" step="1" max="999999999" required placeholder="填写实际股数" value="${original?.qty??''}"></label></div>
 <div class="posPair"><label>${opening?'买入':'成交'}日期<input type="date" id="posDate" required max="${today}" value="${original?.date??(opening?p.bought:today)}"></label>
 <label>税费合计（元）<input id="posFee" type="number" min="0" max="999999999.99" step="0.01" placeholder="0.00" value="${original?.fee??''}" ${opening?'disabled':''}></label></div>
 <div class="posPreview"><div>${opening?'期初金额':'成交额'}（元）<b id="grossValue">—</b></div><div>${selling?'净收款':opening?'每股成本':'总支出'}（元）<b class="blue" id="netValue">—</b></div></div>
 <p>${hint} 仅记账，不会下单。</p>
 <div class="up" role="status" id="posError"></div><button class="primary">${original?'保存更正':opening?'保存期初持仓':'确认记录'+tradeLabels[side]}</button></form>`);
 const form=$('#posForm'),sym=$('#posSymbol'),cost=$('#posCost'),qty=$('#posQty'),fee=$('#posFee'),box=$('#posOptions'),error=$('#posError');let id=p?.id;
 const choose=s=>{id=s.id;sym.value=s.name+' '+code(id);box.hidden=true;cost.focus()};
 sym.oninput=()=>{
   const q=sym.value.trim().toLowerCase();id=null;box.hidden=!q;if(!q)return;
   const list=db.stocks.filter(s=>s.id.includes(q)||s.name.toLowerCase().includes(q)).slice(0,6);
   box.innerHTML=list.map(s=>`<button type="button">${esc(s.name)} ${fullCode(s.id)}</button>`).join('')||'<p>没有匹配的股票</p>';
   [...box.querySelectorAll('button')].forEach((b,i)=>b.onclick=()=>choose(list[i]));
 };
 sym.onkeydown=e=>{if(e.key==='Enter'&&!box.hidden){e.preventDefault();box.querySelector('button')?.click()}};
 const match=()=>{if(!id){const q=sym.value.trim().toLowerCase();id=db.stocks.find(s=>s.id===q||code(s.id)===q||s.name.toLowerCase()===q)?.id}box.hidden=true};
 cost.onfocus=match;
 function preview(){
   const valid=cost.validity.valid&&qty.validity.valid&&fee.validity.valid;
   const cents=valid?Number((BigInt(Math.round(+cost.value*10000))*BigInt(+qty.value)+50n)/100n):NaN;
   $('#grossValue').textContent=cashText(cents/100);
   $('#netValue').textContent=opening?(cost.value||'—'):cashText((cents+(selling?-1:1)*Math.round(+fee.value*100))/100);
 }
 form.oninput=preview;preview();
 form.onsubmit=async e=>{
  e.preventDefault();match();if(!id){error.textContent='请从列表中选择股票，或填写完整代码。';return}
  const btn=form.querySelector('.primary');if(btn.disabled)return;
  btn.disabled=true;
  try{
    await positionsApi({op:original?'correct':'trade',revision,id,key:original?.key,side,price:cost.value,qty:qty.value,fee:fee.value||0,date:$('#posDate').value});
    if(form.isConnected)$('#modal').close();
    tradeFilter='';tradeLimit=20;notice('已保存，持仓和盈亏已更新');await refreshPositions();
  }catch(e){error.textContent=e.message;btn.disabled=false}
 };
 (opening?qty:p?cost:sym).focus();
}
setInterval(()=>{if(view==='holdings'&&online&&!document.hidden&&!$('#modal').open)refreshPositions()},15000);
$('#modal').addEventListener('close',()=>{if(view==='holdings'&&online)refreshPositions()});
let labTab='research', studyId=lookup.sz300476?'sz300476':db.picks[0] || db.stocks[0]?.id, radarState, labSequence=0;
let criteria=load('criteria',{growth:30, pe:20, amount:2, revenue:0, cash:true});
const numberText=(n,suffix='')=>Number.isFinite(n)?fix(n)+suffix:'—';
const yoy=n=>Number.isFinite(n)?pct(n):'—';
const money=n=>Number.isFinite(n)?fix(n/1e8):'—';
const labelStock=id=>lookup[id]?name(id):esc(id);
async function api(part,input){
  const r=await fetch('/api/'+part,{method:'POST',headers:{'X-Local':'1','Content-Type':'application/json'},body:JSON.stringify(input)});
  const data=await r.json();
  if(!r.ok)throw Error(data.problem||'暂时无法读取，请稍后重试。');
  if(data.date&&data.date!==db.date)throw Error('收盘数据已更新，请刷新页面。');
  return data;
}
function study(id){
  if(!lookup[id])return;
  if($('#modal').open)$('#modal').close();
  studyId=id;labTab='research';
  if(view==='lab'&&location.hash==='#lab'){lab();scrollTo(0,0)}else location.hash='lab';
}
function monitorButton(id){
  const on=radarState?.rows.some(row=>row.id===id);
  return `<button class="link" data-monitor="${id}" data-op="${on?'remove':'add'}">${on?'取消盯盘':'加入盯盘'}</button>`;
}
const learnButton=id=>`<button class="stocklink" data-action="study" data-id="${id}">${labelStock(id)} ${fullCode(id)}</button>`;
function stockForm(title){
  return `<form class="lab-form" id="symbolForm"><input aria-label="股票名称或代码" placeholder="输入股票名称或代码" autocomplete="off" list="symbols" required><datalist id="symbols"></datalist><button class="primary">${title}</button></form>`;
}
function bindSymbol(action){
  const form=$('#symbolForm'),input=form.querySelector('input');
  const findStocks=()=>{
    const q=input.value.trim().toLowerCase();
    return db.stocks.filter(s=>s.id.includes(q)||s.name.toLowerCase().includes(q)).slice(0,10);
  };
  input.oninput=()=>$('#symbols').innerHTML=findStocks().map(s=>`<option value="${code(s.id)}">${name(s.id)}</option>`).join('');
  form.onsubmit=e=>{
    e.preventDefault();const list=findStocks();
    const exact=list.find(s=>s.name===input.value.trim()||code(s.id)===input.value.trim());
    if(!exact&&list.length!==1)return notice('请选择唯一匹配的股票');
    action((exact||list[0]).id);input.value='';
  };
}
let unlockData,unlockPending,unlockExpiry=0;
function loadUnlocks(){
  if(unlockPending)return unlockPending;
  const today=cnClock().slice(0,10);
  if(unlockData?.start===today&&Date.now()<unlockExpiry)return Promise.resolve();
  unlockData=null;
  unlockPending=api('unlocks',{}).then(data=>{
    unlockData=data;unlockExpiry=Date.now()+(data.stale?60000:300000);
  }).catch(()=>{
    unlockData={start:today,failed:true};unlockExpiry=Date.now()+60000;
  }).finally(()=>{unlockPending=null});
  return unlockPending;
}
function unlockNote(){
  const d=unlockData;
  if(!d)return '正在核对限售股解禁安排…';
  if(d.failed)return '解禁数据暂不可用，请稍后重试。';
  return `${d.stale?'更新失败，显示缓存 · ':''}${esc(d.start)} 至 ${esc(d.end)} · ${esc(d.source)} ${esc(d.updated.slice(11,16))} · 占比按解禁前流通市值计算`;
}
function unlockPercent(e){
  return e.percent==null?'待核实':e.percent>0&&e.percent<0.01?'&lt;0.01%':fix(e.percent)+'%';
}
function unlockBrief(e){return esc(e.day.slice(5))+' · '+unlockPercent(e)}
function unlockShares(e){
  if(e.shares==null)return '待核实';
  return e.shares>=1e8?fix(e.shares/1e8)+' 亿股':e.shares>=10000?fix(e.shares/10000)+' 万股':e.shares+' 股';
}
function unlockSource(e){
  return `<a href="https://data.eastmoney.com/dxf/q/${code(e.id)}.html" target="_blank" rel="noopener noreferrer">核对批次 ↗</a>`;
}
function unlockSummary(ids){
  const rows=unlockData?.events?.filter(e=>ids.includes(e.id));
  const text=rows?.map(e=>`<div class="unlockLine"><b>${labelStock(e.id)}</b><time>${esc(e.day)}</time><span>${unlockShares(e)} · ${unlockPercent(e)}</span><span>${esc(e.type)}</span>${unlockSource(e)}</div>`).join('');
  const none=rows&&!rows.length&&!unlockData.stale?'本期未查到匹配的解禁安排。':'';
  return `${text||''}<p class="lab-note">${none}${unlockNote()}${rows?.length?'。解禁不代表股东会卖出。':''}</p>`;
}
async function unlockCalendar(seq){
  const area=$('#labBody');
  area.innerHTML='<p class="lab-note">正在核对 A 股解禁日历…</p>';
  await loadUnlocks();
  if(!area.isConnected||seq!==labSequence)return;
  if(!unlockData?.events){area.innerHTML=`<p class="lab-note">${unlockNote()}</p>`;return}
  area.innerHTML=`<div class="lab-row"><h2>未来 30 日解禁 <small id="unlockCount"></small></h2>
    <div class="lab-form"><input type="search" id="unlockQuery" aria-label="查找解禁股票" placeholder="股票名称或代码"><label><input type="checkbox" id="unlockWatch"> 仅自选</label></div></div>
    <div class="lab-note">${unlockNote()}。仅展示看板 A 股范围，日期和数量以公司公告为准。解禁不代表股东会卖出。</div>
    <div id="unlockList"></div>`;
  function paint(){
    const q=$('#unlockQuery').value.trim().toLowerCase();
    const rows=unlockData.events.filter(e=>(!$('#unlockWatch').checked||saved.has(e.id))&&
      (e.id.includes(q)||lookup[e.id].name.toLowerCase().includes(q)));
    $('#unlockCount').textContent=new Set(rows.map(e=>e.id)).size+' 只 · '+rows.length+' 批';
    $('#unlockList').innerHTML=rows.length?`<div class="scroll"><table><thead><tr><th>解禁日期</th><th>股票</th><th>解禁数量</th><th>占比</th><th>限售股类型</th><th>来源</th></tr></thead><tbody>
      ${rows.map(e=>`<tr><td>${esc(e.day)}</td><td>${learnButton(e.id)}</td><td>${unlockShares(e)}</td><td>${unlockPercent(e)}</td><td>${esc(e.type)}</td><td>${unlockSource(e)}</td></tr>`).join('')}</tbody></table></div>`:'<p class="lab-note">当前范围没有匹配的解禁安排。</p>';
  }
  $('#unlockQuery').oninput=paint;$('#unlockWatch').onchange=paint;paint();
}
function lab(){
  const seq=++labSequence;
  $('#content').innerHTML=top(pages[labTab==='research'?'lab':labTab][0],'')+'<section class="surface list lab"><div id="labBody"></div></section>';
  if(!online){$('#labBody').innerHTML='<p class="lab-note">双击「启动看板.cmd」使用联网投研、盯盘和筛选。</p>';return}
  if(labTab==='unlocks')return unlockCalendar(seq);
  if(labTab==='ai')return aiResearch(seq);
  if(labTab==='screen')return screening();
  if(labTab==='radar'){
    $('#labBody').innerHTML=`<div class="lab-row">${stockForm('加入盯盘')}<form class="lab-form" id="thresholdForm"><label>涨跌幅 ± <input aria-label="提醒涨跌幅" type="number" min="0.1" max="30" step="0.1" required> %</label><button class="link">保存</button></form></div><div id="radarRows" aria-live="polite">正在读取监控状态…</div>`;
    bindSymbol(id=>changeRadar({op:'add',id}));
    $('#thresholdForm').onsubmit=e=>{e.preventDefault();changeRadar({op:'threshold',value:Number($('#thresholdForm input').value)})};
    if(radarState)paintRadar();
    void pollRadar();return;
  }
  const id=studyId;
  $('#labBody').innerHTML=`<div class="lab-row">${stockForm('查询')}<div class="lab-shortcuts">${[...new Set([...saved,...(radarState?.rows||[]).map(r=>r.id),...db.picks])].filter(k=>lookup[k]&&k!==id).slice(0,4).map(k=>`<button class="link" data-action="study" data-id="${k}">${name(k)}</button>`).join('')}</div></div><div id="studyEvidence">${evidenceSlot(id)}</div><div id="studyResult" aria-live="polite" class="lab-note">正在读取 ${labelStock(id)} 的财报、行情与公告…</div>`;
  bindSymbol(study);
  void attachEvidence($('#studyEvidence'));
  void loadUnlocks().then(()=>{
    if(seq===labSequence&&$('#studyUnlocks'))$('#studyUnlocks').innerHTML=unlockSummary([id]);
  });
  api('research',{id}).then(result=>{
    if(seq!==labSequence||!$('#studyResult'))return;
    $('#studyResult').className='';$('#studyResult').innerHTML=studyReport(result);
  }).catch(e=>{if(seq===labSequence&&$('#studyResult'))$('#studyResult').textContent=e.message});
}
function metricList(pairs){return `<div class="stats">${pairs.map(([k,v])=>`<div><span>${k}</span><b>${v}</b></div>`).join('')}</div>`}
function studyReport(r){
  const {stock:s,trend:t,valuation:v,financials,notices}=r;
  const f=financials[0], sim=t?.simulation;
  const metrics=metricList([['收盘价（元）',fix(s.close)],['滚动市盈率',numberText(v?.pe,' 倍')],['近 20 日涨跌幅',yoy(t?.change20)],['近 60 日涨跌幅',yoy(t?.change60)]]);
  const statements=financials.slice(0,5).map(row=>`<tr><td>${esc(row.period)}</td><td>${money(row.revenue)}</td><td>${yoy(row.revenueGrowth)}</td><td>${money(row.profit)}</td><td>${yoy(row.growth)}</td><td>${numberText(row.gross,'%')}</td><td>${numberText(row.cashPerShare)}</td></tr>`).join('');
  const news=notices?.slice(0,5).map(n=>`<div class="bulletin"><time>${esc(n.date)}</time>${n.url?`<a href="${esc(n.url)}" target="_blank" rel="noopener noreferrer">${esc(n.title)}</a>`:esc(n.title)}</div>`).join('');
  return `<div class="lab-row"><div class="line"><h2>${name(s.id)}</h2>${fullCode(s.id)}${star(s.id)}</div><div class="lab-shortcuts"><button class="link" data-action="stock" data-id="${s.id}">查看日线</button>${monitorButton(s.id)}</div></div>
    ${metrics}<div class="insight-text">${r.insights.map(esc).join(' ')||'部分数据暂缺，请稍后重试。'}</div>
    <h3>限售股解禁 <small>含今日的 30 个自然日</small></h3><div id="studyUnlocks">${unlockSummary([s.id])}</div>
    <h3>财报对比 <small>年初至报告期末累计 · 金额单位亿元</small></h3>
    ${f?`<div class="scroll"><table><thead><tr><th>报告期</th><th>营收</th><th>营收同比</th><th>归母净利</th><th>净利同比</th><th>毛利率</th><th>每股经营现金流（元）</th></tr></thead><tbody>${statements}</tbody></table></div>`:'<p class="lab-note">财务数据暂缺</p>'}
    <div class="study-grid"><section><h3>近期公告 <small>${esc(notices?.[0]?.source||'')}</small></h3>${news||`<p class="lab-note">${notices?'暂无公告':'公告源暂不可用'}</p>`}</section>
    <section><h3>单股策略回测</h3>${sim?`<p>${sim.start} 至 ${sim.end}</p>${sim.count?`<p>模拟 ${sim.count} 次，盈利 ${sim.wins} 次，累计净收益 <strong class="${color(sim.net)}">${pct(sim.net)}</strong>，已平仓净值最大回撤 ${pct(sim.drawdown)}。</p>`:'<p>区间内无模拟成交。</p>'}<p>单股技术信号，止盈 ${sim.hits} 次，止损 ${sim.stops} 次。持有上限 20 日，排除重叠交易，往返成本 0.15%。</p>`:'<p>日线不足，暂无法回测。</p>'}</section></div>
    <p class="lab-note">收盘与日线来自新浪、腾讯，财报来自东方财富。估值来源为${esc(v?.source||'暂缺')}。${r.authorized?'同花顺已连接。':'可双击「登录同花顺.cmd」授权，同花顺估值及公告将优先使用。'}</p>`;
}
function screening(){
  const fields=[['growth','归母净利同比 > %'],['pe','滚动市盈率 < 倍'],['revenue','营收同比 ≥ %'],['amount','成交额 ≥ 亿元']];
  $('#labBody').innerHTML=`<form id="filters" class="lab-form">${fields.map(([key,title])=>`<label>${title}<input name="${key}" type="number" step="any" value="${esc(criteria[key])}" ${key==='pe'?'min="0.01"':key==='amount'?'min="0"':''} required></label>`).join('')}
    <label><input type="checkbox" name="cash" ${criteria.cash?'checked':''}> 经营现金流为正</label><button class="primary">开始筛选</button></form>
    <p class="lab-note">剔除 ST、退市整理、N/C 开头、无成交、亏损及市盈率非正的股票。按成交额降序排列，点击股票查看投研与模拟。</p><div id="matchList" aria-live="polite"></div>`;
  const form=$('#filters');
  let requestId=0;
  form.onsubmit=async e=>{
    e.preventDefault();const target=$('#matchList');
    const request=++requestId;
    const input=Object.fromEntries(fields.map(([key])=>[key,Number(form.elements[key].value)]));
    input.cash=form.elements.cash.checked;
    form.querySelector('button').disabled=true;
    target.innerHTML='<p class="lab-note">正在核对行情与财报…</p>';
    try{
      const data=await api('screen',input);
      if(!target.isConnected)return;
      criteria=input;store('criteria',criteria);
      const {matches}=data;
      let limit=30,hide=false;
      function paint(){
        const ready=unlockData?.events&&!unlockData.stale;
        const byId=new Map();
        for(const event of unlockData?.events||[])if(!byId.has(event.id))byId.set(event.id,event);
        const filtered=ready&&hide?matches.filter(s=>!byId.has(s.id)):matches;
        target.innerHTML=`<div class="lab-row"><h2>符合条件 ${matches.length} 只</h2><span class="muted">${data.period} 财报 · 匹配 ${data.covered} / ${data.total} 只 · 东方财富</span></div>
          <div class="lab-note">${ready?`<label><input type="checkbox" id="skipUnlocks" ${hide?'checked':''}> 隐藏 30 日内有解禁安排的 ${matches.filter(s=>byId.has(s.id)).length} 只 · 显示 ${filtered.length} 只</label>　`:''}${unlockNote()}</div>
          <div class="scroll"><table><thead><tr><th>股票</th><th>收盘价</th><th>市盈率</th><th>净利同比</th><th>营收同比</th><th>成交额（亿）</th><th>最近解禁 / 占比</th><th>监控</th></tr></thead><tbody>
          ${filtered.slice(0,limit).map(s=>`<tr><td>${learnButton(s.id)}</td><td>${fix(s.close)}</td><td>${fix(s.pe)}</td><td>${yoy(s.growth)}</td><td>${yoy(s.revenueGrowth)}</td><td>${fix(s.amount/10000)}</td><td>${byId.has(s.id)?unlockBrief(byId.get(s.id)):ready?'—':'待核实'}</td><td>${monitorButton(s.id)}</td></tr>`).join('')}</tbody></table></div>
          ${limit<filtered.length?'<button class="link lab-note" id="moreResults">显示更多</button>':''}`;
        if($('#skipUnlocks'))$('#skipUnlocks').onchange=e=>{hide=e.target.checked;limit=30;paint()};
        if($('#moreResults'))$('#moreResults').onclick=()=>{limit+=30;paint()};
      }
      const loading=loadUnlocks();
      paint();
      await loading;
      if(target.isConnected&&request===requestId)paint();
    }catch(error){target.textContent=error.message}finally{form.querySelector('button').disabled=false}
  };
  form.requestSubmit();
}
function paintRadar(){
  if(!$('#radarRows')||!radarState)return;
  const {rows,events,warning,lastCheck,lastNews,threshold,active}=radarState;
  const field=$('#thresholdForm input');
  if(!field.value)field.value=threshold;
  const latest=events.slice(0,20).map(n=>`<div class="bulletin"><time>${esc(n.time.replace('T',' '))}</time><span>${labelStock(n.id)}　${esc(n.text)}</span></div>`).join('');
  $('#radarRows').innerHTML=`<p class="lab-note">${active?'交易时段':'当前休市'} · 每 30 秒核对相对昨收涨跌 ±${threshold}% 和 20 日均线穿越，每 15 分钟检查新公告。触发后在看板内提醒。</p>
    <div class="scroll"><table><thead><tr><th>监控股票</th><th>最新价</th><th>涨跌幅</th><th>报价时间</th><th>操作</th></tr></thead><tbody>${rows.map(({id,quote})=>`<tr><td>${learnButton(id)}</td><td>${numberText(quote?.price)}</td><td>${yoy(quote?.change)}</td><td>${quote?esc(quote.time.slice(11)):'等待交易时段报价'}</td><td>${monitorButton(id)}</td></tr>`).join('')}</tbody></table></div>
    <p class="lab-note">最近行情检查 ${esc(lastCheck.replace('T',' ')||'待开盘')}　公告检查 ${esc(lastNews.replace('T',' ')||'等待首次同步')}　${esc(warning)}</p>
    <h3>最近提醒</h3>${latest||'<p class="lab-note">暂无触发记录。首次同步以现有公告为基准。</p>'}`;
}
let radarRequest=0;
async function changeRadar(input){
  const ticket=++radarRequest;
  try{
    const result=await api('radar',input);
    if(ticket!==radarRequest)return;
    const last=radarState?.events[0];
    radarState=result;paintRadar();
    all('[data-monitor]').forEach(btn=>btn.outerHTML=monitorButton(btn.dataset.monitor));
    const event=result.events[0];
    if(input.op!=='status')notice('已保存盯盘设置');
    else if(event&&last!==undefined&&(last.key!==event.key||last.id!==event.id))notice(`${labelStock(event.id)} ${event.text}`);
    else if(event&&!last&&radarInitialized)notice(`${labelStock(event.id)} ${event.text}`);
    radarInitialized=true;
    const unread=event&&load('lastAlert','')!==event.id+event.key;
    const displaying=view==='lab'&&labTab==='radar'&&!document.hidden;
    if(unread&&displaying)store('lastAlert',event.id+event.key);
    all('#mainNav a[href="#radar"],#mainNav [data-group="research"] summary').forEach(el=>el.classList.toggle('unread',!!unread&&!displaying));
  }catch(error){
    if(input.op!=='status')notice(error.message);
    if($('#radarRows'))$('#radarRows').textContent=error.message;
  }
}
let radarInitialized=false;
const pollRadar=()=>changeRadar({op:'status'});
document.addEventListener('click',e=>{
  const button=e.target.closest('[data-monitor]');
  if(button)void changeRadar({op:button.dataset.op,id:button.dataset.monitor});
});
if(online){void pollRadar();setInterval(pollRadar,30000)}
route();
