const {positionsApi,showCheckpoints,holdings,cashText}=(()=>{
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
 <div id="nodeList"><div class="node-grid">${list}</div><p>三次买入评估仅核对前日精选，尾盘观察不替代正式选股。结果仅本机可见，不自动下单。</p></div>`;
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
let unlockKey="",unlockData,unlockPending,unlockExpiry=0;
function loadUnlocks(){
  if(unlockPending)return unlockPending;
  const today=cnClock().slice(0,10);
  if(unlockData?.start===today&&Date.now()<unlockExpiry)return Promise.resolve();
  unlockData=null;
  const key=unlockKey;
  unlockPending=api('unlocks',{}).then(data=>{
    if(key!==unlockKey)return;
    unlockData=data;unlockExpiry=Date.now()+(data.stale?60000:300000);
  }).catch(()=>{
    if(key!==unlockKey)return;
    unlockData={start:today,failed:true};unlockExpiry=Date.now()+60000;
  }).finally(()=>{if(key===unlockKey)unlockPending=null});
  return unlockPending;
}
function unlockNote(){
  const d=unlockData;
  if(!d)return '正在核对限售股解禁安排…';
  if(d.failed||!d.updated||!d.end)return '解禁数据暂不可用，请稍后重试。';
  return `${d.stale?'更新失败，显示缓存 · ':''}${esc(d.start)} 至 ${esc(d.end)} · ${esc(d.source)} ${esc(d.updated.slice(11,16))} · 占比按解禁前流通市值计算`;
}
function unlockPercent(e){
  return e.percent==null?'待核实':e.percent>0&&e.percent<0.01?'&lt;0.01%':fix(e.percent)+'%';
}
function unlockShares(e){
  if(e.shares==null)return '待核实';
  return e.shares>=1e8?fix(e.shares/1e8)+' 亿股':e.shares>=10000?fix(e.shares/10000)+' 万股':e.shares+' 股';
}
function unlockSource(e){
  return `<a href="https://data.eastmoney.com/dxf/q/${code(e.id)}.html" target="_blank" rel="noopener noreferrer">核对批次 ↗</a>`;
}
function unlockSummary(ids){
  const rows=unlockData?.events?.filter(e=>ids.includes(e.id));
  const text=rows?.map(e=>`<div class="unlockLine"><b>${labelStock(e.id)}</b><time>${esc(e.day)}</time><span>${unlockShares(e)} · ${unlockPercent(e)}</span><span>${esc(e.type)}</span>${unlockSource(e)}</div>`).join('');
  const none=rows&&!rows.length&&unlockData.updated&&!unlockData.stale?'本期未查到匹配的解禁安排。':'';
  return `${text||''}<p class="lab-note">${none}${unlockNote()}${rows?.length?'。解禁不代表股东会卖出。':''}</p>`;
}

function holdings(){
 $('#stale').innerHTML='';
 $('#content').innerHTML=`<div class="heading"><div class="line"><h1>持仓监控</h1></div><button id="newPosition" class="primary" disabled>${ico('plus',17)} 登记买入</button></div><section id="portfolio" aria-live="polite"></section><section class="surface checkpoints" id="checkpoints"></section>`;
 showCheckpoints();
 if(!online){$('#portfolio').innerHTML='<div class="surface empty">离线快照不含持仓信息。请双击「启动看板.cmd」使用盘中监控。</div>';return}
 $('#newPosition').onclick=()=>editPosition();refreshPositions();
}
async function refreshPositions(){
 const version=++positionsVersion,area=$('#portfolio');if(!area)return;
 try{
  const data=await positionsApi({op:'status'});
  if(!area.isConnected||positionsVersion!==version)return;
  portfolio=data;showCheckpoints(data.checkpoints);
  const key=data.rows.map(p=>p.id).sort().join(',');
  if(key!==unlockKey){unlockKey=key;unlockData=null;unlockPending=null}
  paintPositions();
  if(data.rows.length&&(!unlockData||Date.now()>=unlockExpiry||unlockData.start!==cnClock().slice(0,10)))void loadUnlocks().then(()=>{
    if(view==='holdings'&&area.isConnected&&version===positionsVersion)paintPositions();
  });
 }catch(e){if(area.isConnected&&positionsVersion===version){showCheckpoints({warning:'连接中断，无法确认节点状态。'});$('#newPosition').disabled=true;area.rendered=null;area.innerHTML=`<div class="warning">${esc(e.message==='Failed to fetch'?'未连接到监控服务，请重新启动看板。':e.message)}</div>`}}
}
const moneyFormat=new Intl.NumberFormat('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
const cashText=n=>Number.isFinite(n)?moneyFormat.format(n):'—';
const profitText=n=>n>0?'+'+cashText(n):cashText(n);
const tradeLabels={opening:'期初',buy:'买入',sell:'卖出'};
const tradeLabel=t=>t.side==='buy'&&t.balance===t.qty?'建仓':tradeLabels[t.side];
let tradeFilter='',tradeLimit=20;
function holdingRow(p,dailyRealized){
 const legacy=p.qty==null;
 const ratio=legacy?(p.mark?(p.mark.price/p.cost-1)*100:null):p.returnPct;
 const priced=p.mark?`${fix(p.mark.price)}<small>${p.mark.cached?'暂估 ':''}${p.mark.time||p.mark.date.slice(5)+(p.mark.reference?' 无成交参考':' 收盘')}</small>${p.mark.source?'<small>'+esc(p.mark.source)+'</small>':''}`:'—';
 const actions=legacy?`<button class="blue" data-opening="${p.id}">补录股数</button><button class="muted" data-remove="${p.id}">移除</button>`:
   `<button class="blue" data-buy="${p.id}">买入</button><button class="blue" data-sell="${p.id}">卖出</button>`;
 return `<tr><td><button class="stocklink" data-action="stock" data-id="${p.id}">${esc(p.name)}</button><small>${code(p.id)} · ${p.bought}</small>${p.review?`<small>第 20 日复核 ${p.review}</small>`:''}</td>
 <td data-label="持有 / 可卖">${legacy?'<span class="muted">待补录</span>':p.qty+'<small>可卖 '+p.available+'</small>'}</td>
 <td data-label="每股成本">${p.cost}<small>${legacy?'':cashText(p.basis)+' 元'}</small></td>
 <td data-label="现价 / 市值">${priced}${!legacy&&p.value!=null?`<small>市值 ${cashText(p.value)}</small>`:''}</td>
 <td data-label="浮动盈亏"><b class="${color(p.floating)}">${profitText(p.floating)}</b>${ratio!=null?`<small class="${color(ratio)}">${pct(ratio)}</small>`:''}</td>
 <td data-label="当日实现盈亏" class="${color(dailyRealized)}">${profitText(dailyRealized)}</td>
 <td data-label="累计已实现盈亏" class="${color(p.realized)}">${profitText(p.realized)}</td>
 <td data-label="止盈 / 止损"><span class="up">${fix(p.upper)}</span><small class="down">${fix(p.lower)}</small></td>
 <td>${actions}</td></tr>`;
}
function ledgerPanel(trades){
 const stocks=new Map(trades.map(t=>[t.id,t.name]));
 if(!stocks.has(tradeFilter))tradeFilter='';
 const shown=trades.filter(t=>!tradeFilter||t.id===tradeFilter);
 const subtotal=shown.reduce((sum,t)=>sum+Math.round(t.pnl*100),0)/100;
 return `<section class="surface list positionList ledger">
 <div class="listhead"><h2>${tradeFilter?`筛选结果 · ${shown.length} 笔`:'成交记录'}</h2>
 ${trades.length?`<select id="tradeFilter" aria-label="按股票筛选交易"><option value="">全部股票</option>${[...stocks].map(([id,n])=>`<option value="${id}" ${id===tradeFilter?'selected':''}>${esc(n)} ${code(id)}</option>`).join('')}</select>`:''}</div>
 ${tradeFilter?`<p class="tradeHint">该股累计已实现盈亏 <b class="${color(subtotal)}">${profitText(subtotal)} 元</b></p>`:''}
 ${shown.length?`<div class="scroll"><table><thead><tr><th>股票 / 成交日</th><th>方向</th><th>成交价</th><th>股数</th><th>成交额</th><th>税费</th><th>本笔盈亏</th><th>剩余股数 / 成本</th><th>操作</th></tr></thead>
 <tbody>${shown.slice(0,tradeLimit).map(t=>`<tr>
 <td><b>${esc(t.name)}</b> ${code(t.id)}<small>${t.date}</small></td>
 <td data-label="方向"><b class="${t.side==='sell'?'down':t.side==='buy'?'up':'muted'}">${tradeLabel(t)}</b></td>
 <td data-label="成交价">${t.price}</td><td data-label="股数">${t.qty}</td><td data-label="成交额">${cashText(t.amount)}</td>
 <td data-label="税费">${cashText(t.fee)}</td><td data-label="本笔盈亏" class="${color(t.pnl)}">${profitText(t.pnl)}</td>
 <td data-label="剩余股数 / 成本">${t.balance}<small>${t.avgCost??'已清仓'}</small></td>
 <td><button class="blue" data-correct="${t.key}">更正</button><button class="muted" data-void="${t.key}">撤销</button></td></tr>
 ${t.reason?`<tr class="tradeReason"><td colspan="9"><span class="muted">操作理由</span> <span>${esc(t.reason)}</span></td></tr>`:''}`).join('')}</tbody></table></div>
 ${shown.length>tradeLimit?'<button id="moreTrades" class="blue">加载更多交易</button>':''}`:'<p class="tradeHint">登记买入和卖出后，可在这里查看每笔成交、税费和盈亏。清仓后仍保留记录。</p>'}</section>`;
}
function signalPanel(rows,active,mark){
 if(!portfolio.technicalEnabled||!rows.length)return '';
 const notes=rows.map(p=>{
   const latest=Object.values(p.signals||{}).sort((a,b)=>b.at.localeCompare(a.at))[0];
   const s=p.technical;
   if(!s&&!latest)return '';
   const style=s?.kind==='sell'?'down':'blue';
   return `<article><div><b>${esc(p.name)}</b> <span class="${style}">${esc(s?.label||'休市')}</span></div>
    <div>${s?`<p>${esc(s.reason)}</p><small>${esc(s.detail||'')}</small>`:''}
    ${latest?`<small>最近提醒 · ${esc(latest.quoteTime.replace('T',' '))} · ${esc(latest.label)} · ${mark[latest.state]}</small>`:''}</div></article>`;
 }).join('');
 return `<section class="surface list positionList intradaySignals"><div class="listhead"><h2>持仓技术信号</h2><span class="muted">5 分钟线 · 量价与 MACD</span></div>
 ${notes||'<p class="tradeHint">交易时段内自动检查，上午 09:35、下午 13:05 起使用本时段已收完的 K 线。</p>'}
 <p class="tradeHint">${active?'成交量与前 5 个交易日同一时段比较。':''}卖出、持有、技术观察各按每股每日一次推送。缺少账户总资产时，仓位额度待核验。</p></section>`;
}
let reviewTab='',roundWindow=20;
const weightText=n=>Number.isFinite(n)?fix(n,1)+'%':'—';
const morningTime=t=>t?esc(String(t).replace('T',' ')):'待核实';
function morningLink(url,label){
 if(!/^https?:\/\//i.test(url)||!URL.canParse(url))return label+'待核实';
 const link=new URL(url);
 if(link.username||link.password)return label+'待核实';
 return `<a href="${esc(link.href)}" target="_blank" rel="noopener noreferrer">${label} ↗</a>`;
}
function morningEvent(e,stock,key){
 const fields=[['机构表述',e.view],['影响假设',e.hypothesis],['业务及利润',e.impact],['支持证据',e.support],['反向证据',e.counter],
  ['价格反映',e.priced],['置信度',e.confidence],['研究建议',e.advice],['失效条件',e.invalid],['下一观察点',e.next]];
 const verified=e.verified===true&&!e.clue;
 return `<details class="morningEvent" id="${key}"><summary>${verified?'正文已核验 · '+esc(e.kind||'待核实'):'线索待核实'} · ${esc(e.scope||'待核实')} · ${esc(e.title)}</summary>
 <p>${stock} · ${esc(e.source||'来源待核实')} · ${morningLink(e.url,'原文')}</p>
 <p class="muted">北京时间 · 发布 ${morningTime(e.publishedAt)} · 公告日期 ${morningTime(e.date)} · 抓取 ${morningTime(e.fetchedAt)}
 ${e.observedAt||e.observedUrl?` · 索引可见 ${morningTime(e.observedAt)} · ${morningLink(e.observedUrl,'索引')}`:''}</p>
 <dl>${fields.map(([label,value])=>`<dt>${label}</dt><dd>${esc(value??'待核实')}</dd>`).join('')}</dl></details>`;
}
function morningStock(r,key){
 const stock=esc(r.name)+' '+esc(code(r.id));
 if(r.pending)return `<tbody data-stock="${esc(r.id)}"><tr class="morningPending"><td><b>${stock}</b></td>
 <td data-label="持有 / 可卖">${esc(r.qty??'—')} / ${esc(r.available??'—')}<small>成本 ${esc(r.cost??'—')}</small></td>
 <td colspan="6" class="muted">${esc(r.pending)}</td></tr></tbody>`;
 const pnl=n=>`<span class="${color(n)}">${profitText(n)}</span>`;
 return `<tbody data-stock="${esc(r.id)}"><tr>
 <td><b>${stock}</b><small>持股市值占比 ${weightText(r.weight)}</small></td>
 <td data-label="持有 / 可卖">${esc(r.qty??'—')} / ${esc(r.available??'—')}<small>成本 ${esc(r.cost??'—')}</small></td>
 <td data-label="竞价参考价">${cashText(r.price)}<small>${morningTime(r.quoteTime?.slice(11))}${r.quoteSource?' · '+esc(r.quoteSource):''}</small></td>
 <td data-label="浮动盈亏">${pnl(r.floating)}</td>
 <td data-label="当日盈亏">${pnl(r.daily)}</td>
 <td data-label="当日 / 累计已实现">${pnl(r.dailyRealized)} / ${pnl(r.realized)}</td>
 <td data-label="消息结论">${esc(r.conclusion)}</td><td><b>${esc(r.advice)}</b></td></tr>
 <tr class="morningEvidence"><td colspan="8">${morningEvidence(r,stock,key)}</td></tr></tbody>`;
}
function morningEvidence(r,stock,key){
 return `<p><b>建议依据</b>　${esc(r.basis||'待核实')}</p><p><b>失效条件</b>　${esc(r.invalid||'待核实')}</p><p><b>下一观察点</b>　${esc(r.next||'待核实')}</p>
 <p class="muted">前收 ${cashText(r.previous)}（${morningTime(r.previousDate)}） · 止盈 / 止损 ${cashText(r.upper)} / ${cashText(r.lower)} · 已持有 ${esc(r.held??'—')} 个交易日</p>
 <p class="muted">${r.plan?`计划持有 ${esc(r.plan.days)} 个交易日 · 买入理由 ${esc(r.plan.reason)} · 认错条件 ${esc(r.plan.invalid)}`:'缺少核查时点的持仓计划'}</p>
 ${(r.events||[]).map((e,i)=>morningEvent(e,stock,key+'-'+i)).join('')}`;
}
function morningOverview(r){
 return `<p class="muted">北京时间 · 核查范围 ${morningTime(r.start)} 至 ${morningTime(r.cutoff)} · 生成 ${morningTime(r.generatedAt)}</p>
 ${r.summary?.length?`<div class="morningSummary">${r.summary.map(line=>'<p>'+esc(line)+'</p>').join('')}</div>`:''}
 ${r.missing?.length?`<p class="warning">待核实 · ${esc(r.missing.join('、'))}</p>`:''}`;
}
function morningDetails(r,prefix){
 return `${morningOverview(r)}
 ${r.rows.length?`<p class="muted">按核查时持仓展示，单位为元、股。竞价虚拟参考价仅用于估算，缺失项以「—」标示。建议仅供研究。</p>
 <div class="scroll"><table aria-label="盘前持仓核查"><thead><tr><th>股票</th><th>持有 / 可卖</th><th>竞价参考价</th><th>浮动盈亏</th><th>当日盈亏</th><th>当日 / 累计已实现</th><th>消息结论</th><th>研究建议</th></tr></thead>
 ${r.rows.map(row=>morningStock(row,prefix+esc(r.day)+'-'+esc(row.id))).join('')}</table></div>`:'<p>核查时没有持仓。</p>'}`;
}
function morningPanel(m){
 if(!m)return '';
 const r=m.report;
 const status={waiting:'等待核查',running:'核查中',closed:'休市',error:'核查异常',done:'已核查',changed:'持仓已变动'}[m.state]||'待核实';
 const title=`09:20 持仓消息核查 · ${status}`;
 const note=[m.message,m.nextDay&&'下一交易日 '+m.nextDay].filter(Boolean).map(esc).join(' · ');
 if(!r)return `<section id="morning" class="surface"><b>${title}</b> <span class="muted">${note}</span></section>`;
 const archive=m.archive?`<button class="link" id="morningHistory">查看${m.archive.replay?'历史回放':'原始报告'} · ${esc(m.archive.day)}</button>`:'';
 const list=portfolio.rows.length?morningOverview(r):morningDetails(r,'news-');
 return `<details class="surface homeMore morningReport" id="morning"><summary>${title} · 组合概览${r.missing?.length?' · 部分待核实':''}</summary>
 <div><p class="muted">${note}</p>${list}${archive}</div></details>`;
}
async function showMorningHistory({day,replay}){
 dialog((replay?'历史回放':'原始报告')+' · '+esc(day),'<div class="doc morningReport" id="morningArchive">正在读取…</div>',true);
 const area=$('#morningArchive');
 try{
   const r=await positionsApi({op:'morning-history',day});
   area.innerHTML='<p>以下为历史持仓，可能与当前持仓不同。</p>'+morningDetails(r,'archive-');
 }catch(e){area.textContent=e.message}
}
function reviewLines(r){
 const missing=r.lines.filter(x=>x.reason).length;
 return `<p>按当日贡献从低到高排列 · 前收盘日 ${r.previousDate||'暂缺'} · 已扣已录税费${missing?' · '+missing+' 只数据不全，暂不合计':''}</p>
 <div class="prLine prHead"><span>股票 / 市值占比</span><span>当日贡献（元）</span><span>距止损线</span><span>到线回撤（元）</span></div>
 ${r.lines.map(x=>`<div class="prLine"><span><b>${esc(x.name)}</b><small>${x.closed?'当日清仓':weightText(x.weight)+' · '+esc(x.sector||'行业未知')}${x.locked?' · 锁定 '+x.locked+' 股':''}</small></span>
 <span class="${color(x.pnl)}">${profitText(x.pnl)}${x.reason?'<small>'+esc(x.reason)+'</small>':''}<small>当日实现 <span class="${color(x.dailyRealized)}">${profitText(x.dailyRealized)}</span></small></span>
 <span>${x.distance==null?'—':weightText(Math.max(0,x.distance))}${x.status?'<small class="'+(x.distance<=0?'down':'up')+'">'+x.status+'</small>':''}</span>
 <span>${cashText(x.toStop)}</span></div>`).join('')||'<p>当天无持仓或成交。</p>'}
 <p>当日贡献 = 现市值 − 前收盘持股市值 + 卖出额 − 买入额 − 当日税费。未计分红送转。到线回撤按现价跌至原止损线估算，已达线的部分记 0，仍可能继续亏损。未考虑跳空、滑点与卖出限制。</p>`;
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
 const panes={day:'盈亏明细',rounds:'清仓复盘'};
 const content=reviewTab==='day'?reviewLines(r):reviewTab==='rounds'?reviewRounds(r.rounds):'';
 return `<section class="surface prPanel" id="portfolioReview"><div class="prTop"><h2>持仓复盘</h2><span>${r.day} · 按持股市值计算</span>${breached?'<strong class="down">'+breached+' 只已到止损线</strong>':''}</div>
 <div class="prStats"><div>当前持仓<b>${open.length} 只</b></div>
 <div>最大持仓${leaders.length?' · '+esc(leaders[0].name):''}<b>${weightText(leaders[0]?.weight)}</b></div>
 ${open.length>3?'<div>前三只合计占比<b>'+weightText(r.topWeight)+'</b></div>':'<div>最大已知行业'+(largestSector?' · '+esc(largestSector.name):'')+'<b>'+weightText(largestSector?.weight)+'</b></div>'}
 <div>到止损线回撤（元）<b>${open.length?cashText(r.toStop):'—'}</b></div></div>
 ${incomplete?'<p class="prNote">'+incomplete+' 只股票缺少当日计算数据，当日盈亏合计暂缺。展开盈亏明细查看原因。</p>':''}
 <div class="prControl">${Object.entries(panes).map(([k,v])=>`<button data-pr="${k}" aria-expanded="${reviewTab===k}" aria-controls="prDetails">${v} ${reviewTab===k?'−':'+'}</button>`).join('')}</div>
 <div id="prDetails" ${content?'':'hidden'}>${content}</div></section>`;
}
const holdingDecision={hold:'继续持有',exit:'不再持有'};
function planFields(plan,includeReason=true){
 return `${includeReason?`<label>买入理由<textarea id="planReason" maxlength="200" rows="2" required placeholder="当时为什么买入？哪些事实支持这个判断？">${esc(plan?.reason??'')}</textarea></label>`:''}
 <label>预期持有时间（交易日）<input type="number" id="planDays" min="1" max="9999" step="1" required placeholder="从本轮建仓日算起，例如 10" value="${plan?.days??''}"></label>
 <label>什么情况下承认自己判断错了？<textarea id="planInvalid" maxlength="200" rows="2" required placeholder="写下可核对的条件，例如收盘跌破前低，或核心订单取消">${esc(plan?.invalid??'')}</textarea></label>`;
}
function readHoldingPlan(reason){
 return {reason:reason.trim(),days:$('#planDays').valueAsNumber,invalid:$('#planInvalid').value.trim()};
}
function holdingPeriod(o){
 const days=o.plan?.days;
 return `已持有 ${o.held} 个交易日${days?' · 计划 '+days+' 日':''}${days&&o.held>=days?` <b class="up">${o.held===days?'到期复核':'超期 '+(o.held-days)+' 日'}</b>`:''}`;
}
function tradeBrief(t){
 const side=t.side==='opening'?'期初补录':t.side==='buy'&&t.balance>t.qty?'加仓':tradeLabel(t);
 return `<time>${esc(t.date)}</time> <b>${side} ${t.qty} 股</b> × ${t.price} 元`;
}
function bulletinView(id){
 const feed=portfolio.bulletins,row=feed?.rows?.find(x=>x.id===id);
 const items=row?.items||[],archive=row?.archive||[],stamp=row?.at;
 const state={idle:'等待获取',loading:'正在更新',error:'获取失败'}[feed?.state];
 const issue=row?.error||state||(!row||!Array.isArray(row.items)||!stamp?'数据未取得':'');
 const counts=['利好线索','利空线索','待核实'].map(kind=>{
   const n=items.filter(item=>item.kind===kind).length;
   return n?`${kind} ${n}`:'';
 }).filter(Boolean).join(' / ');
 const status=archive.length?'当日历史线索':issue?state||'待核实':counts||'本次未匹配标题';
 return {status,html:`<b>盘中标题线索</b> <span class="muted">北京时间 · ${stamp?'获取 '+morningTime(stamp):'个股时间待核实'+(feed?.at?' · 批次 '+morningTime(feed.at):'')}</span>
 <p>${issue?esc(issue)+'，不能据此判断没有消息。':items.length?'仅按标题分类，未核验正文或实际影响。':'本次已查来源未匹配标题，不代表没有消息。'}</p>
 ${archive.length?'<p>以下为当日最后一次查询的历史标题，非实时核验结果。</p>':''}
 ${(archive.length?archive:items).map(item=>`<div class="holdingHeadline"><b class="${item.kind==='利好线索'?'up':item.kind==='利空线索'?'down':'muted'}">${esc(item.kind)}</b> ${esc(item.title)} <time>${morningTime(item.date)}</time> ${morningLink(item.url,'来源')}</div>`).join('')}`};
}
function holdingMorning(p){
 const morning=portfolio.morning,report=morning?.report;
 const row=report?.rows?.find(r=>r.id===p.id);
 const current=row&&!report.replay&&report.day===portfolio.asOf.slice(0,10)&&row.roundKey===p.observation.key;
 if(!current||row.pending){
   const status=esc(row?.pending||'本轮持仓待核查');
   return {status,html:`${status} · ${esc(morning?.message||'尚无可用核查结果')}`};
 }
 const status=esc(row.conclusion||'待核实');
 const missing=report.missing?.length?' · 组合有缺项，详见盘前概览':'';
 return {status,html:`<span class="muted">北京时间 · 截至 ${morningTime(report.cutoff)}${missing}</span>
 <p>${status} · 研究建议 ${esc(row.advice||'待核实')}</p>
 <p class="muted">竞价暂估 ${cashText(row.price)} 元 · ${morningTime(row.quoteTime)} ${esc(row.quoteSource||'')} · 持股市值占比 ${weightText(row.weight)} · 浮动盈亏 ${profitText(row.floating)} 元 · 当日盈亏 ${profitText(row.daily)} 元 · 当日 / 累计已实现 ${profitText(row.dailyRealized)} / ${profitText(row.realized)} 元</p>
 ${morningEvidence(row,esc(p.name)+' '+code(p.id),'news-'+esc(report.day)+'-'+esc(p.id))}`};
}
function verdictView(p){
 const v=p.verdict;
 if(!v?.action||!Array.isArray(v.evidence))return '<div class="muted">操作复核暂不可用，请先核对原计划和行情。</div>';
 return `<section class="holdingVerdict" aria-label="${esc(p.name)}持仓复核">
 <div><b>操作复核</b>　<strong class="blue">${esc(v.action)}</strong>　${esc(v.reason)}</div>
 <div><span class="muted">下一条件</span>　${esc(v.next)}</div>
 <div><span class="muted">失效条件</span>　${esc(v.invalid)}</div>
 <details id="verdict-${esc(p.id)}"><summary>复核依据 · ${esc(v.coverage||'行情待核实')}</summary>
 ${v.evidence.map(line=>`<div>${esc(line)}</div>`).join('')}
 <div class="muted">仅供复核，不自动下单。认错条件由本人确认。</div></details></section>`;
}
function holdingFocus(p,trades){
 const last=trades[0],morning=holdingMorning(p),news=bulletinView(p.id);
 const noTrade=p.qty==null?'期初股数待补录，暂无可核对的成交':'本轮成交记录待核实';
 return `<div class="holdingFocus" data-stock="${esc(p.id)}">
 <div class="holdingLast"><span class="muted">末笔操作</span> ${last?`${tradeBrief(last)} <span class="muted">当时理由</span> <span class="holdingReason">${esc(last.reason||'未记录')}</span>`:noTrade}</div>
 <details id="holding-${esc(p.id)}"><summary><b>操作记录与消息</b> · ${last?`本轮 ${trades.length} 笔`:'记录待补'}　盘前 ${morning.status}　盘中 ${news.status}</summary>
 <div class="holdingGrid"><div class="holdingTrades"><b>本轮操作</b> <span class="muted">按成交日倒序 · 同日按录入倒序</span>
 ${trades.map(t=>`<article>${tradeBrief(t)}<div class="holdingReason">当时理由 · ${esc(t.reason||'未记录')}${!t.reason&&t.key?` <button class="link" data-correct="${esc(t.key)}">补写理由</button>`:''}</div>
 <span class="muted">税费 ${cashText(t.fee)} 元 · 剩余 ${t.balance} 股${t.side==='sell'?` · 本笔盈亏 ${profitText(t.pnl)} 元`:''}</span></article>`).join('')||`<p>${noTrade}</p>`}</div>
 <div class="holdingNews"><div><b>盘前核查</b> ${morning.html}</div>
 <div class="holdingBulletins">${news.html}<p class="muted">正式服务交易日 09:30–18:00 约每 15 分钟查询东方财富。仅看最近 10 条中的近 7 日公告，不代表完整披露。</p></div></div></div></details>${verdictView(p)}</div>`;
}
function observationRow(p,trades){
 const o=p.observation,d=o.today;
 const sameEntry=trades.length===1&&trades[0].side!=='sell'&&trades[0].reason===o.plan?.reason;
 const summary=d?`<span class="muted">今日观察</span> <b class="${d.decision==='exit'?'up':'blue'}">${holdingDecision[d.decision]}</b> ${esc(d.reason)}`:
   o.plan?`${sameEntry?'':`<span class="muted">计划买入理由</span> ${esc(o.plan.reason)}<br>`}<span class="muted">认错条件</span> ${esc(o.plan.invalid)}`:'待补写买入理由、持有时间和认错条件';
 return `<tr class="holdingJournal"><td colspan="9">${holdingFocus(p,trades)}<div class="observeLine">
 <div class="muted">${holdingPeriod(o)}${!d&&o.lastDate?`<small>上次记录 ${o.lastDate}</small>`:''}</div>
 <div class="observeSummary">${summary}${technicalHint(p.id)}</div>
 <div class="observeActions"><a class="link" href="#desk-report-${p.id}">复核证据</a><a class="link" href="#desk-screen-${p.id}">单股条件</a><button class="blue" data-observe="${p.id}">${d?'修改今日观察':o.plan?'记录今日观察':'补写持仓计划'}</button>
 ${o.count?`<button class="muted" data-history="${p.id}">历史 ${o.count}</button>`:''}</div>
 </div></td></tr>`;
}
function editObservation(p){
 const {revision,asOf}=portfolio,date=asOf.slice(0,10),o=p.observation,d=o.today;
 const mark=p.mark,quote=mark?`${mark.date} ${mark.time||'收盘'} · ${fix(mark.price)} 元${mark.source?' · '+mark.source:''}${mark.cached||mark.reference?'（暂估）':''}`:'暂无有效报价';
 dialog(esc(p.name)+' · 持仓观察',`<form id="observationForm" class="doc" autocomplete="off">
 <p>本轮建仓 ${o.start} · ${holdingPeriod(o)}</p>
 <div class="planFields">${planFields(o.plan??{reason:o.initialReason})}</div>
 <h3>今日是否继续持有？ <small class="muted">${date}</small></h3>
 <div class="observeFacts">${esc(quote)}${p.technical?`<br>技术信号 · ${esc(p.technical.label)} · ${esc(p.technical.reason)}`:''}</div>
 <div class="observeChoice" role="radiogroup" aria-label="今日是否继续持有">${Object.entries(holdingDecision).map(([value,label])=>`<label><input type="radio" name="decision" value="${value}" required ${d?.decision===value?'checked':''}>${label}</label>`).join('')}</div>
 <label>今日判断理由<textarea id="dailyReason" maxlength="200" rows="3" required placeholder="买入依据还成立吗？认错条件是否触发？写下今天的证据。">${esc(d?.reason??'')}</textarea></label>
 <p>全部必填，每项文字最多 200 字。仅记录判断，不会卖出。当天可修改，次日重新判断。</p>
 <div class="up" role="status" id="observeError"></div><button class="primary">保存今日观察</button></form>`);
 const form=$('#observationForm'),btn=form.querySelector('.primary'),error=$('#observeError');
 form.onsubmit=async event=>{
   event.preventDefault();
   if(btn.disabled)return;
   btn.disabled=true;
   try{
     await positionsApi({op:'observe',revision,id:p.id,date,plan:readHoldingPlan($('#planReason').value),
       decision:form.elements.decision.value,reason:$('#dailyReason').value.trim()});
     if(form.isConnected)$('#modal').close();
     notice('已保存今日持仓观察');await refreshPositions();
   }catch(e){error.textContent=e.message;btn.disabled=false}
 };
}
function planSummary(plan){
 return `<div class="observePlan">买入理由 · ${esc(plan.reason)}<br>预期持有 · ${plan.days} 个交易日<br>认错条件 · ${esc(plan.invalid)}</div>`;
}
const samePlan=(a,b)=>a.reason===b.reason&&a.days===b.days&&a.invalid===b.invalid;
async function journalHistory(id){
 dialog('持仓观察历史','<div class="doc" id="journalHistory">正在读取…</div>');
 const area=$('#journalHistory');
 try{
   const {journals}=await positionsApi({op:'journals',id});
   area.innerHTML=journals.map(j=>{
     const active=portfolio.rows.some(p=>p.observation.key===j.key);
     return `<details ${id||journals.length===1?'open':''}><summary>${esc(j.name)} · ${j.start} 建仓 · ${active?'持仓中':'已归档'} · ${j.entries.length} 天</summary>
     ${planSummary(j.plan)}
     ${samePlan(j.initialPlan,j.plan)?'':`<details><summary>查看最初计划</summary>${planSummary(j.initialPlan)}</details>`}
     ${j.entries.map(e=>`<article><b>${e.date} · ${holdingDecision[e.decision]}</b><div>${esc(e.reason)}</div>
     ${samePlan(e.plan,j.plan)?'':`<details><summary>查看当日计划</summary>${planSummary(e.plan)}</details>`}</article>`).join('')}</details>`;
   }).join('')||'暂时没有观察记录';
 }catch(e){area.textContent=e.message}
}
function paintPositions(){
 const {active,bound,rows,lastCheck,warning,trades,summary:s,revision}=portfolio;
 const area=$('#portfolio');if(!area)return;
 if(!s){area.rendered=null;area.innerHTML='<p class="warning">请重启本机看板服务以使用交易记录。</p>';return}
 $('#newPosition').disabled=false;
 const mark={sent:'飞书已接收',failed:'发送失败，触发持续时重试',unknown:'未确认送达，请检查群消息'};
 const cached=rows.filter(p=>p.mark?.cached).length;
 const status=!rows.length?'暂无持仓':active?'有效报价 '+rows.filter(p=>p.quote).length+' / '+rows.length:'非监控时段';
 const review=portfolio.review,day=review?.day;
 const realizedById=new Map(review?.lines.map(x=>[x.id,x.dailyRealized]));
 const rounds=new Map(rows.map(p=>[p.id,{key:p.observation.key,trades:[]}]));
 for(const trade of trades){
   const round=rounds.get(trade.id);
   if(round&&trade.roundKey===round.key)round.trades.push(trade);
 }
 const pending=rows.filter(p=>!p.observation.today).length;
 const observationStatus=rows.length?` · ${portfolio.asOf.slice(0,10)===day?'今日':portfolio.asOf.slice(5,10)}观察${pending?' '+pending+' 只待记录':'已全部记录'}`:'';
 const stats=[
   ['持仓市值',s.value,rows.length+' 只持仓'],
   ['当日盈亏',review?.daily,day?day.slice(5)+' · 相对前收':'待核验'],
   ['当日实现盈亏',review?.dailyRealized,day?day.slice(5)+' · 卖出含清仓':'待核验'],
   ['浮动盈亏',s.floating,'剩余持股相对成本'],
   ['累计已实现盈亏',s.realized,'历次卖出含当日'],
   ['累计总盈亏',s.total,'浮动 + 累计已实现']
 ];
 const markup=`<section class="surface pnlSummary"><div class="stats">
 ${stats.map(([label,n,hint],i)=>`<div><span>${label}（元）</span><b class="${i?color(n):''}">${i?profitText(n):cashText(n)}</b><small>${esc(hint)}</small></div>`).join('')}</div>
 <div class="monitorLine"><span>${ico('chart',17)} ${status}${active&&lastCheck?' · '+esc(lastCheck.slice(11)):''}</span><span>每 15 秒检查 · 止盈 +10% / 止损 −5%</span><button class="link" data-action="feishu">飞书${bound?'已绑定':'未绑定'} ${ico('arrow',14)}</button></div></section>
 ${!active&&cached?'<p class="warning">'+cached+' 只仍用休市前报价暂估，持仓市值和盈亏待核验。</p>':''}
 ${s.missing||s.unpriced?`<p class="warning">${s.missing?s.missing+' 只原持仓待补录股数。':''}${s.unpriced?s.unpriced+' 只持仓暂无有效估值。':''}市值、浮动盈亏和总盈亏待数据齐全后显示。</p>`:''}
 ${!bound?'<p class="warning">飞书尚未绑定，无法发送持仓提醒。</p>':''}${warning&&active?`<p class="warning">${esc(warning)}${cached?`其中 ${cached} 只用 90 秒内最近有效价暂估盈亏。`:''}</p>`:''}
 ${morningPanel(portfolio.morning)}
 <div class="surface list positionList holdingsTable"><div class="listhead"><h2>我的持仓 <span class="muted">${rows.length} 只${observationStatus}</span></h2><span class="muted">${day?esc(day)+' · ':''}手动记账 · 元、股</span></div>
 ${!rows.length?`<div class="empty"><span class="signal blue">${ico('target',32)}</span><h2>${trades.length?'当前已清仓':'还没有登记持仓'}</h2><p>按实际成交登记后，可查看每笔理由、盈亏与持仓消息。</p><button class="primary" id="firstPosition">登记买入</button></div>`:`<div class="scroll"><table><thead><tr><th>股票 / 最近买入</th><th>持有 / 可卖</th><th>每股成本</th><th>现价 / 市值</th><th>浮动盈亏</th><th>当日实现盈亏</th><th>累计已实现盈亏</th><th>止盈 / 止损</th><th>操作</th></tr></thead>${rows.map(p=>`<tbody aria-label="${esc(p.name)}">${holdingRow(p,realizedById.get(p.id))}${observationRow(p,rounds.get(p.id).trades)}</tbody>`).join('')}</table></div>`}</div>
 ${portfolio.hasJournals?'<button class="link journalHistoryLink" data-history="">查看全部观察历史（含已清仓）</button>':''}
 ${portfolioPanel(portfolio)}
 ${signalPanel(rows,active,mark)}
 ${rows.length?`<section class="surface list positionList unlockBox"><div class="listhead"><h2>持仓解禁提醒</h2><span class="muted">未来 30 天</span></div>${unlockSummary(rows.map(p=>p.id))}</section>`:''}
 <details class="surface homeMore" id="ledgerDetails"><summary>全部交易与更正 · ${trades.length} 笔（含已清仓）</summary>${ledgerPanel(trades)}</details>
 <details class="surface homeMore" id="ledgerRules"><summary>记账与提醒规则</summary><div class="positionNotes"><p>按成交日期计算，同日按录入顺序。买入税费计入加权平均成本，卖出按比例结转成本并扣除卖出税费。</p>
 <p>浮动盈亏 = 剩余持股市值 − 剩余成本。当日实现盈亏只算所示交易日卖出的净盈亏，含已清仓股票。累计已实现盈亏包含历次卖出，已计入当日实现盈亏。</p>
 <p>累计总盈亏 = 浮动盈亏 + 累计已实现盈亏。当日盈亏反映相对前收的资产变化，不能再加上当日实现盈亏。未计未来卖出费用及分红送转。</p>
 <p>优先按当日有效报价估值，午休和收盘后可使用该时段末的报价，缺失时使用标明日期的收盘价。仅盘中有效报价触发飞书提醒，每股每日每个方向一次。需保持联网并运行服务，短暂触价可能漏报。</p>
 <p>交易记录加密保存在本机。不会向券商下单，飞书提醒不包含股数或交易明细。</p></div></details>`;
 if(area.rendered!==markup){
   const scrolls=[...area.querySelectorAll('.scroll')].map(el=>el.scrollLeft);
   const roundScroll=area.querySelector('.prRounds')?.scrollTop||0;
   const opened=[...area.querySelectorAll('details[open][id]')].map(d=>d.id);
   area.innerHTML=markup;area.rendered=markup;
   void attachEvidence(area);
   for(const id of opened)if(document.getElementById(id))document.getElementById(id).open=true;
   if(area.querySelector('.prRounds'))area.querySelector('.prRounds').scrollTop=roundScroll;
   area.querySelectorAll('.scroll').forEach((el,i)=>el.scrollLeft=scrolls[i]||0);
 }
 for(const button of area.querySelectorAll('.prControl button'))button.onclick=()=>{
   const {pr,rounds}=button.dataset;
   if(pr)reviewTab=reviewTab===pr?'':pr;
   if(rounds)roundWindow=Number(rounds);
   paintPositions();
   const selector=pr?'[data-pr="'+pr+'"]':'[data-rounds="'+rounds+'"]';
   area.querySelector(selector)?.focus({preventScroll:true});
 };
 if($('#firstPosition'))$('#firstPosition').onclick=()=>editPosition();
 if($('#morningHistory'))$('#morningHistory').onclick=()=>showMorningHistory(portfolio.morning.archive);
 area.querySelectorAll('[data-observe]').forEach(b=>b.onclick=()=>editObservation(rows.find(p=>p.id===b.dataset.observe)));
 area.querySelectorAll('[data-history]').forEach(b=>b.onclick=()=>journalHistory(b.dataset.history||undefined));
 if($('#tradeFilter'))$('#tradeFilter').onchange=e=>{tradeFilter=e.target.value;tradeLimit=20;paintPositions()};
 if($('#moreTrades'))$('#moreTrades').onclick=()=>{tradeLimit+=20;paintPositions()};
 for(const side of ['opening','buy','sell'])area.querySelectorAll('[data-'+side+']').forEach(b=>b.onclick=()=>editPosition(rows.find(p=>p.id===b.dataset[side]),side));
 area.querySelectorAll('[data-correct]').forEach(b=>b.onclick=()=>{
   const t=trades.find(x=>x.key===b.dataset.correct);
   editPosition(t,t.side,t);
   if(!t.reason)$('#posReason').focus();
 });
 area.querySelectorAll('[data-void],[data-remove]').forEach(b=>b.onclick=async()=>{
   const t=trades.find(x=>x.key===b.dataset.void);
   const p=rows.find(x=>x.id===b.dataset.remove);
   if(!confirm(t?`撤销 ${t.name} ${t.date} 的${tradeLabel(t)}记录（${t.qty} 股）？后续持仓和盈亏将重新计算。`:`移除 ${p.name} 的原持仓并停止监控？此操作不记录卖出和盈亏。`))return;
   b.disabled=true;
   try{await positionsApi(t?{op:'void',key:t.key,id:t.id,revision}:{op:'remove',id:p.id,revision});notice(t?'已撤销并重新计算':'已移除原持仓')}
   catch(e){notice(e.message)}
   finally{await refreshPositions()}
 });
}
function editPosition(p,side='buy',original=null){
 const today=cnClock().slice(0,10),revision=portfolio.revision;
 const opening=side==='opening',selling=side==='sell';
 const title=original?'更正'+tradeLabel(original)+'记录':opening?'补录期初持仓':'登记'+tradeLabels[side];
 const reasonHint=selling?'例如，跌破计划止损价，按计划退出':opening?'补充当时建仓的依据':
   p&&!original?'例如，回踩支撑位后企稳，按计划加仓':'记录建仓或买入的依据，以及何时重新评估';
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
 <label><span id="reasonTitle">操作理由</span> <span class="muted" id="reasonLimit">选填 · 最多 200 字</span><textarea id="posReason" rows="2" maxlength="200" placeholder="${reasonHint}">${esc(original?.reason??'')}</textarea></label>
 <fieldset id="entryPlan" class="planFields" hidden disabled>${planFields(null,false)}</fieldset>
 <div class="posPreview"><div>${opening?'期初金额':'成交额'}（元）<b id="grossValue">—</b></div><div>${selling?'净收款':opening?'每股成本':'总支出'}（元）<b class="blue" id="netValue">—</b></div></div>
 <p>${hint} 仅记账，不会下单。</p>
 <div class="up" role="status" id="posError"></div><button class="primary">${original?'保存更正':opening?'保存期初持仓':'确认记录'+tradeLabels[side]}</button></form>`);
 const form=$('#posForm'),sym=$('#posSymbol'),cost=$('#posCost'),qty=$('#posQty'),fee=$('#posFee'),box=$('#posOptions'),error=$('#posError');let id=p?.id;
 const entryPlan=$('#entryPlan'),reason=$('#posReason');
 function syncPlan(){
   const held=portfolio.rows.find(row=>row.id===id);
   const needed=!original&&!selling&&(opening?!held?.observation.plan:!held);
   entryPlan.hidden=entryPlan.disabled=!needed;
   reason.required=needed;
   $('#reasonTitle').textContent=needed?'买入理由':'操作理由';
   $('#reasonLimit').textContent=needed?'持仓计划必填 · 最多 200 字':'选填 · 最多 200 字';
 }
 syncPlan();
 const choose=s=>{id=s.id;sym.value=s.name+' '+code(id);box.hidden=true;syncPlan();cost.focus()};
 sym.oninput=()=>{
   const q=sym.value.trim().toLowerCase();id=portfolio.rows.find(row=>[row.id,code(row.id),row.name.toLowerCase()].includes(q))?.id;syncPlan();box.hidden=!q;if(!q)return;
   const list=matchStocks(q,6);
   box.innerHTML=list.map(s=>`<button type="button">${esc(s.name)} ${fullCode(s.id)}</button>`).join('')||'<p>没有匹配的股票</p>';
   [...box.querySelectorAll('button')].forEach((b,i)=>b.onclick=()=>choose(list[i]));
 };
 sym.onkeydown=e=>{if(e.key==='Enter'&&!box.hidden){e.preventDefault();box.querySelector('button')?.click()}};
 const match=()=>{if(!id){const q=sym.value.trim().toLowerCase();id=db.stocks.find(s=>s.id===q||code(s.id)===q||s.name.toLowerCase()===q)?.id}syncPlan();box.hidden=true};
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
    await positionsApi({op:original?'correct':'trade',revision,id,key:original?.key,side,price:cost.value,qty:qty.value,fee:fee.value||0,date:$('#posDate').value,
      reason:reason.value,plan:entryPlan.disabled?undefined:readHoldingPlan(reason.value)});
    if(form.isConnected)$('#modal').close();
    tradeFilter='';tradeLimit=20;notice('已保存，持仓和盈亏已更新');await refreshPositions();
  }catch(e){error.textContent=e.message;btn.disabled=false}
 };
 (opening?qty:p?cost:sym).focus();
}
setInterval(()=>{if(view==='holdings'&&online&&!document.hidden&&!$('#modal').open)refreshPositions()},15000);
$('#modal').addEventListener('close',()=>{if(view==='holdings'&&online)refreshPositions()});
return {positionsApi,showCheckpoints,holdings,cashText};
})();
