const {aiResearch,evidenceSlot,attachEvidence,technicalHint}=(()=>{
async function aiResearch(seq,fill=false){
  const body=$('#labBody'),r=db.strategy;
  const status=old()?'历史观察 · 快照已过期':r.problem?'正式策略待核验':r.cap?'正式策略新仓上限 '+r.cap+'%':'正式策略暂停开仓';
  const why=r.problem||(!r.cap&&r.reasons?.join('，'))||r.label||'';
  body.innerHTML=`<div class="lab-row"><h2>AI 观察名单</h2><b id="aiStatus">${esc(status)}</b></div>
    <div class="insight-text">${esc(why)}。按 ${db.date} 收盘数据研究下一交易日收盘后 5 个交易日的相对强弱。仅供观察，独立于每日精选。</div>
    <div id="aiReport" aria-live="polite"><p class="lab-note">${fill?'正在从公开行情源补齐本机历史，首次下载可能需要几分钟…':'正在核对本机数据与历史排名…'}</p></div>`;
  const target=$('#aiReport');
  try{
    const result=await api('ai-screen',{date:db.date,fill});
    if(!target.isConnected||!currentStudy(seq))return;
    const {counts:c,comparable,validation:v,model:m,stable}=result;
    target.innerHTML=`<div class="lab-row stage-tabs" role="group" aria-label="观察名单筛选">
      <button data-ai-mode="stable">双期确认</button><button data-ai-mode="base">原始排名</button></div>
      <div id="aiSelection"></div>
      ${aiValidation(v)}
      <details class="ai-more"><summary>筛选方法与数据范围</summary>
      <p>双期确认沿用原模型排名。将最近 120 个已到期信号日分为前后两段，各至少 40 个有效日，两段分别训练后都须为正分。按排名依次选取，与已选股最近 20 个交易日涨跌幅的相关系数须低于 ${stable.limit}。没有波动时跳过。${m.halves.filter(Boolean).map(h=>h.start+' 至 '+h.end+'（'+h.days+' 日）').join('、')}。这是研究条件，允许少选或空缺。</p>
      <p>沿用每日精选的财报、估值和行业初筛，按流通市值保留最多 60 只。用本机岭回归模型比较 9 项指标，按同日相对排名学习，分值不代表上涨概率。模型训练信号期 ${m.start} 至 ${m.end}，共 ${m.days} 天、${m.samples} 个股票样本。</p>
      <p>本期收盘价须匹配，成交额至少 2 亿元，换手率至少 0.35% 且低于 15%，排除已知公告风险。只使用正式策略已有的公告核验，缺失时需另查。行业、阶段、形态及资金仅供交叉核对，不参与排名。解禁请另查。数据来自东方财富及新浪财经。</p></details>`;
    const show=mode=>{
      const enhanced=mode==='stable';
      for(const b of target.querySelectorAll('[data-ai-mode]'))b.setAttribute('aria-pressed',String(b.dataset.aiMode===mode));
      const {candidates,excluded}=enhanced?stable:result;
      const rejected=excluded.map(s=>labelStock(s.id)+'（'+esc(s.reason)+'）').join('、');
      const empty=!comparable?'同日可比样本不足 10 只或与初筛不一致，暂停排名。':enhanced&&!stable.ready?'分段训练样本不足，暂停双期确认。':'本期没有符合条件的标的。';
      const list=$('#aiSelection');
      list.innerHTML=`${enhanced?pairedComparison(v):aiComparison(v)}<div class="ai-list">${candidates.map(aiCandidate).join('')||'<p>'+empty+'</p>'}</div>
        <p class="lab-note">初筛 ${c.pool} 只，因子齐全 ${c.features} 只，行情核对通过 ${c.quotes} 只。${enhanced?'前后两期都给正分，20 日相关系数低于 '+stable.limit+'。':''}每行业一只，最多三只，行情、风险或成交条件不符时不递补。${rejected?'剔除 '+rejected+'。':''}</p>`;
      if(candidates.length)void attachEvidence(list);
    };
    for(const b of target.querySelectorAll('[data-ai-mode]'))b.onclick=()=>show(b.dataset.aiMode);
    show('stable');
  }catch(e){
    if(!target.isConnected||!currentStudy(seq))return;
    target.innerHTML=`<p class="lab-note">${esc(e.message)} <button class="link" id="aiRetry">重试</button>
      ${e.message.includes('补齐')?'<button class="link" id="aiFill">联网补齐历史</button>':''}</p>`;
    $('#aiRetry').onclick=()=>aiResearch(seq);
    if($('#aiFill'))$('#aiFill').onclick=()=>aiResearch(seq,true);
  }
}
function pairedComparison(v){
  const c=v.comparison;
  if(!c?.n)return '<p class="lab-note">暂无两种筛法都选满三只且价格齐全的样本。</p>';
  const groups=c.cohorts.filter(g=>g.n);
  return `<div class="ai-compare"><strong>同日对照 · 5 日平均涨跌</strong>
    <span>双期确认 <b>${pct(c.stable)}</b>　原始 ${pct(c.original)}　低波动 ${pct(c.lowVol)}</span>
    <span>${c.first} 至 ${c.last} · ${c.n} / ${v.possible} 个信号日可比，名单变化 ${c.changed} 天。相对原始排名 ${c.wins} 胜、${c.losses} 负、${c.n-c.wins-c.losses} 平。${groups.length} 组起点中 ${groups.filter(g=>g.delta>0).length} 组领先。区间重叠，过滤公告和流动性前，未扣费。</span></div>`;
}
function aiComparison(v){
  const groups=(v.cohorts||[]).filter(g=>g.n);
  if(!groups.length)return '';
  const delta=v.top-v.lowVol,beats=groups.filter(g=>g.delta>0).length;
  return `<div class="ai-compare"><strong>AI 前三对比低波动前三</strong>
    <span>5 日平均${delta<0?'落后':delta>0?'领先':'持平'} <b>${fix(Math.abs(delta),3)} 个百分点</b></span>
    <span>${v.trials.length} 个可比信号日 · ${groups.length} 组起点中有 ${beats} 组领先 · 未扣费</span></div>`;
}
function evidenceSlot(id){
  return `<div class="evidence" data-evidence="${id}">正在核对本机数据…</div>`;
}
function technicalHint(id){
  return online&&lookup[id]?`<small><a class="link" href="#technical-${esc(id)}" data-evidence="${esc(id)}">核对收盘信号…</a></small>`:'';
}
async function attachEvidence(root){
  const boxes=Array.from(root.querySelectorAll('[data-evidence]'));
  if(!online||!boxes.length)return;
  for(let i=0;i<boxes.length;i+=60){
    if(!root.isConnected)return;
    await fillEvidence(root,boxes.slice(i,i+60));
  }
}
async function fillEvidence(root,boxes){
  const token=Symbol();
  for(const box of boxes)box.readToken=token;
  const ids=boxes.map(b=>b.dataset.evidence);
  let data;
  try{data=await api('evidence',{date:db.date,ids})}
  catch(e){for(const box of boxes)if(box.isConnected&&box.readToken===token)box.textContent='交叉核对暂不可用 · '+e.message;return}
  for(const box of boxes){
    if(!box.isConnected||box.readToken!==token)continue;
    const id=box.dataset.evidence,proof=data.rows?.[id];
    if(!proof){box.textContent='收盘信号待核验';continue}
    const {stage,patterns,funds,start}=proof;
    const launch=start?technicalStartLabel(start.stage):data.startDate===db.date&&!data.startMissing?.includes(id)?'未入池':'待核验';
    if(box.matches('a')){
      const hits=patterns?.join('、')||(patterns&&!data.scanPartial?'未命中':'待核验');
      const phase=technicalPhase(stage?.phase);
      box.textContent=db.date.slice(5)+' 收盘 · 启动 '+launch+' · 阶段 '+phase+' · 形态 '+hits;
      continue;
    }
    const industry=db.pulse?.date===db.date?db.pulse.sectors.find(g=>g.leaders.some(s=>s.id===id)):null;
    const missing=day=>day&&day!==db.date?'数据为 '+day+'，已排除':'同日数据不足';
    const line=(key,title,text)=>`<div><a href="#${key}">${title} ↗</a><span>${esc(text)}</span></div>`;
    const strength=industry?.excess?.[1];
    const trend=stage?[stage.phase,Number.isFinite(stage.rs60)?'RS60 '+fix(stage.rs60,1)+' 个百分点':'',
      stage.unverified?'当日信号待核验':stage.failed?'假突破':stage.signal==='sell'?'当日破位':stage.signal==='buy'?'当日突破':'',
      Number.isFinite(stage.pivot)?'关键点 '+fix(stage.pivot)+' 元':''].filter(Boolean).join(' · '):null;
    const flow=funds?`净流入榜 ${funds.net??'—'} 次 · 流入榜 ${funds.inflow??'—'} 次`:missing(data.flowAt?.slice(0,10));
    box.innerHTML=(root.id==='studyEvidence'?`<strong>${labelStock(id)} · ${db.date} 收盘核对</strong>`:'')+line('pulse','行业',Number.isFinite(strength)?`${industry.name} · 5 日相对市场 ${strength>0?'+':''}${fix(strength)} 个百分点`:'行业数据不足')+
      line('strong-start','启动',start?launch+' · '+start.startDate:launch)+
      line('stage','阶段',trend||missing(data.stageDate))+
      line('sequoia','形态',patterns?((patterns.join('、')||'有效分组未命中')+(data.scanPartial?' · 部分缺失':'')):missing(data.scanDate))+
      line('flow','资金',flow)+
      (funds?`<small>截至 ${esc(data.flowAt.slice(11))} · 仅统计 ${data.samples} 次采样中的前十名。${esc(data.warning)}</small>`:'');
  }
}
function aiCandidate(s){
  const units=['%','%',' 倍',' 亿元',' 个百分点','%','%','%','%'];
  const facts=s.contributions.map((f,i)=>({...f,text:esc(f.name)+' '+fix(f.value)+units[i]}));
  const parts=sign=>facts.filter(f=>sign*f.impact>0).sort((a,b)=>sign*(b.impact-a.impact)).slice(0,2).map(f=>f.text).join('、')||'无';
  return `<article class="ai-stock">
    <div class="line">${learnButton(s.id)} ${star(s.id)} <span>${esc(s.sector)} · 池内第 ${s.rank} 名</span></div>
    ${liveTag(s.id)}<p>收盘 ${fix(lookup[s.id].close)} 元 · 成交 ${fix(s.amount)} 亿 · 换手 ${fix(s.turn)}%</p>
    ${s.scores?`<p><b>前后期评分</b>${s.scores.map(v=>fix(v,3)).join(' / ')}${s.maxCorrelation==null?'':' · 与此前入选股最高相关 '+fix(s.maxCorrelation,2)}</p>`:''}
    <p><b>提升排名</b>${parts(1)}</p><p><b>拉低排名</b>${parts(-1)}</p>
    ${evidenceSlot(s.id)}
    <p><b>需复核</b>${s.clear?'公告标题未命中风险词，仍需核对原文及解禁。':'公告待核验，先查近期公告与解禁。'}</p>
    <p><b>观察失效假设</b>下一交易日收盘低于信号日最低价 ${fix(s.low)} 元，或出现重大利空。此条件未经回测。</p>
    <details><summary>查看 9 项因子贡献</summary>
    <p>财报期 ${esc(s.period)} · ${esc(s.disclosed)} 披露。右侧是对排名分值的贡献，正负只表示模型偏好。</p>
    ${facts.map(f=>`<div class="ai-factor"><span>${f.text}</span><strong>${f.impact>0?'+':''}${fix(f.impact,4)}</strong></div>`).join('')}</details></article>`;
}
function aiValidation(v){
  const n=v.trials.length;
  if(!n)return '<p class="lab-note">缺少可比较的样本外记录，暂不能判断排名效果。</p>';
  const delta=v.top-v.lowVol;
  return `<div class="ai-check"><h2>原始排名检验 <small>${v.trials[0].date} 至 ${v.trials.at(-1).date} · ${n} / ${v.possible} 个信号日可比</small></h2>
    <p>风险和成交检查前，按行业分散的前三只平均 5 日涨跌幅为 <b>${pct(v.top)}</b>。同池低波动前三为 ${pct(v.lowVol)}，相差 ${delta>0?'+':''}${fix(delta)} 个百分点。</p>
    <p>初筛池等权 ${pct(v.pool)}，沪深 300 ${pct(v.benchmark)}。模型前三跑赢初筛池 ${v.wins} / ${n} 次，平均排名相关性 ${fix(v.ic,3)}。区间重叠，未计交易成本。</p>
    <details><summary>查看逐日样本与限制</summary>
    <p>将连续 60 个信号日按每隔 5 个交易日分组，跳过的样本保留原位置。组内收益区间不重叠，组间有重叠。差值为模型前三减同池低波动前三。</p>
    <div class="scroll"><table><thead><tr><th>首个起算日</th><th>末次截止日</th><th>领先次数 / 样本</th><th>平均差值（百分点）</th></tr></thead>
    <tbody>${v.cohorts.filter(g=>g.n).map(g=>`<tr><td>${g.first}</td><td>${g.last}</td><td>${g.wins} / ${g.n}</td><td>${fix(g.delta,3)}</td></tr>`).join('')}</tbody></table></div>
    <p>每个信号日只用已到期数据训练。跳过正分行业不足三个、样本不足、排名无差异或对照缺价的日期。比较下一交易日收盘至其后第 5 个交易日收盘的涨跌幅，低波动组按过去 20 日波动率从低到高选取，同样每行业一只。排名相关性越接近 1，模型与实际排序越一致。</p>
    <p>期间重叠，未计入择时、公告与流动性过滤、停牌和涨跌停成交限制、费用或滑点。仅检验排序，不能当作实盘收益。</p>
    <p>双期确认少于三只或缺价时显示「—」，从双期对照中同时排除当日各组，原始检验仍保留该日。</p>
    <div class="scroll"><table id="aiTrials"><thead><tr><th>信号日</th><th>起算日</th><th>截止日</th><th>双期名单</th><th>双期确认</th><th>原始名单</th><th>原始排名</th><th>低波动</th><th>池等权</th><th>沪深 300</th></tr></thead>
    <tbody>${[...v.trials].reverse().map(t=>`<tr><td>${t.date}</td><td>${t.entry}</td><td>${t.exit}</td><td>${t.stableIds.map(code).map(esc).join(' / ')||'—'}</td><td>${t.stable==null?'—':pct(t.stable)}</td><td>${t.ids.map(code).map(esc).join(' / ')}</td><td>${pct(t.top)}</td><td>${pct(t.lowVol)}</td><td>${pct(t.pool)}</td><td>${pct(t.benchmark)}</td></tr>`).join('')}</tbody></table></div></details></div>`;
}
return {aiResearch,evidenceSlot,attachEvidence,technicalHint};
})();
