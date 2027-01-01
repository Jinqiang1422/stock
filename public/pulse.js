const {pulseBrief,pulsePage}=(()=>{
// Market observations are kept separate from strategy and portfolio decisions.
const pulseBand=n=>n==null?'样本不足':n<20?'极度低迷':n<40?'偏弱':n<60?'中性分歧':n<80?'活跃':'高度亢奋';
const pulsePct=n=>Number.isFinite(n)?`<b class="${color(n)}">${pct(n)}</b>`:'—';
const pulseRate=n=>Number.isFinite(n)?fix(n,1)+'%':'—';
const pulsePoints=n=>Number.isFinite(n)?`<span class="${color(n)}">${n>0?'+':''}${fix(n)}</span>`:'—';
const pulseHint=msg=>`<p class="ps-hint">${msg}</p>`;
const pulseTable=(titles,rows)=>`<div class="scroll"><table><thead><tr>${titles.map(t=>`<th>${t}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map(v=>`<td>${v}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
function pulseBrief(){
  const p=db.pulse,m=p?.trend.at(-1),h=p?.health;
  if(!p)return '';
  const summary=p.history>=21&&p.focus?`${p.focus.industries} 个热门行业 · ${p.focus.rising} 只上升股`:'趋势样本待补齐';
  return `<a class="surface ps-brief" href="#pulse"><strong>${ico('trend')} 热门行业与上升股</strong><span>${summary}</span><span>情绪 ${m?.score??'—'} · ${pulseBand(m?.score)}</span><span>策略 ${h?`${h.end===db.date&&!h.idle?'':h.end.slice(5)+' 历史 · '}${h.status}`:'待回测'}</span>${ico('arrow',16)}</a>`;
}
function pulseMood(p){
  const m=p.trend.at(-1),names=['昨涨停均涨幅','昨前百上涨率','涨跌停中涨停占比','炸板率','连板晋级率','市场上涨率','成交额变化','昨前五行业延续率'];
  if(!m)return pulseHint('暂无可核验的市场截面。');
  const change=p.delta==null?'缺少可比数据':p.delta===0?'较昨日持平':`较昨日${p.delta>0?'升':'降'} ${Math.abs(p.delta)} 分`;
  return `<div class="ps-mood"><div><strong>${m.score??'—'}</strong> <b>${pulseBand(m.score)}</b>${pulseHint('周期 '+esc(p.phase)+' · '+change+(p.comparable?`<br>同口径 ${p.comparable.join(' → ')}`:''))}</div>
    <div class="ps-bars">${p.trend.map(d=>`<div title="${d.date} · 有效权重 ${d.used}%"><b>${d.score??'—'}</b><i style="height:${d.score==null?0:Math.max(1,d.score*.48)}px"></i><small>${d.date.slice(5)}</small></div>`).join('')}</div></div>
    <div class="ps-factors">${names.map((k,i)=>`<div><span>${k} <small>${p.moodWeights[i]}%</small></span><b>${i===0||i===6?pulsePct(m.raw[i]):pulseRate(m.raw[i])}</b></div>`).join('')}</div>
    ${pulseHint(`估算涨停 ${m.ups} 家、跌停 ${m.downs} 家 · 有效权重 ${m.used}% · 缺项按可用权重折算。`)}
    <details><summary>情绪分怎么算？</summary>${pulseHint('周期看情绪分及日变化：低于 30 为冰点，否则按依次满足的条件划分：下降至少 12 分为退潮、达到 80 为高潮、回落为分化、其余按 48、62 分划分修复、启动和发酵。强度从 0 / 20 / 40 / 60 / 80 分起对应极度低迷、偏弱、中性分歧、活跃、高度亢奋。昨涨停均涨幅按 ±5%、成交额环比按 ±20% 映射至 0–100；炸板取反，其余按比例。涨停占比 = 涨停数 ÷ 涨跌停总数，延续率看昨日涨幅前五行业今日跑赢市场的比例。有效权重不足 60% 不评分。柱图按各日可用项，变化只比较共同项。')}${pulseHint('按涨跌幅反推昨收，主板、创业板及科创板、北交所分别按 10%、20%、30% 估算，排除 ST、退市及 N/C 标记。触板未封计炸板，特殊交易日可能有偏差。')}</details>`;
}
function pulseHealth(h){
  if(!h)return pulseHint('没有可用的组合回测。请先运行逐日组合回测，再重新生成页面。');
  const stale=h.end!==db.date;
  const fields=[['近 10 笔胜率',pulseRate(h.win10)],['近 20 笔均收益',pulsePct(h.avg)],['近 20 笔盈亏比',h.ratio==null?'—':fix(h.ratio)],['当前连亏',h.streak+' 笔'],
    ['20 日最大回撤',pulsePct(h.dd)],['20 日组合超额¹',pulsePoints(h.excess)],['精选次日均涨幅',pulsePct(h.next)],['次日平均超额¹',pulsePoints(h.edge)]];
  return `<div class="ps-risk"><strong class="${h.reasons.length?'ps-alert':''}">${stale?'历史 · ':''}${h.status}</strong><span>组合回测截至 ${h.end}</span><a href="#test">查看回测 ›</a></div>
    ${stale?pulseHint('回测滞后于行情，本次不作为当前预警。'):''}${h.idle?pulseHint('近 20 个交易日没有平仓，交易笔数指标仅反映此前的表现。'):''}${h.reasons.map(t=>`<p class="ps-reason">${esc(t)}</p>`).join('')}
    <div class="ps-kpis">${fields.map(([k,v])=>`<div><span>${k}</span><strong>${v}</strong></div>`).join('')}</div>
    ${pulseHint(`最近平仓：${h.last??'暂无'} · 笔数窗口可用 ${h.n} 笔，精选次日可用 ${h.signalCount} 期${h.lastSignal?`（最近信号 ${h.lastSignal}）`:''}。¹ 相对沪深 300，单位为百分点。`)}
    <details><summary>预警条件与样本</summary>${pulseHint('满窗口后，近 10 笔胜率低于 40%、近 20 笔均收益为负或盈亏比低于 1、近 20 日组合回撤达到 5% 或跑输基准至少 5 个百分点、近 20 次精选次日平均跑输基准，任一项触发关注。连续亏损 3 笔独立触发。两项及以上为多项预警。')}${pulseHint('按平仓顺序计算扣费收益，未满窗口只展示现有样本；缺少盈利或亏损样本时盈亏比留空。次日按最近 20 个有精选且有下一交易日的回测信号日等权，未成交也统计，整组行情不齐则略过。组合指标包含空仓日，不代表实盘。')}</details>`;
}
const stockCell=id=>`<div class="line"><button class="stocklink" data-action="stock" data-id="${id}">${name(id)} ${fullCode(id)}</button>${star(id)}</div>`;
let psSelected='',psExpanded=false,industry='',activeOnly=false,excludeLimits=false;
function focusTable(hot){
  const sector=$('#psHot'),active=$('#psActive');
  if(!sector)return;
  sector.value=hot.some(g=>g.name===industry)?industry:'';
  const skip=$('#psSkip');
  active.checked=activeOnly;skip.checked=excludeLimits;
  function draw(){
    industry=sector.value;activeOnly=active.checked;excludeLimits=skip.checked;
    const groups=hot.filter(g=>!industry||g.name===industry);
    const stocks=groups.flatMap(g=>g.risers.filter(s=>lookup[s.id]&&(!activeOnly||s.active)&&(!excludeLimits||!s.limit)).map((s,i)=>({g,s,i})));
    const rows=stocks.sort((a,b)=>a.i-b.i).map(({g,s})=>[
      stockCell(s.id)+(s.limit?'<b class="up">估算涨停</b>':''),esc(g.name),pulsePct(s.week),pulsePct(s.month),pulsePoints(s.relative),
      s.active==null?'待核验':s.active?'活跃':'一般',`${fix(lookup[s.id].close)} / ${fix(s.ma5)} / ${fix(s.ma20)}`,pulsePct(s.gap),
      online?`<a class="link" href="#technical-${s.id}">形态</a> · <a class="link" href="#desk-report-${s.id}">报告</a>`:'仅在线提供']);
    $('#psFocusRows').innerHTML=rows.length?pulseTable(['股票','行业','5 日','20 日','5 日超行业¹','成交额','收盘 / MA5 / MA20','距 MA20','风险复核'],rows):pulseHint('当前范围无符合条件的股票，缺失数据不算命中。');
    $('#psCount').textContent=`${rows.length} 只`;
  }
  sector.onchange=active.onchange=skip.onchange=draw;draw();
}
function focusPanel(p,hot){
  const f=p.focus;
  if(p.history<21||!f)return pulseHint('需连续 21 个交易日的有效截面，暂不能确认上升趋势。');
  if(!hot.length)return pulseHint('没有同时满足持续领先、5 日上涨、当日上涨家数至少一半的行业。');
  return `<div class="ps-filters"><select aria-label="筛选热门行业" id="psHot"><option value="">全部 ${hot.length} 个热门行业</option>${hot.map(g=>`<option value="${esc(g.name)}">${esc(g.name)} · ${g.risers.length} 只</option>`).join('')}</select>
    <label><input type="checkbox" id="psActive"> 只看成交活跃</label><label><input type="checkbox" id="psSkip"> 排除估算涨停</label><b id="psCount"></b></div><div id="psFocusRows"></div>
    <details><summary>入选条件与排序 · ¹ 超额单位为百分点</summary>
    ${pulseHint('行业近 5 日上涨并跑赢市场、至少 4 日跑赢、收盘日跑赢且至少半数成分股上涨。近 10 日行业归属完整、近 5 日跑赢行业并有 21 日有效样本的普通股共 '+f.checked+' 只。')}
    ${pulseHint('个股近 5 日和 20 日均上涨，收盘价 > 5 日均线 > 20 日均线。20 日涨幅为正也意味着 20 日均线抬高。按日涨跌幅从最新收盘价反推，不是精确复权行情。排除样本内 ST、退市、N/C 标记及已知停牌。')}
    ${pulseHint('行业内按 5 日超额降序，行业间轮流展示。活跃指当日成交额在行业内的百分位 ≥75，同额取并列中点，覆盖不足 90% 不判定。成交活跃不代表资金净流入；涨停估算不代表能成交。')}</details>`;
}
function pulsePage(){
  const p=db.pulse,hot=p.sectors.filter(g=>g.hot);
  const plan=validPlan()&&Number.isFinite(db.strategy.cap)?`正式新仓上限 ${db.strategy.cap}%${db.strategy.trialSectors?' · 仅限指定行业':''}`:'正式计划待核验';
  $('#content').innerHTML=top('热门行业与上升股',db.date+' 收盘','<a class="link" href="#stage-sector">行业阶段 ↗</a>')+`<div class="ps-page"><div class="ps-intro">
      <div><b>连续 ${p.history} 日 · ${p.total??'—'} 只股票</b><span>仅作研究观察，不是每日精选</span></div>
      <a class="link" href="#picks">${plan} →</a>
      ${p.history<22&&online?'<button class="link" id="psFill">补齐历史截面</button>':''}</div>
    <section class="surface" id="psFocus"><div class="ps-head"><h2>强势股观察</h2></div>
      ${pulseHint('行业持续领先，个股近 5 日跑赢行业，收盘价 > 5 日均线 > 20 日均线。偏离均线越远，越要留意回撤。')}${focusPanel(p,hot)}</section>
    <section class="surface" id="psThemes"><div class="ps-head"><h2>行业强弱</h2><button class="link" id="psMore"></button></div><div id="psTable"></div>
    <details><summary>行业排名与线索口径</summary>${pulseHint('按东方财富行业分组，每日至少 5 只。3 / 5 / 10 日行业等权复合收益减全市场等权复合收益，单位为百分点。综合分还考虑近 5 日跑赢天数、今日上涨率、成交额占比、涨停密度及近 10 日下跌后次日翻红率。阶段描述相对强弱，不是预测。')}${pulseHint('首位复现：当前地位榜首近 10 日进入行业涨幅前三的天数。财报为近 10 日内、今日之前已披露的最近一期；政策仅匹配已生效标题中的行业名，不表示存在因果关系。')}</details></section>
    <section class="surface" id="psRanks"><div class="ps-head"><h3>行业代表股</h3><select aria-label="选择行业" id="psSector">${p.sectors.map((g,i)=>`<option value="${i}">${esc(g.name)} · ${g.size} 家</option>`).join('')}</select></div><div id="psRows"></div></section>
    <section class="surface"><h2>市场情绪</h2>${pulseMood(p)}</section>
    <section class="surface" id="psHealth"><h2>策略失效预警</h2>${pulseHealth(p.health)}</section>
    ${pulseHint('数据来源：知势统一收盘快照、东方财富历史估值与财报、本机逐日回测。成交量、成交额与盘中最高价随收盘留存，无法从历史估值补齐。缺失值以 — 标记。')}</div>`;
  focusTable(hot);
  if($('#psFill'))$('#psFill').onclick=async e=>{
    const b=e.currentTarget;b.disabled=true;b.textContent='正在补齐…';
    try{db.pulse=await api('pulse',{});if(view==='pulse')pulsePage()}
    catch(err){notice(err.message);b.disabled=false;b.textContent='重试补齐'}
  };
  const sectors=p.sectors;
  if(!sectors.length){
    $('#psMore').hidden=$('#psSector').hidden=true;
    $('#psTable').innerHTML=$('#psRows').innerHTML=pulseHint('连续行业样本不足，暂不排名。');return;
  }
  function themes(){
    $('#psMore').textContent=psExpanded?'收起':'全部 '+sectors.length+' 个行业 ›';
    const rows=sectors.slice(0,psExpanded?sectors.length:6).map((g,i)=>[
      `<button class="link" data-ps="${i}">${i+1}. ${esc(g.name)} ›</button>`,g.hot?'热门':g.phase,pulsePct(g.week),pulseRate(g.breadth),`<b>${g.score}</b>`,...g.excess.map(pulsePoints),`${g.wins}/5`,pulseRate(g.part),g.ups,pulseRate(g.recovery),g.repeats==null?'—':`${g.repeats}/10`]);
    $('#psTable').innerHTML=pulseTable(['行业 · 查看个股','阶段','5 日涨幅','上涨率','得分','3 日超额','5 日','10 日','跑赢','成交占比','涨停','修复率','首位复现'],rows);
    $('#psTable').onclick=e=>{const b=e.target.closest('[data-ps]');if(b){rank(+b.dataset.ps);$('#psRanks').scrollIntoView({block:'start'})}};
  }
  function rank(i){
    const g=sectors[i];psSelected=g.name;$('#psSector').value=i;
    const rows=g.leaders.filter(s=>lookup[s.id]).slice(0,5).map(s=>[
      stockCell(s.id),
      pulsePct(lookup[s.id].pct),pulsePoints(s.relative)]);
    $('#psRows').innerHTML=rows.length?pulseHint('按行业地位展示前五，并非全部处于上升趋势。')+pulseTable(['股票','收盘涨跌幅','5 日超额（百分点）'],rows):pulseHint('可用样本不足。');
  }
  $('#psSector').onchange=e=>rank(+e.target.value);
  themes();rank(Math.max(0,sectors.findIndex(g=>g.name===psSelected)));
  $('#psMore').onclick=()=>{psExpanded=!psExpanded;themes()};
}
return {pulseBrief,pulsePage};
})();
