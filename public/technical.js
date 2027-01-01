const {renderTechnical,leaveTechnical,refreshTechnical,technicalPhase}=(()=>{
const filters={all:'全部候选',watch:'重点观察',pullback:'回调确认',risk:'风险预警'};
const labels={start:'强势启动',scan:'形态扫描',stage:'阶段跟踪'};
const phase=s=>({S1:'筑底',S2:'上升',S3:'顶部',S4:'下跌'})[s?.slice(0,2)]||'待核验';
const relative=n=>Number.isFinite(n)?(n>0?'+':'')+fix(n,1)+' 个百分点':'待核验';
const stamp=t=>esc(t?.replace('T',' ')||'待核验');
const industry=r=>r.industry||r.start?.sector||r.focus?.industry||'';
let session;
function leaveTechnical(){
  session?.abort();
  session=null;
}
function refreshTechnical(){return session?.read()}
function marketContext({indices=[],sectors=[]},date){
  const summary=indices.filter(i=>i.asOf===date&&i.sub).map(i=>`${esc(i.name)} <b>${phase(i.sub)}</b>`);
  const current=sectors.filter(s=>s.asOf===date&&Number.isFinite(s.rs60));
  if(current.length){
    const top=current.sort((a,b)=>b.rs60-a.rs60).slice(0,3);
    summary.push('行业 RS60 前列 '+top.map(s=>esc(s.name)).join('、')+' · 覆盖 '+current.length+' 个');
  }else if(sectors.length){
    const themes=db.pulse?.date===date?db.pulse.sectors?.slice(0,3):null;
    summary.push(themes?.length?'行业指数待更新 · 市场观察综合排名前列 '+themes.map(g=>esc(g.name)).join('、'):'行业指数待更新');
  }
  return summary.map(v=>`<span>${v}</span>`).join('');
}
function coverage(data){
  const {sources,date,samples,flowAt,warning,scanPartial}=data;
  const lines=Object.entries(labels).map(([key,title])=>{
    const s=sources[key];
    const pending=s.running?'更新中':!s.ready?'待核验':s.error||s.missing?.length||key==='scan'&&scanPartial?'部分待核验':'已核验';
    const previous=s.date&&s.date!==date?' · '+esc(s.date):s.excluded?' · 排除 '+s.excluded+' 只':'';
    return `<span class="${pending==='已核验'?'':'tech-warning'}">${title} <b>${pending}</b>${previous}</span>`;
  });
  $('#techMarket').innerHTML=sources.stage.ready?marketContext(sources.stage,date):'';
  if(warning)lines.push(`<span class="tech-warning">${esc(warning)}${samples&&flowAt?' 截至 '+stamp(flowAt):''}</span>`);
  $('#techSources').innerHTML=lines.join('')+'<span class="blue">数据与规则</span>';
  $('#techRules').innerHTML=Object.entries(labels).map(([key,title])=>{
    const s=sources[key];
    return `<p>${title} · 收盘 ${stamp(s.date)} · ${key==='stage'?'行情时间':'更新'} ${stamp(s.updated)}${s.ready&&Number.isFinite(s.total)?' · '+(key==='start'?'日线核验 ':'覆盖 ')+s.total+' 只':''}${s.ready?'':' · 未纳入本期'}${s.missing?.length?' · 缺失 '+s.missing.length+' 只':''}${s.excluded?' · 历史衔接未通过 '+s.excluded+' 只':''}${s.error?' · '+esc(s.error):''}</p>`;
  }).join('')+`<p>行业阶段仅使用同日行业指数。指数滞后时显示市场观察的行业综合排名。</p><p>资金前十 · ${samples?stamp(flowAt)+' · '+samples+' 次采样':'本期数据待核验'}</p>
    <p>按收盘日期和版本合并，保留近 10 个交易日的阶段观察池。重点观察需至少两类同向依据。启动止跌确认或趋势跟踪、正向形态、上升阶段或当日有效突破各算一类。形态不重复计数，风险优先。</p>
    <p>成交量变化按前一交易日成交股数计算，停牌或前收价不匹配时留空。启动量比取启动日前 5 日均量，阶段量比取含信号日的 50 日均量。RS60 为近 60 个交易日相对沪深 300 的涨幅差。资金仅统计每次采样的上榜情况。标签可重叠，仅供研究，不改变每日精选。</p>`;
}
function row(r,data,open){
  const {id,start,stage,focus,funds,patterns,tags}=r;
  const stock=lookup[id],source=data.sources.start;
  const startup=start?technicalStartLabel(start.stage):source.ready&&!source.missing?.includes(id)?'未入池':'待核验';
  const pattern=!patterns?'待核验':patterns.map(esc).join('、')||(data.scanPartial?'部分待核验':'未命中');
  const signal=focus?(focus.sig==='buy'?'放量突破':'放量破位')+' · '+stamp(focus.sig_date):stage?.unverified?'信号待核验':'';
  const ratios=[Number.isFinite(r.volumeChange)&&'较前日 '+yoy(r.volumeChange),start&&'启动 '+strongRatio(start.startRatio),focus&&'阶段 '+numberText(focus.vol_ratio,' 倍')].filter(Boolean);
  const hits=n=>Number.isInteger(n)?n+' 次':'待核验';
  const marker=tags.includes('risk')?'risk':tags.includes('watch')?'watch':tags.includes('pullback')?'pullback':'';
  return `<article class="tech-row" data-technical-id="${esc(id)}">
    <div class="tech-grid">
      <div class="tech-stock">${stock?learnButton(id)+star(id):esc(id)}<small>${esc(industry(r))} ${numberText(stock?.close)} <span class="${color(stock?.pct)}">${yoy(stock?.pct)}</span></small></div>
      <div data-label="趋势阶段">${phase(stage?.phase)}<small>${signal}</small></div>
      <div data-label="强势启动">${esc(startup)}<small>${start?stamp(start.startDate):''}</small></div>
      <div data-label="技术形态">${pattern}</div>
      <div data-label="成交量与强弱">${ratios.join('<br>')||'量比待核验'}<small>RS60 ${relative(stage?.rs60)}</small></div>
      <div data-label="资金前十">${funds?'净流入 '+hits(funds.net)+'<small>流入 '+hits(funds.inflow)+'</small>':'待核验'}</div>
      <div class="tech-next">${marker?`<b class="${marker==='risk'?'tech-warning':'blue'}">${filters[marker]} · </b>`:''}${esc(r.reason)}<small>${esc(r.next)}</small></div>
      <button class="link" aria-label="${labelStock(id)}分析依据" data-tech-detail aria-expanded="${open}">依据 ${ico('down',14)}</button>
    </div>
    <div class="tech-detail" ${open?'':'hidden'}>
      <div><b>趋势阶段 · ${esc(stage?.phase||'待核验')}</b>
        ${signal?`<p>${signal}${focus?' · 关键点 '+numberText(focus.pivot)+(focus.sig==='buy'?' · 防守线 '+numberText(focus.stop):''):''}</p>`:''}
        <p>成交量较前日 ${yoy(r.volumeChange)} · 60 日相对沪深 300 ${relative(stage?.rs60)}</p>${focus?`<p>信号日成交量 / 50 日均量　${numberText(focus.vol_ratio,' 倍')}</p>`:''}</div>
      <div><b>强势启动 · ${esc(startup)}</b>${start?`<p>${esc(start.reason)}</p><p>${stamp(start.startDate)} 成交量 / 前 5 日均量　${strongRatio(start.startRatio)}</p>
        <p>启动高点 ${numberText(start.startHigh)} · MA5 ${numberText(start.ma5)} · MA10 ${numberText(start.ma10)}</p>`:''}</div>
      <div><b>技术形态 · ${data.sources.scan.ready?stamp(data.scanDate):'待核验'}</b><p>${pattern}${data.scanPartial&&patterns?.length?' · 其余部分待核验':''}</p>
        <p>资金采样 ${funds?data.samples+' 次 · 截至 '+stamp(data.flowAt):'待核验'}</p>${stock?`<button class="link" data-action="study" data-id="${esc(id)}">个股投研 ${ico('arrow',14)}</button>${researchLinks(id)}`:''}</div>
    </div>
  </article>`;
}
function renderTechnical(id){
  leaveTechnical();
  $('#content').innerHTML=`<div class="heading tech-heading"><div class="line"><h1>技术选股</h1><span class="date">${esc(db.date)} 收盘</span></div>
    <button class="primary" id="techRefresh" disabled ${online?'':'hidden'}>更新扫描</button></div>
    <div id="technical-tools"></div>
    <div id="technical" class="stage-board">
      <div id="techStatus" role="status">${online?'正在读取技术选股…':'离线页不含扫描结果，请<a class="blue" href="http://127.0.0.1:5188/#technical">打开本机看板</a>。'}</div>
      <section class="surface" id="techPanel" hidden>
        <div id="techMarket"></div>
        <details class="stage-intro"><summary id="techSources"></summary><div id="techRules"></div></details>
        <div class="stage-tabs"><div role="group" aria-label="筛选技术选股">${Object.entries(filters).map(([key,title])=>`<button data-tech-filter="${key}">${title} <b></b></button>`).join('')}</div>
          <input id="techSearch" type="search" aria-label="搜索技术选股" placeholder="搜索名称、代码或行业"></div>
        <div class="tech-grid tech-head"><span>股票 · 收盘</span><span>趋势阶段</span><span>强势启动</span><span>技术形态</span><span>成交量与强弱</span><span>资金前十</span><span>判断与下一观察点</span></div>
        <div id="techRows"></div><button id="techMore" class="link" hidden></button>
      </section>
    </div>`;
  if(!online){mountTechnicalTools();return}
  const status=$('#techStatus'),run=$('#techRefresh'),search=$('#techSearch'),rows=$('#techRows'),more=$('#techMore');
  const controller=new AbortController(),{signal}=controller;
  const tabs=all('[data-tech-filter]');
  if(id)search.value=code(id);
  let result,signature,active='all',limit=40,timer,pending=false,queued;
  function show(){
    const query=search.value.trim().toLowerCase();
    const matched=result.rows.filter(r=>!query||[r.id,lookup[r.id]?.name,industry(r),r.focus?.industry,r.industry].join(' ').toLowerCase().includes(query));
    const matches=(r,key)=>key==='all'||r.tags.includes(key);
    for(const tab of tabs){
      const key=tab.dataset.techFilter;
      tab.setAttribute('aria-pressed',String(active===key));
      tab.querySelector('b').textContent=matched.filter(r=>matches(r,key)).length;
    }
    const list=matched.filter(r=>matches(r,active));
    const expanded=new Set(all('#techRows [aria-expanded=true]').map(el=>el.closest('article').dataset.technicalId));
    const complete=Object.values(result.sources).every(s=>s.ready)&&!result.scanPartial;
    let empty=complete?'本期暂无候选。':'本期暂无可展示的候选，仍有数据待核验。';
    if(matched.length)empty='当前分类暂无候选。';
    else if(id&&query===code(id))empty=labelStock(id)+' 未列入本期已核验的启动跟踪、形态命中或阶段观察池。'+
      (!complete||result.sources.start.missing?.includes(id)?'部分数据待核验。':'')+'清空搜索可查看其他候选。';
    else if(query)empty='没有匹配的股票。';
    const html=list.slice(0,limit).map(r=>row(r,result,expanded.has(r.id))).join('')||`<div class="lab-note">${empty}</div>`;
    if(rows.rendered!==html){rows.innerHTML=html;rows.rendered=html}
    more.hidden=list.length<=limit;
    more.textContent=`加载更多 · ${limit} / ${list.length}`;
  }
  for(const b of tabs)b.onclick=()=>{active=b.dataset.techFilter;limit=40;show()};
  search.oninput=()=>{limit=40;show()};
  more.onclick=()=>{limit+=40;show()};
  rows.onclick=e=>{
    const b=e.target.closest('[data-tech-detail]');
    if(!b)return;
    const detail=b.closest('article').querySelector('.tech-detail');
    rows.rendered=null;
    detail.hidden=!detail.hidden;
    b.setAttribute('aria-expanded',String(!detail.hidden));
  };
  async function read(op='status'){
    if(signal.aborted||document.hidden)return;
    const refresh=op==='refresh';
    if(pending){if(refresh||!queued)queued=op;return}
    clearTimeout(timer);
    pending=true;
    if(refresh){run.disabled=true;status.textContent='正在提交扫描…'}
    try{
      const data=await api('technical',{op,signature:refresh?undefined:signature,quotes:!!db.files?.stocks},signal);
      if(signal.aborted||data.unchanged)return;
      for(const quote of data.quotes??[])lookup[quote.id]??=quote;
      const running=Object.keys(labels).filter(k=>data.sources[k].running);
      const finished=Object.keys(labels).some(k=>result?.sources[k].running&&!data.sources[k].running);
      const missing=Object.values(data.sources).some(s=>!s.ready)||data.sources.start.missing?.length||data.scanPartial;
      result=data;
      coverage(data);
      show();
      $('#techPanel').hidden=false;
      status.textContent=running.length?running.map(k=>labels[k]).join('、')+'更新中，暂列同版已核验结果。':refresh&&missing?'部分数据仍待核验，可展开「数据与规则」查看原因。':'';
      run.disabled=!!running.length||!!data.preview;
      run.textContent=running.length?'更新中':data.preview?'预览模式':missing?'补齐扫描':'重新读取';
      run.onclick=()=>read(missing?'refresh':'status');
      if(refresh||finished)$('#technical-detail')?.dispatchEvent(new Event('technical-update'));
      signature=data.signature;
    }catch(e){
      if(signal.aborted)return;
      signature=undefined;
      status.textContent=(result?'保留上次读取的结果。':'')+e.message;
      run.textContent='重试读取';run.disabled=false;
      run.onclick=()=>read();
    }finally{
      pending=false;
      if(queued){const next=queued;queued=null;void read(next)}
      else if(!signal.aborted&&!document.hidden&&result&&Object.values(result.sources).some(s=>s.running))
        timer=setTimeout(()=>read(),3000);
    }
  }
  signal.addEventListener('abort',()=>clearTimeout(timer));
  document.addEventListener('visibilitychange',()=>{clearTimeout(timer);if(!document.hidden)void read()},{signal});
  session={read,abort:()=>controller.abort()};
  mountTechnicalTools();
  void read();
}
return {renderTechnical,leaveTechnical,refreshTechnical,technicalPhase:phase};
})();
