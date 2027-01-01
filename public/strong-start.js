const {strongStartPage,technicalStartLabel,strongRatio}=(()=>{
const stages={S1:'放量启动',S2:'趋势确认',S3:'缩量回调',S4:'止跌/突破候选',S5:'趋势跟踪',S6:'破MA5预警',S7:'破MA10退出'};
const stageLabel=r=>`${r.stage} ${stages[r.stage]}`;
const ratio=n=>n>2&&n<2.0005?'&gt;2.000 倍':Number.isFinite(n)?fix(n,3)+' 倍':'—';
const order=['S4','S6','S7','S3','S2','S1','S5'];
function summary({funnel:f,since,previousDate,gapDays,missing}){
  const metrics=[['股票池',f.universe],['涨幅达标',f.gain],['换手达标',f.turn],['日线核验',f.verified],['量价通过',f.starts]];
  return `${metricList(metrics.map(([k,n])=>[k,Number.isFinite(n)?n:'—']))}
    <p>自 ${esc(since)} 启用起跟踪，不回溯全月。量价通过含重复启动。</p>
    ${gapDays>0?`<p class="stage-alert">上次扫描 ${esc(previousDate)}，其后漏扫 ${esc(gapDays)} 个交易日，不补录漏扫日的新启动。</p>`:''}
    ${missing.length?`<details class="ss-gaps"><summary>数据缺口 ${missing.length} 项 · 含跟踪核验</summary>
      <ul>${missing.map(r=>`<li>${esc(r.name??'')} ${esc(code(r.id))} · ${esc(r.reason)}</li>`).join('')}</ul></details>`:''}`;
}
function row(r){
  return `<article class="ss-row">
    <div>${lookup[r.id]?learnButton(r.id):esc(r.name)+' '+esc(code(r.id))}<small>${esc(r.sector||'行业待核验')}</small></div>
    <div><b class="stage-tag" data-phase="${esc(r.stage)}">${esc(stageLabel(r))}</b><small>${esc(r.reason)}</small></div>
    <div class="ss-price">收盘 ${numberText(r.close)}　<b class="${color(r.pct)}">${yoy(r.pct)}</b><small>${esc(r.startDate)} 启动 · ${ratio(r.startRatio)}</small></div>
    <button class="link" data-strong-detail="${esc(r.id)}" aria-label="${esc(r.name)}启动明细">明细 ${ico('arrow',14)}</button>
  </article>`;
}
function detail(r,date){
  dialog(`${esc(r.name)} ${esc(code(r.id))} · 启动明细`,`<div class="doc ss-detail">
    <h3>${esc(stageLabel(r))} · ${esc(r.sector||'行业待核验')}</h3><p>${esc(r.reason)}</p>
    <h3>${esc(r.startDate)} 启动</h3>
    <p>涨幅 ${yoy(r.startPct)} · 换手率 ${numberText(r.startTurn,'%')} · 最高 ${numberText(r.startHigh,' 元')}</p>
    <p>启动日成交量 / 前 5 日均量：${ratio(r.startRatio)}</p>
    ${Number.isFinite(r.startVolume)&&Number.isFinite(r.priorMean)?`<p>启动日 ${r.startVolume.toLocaleString('zh-CN')} 股 · 前 5 日均量 ${r.priorMean.toLocaleString('zh-CN')} 股</p>`:''}
    <p>回调日 ${esc(r.pullbackDate??'—')}${Number.isFinite(r.pullbackRatio)?'（启动量的 '+numberText(100*r.pullbackRatio,'%')+'）':''} · 候选确认日 ${esc(r.signalDate??'—')}</p>
    ${r.signalDate?`<p>候选确认后首次向上突破启动高点：${esc(r.breakoutDate??'尚未确认')}</p>`:''}
    <h3>${esc(date)} 收盘</h3>
    <p>收盘 ${numberText(r.close,' 元')} · 涨跌幅 ${yoy(r.pct)}</p>
    <p>MA5 ${numberText(r.ma5)} · MA10 ${numberText(r.ma10)} · MA20 ${numberText(r.ma20)}</p>
    <h3>研究假设 · 不执行交易</h3>
    <p>筹码与 15/60 分钟止跌未核验。候选确认后最早下一交易日复核，不能按当天收盘价追溯成交。</p>
    <p>首段为单股目标仓位的 60%，后续突破再评估其余 40%。跌破 MA5 减半，跌破 MA10 退出。</p>
    ${lookup[r.id]?`<button class="link" data-action="study" data-id="${esc(r.id)}">个股投研 ${ico('arrow',14)}</button>${researchLinks(r.id)}`:''}</div>`);
}
function strongStartPage(signal){
  $('#technical-detail').innerHTML=`<div id="strongStart" class="stage-board"><section class="surface stage-intro">
      <div class="stage-line"><h2>${esc(db.date)} 收盘</h2><span id="strongStatus" role="status">正在读取扫描状态…</span>
      <button id="strongRun" class="primary" disabled>手动扫描</button></div>
      <p class="stage-alert" id="strongProblem" role="alert" hidden></p>
      <div id="strongSummary"></div>
      <details class="ss-rules"><summary>筛选与跟踪规则<span id="strongVersion"></span> · 不改变正式策略</summary>
        <p>正式服务在交易日收盘快照发布后自动扫描，可手动补缺。仅跟踪启用日以来的记录，不回溯全月。</p>
        <p>日线核验只统计当日涨幅 3%～5%、换手率 3%～10% 且已核验日线的股票。启动还要求当日成交量严格大于此前 5 个交易日均量的 2 倍。</p>
        <p>含启动日的 20 个交易日内等待趋势和回调确认。MA5 &gt; MA10 &gt; MA20 且收盘高于 MA5，启动日即可直接进入 S2。</p>
        <p>趋势确认后，收跌、触及 MA5 或 MA10、成交量不超过启动日的 70%，且收盘不破 MA10，才算缩量回调。之后等收涨并站回 MA5 或突破启动日高点。</p>
        <p>筹码（90% 成本区间宽度 &lt;20%、70% 成本集中比例 &lt;15%）和 15/60 分钟止跌未核验。财报、行业与公告需另查。</p>
        <p>先 60%、突破后再 40% 仅指单股目标仓位。候选确认后收盘跌破 MA5 预警，趋势确认后跌破 MA10 退出。仅研究，不模拟成交。</p>
      </details>
    </section>
    <section id="strongList" class="surface stage-results" hidden>
      <div class="stage-tabs" role="group" aria-label="按启动阶段筛选">${Object.entries({all:'含退出记录',...stages}).map(([key,label])=>
        `<button data-strong-stage="${key}"><span>${key==='all'?'全部':key} <b></b></span><small>${label}</small></button>`).join('')}</div>
      <div class="stage-line"><input id="strongSearch" type="search" placeholder="筛选名称、代码或行业" aria-label="搜索强势启动名称、代码或行业"><span id="strongCount" role="status"></span></div>
      <div id="strongRows"></div><button id="strongMore" class="link" hidden>加载更多</button>
    </section></div>`;
  const status=$('#strongStatus'),problem=$('#strongProblem'),run=$('#strongRun');
  if(!online){
    run.hidden=true;
    status.innerHTML='离线页不含跟踪结果。双击「启动看板.cmd」后，<a class="blue" href="http://127.0.0.1:5188/#strong-start">打开本机看板 →</a>';
    return;
  }
  let timer,running=false;
  signal.addEventListener('abort',()=>clearTimeout(timer),{once:true});
  const search=$('#strongSearch'),tabs=all('[data-strong-stage]'),rows=$('#strongRows'),more=$('#strongMore');
  let result,active='all',limit=40,pending=false;
  function show(){
    const query=search.value.trim().toLowerCase();
    const matches=result.rows.filter(r=>`${r.name} ${r.id} ${r.sector??''}`.toLowerCase().includes(query));
    const counts={all:matches.length};
    for(const {stage} of matches)counts[stage]=(counts[stage]??0)+1;
    for(const tab of tabs){
      const key=tab.dataset.strongStage;
      tab.setAttribute('aria-pressed',String(active===key));
      tab.querySelector('b').textContent=counts[key]??0;
    }
    const list=active==='all'?matches.sort((a,b)=>order.indexOf(a.stage)-order.indexOf(b.stage)):matches.filter(r=>r.stage===active);
    $('#strongCount').textContent=(stages[active]||'全部阶段')+' · '+list.length+' 条';
    rows.innerHTML=list.slice(0,limit).map(row).join('')||`<div class="lab-note">${!result.rows.length?'本期暂无跟踪记录。':query?'当前阶段没有匹配的股票。':'本阶段暂无记录。'}</div>`;
    more.hidden=list.length<=limit;
    more.textContent=`加载更多 · ${limit} / ${list.length}`;
  }
  for(const tab of tabs)tab.onclick=()=>{active=tab.dataset.strongStage;limit=40;show()};
  search.oninput=()=>{limit=40;show()};
  more.onclick=()=>{limit+=40;show()};
  rows.onclick=e=>{
    const id=e.target.closest('[data-strong-detail]')?.dataset.strongDetail;
    if(id)detail(result.rows.find(r=>r.id===id),result.date);
  };
  async function request(op='status'){
    if(pending||signal.aborted||document.hidden)return;
    clearTimeout(timer);
    pending=true;
    run.disabled=true;
    if(op==='scan')status.textContent='正在提交扫描…';
    try{
      const data=await api('strong-start',{op},signal);
      if(signal.aborted)return;
      if(data.result&&data.result.date!==db.date)throw Error('扫描结果与收盘日期不符，请刷新页面。');
      if(op==='scan'||running!==data.running)void refreshTechnical();
      running=data.running;
      if(!data.running||!result){
        result=data.result;
        $('#strongSummary').innerHTML=result?summary(result):'';
        $('#strongVersion').textContent=result?' v'+result.ruleVersion:'';
        $('#strongList').hidden=!result;
        if(result)show();
      }
      problem.hidden=!data.problem;
      problem.textContent=data.problem||'';
      status.textContent=data.running?`扫描中 · ${data.done} / ${data.total}${result?' · 下方为上次结果':''}`:
        result?`北京时间 ${result.updated.replace(db.date+'T','').replace('T',' ')} 更新`:'暂无结果，等待盘后自动扫描或手动扫描。';
      run.textContent=data.running?'扫描中':result?.missing.length?'重试补缺':'手动扫描';
      run.disabled=data.running;
      run.onclick=()=>request('scan');
      if(data.running&&!document.hidden)timer=setTimeout(()=>request(),2500);
    }catch(e){
      if(signal.aborted)return;
      status.textContent=result?'保留上次结果':'未能读取扫描状态';
      problem.hidden=false;
      problem.textContent=e.message==='Failed to fetch'?'无法连接本机服务，请检查启动看板是否运行。':e.message;
      run.disabled=false;
      run.textContent='重试读取';
      run.onclick=()=>request();
    }finally{pending=false}
  }
  document.addEventListener('visibilitychange',()=>{clearTimeout(timer);if(!document.hidden)void request()},{signal});
  $('#technical-detail').addEventListener('technical-update',()=>{if(!running)void request()},{signal});
  void request();
}
return {strongStartPage,technicalStartLabel:code=>stages[code],strongRatio:ratio};
})();
