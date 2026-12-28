let portfolio=null,positionsVersion=0;
async function positionsApi(input){
 const resp=await fetch('/api/positions',{method:'POST',headers:{'Content-Type':'application/json','X-Local':'1'},body:JSON.stringify(input)});
 const result=await resp.json();
 if(!resp.ok||result.problem)throw Error(result.problem||'监控服务暂时不可用');
 return result;
}
function checkpointPanel(status){
 const state={off:'休市',pending:'待执行',running:'执行中',done:'已完成',skip:'跳过',partial:'部分数据',retry:'待重试',missing:'缺数据',missed:'已错过'};
 const next=status?.rows?.findIndex(r=>r.state==='pending')??-1;
 const label=!online?'离线 · 仅展示时间表':!status?.rows?'未运行':!status.active?'非交易日':status.live?'交易时段 · '+(next>=0?'下一节点 '+db.schedule[next].time:'每 15 秒检查止盈止损'):next>=0?'下一节点 '+db.schedule[next].time:'非交易时段';
 const list=db.schedule.map(({time,title},i)=>{
   const r=status?.rows?.[i];
   const info=r?.lines?.length?`<details data-node="${time}"><summary>${esc(r.summary)} · 展开明细</summary>${r.lines.map(text=>'<p>'+esc(text)+'</p>').join('')}</details>`:esc(r?.summary||'');
   return `<article class="${r?.state||''} ${i===next?'next':''}"><time>${time}</time><b>${title}</b><span>${r?state[r.state]:'—'}</span><div>${info}${r?.at?'<small>检查时间 '+esc(r.at)+'</small>':''}</div></article>`;
 }).join('');
 return `<div class="node-head"><h2>交易日监控时间表</h2><strong>${label}</strong><button class="link" id="nodeToggle" aria-controls="nodeList" aria-expanded="true">收起</button></div>
 <p>北京时间 · ${esc(status?.day||'交易日')} · 09:30–11:30、13:00–15:00 持续检查止盈与止损</p>
 ${status?.warning?'<p class="warning">'+esc(status.warning)+'</p>':''}
 <div id="nodeList"><div class="node-grid">${list}</div><p>竞价和早盘跟踪持仓、自动盯盘及有效精选。三次买入评估仅核对前日精选，尾盘观察不替代正式选股。结果仅本机可见，不自动下单。</p></div>`;
}
function showCheckpoints(status){
 const panel=$('#checkpoints');if(!panel)return;
 const key=JSON.stringify([status?.day,status?.rows,status?.live,status?.warning]);
 if(panel.renderKey===key)return;
 const open=new Set([...panel.querySelectorAll('details[open]')].map(e=>e.dataset.node));
 panel.innerHTML=checkpointPanel(status);panel.renderKey=key;
 const toggle=$('#nodeToggle'),list=$('#nodeList');
 function expand(on){list.hidden=!on;toggle.textContent=on?'收起':'展开';toggle.setAttribute('aria-expanded',String(on))}
 expand(load('nodeExpanded',false));toggle.onclick=()=>{store('nodeExpanded',list.hidden);expand(list.hidden)};
 for(const e of panel.querySelectorAll('details'))e.open=open.has(e.dataset.node);
}
function holdings(){
 $('#stale').innerHTML='';
 $('#content').innerHTML=`<div class="heading"><div class="line"><h1>持仓监控</h1><span class="date">本机服务</span></div><button id="newPosition" class="primary" disabled>${ico('plus',17)} 登记买入</button></div><section class="surface checkpoints" id="checkpoints"></section><section id="portfolio" aria-live="polite"></section>`;
 showCheckpoints();
 if(!online){$('#portfolio').innerHTML='<div class="surface empty">离线快照不含持仓信息。请双击「启动看板.cmd」使用盘中监控。</div>';return}
 $('#newPosition').onclick=()=>editPosition();refreshPositions();
}
async function refreshPositions(){
 const version=++positionsVersion,area=$('#portfolio');if(!area)return;
 try{
  const data=await positionsApi({op:'status'});
  if(!area.isConnected||positionsVersion!==version)return;
  portfolio=data;showCheckpoints(data.checkpoints);paintPositions();
  if(data.rows.length&&(!unlockData||Date.now()>=unlockExpiry||unlockData.start!==cnClock().slice(0,10)))void loadUnlocks().then(()=>{
    if(view==='holdings'&&area.isConnected&&version===positionsVersion)paintPositions();
  });
 }catch(e){if(area.isConnected&&positionsVersion===version){showCheckpoints({warning:'连接中断，无法确认节点状态。'});$('#newPosition').disabled=true;area.innerHTML=`<div class="warning">${esc(e.message==='Failed to fetch'?'未连接到监控服务，请重新启动看板。':e.message)}</div>`}}
}
const moneyFormat=new Intl.NumberFormat('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
const cashText=n=>Number.isFinite(n)?moneyFormat.format(n):'—';
const profitText=n=>n>0?'+'+cashText(n):cashText(n);
const tradeLabels={opening:'期初',buy:'买入',sell:'卖出'};
let tradeFilter='',tradeLimit=20;
function holdingRow(p){
 const legacy=p.qty==null;
 const ratio=legacy?(p.mark?(p.mark.price/p.cost-1)*100:null):p.returnPct;
 const priced=p.mark?`${fix(p.mark.price)}<small>${p.mark.time||p.mark.date.slice(5)+(p.mark.reference?' 无成交参考':' 收盘')}</small>`:'—';
 const actions=legacy?`<button class="blue" data-opening="${p.id}">补录股数</button><button class="muted" data-remove="${p.id}">移除</button>`:
   `<button class="blue" data-buy="${p.id}">买入</button><button class="blue" data-sell="${p.id}">卖出</button>`;
 return `<tr><td><b>${esc(p.name)}</b><small>${code(p.id)} · ${p.bought}</small>${p.review?`<small>第 20 日复核 ${p.review}</small>`:''}</td>
 <td data-label="持有 / 可卖">${legacy?'<span class="muted">待补录</span>':p.qty+'<small>可卖 '+p.available+'</small>'}</td>
 <td data-label="每股成本">${p.cost}<small>${legacy?'':cashText(p.basis)+' 元'}</small></td>
 <td data-label="现价 / 市值">${priced}${!legacy&&p.value!=null?`<small>市值 ${cashText(p.value)}</small>`:''}</td>
 <td data-label="浮动盈亏"><b class="${color(p.floating)}">${profitText(p.floating)}</b>${ratio!=null?`<small class="${color(ratio)}">${pct(ratio)}</small>`:''}</td>
 <td data-label="已实现盈亏" class="${color(p.realized)}">${profitText(p.realized)}</td>
 <td data-label="止盈 / 止损"><span class="up">${fix(p.upper)}</span><small class="down">${fix(p.lower)}</small></td>
 <td>${actions}</td></tr>`;
}
function ledgerPanel(trades){
 const stocks=new Map(trades.map(t=>[t.id,t.name]));
 if(!stocks.has(tradeFilter))tradeFilter='';
 const shown=trades.filter(t=>!tradeFilter||t.id===tradeFilter);
 const subtotal=shown.reduce((sum,t)=>sum+Math.round(t.pnl*100),0)/100;
 return `<section class="surface list positionList ledger">
 <div class="listhead"><h2>交易明细 <span class="muted">${shown.length} 笔</span></h2>
 ${trades.length?`<select id="tradeFilter" aria-label="按股票筛选交易"><option value="">全部股票</option>${[...stocks].map(([id,n])=>`<option value="${id}" ${id===tradeFilter?'selected':''}>${esc(n)} ${code(id)}</option>`).join('')}</select>`:''}</div>
 ${tradeFilter?`<p class="tradeHint">该股累计已实现盈亏 <b class="${color(subtotal)}">${profitText(subtotal)} 元</b></p>`:''}
 ${shown.length?`<div class="scroll"><table><thead><tr><th>股票 / 成交日</th><th>方向</th><th>成交价</th><th>股数</th><th>成交额</th><th>税费</th><th>本笔盈亏</th><th>剩余股数 / 成本</th><th>操作</th></tr></thead>
 <tbody>${shown.slice(0,tradeLimit).map(t=>`<tr>
 <td><b>${esc(t.name)}</b> ${code(t.id)}<small>${t.date}</small></td>
 <td data-label="方向"><b class="${t.side==='sell'?'down':t.side==='buy'?'up':'muted'}">${tradeLabels[t.side]}</b></td>
 <td data-label="成交价">${t.price}</td><td data-label="股数">${t.qty}</td><td data-label="成交额">${cashText(t.amount)}</td>
 <td data-label="税费">${cashText(t.fee)}</td><td data-label="本笔盈亏" class="${color(t.pnl)}">${profitText(t.pnl)}</td>
 <td data-label="剩余股数 / 成本">${t.balance}<small>${t.avgCost??'已清仓'}</small></td>
 <td><button class="blue" data-correct="${t.key}">更正</button><button class="muted" data-void="${t.key}">撤销</button></td></tr>`).join('')}</tbody></table></div>
 ${shown.length>tradeLimit?'<button id="moreTrades" class="blue">加载更多交易</button>':''}`:'<p class="tradeHint">登记买入和卖出后，可在这里查看每笔成交、税费和盈亏。清仓后仍保留记录。</p>'}</section>`;
}
function signalPanel(rows,active,mark){
 if(!portfolio.technicalEnabled||!rows.length)return '';
 const notes=rows.map(p=>{
   const latest=Object.values(p.signals||{}).sort((a,b)=>b.at.localeCompare(a.at))[0];
   const s=p.technical;
   if(!s&&!latest)return '';
   const style=s?.kind==='sell'?'down':s?.kind==='add'?'up':'blue';
   return `<article><div><b>${esc(p.name)}</b> <span class="${style}">${esc(s?.label||'休市')}</span></div>
    <div>${s?`<p>${esc(s.reason)}</p><small>${esc(s.detail||'')}</small>`:''}
    ${latest?`<small>最近提醒 · ${esc(latest.quoteTime.replace('T',' '))} · ${esc(latest.label)} · ${mark[latest.state]}</small>`:''}</div></article>`;
 }).join('');
 return `<section class="surface list positionList intradaySignals"><div class="listhead"><h2>持仓技术信号</h2><span class="muted">5 分钟线 · 量价与 MACD</span></div>
 ${notes||'<p class="tradeHint">交易时段内自动检查，上午 09:35、下午 13:05 起使用本时段已收完的 K 线。</p>'}
 <p class="tradeHint">${active?'成交量与前 5 个交易日同一时段比较。':''}卖出、持有、继续买入分别按每股每日一次推送。大盘暂停开仓时不提示加仓。</p></section>`;
}
let reviewTab='',shock=3,roundWindow=20;
const weightText=n=>Number.isFinite(n)?fix(n,1)+'%':'—';
function reviewLines(r){
 const missing=r.lines.filter(x=>x.reason).length;
 return `<p>按当日贡献从低到高排列 · 前收盘日 ${r.previousDate||'暂缺'} · 已扣已录税费${missing?' · '+missing+' 只数据不全，暂不合计':''}</p>
 <div class="prLine prHead"><span>股票 / 市值占比</span><span>当日贡献（元）</span><span>距止损线</span><span>到线回撤（元）</span></div>
 ${r.lines.map(x=>`<div class="prLine"><span><b>${esc(x.name)}</b><small>${x.closed?'当日清仓':weightText(x.weight)+' · '+esc(x.sector||'行业未知')}${x.locked?' · 锁定 '+x.locked+' 股':''}</small></span>
 <span class="${color(x.pnl)}">${profitText(x.pnl)}${x.reason?'<small>'+esc(x.reason)+'</small>':''}</span>
 <span>${x.distance==null?'—':weightText(Math.max(0,x.distance))}${x.status?'<small class="'+(x.distance<=0?'down':'up')+'">'+x.status+'</small>':''}</span>
 <span>${cashText(x.toStop)}</span></div>`).join('')||'<p>当天无持仓或成交。</p>'}
 <p>当日贡献 = 现市值 − 前收盘持股市值 + 卖出额 − 买入额 − 当日税费。未计分红送转。到线回撤按现价跌至原止损线估算，已达线的部分记 0，仍可能继续亏损。未考虑跳空、滑点与卖出限制。</p>`;
}
function reviewGroups(r){
 if(!r.groups.length)return '<p>需要完整的同日持仓市值才能计算集中度。</p>';
 return `<div class="prControl"><span>单个行业下跌，其他持仓不变</span>${[1,3,5,10].map(n=>`<button data-shock="${n}" aria-pressed="${n===shock}">−${n}%</button>`).join('')}</div>
 ${r.groups.map(g=>`<div class="prGroup"><span><b>${esc(g.name||'行业未知')}</b><small>${esc(g.names.join('、'))}</small></span><span><b>${weightText(g.weight)}</b><i><em style="width:${g.weight}%"></em></i></span><span class="down">${g.name?profitText(-Math.round(g.value*shock)/100)+' 元':'—'}</span></div>`).join('')}
 <p>行业取自 ${r.sectorDate} 东方财富本地快照。占比按持股市值计算，不含现金。逐行模拟该行业单独下跌的影响，未知行业不做推算。</p>`;
}
function reviewRounds(all){
 if(!all.length)return '<p>清仓后会在这里显示完整买卖记录。分批卖出计入同一轮。</p>';
 const rounds=all.slice(0,roundWindow||all.length),wins=rounds.filter(t=>t.profit>0),losses=rounds.filter(t=>t.profit<0);
 const total=items=>items.reduce((s,t)=>s+Math.round(t.profit*100),0)/100;
 const gain=total(wins),loss=-total(losses);
 return `<div class="prControl">${[20,50,0].map(n=>`<button data-rounds="${n}" aria-pressed="${n===roundWindow}">${n?'近 '+n+' 轮':'全部'}</button>`).join('')}</div>
 <p>${rounds.length} 轮 · ${wins.length} 盈 / ${losses.length} 亏 / ${rounds.length-wins.length-losses.length} 平 · 胜率 ${weightText(wins.length*100/rounds.length)} · 平均盈亏比 ${gain&&loss?fix(gain/wins.length/(loss/losses.length)):'—'} · 净盈亏 <b class="${color(total(rounds))}">${profitText(total(rounds))} 元</b></p>
 <div class="prRounds">${rounds.map(t=>`<div class="prGroup"><span><b>${esc(t.name)}</b><small>${t.opening?'期初 · ':''}${t.start} 至 ${t.end}</small></span><span>${t.count} 笔<small>费用 ${cashText(t.fees)}</small></span><span class="${color(t.profit)}">${profitText(t.profit)} 元</span></div>`).join('')}</div>
 <p>从建仓到清仓算一轮，未清仓的部分卖出不计入。期初按补录成本起算。胜率含持平轮次，平均盈亏比为平均盈利除以平均亏损绝对值，样本缺一侧时留空。</p>`;
}
function portfolioPanel({review:r,reviewError}){
 if(!r)return reviewError?'<p class="warning">'+esc(reviewError)+'</p>':'';
 if(!r.lines.length&&!r.rounds.length)return '';
 const open=r.lines.filter(x=>!x.closed),leaders=open.filter(x=>x.weight>0).sort((a,b)=>b.weight-a.weight);
 const breached=open.filter(x=>x.distance!=null&&x.distance<=0).length;
 const incomplete=r.lines.filter(x=>x.reason).length;
 const largestSector=r.groups.find(g=>g.name);
 const panes={day:'盈亏明细',risk:'行业压力测试',rounds:'清仓复盘'};
 const content=reviewTab==='day'?reviewLines(r):reviewTab==='risk'?reviewGroups(r):reviewTab==='rounds'?reviewRounds(r.rounds):'';
 return `<section class="surface prPanel" id="portfolioReview"><div class="prTop"><h2>持仓复盘</h2><span>${r.day} · 按持股市值计算</span>${breached?'<strong class="down">'+breached+' 只已到止损线</strong>':''}</div>
 <div class="prStats"><div>当日盈亏（元）<b class="${color(r.daily)}">${profitText(r.daily)}</b></div>
 <div>最大持仓${leaders.length?' · '+esc(leaders[0].name):''}<b>${weightText(leaders[0]?.weight)}</b></div>
 ${open.length>3?'<div>前三只合计占比<b>'+weightText(r.topWeight)+'</b></div>':'<div>最大已知行业'+(largestSector?' · '+esc(largestSector.name):'')+'<b>'+weightText(largestSector?.weight)+'</b></div>'}
 <div>到止损线回撤（元）<b>${open.length?cashText(r.toStop):'—'}</b></div></div>
 ${incomplete?'<p class="prNote">'+incomplete+' 只股票缺少当日计算数据，盈亏合计暂缺。展开盈亏明细查看原因。</p>':''}
 <div class="prControl">${Object.entries(panes).map(([k,v])=>`<button data-pr="${k}" aria-expanded="${reviewTab===k}" aria-controls="prDetails">${v} ${reviewTab===k?'−':'+'}</button>`).join('')}</div>
 <div id="prDetails" ${content?'':'hidden'}>${content}</div></section>`;
}
function paintPositions(){
 const {active,bound,rows,lastCheck,warning,trades,summary:s,revision}=portfolio;
 const area=$('#portfolio');if(!area)return;
 if(!s){area.innerHTML='<p class="warning">请重启本机看板服务以使用交易记录。</p>';return}
 $('#newPosition').disabled=false;
 const records=rows.flatMap(p=>['profit','loss'].filter(k=>p[k]).map(k=>({...p[k],id:p.id,name:p.name,side:k}))).sort((a,b)=>b.at.localeCompare(a.at));
 const mark={sent:'飞书已接收',failed:'发送失败，触发持续时重试',unknown:'未确认送达，请检查群消息'};
 const status=!rows.length?'暂无持仓':active?'盘中检查中':'非监控时段';
 const markup=`<section class="surface pnlSummary"><div class="stats">
 ${[['持仓市值',s.value],['浮动盈亏',s.floating],['累计已实现盈亏',s.realized],['累计总盈亏',s.total]].map(([label,n],i)=>`<div><span>${label}（元）</span><b class="${i?color(n):''}">${i?profitText(n):cashText(n)}</b></div>`).join('')}</div>
 <div class="monitorLine"><span>${ico('chart',17)} ${status}${active&&lastCheck?' · '+esc(lastCheck.slice(11)):''}</span><span>每 15 秒检查 · 止盈 +10% / 止损 −5%</span><button class="link" data-action="feishu">飞书${bound?'已绑定':'未绑定'} ${ico('arrow',14)}</button></div></section>
 ${s.missing||s.unpriced?`<p class="warning">${s.missing?s.missing+' 只原持仓待补录股数。':''}${s.unpriced?s.unpriced+' 只持仓暂无有效估值。':''}市值、浮动盈亏和总盈亏待数据齐全后显示。</p>`:''}
 ${!bound?'<p class="warning">飞书尚未绑定，无法发送持仓提醒。</p>':''}${warning&&active?`<p class="warning">${esc(warning)}</p>`:''}
 ${portfolioPanel(portfolio)}
 <div class="surface list positionList"><div class="listhead"><h2>我的持仓 <span class="muted">${rows.length} 只</span></h2><span class="muted">手动记账 · 单位为元、股</span></div>
 ${!rows.length?`<div class="empty"><span class="signal blue">${ico('target',32)}</span><h2>${trades.length?'当前已清仓':'还没有登记持仓'}</h2><p>按已成交的价格和股数记账，自动计算成本、盈亏与提醒价。</p><button class="primary" id="firstPosition">登记买入</button></div>`:`<div class="scroll"><table><thead><tr><th>股票 / 最近买入</th><th>持有 / 可卖</th><th>每股成本</th><th>现价 / 市值</th><th>浮动盈亏</th><th>已实现盈亏</th><th>止盈 / 止损</th><th>操作</th></tr></thead><tbody>${rows.map(holdingRow).join('')}</tbody></table></div>`}</div>
 ${signalPanel(rows,active,mark)}
 ${rows.length?`<section class="surface list positionList unlockBox"><div class="listhead"><h2>持仓解禁日历</h2><a href="#unlocks" class="link">查看全市场 ${ico('arrow',14)}</a></div>${unlockSummary(rows.map(p=>p.id))}</section>`:''}
 ${ledgerPanel(trades)}
 ${rows.some(p=>p.signals)?`<section class="surface list positionList intradaySignals"><div class="listhead"><h2>技术提醒记录</h2><span class="muted">每类保留最近一次</span></div>
 ${rows.flatMap(p=>Object.values(p.signals||{}).map(r=>({...r,name:p.name}))).sort((a,b)=>b.at.localeCompare(a.at)).map(r=>`<article><div><b>${esc(r.name)}</b> · ${esc(r.label)}</div><div><p>${esc(r.reason)}</p><small>${esc(r.detail)}</small><small>${esc(r.quoteTime.replace('T',' '))} · 报价 ${fix(r.price)} 元 · ${mark[r.state]}</small></div></article>`).join('')}</section>`:''}
 ${records.length?`<div class="surface list positionList"><div class="listhead"><h2>最近触发记录</h2></div>${records.map(r=>`<div class="alertRow"><span class="${r.side==='profit'?'up':'down'}">${r.side==='profit'?'止盈':'止损'}</span><b>${esc(r.name)} · ${fix(r.price)} 元</b><span>${r.quoteTime.replace('T',' ')}</span><span>${mark[r.state]}</span></div>`).join('')}</div>`:''}
 <div class="surface positionNotes"><h3>记账与提醒规则</h3><p>按成交日期计算，同日按录入顺序。买入税费计入加权平均成本，卖出按比例结转成本并扣除卖出税费。累计总盈亏 = 已实现盈亏 + 浮动盈亏。未计未来卖出费用及分红送转。</p>
 <p>优先按当日有效报价估值，午休和收盘后可使用该时段末的报价，缺失时使用标明日期的收盘价。仅盘中有效报价触发飞书提醒，每股每日每个方向一次。需保持联网并运行服务，短暂触价可能漏报。</p>
 <p>交易记录加密保存在本机。不会向券商下单，飞书提醒不包含股数或交易明细。</p></div>`;
 if(area.innerHTML!==markup){
   const scrolls=[...area.querySelectorAll('.scroll')].map(el=>el.scrollLeft);
   const roundScroll=area.querySelector('.prRounds')?.scrollTop||0;
   area.innerHTML=markup;
   if(area.querySelector('.prRounds'))area.querySelector('.prRounds').scrollTop=roundScroll;
   area.querySelectorAll('.scroll').forEach((el,i)=>el.scrollLeft=scrolls[i]||0);
 }
 for(const button of area.querySelectorAll('.prControl button'))button.onclick=()=>{
   const {pr,shock:drop,rounds}=button.dataset;
   if(pr)reviewTab=reviewTab===pr?'':pr;
   if(drop)shock=Number(drop);
   if(rounds)roundWindow=Number(rounds);
   paintPositions();
   const selector=pr?'[data-pr="'+pr+'"]':drop?'[data-shock="'+drop+'"]':'[data-rounds="'+rounds+'"]';
   area.querySelector(selector)?.focus({preventScroll:true});
 };
 if($('#firstPosition'))$('#firstPosition').onclick=()=>editPosition();
 if($('#tradeFilter'))$('#tradeFilter').onchange=e=>{tradeFilter=e.target.value;tradeLimit=20;paintPositions()};
 if($('#moreTrades'))$('#moreTrades').onclick=()=>{tradeLimit+=20;paintPositions()};
 for(const side of ['opening','buy','sell'])area.querySelectorAll('[data-'+side+']').forEach(b=>b.onclick=()=>editPosition(rows.find(p=>p.id===b.dataset[side]),side));
 area.querySelectorAll('[data-correct]').forEach(b=>b.onclick=()=>{
   const t=trades.find(x=>x.key===b.dataset.correct);
   editPosition(t,t.side,t);
 });
 area.querySelectorAll('[data-void],[data-remove]').forEach(b=>b.onclick=async()=>{
   const t=trades.find(x=>x.key===b.dataset.void);
   const p=rows.find(x=>x.id===b.dataset.remove);
   if(!confirm(t?`撤销 ${t.name} ${t.date} 的${tradeLabels[t.side]}记录（${t.qty} 股）？后续持仓和盈亏将重新计算。`:`移除 ${p.name} 的原持仓并停止监控？此操作不记录卖出和盈亏。`))return;
   b.disabled=true;
   try{await positionsApi(t?{op:'void',key:t.key,id:t.id,revision}:{op:'remove',id:p.id,revision});notice(t?'已撤销并重新计算':'已移除原持仓')}
   catch(e){notice(e.message)}
   finally{await refreshPositions()}
 });
}
function editPosition(p,side='buy',original=null){
 const today=cnClock().slice(0,10),revision=portfolio.revision;
 const opening=side==='opening',selling=side==='sell';
 const title=original?'更正'+tradeLabels[side]+'记录':opening?'补录期初持仓':'登记'+tradeLabels[side];
 const hint=opening?'按原成本与买入日补录当时持有的股数，已含费用。期初记录之前的盈亏不计入。':
   original?'保存后将按日期重新计算后续交易和盈亏。':
   selling?`持有 ${p.qty} 股，今天可卖 ${p.available} 股。请按实际成交填写，清仓后保留交易明细。`:
   '只登记已成交的买入。税费可填佣金、印花税等费用合计，留空按 0 元计算。';
 dialog(title,`<form id="posForm" class="doc" method="post" autocomplete="off">
 <label>股票名称或代码<input id="posSymbol" placeholder="例如 600000 或 浦发银行" required maxlength="24" ${p?`value="${esc(p.name)} ${code(p.id)}" readonly`:''}></label><div id="posOptions" hidden></div>
 <div class="posPair"><label>${opening?'每股成本':'成交价'}（元）<input id="posCost" type="number" min="0.01" step="0.0001" max="999999.9999" required placeholder="每股价格" value="${original?.price??(opening?p.cost:'')}"></label>
 <label>${opening?'持仓':'成交'}股数（股）<input id="posQty" type="number" min="1" step="1" max="999999999" required placeholder="填写实际股数" value="${original?.qty??''}"></label></div>
 <div class="posPair"><label>${opening?'买入':'成交'}日期<input type="date" id="posDate" required max="${today}" value="${original?.date??(opening?p.bought:today)}"></label>
 <label>税费合计（元）<input id="posFee" type="number" min="0" max="999999999.99" step="0.01" placeholder="0.00" value="${original?.fee??''}" ${opening?'disabled':''}></label></div>
 <div class="posPreview"><div>${opening?'期初金额':'成交额'}（元）<b id="grossValue">—</b></div><div>${selling?'净收款':opening?'每股成本':'总支出'}（元）<b class="blue" id="netValue">—</b></div></div>
 <p>${hint} 仅记账，不会下单。</p>
 <div class="up" role="status" id="posError"></div><button class="primary">${original?'保存更正':opening?'保存期初持仓':'确认记录'+tradeLabels[side]}</button></form>`);
 const form=$('#posForm'),sym=$('#posSymbol'),cost=$('#posCost'),qty=$('#posQty'),fee=$('#posFee'),box=$('#posOptions'),error=$('#posError');let id=p?.id;
 const choose=s=>{id=s.id;sym.value=s.name+' '+code(id);box.hidden=true;cost.focus()};
 sym.oninput=()=>{
   const q=sym.value.trim().toLowerCase();id=null;box.hidden=!q;if(!q)return;
   const list=matchStocks(q,6);
   box.innerHTML=list.map(s=>`<button type="button">${esc(s.name)} ${fullCode(s.id)}</button>`).join('')||'<p>没有匹配的股票</p>';
   [...box.querySelectorAll('button')].forEach((b,i)=>b.onclick=()=>choose(list[i]));
 };
 sym.onkeydown=e=>{if(e.key==='Enter'&&!box.hidden){e.preventDefault();box.querySelector('button')?.click()}};
 const match=()=>{if(!id){const q=sym.value.trim().toLowerCase();id=db.stocks.find(s=>s.id===q||code(s.id)===q||s.name.toLowerCase()===q)?.id}box.hidden=true};
 cost.onfocus=match;
 function preview(){
   const valid=cost.validity.valid&&qty.validity.valid&&fee.validity.valid;
   const cents=valid?Number((BigInt(Math.round(+cost.value*10000))*BigInt(+qty.value)+50n)/100n):NaN;
   $('#grossValue').textContent=cashText(cents/100);
   $('#netValue').textContent=opening?(cost.value||'—'):cashText((cents+(selling?-1:1)*Math.round(+fee.value*100))/100);
 }
 form.oninput=preview;preview();
 form.onsubmit=async e=>{
  e.preventDefault();match();if(!id){error.textContent='请从列表中选择股票，或填写完整代码。';return}
  const btn=form.querySelector('.primary');if(btn.disabled)return;
  btn.disabled=true;
  try{
    await positionsApi({op:original?'correct':'trade',revision,id,key:original?.key,side,price:cost.value,qty:qty.value,fee:fee.value||0,date:$('#posDate').value});
    if(form.isConnected)$('#modal').close();
    tradeFilter='';tradeLimit=20;notice('已保存，持仓和盈亏已更新');await refreshPositions();
  }catch(e){error.textContent=e.message;btn.disabled=false}
 };
 (opening?qty:p?cost:sym).focus();
}
setInterval(()=>{if(view==='holdings'&&online&&!document.hidden&&!$('#modal').open)refreshPositions()},15000);
$('#modal').addEventListener('close',()=>{if(view==='holdings'&&online)refreshPositions()});
