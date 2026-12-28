// Shared catalogue for navigation, browser bookmarks and personal shortcuts.
const pages={
  home:['每日精选','正式策略与仓位上限','target'],
  pulse:['市场观察','市场情绪与行业强弱','trend'],
  flow:['主力资金','盘中流入与净流入前十','flows'],
  national:['国家队跟踪','公开披露与 ETF 动向','bank'],
  ai:['AI 选股','模型排名与因子解读','spark'],
  screen:['量化选股','自设估值与财务条件','filters'],
  sequoia:['形态扫描','突破、回踩与强势股','candles'],
  stage:['阶段跟踪','趋势阶段与买卖信号','layers'],
  test:['策略回测','模拟收益与回撤','chart'],
  lab:['个股投研','财报、估值与公告','book'],
  radar:['自动盯盘','价格异动与提醒','radar'],
  unlocks:['解禁日历','未来 30 天解禁安排','calendar'],
  watch:['我的自选','关注股票与盘中行情','star'],
  holdings:['持仓监控','持仓复盘与交易记录','wallet']
};
const navGroups={
  market:['市场',['pulse','flow','national']],
  select:['选股',['ai','screen','sequoia','stage','test']],
  research:['投研',['lab','radar','unlocks']]
};
const defaultTools=['flow','ai','stage','radar'];
function closeMenus(){
  for(const group of all('#mainNav details[open]'))group.open=false;
}
function pageLabel(key){
  const [title,hint,icon]=pages[key];
  return `<span class="nav-symbol">${ico(icon,21)}</span><span><b>${title}</b><small>${hint}</small></span>`;
}
function initNavigation(){
  Object.assign(paths,{
    flows:'<path d="M3 7h17l-4-4M21 17H4l4 4M6 12h12"/>',
    bank:'<path d="M2 9 12 3l10 6H2Zm2 9h16M2 21h20M6 9v9m6-9v9m6-9v9"/>',
    filters:'<path d="M3 6h4m4 0h10M3 12h10m4 0h4M3 18h4m4 0h10"/><circle cx="9" cy="6" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="9" cy="18" r="2"/>',
    candles:'<path d="M5 6V3m0 12v5M12 10V4m0 14v3M19 5V2m0 9v6M3 6h4v9H3zm7 4h4v8h-4zm7-5h4v6h-4z"/>',
    layers:'<path d="m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5"/>',
    radar:'<path d="M21.5 9a10 10 0 1 1-6.7-6.6M17.8 11a6 6 0 1 1-5-4.95M12 12l8-8"/><circle cx="12" cy="12" r="1"/>',
    wallet:'<rect x="3" y="6" width="18" height="14" rx="2"/><path d="m4 6 13-4 1 4m3 5h-5a2 2 0 0 0 0 4h5"/>'
  });
  const nav=$('#mainNav');
  nav.innerHTML=`<a href="#home">每日精选</a>${Object.entries(navGroups).map(([id,[label,keys]])=>
    `<details name="sections" data-group="${id}"><summary>${label}${ico('down',14)}</summary><div class="nav-panel">${keys.map(k=>`<a href="#${k}">${pageLabel(k)}</a>`).join('')}</div></details>`
  ).join('')}<a href="#watch">自选</a><a href="#holdings">持仓</a>`;
  nav.addEventListener('focusout',e=>{const box=e.target.closest('details');if(box&&e.relatedTarget&&!box.contains(e.relatedTarget))box.open=false});
  nav.addEventListener('keydown',e=>{
    const box=e.target.closest('details');
    if(!box)return;
    const links=Array.from(box.querySelectorAll('a'));
    if(e.key==='Escape'){box.open=false;box.querySelector('summary').focus()}
    if(['ArrowDown','ArrowUp'].includes(e.key)){
      e.preventDefault();box.open=true;
      const i=links.indexOf(e.target),delta=e.key==='ArrowUp'?-1:1;
      links[i<0?(delta>0?0:links.length-1):(i+delta+links.length)%links.length].focus();
    }
  });
}
function selectPage(requested){
  if(!$('#mainNav').childElementCount)initNavigation();
  const key=requested==='positions'?'holdings':Object.hasOwn(pages,requested)?requested:'home';
  closeMenus();
  document.title='知势 · '+pages[key][0];
  all('#mainNav a').forEach(a=>{
    const active=a.hash==='#'+key;
    a.classList.toggle('active',active);
    if(active)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');
  });
  const sub=$('#sectionNav');
  sub.hidden=true;
  for(const group of all('#mainNav details')){
    const [label,keys]=navGroups[group.dataset.group],active=keys.includes(key);
    group.classList.toggle('active',active);
    if(!active)continue;
    sub.hidden=false;
    sub.innerHTML=`<div role="navigation" aria-label="${label}">${keys.map(k=>`<a href="#${k}" ${k===key?'aria-current="page"':''}>${pages[k][0]}</a>`).join('')}</div>`;
  }
  return key;
}

