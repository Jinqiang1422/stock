const {liveTag,watchQuote,paintSearchPrices,showSources,pollPrices,liveSummary,shownIndex}=(()=>{
// Intraday observations never modify db, lookup, historical bars or strategy inputs.
let liveLabel='',liveBins=null,liveStocks={},shownIndices=db.indices;
let tape=null,priceRequest,paintedKey='';
paintIndices(shownIndices);

function quoteText(id){
  const q=liveStocks[id];
  if(!liveLabel)return '';
  if(!q)return '<span class="muted">'+liveLabel+' · 暂无有效报价</span>';
  return liveLabel+' <b class="'+color(q.pct)+'">'+fix(q.price)+'　'+pct(q.pct)+'</b><time>'+esc(q.time)+'</time>';
}
function liveTag(id){
  return '<span class="live-quote" data-live="'+esc(id)+'">'+quoteText(id)+'</span>';
}
function watchQuote(id){
  const q=liveLabel?liveStocks[id]:lookup[id];
  if(!q)return '<td>—</td>'.repeat(5);
  if(!liveLabel&&q.volume===0)return '<td>'+fix(q.close)+'<small>无成交参考</small></td>'+'<td>—</td>'.repeat(4);
  const amount=Number.isFinite(q.amount)?fix(q.amount/(liveLabel?1e8:1e4))+' 亿':'—';
  return `<td>${fix(q.price??q.close)}${liveLabel?'<small>'+esc(q.time)+'</small>':''}</td>
    <td class="${color(q.pct)}">${pct(q.pct)}</td><td>${numberText(q.high)}</td><td>${numberText(q.low)}</td><td>${amount}</td>`;
}
function paintSearchPrices(){
  for(const el of all('[data-search-price]')){
    const id=el.dataset.searchPrice,q=liveLabel?liveStocks[id]:lookup[id];
    el.textContent=q?fix(q.price??q.close):'—';
    el.title=liveLabel?liveLabel+' '+(q?.time||'暂无有效报价'):db.date+(q?.volume===0?' 无成交参考':' 收盘');
    el.className=color(q?.pct);
  }
}

async function showSources(){
  dialog('数据来源与更新','<div id="sourceList" class="doc">正在核对本机记录…</div>');
  const panel=$('#sourceList');
  if(!online){
    panel.textContent='离线页 · '+db.date+' 收盘快照。启动本机看板后可以查看各模块的更新进度。';
    return;
  }
  let s;
  try{s=await api('live',{sources:true})}
  catch{panel.textContent='未连接本机服务，当前页面为 '+db.date+' 收盘快照。';return}
  if(!panel.isConnected)return;
  const stamp=value=>value?.replace('T',' ')||'暂无有效记录';
  const dates=[...new Set([s.sectorStart,s.sectorEnd].filter(Boolean))].join(' 至 ');
  const lag=day=>day&&day<s.close?' · 早于主快照':'';
  const stage=s.stageStep?'更新中 · '+s.stageStep:s.stage?
    s.stage+lag(s.stage)+' · 成分股覆盖 '+s.covered+' / '+s.groups+' 个行业':'暂无有效记录';
  const rows=[
    ['全市场报价','东方财富 · 每分钟',s.liveAt?stamp(s.liveAt):s.phase==='active'?'等待有效报价':'当前未提供盘中报价'],
    ['主力资金','东方财富 · 每分钟',(s.flowClose?'仅盘后榜 · '+stamp(s.flowClose):stamp(s.flowAt)+lag(s.flowAt?.slice(0,10)))+
      (s.flowCoverage?' · '+flowCoverageText(s.flowCoverage)+'（已结束的交易分钟）':'')],
    ['每日精选、AI 选股与投研',s.unified?'统一收盘快照 · 东方财富定股票池与估值，新浪核对量价':'旧版快照 · 等待收盘核验',s.close+' · '+s.total+' 只'+(s.traded?'，有成交 '+s.traded+' 只':'')+' · 更新于 '+stamp(s.updated)+(s.revision?' · 版本 '+s.revision.slice(0,8):'')],
    ['交易日历','沪深京交易所休市安排','已核对至 '+db.calendarThrough+(iso>db.calendarThrough?' · 下一交易日为预计日期':'')],
    ...(s.archive?[['研究信号','沪深 300 交易日核对',archiveText(s.archive,true)]]:[]),
    ['市场观察','主快照与历史截面',stamp(db.pulse?.date)+lag(db.pulse?.date)],
    ['形态扫描', (s.sharedScan?'知势快照 + '+s.provider+' 历史':s.provider||'等待行情')+(s.daily?' · 交易日 19:15':' · 手动'),stamp(s.scan)+lag(s.scan)+(s.scan&&!s.sharedScan?' · 未与当前收盘版核对':'')+(s.scanBusy?' · 扫描中':'')],
    ['定向增发','AkShare · 随扫描查询','查询日 '+stamp(s.notice)],
    ['个股阶段','AIStock4A · 收盘核验后检查',s.stageInstalled===false?'组件未就绪，请检查运行环境':stage+(s.stage&&!s.sharedStage?' · 未与当前收盘版核对':'')+(s.stageFailed?.length?' · 未完成 '+s.stageFailed.join('、'):'')],
    ['行业指数','AIStock4A · 独立日线',(dates||'暂无有效记录')+lag(s.sectorStart)+
      (s.groups&&s.sectorCurrent!=null?' · 与收盘同日 '+s.sectorCurrent+' / '+s.groups+' 个行业':'')],
    ['策略回测','本机模拟 · 按需重算',stamp(db.backtest?.end)+lag(db.backtest?.end)]
  ];
  panel.innerHTML='<p>北京时间 '+esc(stamp(s.now))+' · 盘中报价独立展示，评分与回测只使用已核验的收盘数据。</p>'+
    rows.map(([title,source,value])=>`<div class="source-row"><strong>${esc(title)}</strong><span>${esc(source)}</span><div>${esc(value)}</div></div>`).join('')+
    '<p>持仓每 15 秒、盯盘每 30 秒检查，共享 10 秒内的行情。需要补采时先查新浪，缺失或延迟时按股改查腾讯。技术信号共用已结束的新浪 5 分钟线。腾讯补充指数分时与集合竞价。财报、公告与解禁按披露更新。</p>'+
    '<button class="link" data-action="method">查看选股逻辑</button>';
}
function paintPrices(state){
  const {phase,now}=state;
  if(!state.unchanged)tape=state.tape;
  const label={active:'现价',lunch:'午休参考',closing:'收市参考'}[phase]||'';
  const ref=phase==='lunch'?'11:30:59':phase==='closing'?'15:00:59':now.slice(11,19);
  const seconds=t=>Number(t.slice(0,2))*3600+Number(t.slice(3,5))*60+Number(t.slice(6,8));
  const limit=seconds(ref);
  const valid=q=>q&&limit-seconds(q.time)<=90&&limit-seconds(q.time)>=-15;
  const current=label&&tape?.day===now.slice(0,10)?tape:null;
  const entries=Object.entries(current?.stocks||{}).filter(([,q])=>valid(q));
  const indicesReady=current&&db.indices.every(s=>valid(current.market[s.id]));
  const key=[phase,current?.at,entries.length,!!indicesReady].join('/');
  if(paintedKey===key)return;
  paintedKey=key;
  liveLabel=label;
  liveStocks=Object.fromEntries(entries);
  liveBins=current&&current.total>0&&entries.length>=current.total*.98?
    distribution(entries.map(([,q])=>({pct:q.pct,volume:q.lots*100}))):null;
  shownIndices=indicesReady?db.indices.map(s=>{
    const q=current.market[s.id];
    return {name:s.name,id:s.id,date:current.day,close:q.price,pct:q.pct,line:q.line,sampled:true};
  }):db.indices;
  const info=$('#liveInfo');
  info.hidden=!label&&phase!=='error';
  const close='策略按 '+db.date+' 收盘计算';
  const session={active:'盘中',lunch:'午休',closing:'收盘待核验'}[phase];
  info.textContent=phase==='error'?'看板连接中断 · 仅显示 '+db.date+' 收盘快照':
    !label?'':session+' · '+(current?
      '东方财富 '+current.at.slice(5).replace('T',' ')+' · 有效报价 '+entries.length+' / '+current.total+
      (!indicesReady?' · 指数沿用收盘快照':'')+(!liveBins?' · 涨跌分布沿用收盘快照':''):
      '暂缺有效报价，指数与涨跌分布沿用收盘快照')+' · '+close;
  $('#market').setAttribute('aria-label',indicesReady?'指数'+label:'指数收盘行情');
  paintIndices(shownIndices);
  if($('.breadth'))$('.breadth').innerHTML=breadthPanel();
  for(const el of all('[data-live]'))el.innerHTML=quoteText(el.dataset.live);
  paintSearchPrices();
  if(view==='watch'){
    const header=$('#content th:nth-child(2)');
    if(header)header.textContent=liveLabel||'收盘价';
    for(const row of all('[data-watch]')){
      for(let i=0;i<5;i++)row.deleteCell(1);
      row.cells[0].insertAdjacentHTML('afterend',watchQuote(row.dataset.watch));
    }
  }
}
function pollPrices(){
  if(!online||document.hidden)return;
  if(priceRequest)return priceRequest;
  priceRequest=fetch('/api/live',{method:'POST',headers:{'X-Local':'1','Content-Type':'application/json'},
    body:JSON.stringify({at:tape?.at}),signal:AbortSignal.timeout(6000)})
    .then(r=>{if(!r.ok)throw Error();return r.json()})
    .catch(()=>({phase:'error',now:cnClock(),tape:null}))
    .then(state=>{paintPrices(state);return state.phase==='active'||state.phase==='lunch'})
    .finally(()=>{priceRequest=null});
  return priceRequest;
}
if(online){
  void pollPrices();
  setInterval(pollPrices,15000);
  document.addEventListener('visibilitychange',pollPrices);
}
const liveSummary=()=>({liveLabel,liveBins}),shownIndex=i=>shownIndices[i];
return {liveTag,watchQuote,paintSearchPrices,showSources,pollPrices,liveSummary,shownIndex};
})();
