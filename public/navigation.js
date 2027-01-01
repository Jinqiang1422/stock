const {openResearchMenu,selectPage,distribution,planOverview,planReason,breadthPanel}=(()=>{
const sections=[
  ['home','选股',[
    ['每日精选',{home:'自动选股',picks:'交易计划','desk-review':'入选复盘'}],
    ['选股工具',{technical:'技术选股',ai:'AI 选股','desk-growth':'成长掘金','desk-screen':'多策略选股'}],
    ['市场观察',{pulse:'热门行业与上升股',flow:'主力资金','desk-world':'全球与 ETF'}],
    ['资讯',{'desk-news':'事件情报','desk-brief':'研究简报','desk-feeds':'财经资讯',serenity:'X 观察'}],
    ['复盘',{test:'策略回测','desk-history':'信号与策略','desk-decisions':'决策跟踪','desk-rotation':'ETF 轮动'}],
    ['设置',{'desk-health':'数据检查','desk-channels':'通知与命令'}]
  ]],
  ['watch','自选观察',[
    ['自选管理',{watch:'自选股'}],
    ['个股投研',{lab:'财报与公告','desk-report':'决策报告'}],
    ['盯盘预警',{radar:'自动盯盘','desk-alerts':'智能预警'}]
  ]],
  ['holdings','持仓',[
    ['我的持仓',{holdings:'我的持仓'}],
    ['组合风险',{'desk-risk':'组合风险与逻辑复核'}]
  ]]
];
const routes=new Map();
for(const section of sections)for(const group of section[2]){
  for(const [page,title] of Object.entries(group[1]))routes.set(page,{section,group,title});
}
const redirects=new Map([
  ['desk-heat','pulse'],
  ['desk-imports','watch'],['desk-chat','watch'],['desk-deep','watch'],
  ['desk-chips','watch'],['desk-alarms','watch'],['desk-accounts','holdings']
]);
function currentPage(){
  const request=location.hash.slice(1)||new URLSearchParams(location.search).get('view');
  const [,key,symbol]=/^(desk-[a-z]+|lab|radar|technical)-((?:sh|sz|bj)\d{6})$/.exec(request)||[];
  const target=key??request,redirect=redirects.get(target);
  if(redirect)history.replaceState(null,'','#'+redirect);
  const page=activeTechnicalTool()?'technical':target==='positions'?'holdings':routes.has(target)?target:redirect??'home';
  let id=redirect?undefined:symbol;
  if(page==='picks')id=selected;
  if(page==='lab')id??=studySymbol();
  if(page.startsWith('desk-'))id??=db.picks[0]??[...saved][0]??db.stocks[0]?.id;
  return {page,id,...routes.get(page)};
}
function link(page,label,active,id){
  const scoped=id&&(page.startsWith('desk-')||page==='lab'||page==='radar');
  return `<a href="#${page}${scoped?'-'+id:''}"${active?' aria-current="page"':''}>${label}</a>`;
}
function openResearchMenu(){
  const {page,id}=currentPage(),stock=lookup[id];
  const group=(label,entries)=>`<section><h3>${label}</h3>${entries.map(([key,text])=>link(key,text,key===page,id)).join('')}</section>`;
  const directory=sections.flatMap(([parent,label,groups])=>{
    if(parent==='home')return groups.map(([task,pages])=>group(task,Object.entries(pages)));
    const shortcuts=groups.flatMap(([,pages])=>Object.entries(pages)).filter(([key])=>key.startsWith('desk-'));
    return group(label,shortcuts);
  });
  const modal=$('#modal'),title=$('#researchMenu').getAttribute('aria-label');
  modal.setAttribute('aria-label',title);
  modal.addEventListener('close',()=>modal.removeAttribute('aria-label'),{once:true});
  dialog(title,`<div class="desk-directory">${stock?'<p>当前股票 · '+name(id)+' '+code(id)+'</p>':''}${directory.join('')}</div>`);
  $('.desk-directory').onclick=e=>{if(e.target.closest('a'))modal.close()};
}
function selectPage(){
  const {page,id,section:[parent,label,groups],group,title}=currentPage();
  const nav=$('#mainNav');
  if(!nav.childElementCount)nav.innerHTML=sections.map(([key,text])=>link(key,text,false)).join('');
  for(const a of nav.children){
    const active=a.hash==='#'+parent;
    a.classList.toggle('active',active);
    if(active)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');
  }
  document.title='知势 · '+(page===parent?label:title);
  const tasks=$('#sectionNav'),modes=$('#viewNav');
  tasks.hidden=parent==='home';
  tasks.innerHTML=tasks.hidden?'':`<div role="navigation" aria-label="${label}工具">${groups.map(g=>
    link(Object.keys(g[1])[0],g[0],g===group,id)).join('')}</div>`;
  const views=Object.entries(group[1]);
  modes.hidden=tasks.hidden||views.length===1;
  if(tasks.hidden)modes.removeAttribute('aria-label');else modes.setAttribute('aria-label',group[0]+'视图');
  modes.innerHTML=modes.hidden?'':views.map(([key,text])=>link(key,text,key===page,id)).join('');
  return {page,id,title};
}
function distribution(changes){
  const bins=Array(9).fill(0);
  for(const x of changes){
    if(!Number.isFinite(x))continue;
    const a=Math.abs(x);
    bins[4+Math.sign(x)*(a>=5?4:a>=3?3:a>=1?2:1)]++;
  }
  return bins;
}
const breadthBins=distribution(db.changes??db.stocks.filter(s=>s.volume>0).map(s=>s.pct));
function planReason(){
  const r=db.strategy,stale=old();
  const policyAdjusted=r.policy?.baseCap!=null&&r.policy.baseCap!==r.cap;
  return stale?`仅供复盘，请更新 ${db.date} 的收盘快照`:db.incomplete?'收盘核验尚未完成':r.problem||(r.trialSectors?`强势行业试仓，仅限 ${r.trialSectors.map(s=>s.sector).join('、')}`:
    r.cap===0&&r.reasons?.length?r.reasons.join('，'):policyAdjusted?`${r.label}，新仓上限由 ${r.policy.baseCap}% 调至 ${r.cap}%`:
    r.reasons?.join('，')||(r.cap?`市场状态为${r.label}，实际仓位取决于入选数量和成交情况`:'本期不新增仓位'));
}
function planOverview(){
  const r=db.strategy,picked=db.picks.length,stale=old(),why=planReason();
  const title=stale?'计划已过期':r.problem||db.incomplete?'数据待核验':!r.cap?'暂停新增仓位':!picked?'暂无合格标的':`入选 ${picked} 只股票`;
  const counts=[['估值样本',r.total],['价格与财报',r.quality],['行业合格',r.sectorPass],['正式入选',picked]];
  return `<section class="surface decision ${picked?'':'plan-empty'}">
      <svg class="contour" viewBox="0 0 400 200" preserveAspectRatio="none" aria-hidden="true">${Array.from({length:19},(_,i)=>`<path d="M0 ${158+i*5} C 110 ${240+i*4} 172 ${24+i*8} 274 ${86+i*5} S 380 ${86-i*5} 440 ${6-i*3}"/>`).join('')}</svg>
      <div class="overview-head"><span>${ico('shield',16)} ${stale?'历史策略':'正式策略'} · 低波动优先</span><a href="#test" class="link">策略回测 ${ico('arrow',14)}</a></div>
      <div class="decision-title"><h2>${title}</h2>${!stale&&!db.incomplete&&!r.problem&&Number.isFinite(r.cap)?`<span>新仓上限 <b>${r.cap}%</b></span>`:''}</div>
      <p>${esc(why)}${/[。！？]$/.test(why)?'':'。'}</p>
      ${r.problem?`<div class="pending-meta"><b>暂停生成候选</b><span>${db.date.slice(5)} · ${esc(db.updated?.slice(11,16)||'收盘')} 行情</span></div>`:`<ol class="selection-steps">${counts.map(([label,n])=>`<li><span>${label}</span><strong>${Number.isFinite(n)?n.toLocaleString('zh-CN'):'—'}</strong></li>`).join('')}</ol>`}
      ${r.cap&&!picked&&!r.problem?`<small>评分合格 ${r.ranked??'—'} 只 · 公告风险 ${r.alerts??'—'} 只 · 公告待核验 ${r.unknown??'—'} 只</small>`:''}
    </section>`;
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
return {openResearchMenu,selectPage,distribution,planOverview,planReason,breadthPanel};
})();

const technicalTools=new Map([
  ['strong-start',['强势启动',strongStartPage]],
  ['sequoia',['形态扫描',sequoiaPage]],
  ['stage',['阶段跟踪',stagePage]]
]);
const technicalLinks=new Map([
  ['stage-sector',['stage','sector']],
  ['stage-radar',['stage','radar']],
  ['sequoia-private_placement',['sequoia','private_placement']]
]);
let detailController;
function technicalRoute(){
  const key=location.hash.slice(1)||new URLSearchParams(location.search).get('view');
  return technicalLinks.get(key)??(technicalTools.has(key)?[key]:[]);
}
function activeTechnicalTool(){return technicalRoute()[0]}
async function mountTechnicalTools(){
  detailController?.abort();
  const el=$('#technical-tools'),[tool,tab]=technicalRoute();
  const links=[...technicalTools].map(([key,[label]])=>
    `<a href="#${key}" class="link"${key===tool?' aria-current="true"':''}>${label}</a>`).join('');
  el.innerHTML=`<div class="line technical-links">
    <span class="muted">原始明细</span>${links}
    ${tool?'<a href="#technical" class="link">收起明细 ↑</a>':''}</div>${tool?'<section id="technical-detail"></section>':''}`;
  if(!tool)return;
  detailController=new AbortController();
  const [label,open]=technicalTools.get(tool);
  const panel=$('#technical-detail'),{signal}=detailController;
  panel.setAttribute('aria-label',label);
  if(db.files?.stocks){
    panel.textContent='正在读取股票列表…';
    try{await loadPart('stocks')}catch{panel.textContent='股票列表读取失败，请刷新页面。';return}
  }
  if(!signal.aborted)open(signal,tab);
}
