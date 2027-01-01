const refreshDecisions=(()=>{
 const text=xs=>xs.filter(Boolean).map(esc).join(' · ');
 function personalHistory(rows,data){
   const old=load('watch-observed',{}),next={...old};
   for(const r of rows){
     if(!Number.isFinite(r.close)||r.close<=0)continue;
     const prior=old?.[r.id];
     const valid=prior&&Number.isFinite(prior.firstPrice)&&typeof prior.first==='string'&&prior.firstDate<=data.date;
     const start=valid?prior:{first:data.at,firstDate:data.date,firstPrice:r.close,firstReason:r.reason.join('；')};
     next[r.id]={...start,high:Math.max(start.high??r.close,r.close),low:Math.min(start.low??r.close,r.close),
       change:start.label&&start.label!==r.label?`${start.label} → ${r.label}`:start.change,label:r.label};
   }
   if(JSON.stringify(old)!==JSON.stringify(next))store('watch-observed',next);
   return next;
 }
 function trail(r,t){
   if(!t)return '';
   const change=t.firstPrice>0?` · 收盘价变化（未复权）${pct(100*(r.close/t.firstPrice-1))}`:'';
   return `<p>首次观测 ${esc(t.first.replace('T',' '))} · ${esc(t.firstDate)} 收盘 ${esc(t.firstPrice)} 元${change} · 观测收盘区间 ${esc(t.low)}–${esc(t.high)} 元</p><p>首次依据：${esc(t.firstReason)} ${esc(t.change||'')}</p>`;
 }
 function card(r,t,personal=false){
   const id=r.id,formal=r.formal;
   const title=`<a class="sb-stock" href="#lab-${id}">${esc(r.name)}</a> ${fullCode(id)}`;
   const pending=!r.risk&&r.notice!=='clear';
   const flags=[r.support&&'净流入持续上榜',...r.signals,pending&&'公告待核验'].filter(Boolean);
   const facts=`<span class="sb-reason">${text([r.reason[0],...flags])}</span><span class="sb-next">${esc(r.next)}</span>`;
   const home=view==='home';
   return `<article class="sb-row" data-symbol="${id}">
     <div class="sb-name">${title}${!personal&&lookup[id]?star(id):''}</div>
     <div><b class="sb-label ${r.risk?'sb-risk':formal?'sb-plan':''}">${esc(r.label)}</b></div>
     <div class="sb-facts">${home?'':facts}<details data-proof="${personal?'mine-':''}${id}">
       ${home?`<summary class="sb-summary" title="展开或收起选股依据">${facts}</summary>`:'<summary>查看依据</summary>'}
       <p>${text(r.reason.slice(1))}</p><p>${text(r.extra)}</p>${trail(r,t)}
       <a href="#technical-${id}" class="link">技术明细</a>　<a href="#desk-report-${id}" class="link">个股研究</a>${formal&&!home?'　<a href="#picks" class="link">交易计划</a>':''}</details>
     </div></article>`;
 }
 function conclusion(data){
   const next=data.next?'下次复核 '+data.next:'下次复核时间待确认';
   const cap=!data.blocked&&Number.isFinite(data.cap)?`新仓上限 ${data.cap}%`:'';
   const status=data.updating?'初筛结果，正在核验':data.missing.length?`${data.missing.length} 项资料待核验`:'';
   return `<div class="sb-verdict">
     <div class="line"><strong>${esc(data.verdict)}</strong><span>${text([cap,status])}</span></div>
     <div class="line"><span>${esc(next)}</span><a class="link" href="#picks">交易计划 →</a></div>
   </div>`;
 }
 function render(data,watch){
   const {plan,personal,tracking,removed}=data;
   const info=watch?`<details class="sb-history" data-proof="history"><summary>系统观察记录 ${data.observations} 个收盘日 · 最近移出 ${removed.length} 只</summary>${removed.map(r=>`<p>${text([r.at.replace('T',' '),r.name,r.why])}</p>`).join('')||'<p>没有移出记录。</p>'}</details>`:'';
   const heading=(title,desc)=>`<div class="sb-head"><h2>${title}</h2><span>${desc}</span></div>`;
   const status=[data.preview?'预览模式，不保存观察记录':'',watch&&data.updating?'补充核验中':'',data.archiveError];
   const followed=new Map(tracking.map(t=>[t.id,t]));
   const mine=watch&&!old()&&!data.preview?personalHistory(personal,data):{};
   const own=new Set(personal.map(r=>r.id));
   const system=data.watch.filter(r=>!own.has(r.id)).map(r=>card(r,followed.get(r.id))).join('');
   const focus=!watch&&!data.watch.length?'':heading((watch?'系统观察':'重点观察')+' · '+data.watch.length,'热门行业上升股，仅观察')+
     (system||(!data.watch.length?'<p>暂无符合条件的重点观察股，不补足名额。</p>':''))+(watch&&data.watch.some(r=>own.has(r.id))?'<p>已加入自选的系统观察股仅在上方列出。</p>':'');
   const decision=watch?(personal.length?heading('我的自选 · '+personal.length,'只跟踪手动加入的股票')+personal.map(r=>card(data.watch.some(s=>s.id===r.id)?{...r,label:'系统观察 · '+r.label}:r,mine[r.id],true)).join(''):''):
     plan.length?heading('正式计划',db.strategy.trialSectors&&!data.blocked?esc(planReason()):'')+plan.map(r=>card(r)).join(''):
     data.blocked==='暂停新仓'?`<p>${esc(planReason())}</p>`:'';
   const {coverage}=data;
   return `${watch?'':conclusion(data)}${decision}${focus}${info}<details class="sb-info" data-proof="process">
     <summary>自动筛选依据<span class="${watch?'':'sb-close-date'}"> · ${esc(data.date)} 收盘</span>${watch&&data.missing.length?` · ${data.missing.length} 项待核验`:''}</summary>
     <div class="sb-funnel">${data.funnel.map(([label,n])=>`<span>${esc(label)} <strong>${n??'—'}</strong></span>`).join('')}</div>
     ${data.rejected.length?`<p>已排除：${data.rejected.map(r=>esc(r.name+'（'+r.risk+'）')).join('、')}</p>`:''}
     <p>热门行业：${text(data.sectors)||'暂无可确认行业'}。同股只列一次，正式计划优先。</p>
     <p>观察条件：近 5 日跑赢行业，近 5、20 日上涨，收盘高于 MA5、MA5 高于 MA20；成交额在行业前四分之一，排除估算涨停。净利润为正且增长、营收不降、经营现金流为正，0 &lt; PE ≤ 60。</p>
     <p>先核对全部合格候选，再按行业轮流入选，最多观察 5 只。行业内先看突破回踩或强势启动回踩确认，再看同版净流入前十至少两次且仍在榜。仅收盘榜或采样不完整时不计。</p>
     <p>其余条件相同时，优先有更多类别支持的股票。技术共振、营业利润加速、量化筛选各算一类，本地模型和多个模板不重复计入。再比较距 MA20 的偏离和相对行业强度。X 线索只供核实。观察排序不改变正式计划。</p>
     <p>正式与观察候选共 ${coverage.total} 只，公告核验 ${coverage.notices} 只，多策略对照 ${coverage.compared} 只，其中 ${coverage.partial} 只存在模板缺项。</p>
     <p>${text([!watch&&data.date+' 收盘','北京时间 '+data.at.replace('T',' ')+' 汇总',watch&&data.next&&'下个节点 '+data.next,data.flowAt&&'资金 '+data.flowAt.slice(0,19).replace('T',' '),data.flowNote,'近 7 日已查 X 账号 '+data.accounts])}</p>
     ${data.missing.length?`<p>待核验：${esc(data.missing.join('、'))}。缺失不按零分或通过处理。</p>`:''}
   </details>${status.some(Boolean)?`<p>${text(status)}</p>`:''}`;
 }
 async function refresh(){
   const el=$('#decisionBoard');if(!el||el.busy)return;
   if(!online){
     el.innerHTML='<p>离线快照仅保留收盘行情及正式计划。自动观察与跟踪请打开本机看板。 <a href="#picks" class="link">交易计划 →</a></p>';
     return;
   }
   const watch=view==='watch';el.busy=true;
   try{
     const data=await api('decisions',{ids:watch?[...saved]:[]},AbortSignal.timeout(8000));
     if(!el.isConnected)return;
     clearTimeout(el.expiry);
     const deadlines=data.plan.map(r=>r.entryUntil).filter(Boolean);
     if(data.target&&data.blocked!=='已过有效期')deadlines.push(Date.parse(data.target+'T15:00:00+08:00'));
     const delay=Math.min(...deadlines)-Date.now();
     if(delay<=0)throw Error('决策已过期');
     const html=render(data,watch);
     if(delay<60000)el.expiry=setTimeout(()=>{
       if(!el.isConnected)return;
       el.last=null;el.textContent='正在重新核验时效…';void refresh();
     },delay+50);
     if(el.last!==html){
       const open=new Set([...el.querySelectorAll('details[open]')].map(d=>d.dataset.proof));
       el.innerHTML=html;el.last=html;
       for(const d of el.querySelectorAll('details'))d.open=open.has(d.dataset.proof);
     }
   }catch{
     if(el.isConnected){el.last=null;el.textContent='自动选股暂未就绪，正在重试。请勿沿用过期结论。'}
   }finally{el.busy=false}
 }
 setInterval(()=>{if(!document.hidden)void refresh()},15000);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refresh()});
 return refresh;
})();
