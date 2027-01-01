const {flowPage,flowCoverageText}=(()=>{
let flowField='inflow',flowState=null;
function flowCoverageText({samples,expected}){
  if(samples==null)return '资金采样待核验';
  return (samples<expected?'资金采样不足':'资金采样')+' '+samples+' / '+expected+' 次';
}
function flowPage(){
  $('#stale').innerHTML='';
  $('#content').innerHTML=`<div class="heading"><div class="line"><h1>主力资金</h1><span class="date">沪深京 A 股</span></div><a class="link" href="#stage-radar">行业资金雷达 ↗</a></div>
    <div id="flowStatus" role="status">${online?'正在读取盘中行情…':'离线页不采集盘中行情。请双击「启动看板.cmd」后打开「市场 → 主力资金」。'}</div>
    <div id="flowBoard"></div>`;
  flowState=null;
  if(online)void refreshFlow();
}
function flowMoney(n){
  if(!Number.isFinite(n))return '—';
  const abs=Math.abs(n);
  return abs>=1e8?fix(n/1e8)+' 亿':abs>=1e4?fix(n/1e4,1)+' 万':fix(n,0)+' 元';
}
function flowTable(rows,closing=false){
  const columns=['排名','股票','主力流入','主力净流入',...(closing?['收盘 / 涨跌']:['现价 / 涨跌','首次上榜','上榜次数','近 15 次趋势'])];
  return '<div class="scroll"><table><thead><tr>'+columns.map((t,i)=>'<th class="'+(i===(flowField==='inflow'?2:3)?'blue':'')+'">'+t+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>{
    const q=r.quote,id=r.id,diff=r.priorRank-r.rank;
    const move=closing||!r.rank?'':!r.priorRank?(r.hits===1?'新进':'回榜'):diff>0?'↑'+diff:diff<0?'↓'+(-diff):'持平';
    const trend=closing?[]:r.trend.slice(r.trend.lastIndexOf(null)+1);
    const line=trend.length>1?spark(trend,'flow-'+id):'—';
    const title=esc(r.name)+'<small>'+code(id)+'</small>';
    const symbol=lookup[id]?`<button data-action="stock" data-id="${id}" title="查看最近收盘资料">${title}</button> <a class="link" href="#desk-screen-${id}">核验</a>`:title;
    return `<tr><td><strong>${r.rank??'—'}</strong><small>${move}</small></td><td>${symbol}</td>
      <td class="${flowField==='inflow'?'flow-amount':''}">${flowMoney(q?.inflow)}</td><td class="${color(q?.net)} ${flowField==='net'?'flow-amount':''}">${flowMoney(q?.net)}</td>
      <td>${q?fix(q.price)+'<small class="'+color(q.pct)+'">'+pct(q.pct)+'</small>':'—'}</td>
      ${closing?'':`<td>${r.first}</td><td>${r.hits}</td><td class="flow-trend ${color(trend.at(-1)-trend[0])}">${line}</td>`}</tr>`;
  }).join('')+'</tbody></table></div>';
}
function paintFlow(){
  const {active,warning}=flowState,s=flowState.snapshot||flowState.close,board=$('#flowBoard');
  const coverage=flowState.coverage;
  $('#flowStatus').innerHTML=`<span>${s?.closing?'收盘资金榜 · 无盘中采样':active?'交易时段 · 每分钟采集':'非交易时段 · 暂停采集'}</span>${s?'　北京时间 '+s.at.replace('T',' ')+' · 有效报价 '+s.covered+' / '+s.total+' 只':''}${warning?'<p class="warning">'+esc(warning)+'</p>':''}`;
  if(coverage){
    const note=document.createElement('p');
    note.className=coverage.samples===coverage.expected?'muted':'warning';
    note.textContent=flowCoverageText(coverage)+' · 仅统计已结束的交易分钟，缺失时段不补算。';
    $('#flowStatus').append(note);
  }
  if(!s){board.innerHTML='<div class="surface empty">'+(active?'等待本交易日首轮有效行情':'今天暂无盘中记录')+'</div>';return}
  const rows=Object.values(s.tracked[flowField]);
  const top=rows.filter(r=>r.rank).sort((a,b)=>a.rank-b.rank),rest=rows.filter(r=>!r.rank).sort((a,b)=>b.hits-a.hits);
  const scrolls=[...board.querySelectorAll('.scroll')].map(e=>e.scrollLeft),open=board.querySelector('details')?.open;
  board.innerHTML=`<section class="surface flow-market">${s.market.map(q=>`<div><span>${esc(q.name)}</span><strong>${fix(q.price)} <small class="${color(q.pct)}">${pct(q.pct)}</small></strong><span>主力净流入 <b class="${color(q.net)}">${flowMoney(q.net)}</b></span></div>`).join('')}</section>
    <section class="surface list"><div class="listhead"><h2>资金前十</h2><div class="ranges">${['inflow','net'].map(f=>`<button data-flow="${f}" aria-pressed="${flowField===f}" class="${flowField===f?'active':''}">${f==='inflow'?'主力流入':'主力净流入'}</button>`).join('')}</div></div>
    ${top.length?flowTable(top,s.closing):'<p class="empty">本轮暂无符合条件的股票</p>'}</section>
    ${rest.length?'<details class="surface list" '+(open?'open':'')+'><summary>已出榜 · 继续跟踪 '+rest.length+' 只</summary>'+flowTable(rest)+'</details>':''}
    <p>东方财富 · 主力流入为当日超大单与大单买入额之和，扣除对应卖出额为净流入。按所选金额由高到低排名，仅统计正值。大单统计无法确认交易者身份。</p>
    <p>${s.closing?'仅显示已核对收盘价的盘后资金榜。当天缺少盘中采样，无法还原首次上榜时间、次数和趋势。':`根据 ${s.universeDate||db.date} 股票列表分批采集。首次上榜和次数按本机当天 ${s.samples} 次有效采集计算，趋势随榜单切换。`}点击股票查看收盘资料。</p>`;
  board.querySelectorAll('.scroll').forEach((e,i)=>e.scrollLeft=scrolls[i]||0);
  board.querySelectorAll('[data-flow]').forEach(btn=>btn.onclick=()=>{flowField=btn.dataset.flow;paintFlow();board.querySelector('.active').focus({preventScroll:true})});
}
async function refreshFlow(){
  const board=$('#flowBoard');
  if(!board||board.busy)return;
  board.busy=true;
  try{
    const response=await fetch('/api/flow',{signal:AbortSignal.timeout(8000)});
    if(!response.ok)throw Error();
    const next=await response.json();
    if(!board.isConnected)return;
    const changed=!flowState||next.day!==flowState.day||next.snapshot?.at!==flowState.snapshot?.at||next.close?.at!==flowState.close?.at||
      next.active!==flowState.active||next.warning!==flowState.warning||next.coverage?.expected!==flowState.coverage?.expected;
    flowState=next;
    if(changed)paintFlow();
  }catch{
    if(board.isConnected){flowState=null;board.innerHTML='';$('#flowStatus').innerHTML='<p class="warning">看板连接中断，行情已暂停更新。</p>'}
  }finally{board.busy=false}
}
function pollFlow(){if(online&&view==='flow'&&!document.hidden)void refreshFlow()}
setInterval(pollFlow,10000);
document.addEventListener('visibilitychange',pollFlow);
return {flowPage,flowCoverageText};
})();
