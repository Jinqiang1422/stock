const {pages,deskRoute,deskOptions,deskLinks,openResearchMenu,selectPage,distribution,homeOverview,breadthPanel}=(()=>{
const sections=[
  ['home','今日',{home:'概览',pulse:'市场与行业',flow:'主力资金'}],
  ['picks','选股',{picks:'每日精选','strong-start':'强势启动',ai:'AI 选股',sequoia:'形态扫描',serenity:'X 观察',stage:'阶段跟踪',test:'策略回测'}],
  ['watch','自选',{watch:'自选股',lab:'个股投研',radar:'自动盯盘'}],
  ['holdings','持仓',{holdings:'持仓'}]
];
const pages=Object.assign({},...sections.map(s=>s[2]));
function deskRoute(request){
  const [,key,symbol]=/^desk-([a-z]+)(?:-((?:sh|sz|bj)\d{6}))?$/.exec(request)||[];
  if(!Object.hasOwn(deskPages,key))return null;
  const [parent,title,show]=deskPages[key];
  const id=symbol??db.picks[0]??[...saved][0]??db.stocks[0]?.id;
  return {key,parent,title,show,id};
}
function deskOptions(parent,{key,id}={}){
  return Object.entries(deskPages).filter(([,page])=>page[0]===parent)
    .map(([k,[,label]])=>`<a href="#desk-${k}${lookup[id]?'-'+id:''}" ${k===key?'aria-current="page"':''}>${label}</a>`).join('');
}
function deskLinks(parent){
  const links=deskOptions(parent,{id:parent==='picks'?selected:undefined});
  return `<div class="d-links d-shortcuts">${links}${parent==='holdings'?'<a href="#desk-imports">批量导入</a>':''}</div>`;
}
function openResearchMenu(){
  const current=deskRoute(location.hash.slice(1))??{id:view==='picks'?selected:location.hash==='#lab'?studySymbol():undefined};
  const stock=lookup[current.id];
  dialog('全部研究工具',`<div class="desk-directory">${stock?'<p>当前股票 · '+name(stock.id)+' '+code(stock.id)+'</p>':''}
    ${sections.map(([parent,label])=>`<section><h3>${label}</h3>${deskOptions(parent,current)}</section>`).join('')}</div>`);
  $('.desk-directory').onclick=e=>{if(e.target.closest('a'))$('#modal').close()};
}
function selectPage(requested,desk){
  const key=requested==='positions'?'holdings':Object.hasOwn(pages,requested)?requested:'home';
  const [parent,title,tabs]=sections.find(s=>Object.hasOwn(s[2],key));
  const nav=$('#mainNav');
  if(!nav.childElementCount)nav.innerHTML=sections.map(([id,label])=>`<a href="#${id}">${label}</a>`).join('');
  for(const a of nav.children){
    const active=a.hash==='#'+parent;
    a.classList.toggle('active',active);
    if(active)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');
  }
  document.title='知势 · '+(desk?.title??(key===parent?title:pages[key]));
  const sub=$('#sectionNav');
  if(desk){
    sub.hidden=false;
    sub.innerHTML=`<div role="navigation" aria-label="${title}研究工具">${deskOptions(parent,desk)}</div>`;
    return key;
  }
  sub.hidden=Object.keys(tabs).length<2;
  sub.innerHTML=sub.hidden?'':`<div role="navigation" aria-label="${title}工具">${Object.entries(tabs).map(([id,label])=>
    `<a href="#${id}" ${id===key?'aria-current="page"':''}>${label}</a>`).join('')}</div>`;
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
function homeOverview(compact=false){
  const r=db.strategy,picked=db.picks.length,stale=old();
  const title=stale?'计划已过期':r.problem||db.incomplete?'数据待核验':!r.cap?'暂停新增仓位':!picked?'暂无合格标的':`入选 ${picked} 只股票`;
  const policyAdjusted=r.policy?.baseCap!=null&&r.policy.baseCap!==r.cap;
  const why=stale?`仅供复盘，请更新 ${db.date} 的收盘快照`:db.incomplete?'收盘核验尚未完成':r.problem||(r.trialSectors?`强势行业试仓，仅限 ${r.trialSectors.map(s=>s.sector).join('、')}`:
    r.cap===0&&r.reasons?.length?r.reasons.join('，'):policyAdjusted?`${r.label}，新仓上限由 ${r.policy.baseCap}% 调至 ${r.cap}%`:
    r.reasons?.join('，')||(r.cap?`市场状态为${r.label}，实际仓位取决于入选数量和成交情况`:'本期不新增仓位'));
  const counts=[['估值样本',r.total],['价格与财报',r.quality],['行业合格',r.sectorPass],['正式入选',picked]];
  return `<div class="overview ${compact?'compact':''}">
    <section class="surface decision ${picked?'':'plan-empty'}">
      <svg class="contour" viewBox="0 0 400 200" preserveAspectRatio="none" aria-hidden="true">${Array.from({length:19},(_,i)=>`<path d="M0 ${158+i*5} C 110 ${240+i*4} 172 ${24+i*8} 274 ${86+i*5} S 380 ${86-i*5} 440 ${6-i*3}"/>`).join('')}</svg>
      <div class="overview-head"><span>${ico('shield',16)} ${stale?'历史策略':'正式策略'} · 低波动优先</span><a href="#test" class="link">策略回测 ${ico('arrow',14)}</a></div>
      <div class="decision-title"><h2>${title}</h2>${!stale&&!db.incomplete&&!r.problem&&Number.isFinite(r.cap)?`<span>新仓上限 <b>${r.cap}%</b></span>`:''}</div>
      <p>${esc(why)}${/[。！？]$/.test(why)?'':'。'}${!r.cap&&!r.problem?'':''}</p>
      ${r.problem?`<div class="pending-meta"><b>暂停生成候选</b><span>${db.date.slice(5)} · ${esc(db.updated?.slice(11,16)||'收盘')} 行情</span></div>`:`<ol class="selection-steps">${counts.map(([label,n])=>`<li><span>${label}</span><strong>${Number.isFinite(n)?n.toLocaleString('zh-CN'):'—'}</strong></li>`).join('')}</ol>`}
      ${r.cap&&!picked&&!r.problem?`<small>评分合格 ${r.ranked??'—'} 只 · 公告风险 ${r.alerts??'—'} 只 · 公告待核验 ${r.unknown??'—'} 只</small>`:''}
    </section>
    ${compact?'':`<section class="surface breadth">${breadthPanel()}</section>`}
  </div>`;
}
function breadthPanel(){
  const {liveLabel,liveBins}=liveSummary();
  const bins=liveBins||breadthBins;
  const sum=a=>a.reduce((x,y)=>x+y,0);
  const total=sum(bins),up=sum(bins.slice(5)),down=sum(bins.slice(0,4)),max=Math.max(1,...bins);
  const ticks=['≤−5','−5~−3','−3~−1','−1~0','平盘','0~1','1~3','3~5','≥5'];
  return `<div class="overview-head"><h2>涨跌分布 <small>${liveBins?liveLabel:db.date.slice(5)+' 收盘'} · ${total.toLocaleString("zh-CN")} 只</small></h2><a href="#pulse" class="link">市场观察 ${ico('arrow',14)}</a></div>
      ${total?`<div class="breadth-line"><span class="down">下跌 <b>${down}</b></span><span>平盘 ${bins[4]}</span><span class="up">上涨 <b>${up}</b></span></div>
      <div class="muted">有成交股票上涨占比 ${fix(100*up/total)}%${!liveBins&&Number.isFinite(db.strategy.breadth)&&db.strategy.total?' · 策略按全样本 '+db.strategy.total.toLocaleString('zh-CN')+' 只计算，上涨占比 '+fix(db.strategy.breadth)+'%':''}</div>
      <div class="breadth-ratio" aria-hidden="true"><i style="flex:${down}"></i><i style="flex:${bins[4]}"></i><i style="flex:${up}"></i></div>
      <div class="breadth-bars" role="list" aria-label="有成交的 ${total} 只股票按涨跌幅分组，绝对值达到边界时归入较大档">
        ${bins.map((v,i)=>`<div role="listitem" style="--level:${100*v/max}%" class="${color(i-4)}" title="${ticks[i]}${i===4?'':'%'} · ${v} 只"><strong>${v}</strong><i style="height:${100*v/max}%"></i><small>${ticks[i]}</small></div>`).join('')}
      </div>`:'<p class="muted">本期缺少有效成交数据。</p>'}`;
}
return {pages,deskRoute,deskOptions,deskLinks,openResearchMenu,selectPage,distribution,homeOverview,breadthPanel};
})();
