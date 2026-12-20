// Market observations are kept separate from strategy and portfolio decisions.
const pulseFactors=['相对强度','启动领先','成交活跃','调整抗跌','反弹修复','财务表现','持续跑赢'];
const pulseBand=n=>n==null?'样本不足':n<20?'极度低迷':n<40?'偏弱':n<60?'中性分歧':n<80?'活跃':'高度亢奋';
const pulsePct=n=>Number.isFinite(n)?`<b class="${color(n)}">${pct(n)}</b>`:'—';
const pulseRate=n=>Number.isFinite(n)?fix(n,1)+'%':'—';
const pulsePoints=n=>Number.isFinite(n)?`<span class="${color(n)}">${n>0?'+':''}${fix(n)}</span>`:'—';
const pulseHint=msg=>`<p class="ps-hint">${msg}</p>`;
const pulseTable=(titles,rows)=>`<div class="scroll"><table><thead><tr>${titles.map(t=>`<th>${t}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map(v=>`<td>${v}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
function pulseBrief(){
  const p=db.pulse,m=p?.trend.at(-1),h=p?.health;
  if(!p)return '';
  return `<a class="surface ps-brief" href="#pulse"><strong>${ico('trend')} 市场观察</strong><span>情绪 ${m?.score??'—'} · ${pulseBand(m?.score)}</span>${p.sectors.length?`<span>行业首位 · ${esc(p.sectors[0].name)}</span>`:''}<span>策略 ${h?`${h.end===db.date&&!h.idle?'':'历史'}${h.status}`:'待回测'}</span>${ico('arrow',16)}</a>`;
}
function pulseStock(id){
  const sector=db.pulse?.sectors.find(g=>g.leaders.some(s=>s.id===id));
  if(!sector)return '';
  const i=sector.leaders.findIndex(s=>s.id===id),s=sector.leaders[i];
  return `<div class="ps-stock"><b>${esc(sector.name)} · 行业第 ${i+1} / ${sector.leaders.length} 名 · ${s.role}　地位 ${s.score} 分</b>${pulseHint(pulseFactors.map((k,j)=>k+' '+(s.factors[j]??'—')).join('　')+'（有效权重 '+s.used+'%）')}</div>`;
}
function pulseMood(p){
  const m=p.trend.at(-1),names=['昨涨停均涨幅','昨前百上涨率','涨停占比','炸板率','连板晋级率','市场上涨率','成交额变化','热门行业延续率'];
  if(!m)return pulseHint('暂无可核验的市场截面。');
  const change=p.delta==null?'缺少可比数据':p.delta===0?'较昨日持平':`较昨日${p.delta>0?'升':'降'} ${Math.abs(p.delta)} 分`;
  return `<div class="ps-mood"><div><strong>${m.score??'—'}</strong> <b>${pulseBand(m.score)}</b>${pulseHint(change+(p.comparable?`<br>同口径 ${p.comparable.join(' → ')}`:''))}</div>
    <div class="ps-bars">${p.trend.map(d=>`<div title="${d.date} · 有效权重 ${d.used}%"><b>${d.score??'—'}</b><i style="height:${d.score==null?0:Math.max(1,d.score*.48)}px"></i><small>${d.date.slice(5)}</small></div>`).join('')}</div></div>
    <div class="ps-factors">${names.map((k,i)=>`<div><span>${k} <small>${p.moodWeights[i]}%</small></span><b>${i===0||i===6?pulsePct(m.raw[i]):pulseRate(m.raw[i])}</b></div>`).join('')}</div>
    ${pulseHint(`估算涨停 ${m.ups} 家、跌停 ${m.downs} 家 · 有效权重 ${m.used}% · 缺项按可用权重折算。`)}
    <details><summary>情绪分怎么算？</summary>${pulseHint('0 / 20 / 40 / 60 / 80 分起对应极度低迷、偏弱、中性分歧、活跃、高度亢奋。昨涨停均涨幅按 ±5%、成交额环比按 ±20% 映射至 0–100；炸板取反，其余按比例。涨停占比 = 涨停数 ÷ 涨跌停总数，延续率看昨日涨幅前五行业今日跑赢市场的比例。有效权重不足 60% 不评分。柱图按各日可用项，变化只比较共同项。')}${pulseHint('按涨跌幅反推昨收，主板、创业板及科创板、北交所分别按 10%、20%、30% 估算，排除 ST、退市及 N/C 标记。触板未封计炸板，特殊交易日可能有偏差。')}</details>`;
}
function pulseGroups(p){
  const labels=['涨停股','涨幅前 100','20 日收盘新高','放量突破','热门行业','系统精选'];
  const rows=labels.map((k,i)=>{
    const g=p.groups[i];
    return [k,g?g.total?`${g.n} / ${g.total}`:'无样本':'缺数据',pulsePct(g?.avg),pulseRate(g?.win)];
  });
  return `${pulseTable(['昨日分组','有效 / 入组','今日均涨幅','上涨率'],rows)}
    ${pulseHint(`${p.prior?`${p.prior.slice(5)} 分组 → ${p.date.slice(5)} 收盘`:'需连续两日快照'} · 等权统计，非限价成交收益。`)}
    <details><summary>分组与缺失说明</summary>${pulseHint('昨日收盘确定分组，热门行业取涨幅前五。新高要求复权收盘超过此前 20 日，放量还需成交量达到此前 5 日均量的 1.5 倍。成交量覆盖低于 90% 不展示放量组。精选来自留存的选股结果或同日回测决策，空仓与数据缺失分开显示。')}</details>`;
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
let psSelected='',psExpanded=false;
function pulsePage(){
  const p=db.pulse;
  $('#content').innerHTML=top('市场观察',db.date)+`<div class="ps-page"><div class="ps-intro"><span>连续 ${p.history} 个交易日 · ${p.total??'—'} 只股票　仅用于复盘，不改变精选和仓位</span>${p.history<22&&online?'<button class="link" id="psFill">补齐历史截面</button>':''}</div>
    ${p.history<22?pulseHint('历史截面不足：行业需 10 日，新高分组需 22 日。'+(online?'可联网补齐最近 22 个交易日。':'请在联网版补齐历史。')):''}
    <div class="ps-grid"><section class="surface"><h2>市场情绪</h2>${pulseMood(p)}</section><section class="surface"><h2>赚钱效应</h2>${pulseGroups(p)}</section></div>
    <section class="surface" id="psThemes"><div class="ps-head"><h2>市场主线</h2><button class="link" id="psMore"></button></div><div id="psTable"></div>
    <details><summary>行业排名与线索口径</summary>${pulseHint('按东方财富行业分组，每日至少 5 只。3 / 5 / 10 日行业等权复合收益减全市场等权复合收益，单位为百分点。综合分还考虑近 5 日跑赢天数、今日上涨率、成交额占比、涨停密度及近 10 日下跌后次日翻红率。阶段描述相对强弱，不是预测。')}${pulseHint('首位复现：当前地位榜首近 10 日进入行业涨幅前三的天数。财报为近 10 日内、今日之前已披露的最近一期；政策仅匹配已生效标题中的行业名，不表示存在因果关系。')}</details></section>
    <section class="surface" id="psRanks"><div class="ps-head"><h2>个股市场地位</h2><select aria-label="选择行业" id="psSector">${p.sectors.map((g,i)=>`<option value="${i}">${esc(g.name)} · ${g.size} 家</option>`).join('')}</select></div><div id="psRows"></div>
    <details><summary>地位评分的 7 个因素</summary>${pulseHint(pulseFactors.map((k,i)=>`${k} ${p.stockWeights?.[i]}%`).join(' · '))}${pulseHint('近 5 日相对行业强度、近 10 日首次上涨至少 2% 且跑赢行业的早晚、当日成交额分位、行业下跌及跌后翻红时的平均超额、归母盈利及净利与营收正增长占比、近 10 日跑赢行业比例。缺项不计，权重不足 60% 或行业历史不连续则不排名。核心领先要求前三、至少 75 分、启动得分不低于 50 且超额为正；趋势中军侧重成交额和持续跑赢，后发走强侧重最近启动。行业归属及跑赢频率是代理指标，不判定题材纯度或真实资金流。')}</details></section>
    <section class="surface" id="psHealth"><h2>策略失效预警</h2>${pulseHealth(p.health)}</section>
    ${pulseHint('数据来源：新浪收盘快照、东方财富历史估值与财报、本机逐日回测。成交量、成交额与盘中最高价随收盘留存，无法从历史估值补齐。缺失值以 — 标记。')}</div>`;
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
      `<button class="link" data-ps="${i}">${i+1}. ${esc(g.name)} ›</button>`,`<b>${g.score}</b>`,g.phase,...g.excess.map(pulsePoints),`${g.wins}/5`,pulseRate(g.breadth),pulseRate(g.part),g.ups,pulseRate(g.recovery),g.repeats==null?'—':`${g.repeats}/10`]);
    $('#psTable').innerHTML=pulseTable(['行业 · 查看个股','得分','阶段','3 日超额','5 日','10 日','跑赢','上涨率','成交占比','涨停','修复率','首位复现'],rows);
    $('#psTable').onclick=e=>{const b=e.target.closest('[data-ps]');if(b){rank(+b.dataset.ps);$('#psRanks').scrollIntoView({block:'start'})}};
  }
  function rank(i){
    const g=sectors[i];psSelected=g.name;$('#psSector').value=i;
    const rows=g.leaders.filter(s=>lookup[s.id]).map((s,j)=>[
      `<div class="line"><button class="stocklink" data-action="stock" data-id="${s.id}">${j+1}. ${name(s.id)} ${fullCode(s.id)}</button>${star(s.id)}</div>`,
      `<b>${s.score}</b>`,s.role,pulsePoints(s.relative),...s.factors.map(v=>v??'—'),s.used+'%']);
    $('#psRows').innerHTML=pulseHint(`${g.covered?`财报覆盖 ${g.covered} 家，近 10 日披露 ${g.reports} 家，其中净利增长 ${g.growing} 家`:`暂无财报覆盖`} · ${!db.strategy.policy||db.strategy.policy.missing?.length?'政策数据不完整':g.topics.length?esc(g.topics.join('；')):'未匹配到行业政策标题'}。`)+
      (rows.length?pulseTable(['股票 · 查看详情','得分','相对角色','5 日超额',...pulseFactors,'有效权重'],rows):pulseHint('暂无满足覆盖条件的个股。'));
  }
  $('#psMore').onclick=()=>{psExpanded=!psExpanded;themes()};
  $('#psSector').onchange=e=>rank(+e.target.value);
  themes();rank(Math.max(0,sectors.findIndex(g=>g.name===psSelected)));
}