function distribution(stocks){
  const bins=Array(9).fill(0);
  for(const {pct:x,volume} of stocks){
    if(!(volume>0)||!Number.isFinite(x))continue;
    const a=Math.abs(x);
    bins[4+Math.sign(x)*(a>=5?4:a>=3?3:a>=1?2:1)]++;
  }
  return bins;
}
const breadthBins=distribution(db.stocks);
function homeOverview(){
  const r=db.strategy,picked=db.picks.length,stale=old();
  const title=r.problem?'数据待核验':!r.cap?'暂停新增仓位':!picked?'暂无合格标的':`入选 ${picked} 只股票`;
  const policyAdjusted=r.policy?.baseCap!=null&&r.policy.baseCap!==r.cap;
  const why=r.problem||(r.trialSectors?`强势行业试仓，仅限 ${r.trialSectors.map(s=>s.sector).join('、')}`:
    r.cap===0&&r.reasons?.length?r.reasons.join('，'):policyAdjusted?`${r.label}，新仓上限由 ${r.policy.baseCap}% 调至 ${r.cap}%`:
    r.reasons?.join('，')||(r.cap?`市场状态为${r.label}，实际仓位取决于入选数量和成交情况`:'本期不新增仓位'));
  const counts=[['估值样本',r.total],['价格与财报',r.quality],['行业合格',r.sectorPass],['正式入选',picked]];
  return `<div class="overview">
    <section class="surface decision ${picked?'':'plan-empty'}">
      <svg class="contour" viewBox="0 0 400 200" preserveAspectRatio="none" aria-hidden="true">${Array.from({length:19},(_,i)=>`<path d="M0 ${158+i*5} C 110 ${240+i*4} 172 ${24+i*8} 274 ${86+i*5} S 380 ${86-i*5} 440 ${6-i*3}"/>`).join('')}</svg>
      <div class="overview-head"><span>${ico('shield',16)} ${stale?'历史策略':'正式策略'} · 低波动优先</span><a href="#test" class="link">策略回测 ${ico('arrow',14)}</a></div>
      <div class="decision-title"><h2>${title}</h2>${!r.problem&&Number.isFinite(r.cap)?`<span>新仓上限 <b>${r.cap}%</b></span>`:''}</div>
      <p>${esc(why)}${/[。！？]$/.test(why)?'':'。'}${!r.cap&&!r.problem?'未排名。':''}</p>
      ${r.problem?`<div class="pending-meta"><b>暂停生成候选</b><span>${db.date.slice(5)} · ${esc(db.updated?.slice(11,16)||'收盘')} 行情</span></div>`:`<ol class="selection-steps">${counts.map(([label,n])=>`<li><span>${label}</span><strong>${Number.isFinite(n)?n.toLocaleString('zh-CN'):'—'}</strong></li>`).join('')}</ol>`}
      ${r.cap&&!picked&&!r.problem?`<small>评分合格 ${r.ranked??'—'} 只 · 公告风险 ${r.alerts??'—'} 只 · 公告待核验 ${r.unknown??'—'} 只</small>`:''}
    </section>
    <section class="surface breadth">${breadthPanel()}</section>
  </div>`;
}
function breadthPanel(){
  const bins=liveBins||breadthBins;
  const sum=a=>a.reduce((x,y)=>x+y,0);
  const total=sum(bins),up=sum(bins.slice(5)),down=sum(bins.slice(0,4)),max=Math.max(1,...bins);
  const ticks=['≤−5','−5~−3','−3~−1','−1~0','平盘','0~1','1~3','3~5','≥5'];
  return `<div class="overview-head"><h2>涨跌分布 <small>${liveBins?liveLabel:db.date.slice(5)+' 收盘'} · ${total.toLocaleString("zh-CN")} 只</small></h2><a href="#pulse" class="link">市场观察 ${ico('arrow',14)}</a></div>
      ${total?`<div class="breadth-line"><span class="down">下跌 <b>${down}</b></span><span>平盘 ${bins[4]}</span><span class="up">上涨 <b>${up}</b></span></div>
      <div class="breadth-ratio" aria-hidden="true"><i style="flex:${down}"></i><i style="flex:${bins[4]}"></i><i style="flex:${up}"></i></div>
      <div class="breadth-bars" role="list" aria-label="有成交的 ${total} 只股票按涨跌幅分组，绝对值达到边界时归入较大档">
        ${bins.map((v,i)=>`<div role="listitem" style="--level:${100*v/max}%" class="${color(i-4)}" title="${ticks[i]}${i===4?'':'%'} · ${v} 只"><strong>${v}</strong><i style="height:${100*v/max}%"></i><small>${ticks[i]}</small></div>`).join('')}
      </div>`:'<p class="muted">本期缺少有效成交数据。</p>'}`;
}
function chosenTools(){
  const keys=load('homeTools',null);
  const valid=Array.isArray(keys)?[...new Set(keys.filter(k=>typeof k==='string'&&k!=='home'&&Object.hasOwn(pages,k)))].slice(0,6):[];
  return valid.length?valid:defaultTools;
}
function renderShortcuts(){
  const area=$('#shortcuts');
  const keys=chosenTools();
  area.innerHTML=`<div class="overview-head"><h2>常用工具</h2><button class="link" id="editTools">${ico('filters',16)} 自定义</button></div>
    <div class="tool-links" data-count="${keys.length}" style="--columns:${keys.length}">${keys.map(k=>`<a class="surface ${k==='flow'?'flow-link':''}" href="#${k}">${pageLabel(k)}${ico('arrow',16)}</a>`).join('')}</div>`;
  $('#editTools').onclick=editTools;
}
function editTools(){
  let draft=[...chosenTools()];
  dialog('自定义常用工具',`<div class="tool-editor"><p>按选择顺序排列，保存在当前浏览器。可选 1 至 6 项。</p>
    <div id="toolOptions">${Object.keys(pages).filter(k=>k!=='home').map(k=>`<button data-tool="${k}">${pages[k][0]}<span></span></button>`).join('')}</div>
    <div class="tool-actions"><button class="link" id="resetTools">恢复默认</button><span id="toolCount" role="status"></span><button class="primary" id="saveTools">保存</button></div></div>`);
  function paint(){
    for(const btn of all('[data-tool]')){
      const n=draft.indexOf(btn.dataset.tool);
      btn.setAttribute('aria-pressed',String(n>=0));
      btn.querySelector('span').textContent=n<0?'':n+1;
      btn.disabled=n<0&&draft.length===6;
    }
    $('#toolCount').textContent=`已选 ${draft.length} / 6`;
    $('#saveTools').disabled=!draft.length;
  }
  $('#toolOptions').onclick=e=>{
    const key=e.target.closest('button')?.dataset.tool;
    if(!key)return;
    if(draft.includes(key))draft=draft.filter(k=>k!==key);
    else if(draft.length<6)draft.push(key);
    paint();
  };
  $('#resetTools').onclick=()=>{draft=[...defaultTools];paint()};
  $('#saveTools').onclick=()=>{
    store('homeTools',draft);$('#modal').close();
    if($('#shortcuts')){renderShortcuts();$('#editTools').focus()}
  };
  paint();
}
