let nationalTab='stocks',nationalFund='510300',nationalPeriod='',nationalHolder='',nationalQuery='',nationalDay='';
const nationalNumber=n=>n.toLocaleString('zh-CN');
const nationalChange=n=>n==null?'—':(n>0?'+':'')+fix(n/1e8);
const nationalSource=(url,text)=>`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(text)} ↗</a>`;
const reportLink=(r,label)=>nationalSource('https://pdf.dfcfw.com/pdf/H2_'+r.id+'_1.pdf',label);
const nationalTicker=r=>`${esc(r.name)} <small>${esc(r.ticker)}</small>`;
const nationalSum=(rows,key)=>rows.reduce((sum,r)=>sum+r[key],0);
const nationalOptions=(pairs,active)=>pairs.map(([value,label])=>`<option value="${esc(value)}" ${value===active?'selected':''}>${esc(label)}</option>`).join('');
function nationalTable(headings,rows,empty){
  if(!rows.length)return `<p class="nt-note">${empty}</p>`;
  return `<div class="scroll"><table><thead><tr>${headings.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}
function nationalPage(changed=false){
  $('#content').innerHTML=`<div class="heading"><div class="line"><h1>国家队跟踪</h1></div>
    <div class="line controls"><span id="ntStamp"></span>${online?`<button class="link" id="ntRefresh">${ico('refresh',16)} 更新数据</button>`:''}</div></div>
    <div id="ntBody" class="national"></div>`;
  const area=$('#ntBody'),button=$('#ntRefresh');
  async function loadData(force){
    button.disabled=true;
    $('#ntStamp').textContent='正在核对公开披露…';
    try{
      const data=await api('national',{force});
      if(!area.isConnected)return;
      if(data.asOf!==db.date)throw Error('收盘数据已更新，请刷新页面。');
      db.national=data;
      paintNational(data);
      if(force)notice('数据核对时间 '+data.updated.replace('T',' '));
    }catch(error){
      if(!area.isConnected)return;
      $('#ntStamp').textContent=db.national?'更新失败 · 缓存截至 '+db.national.asOf:'公开数据暂不可用';
      notice(error.message);
    }finally{button.disabled=false}
  }
  if(db.national)paintNational(db.national);
  else area.innerHTML='<p class="surface nt-note">'+(online?'正在获取股东披露和交易所份额…':'请打开联网版更新国家队数据。')+'</p>';
  if(online){
    button.onclick=()=>loadData(true);
    if(changed||!db.national||db.national.asOf!==db.date||db.national.missing.length||Date.now()-Date.parse(db.national.updated+'+08:00')>3600000)void loadData(false);
  }
}
function singleDayBuys(d,date){
  if(d.missing.includes('增持披露')&&(!d.buysAsOf||d.buysAsOf<date))return null;
  return d.buys?.filter(r=>r.start===date&&r.end===date);
}
function paintNational(d){
  const latest=d.quarters[0],dates=d.days.slice(1);
  if(!dates.includes(nationalDay))nationalDay=d.asOf;
  if(!d.quarters.some(q=>q.end===nationalPeriod))nationalPeriod=latest?.end;
  const pure=latest?.rows.filter(r=>r.value!=null)||[];
  const value=nationalSum(pure,'value');
  const breakdown=Object.entries(d.institutions).map(([name,holder])=>{
    const rows=pure.filter(r=>r.holder===holder);
    return {name,holder,count:rows.length,value:nationalSum(rows,'value')};
  }).sort((a,b)=>b.value-a.value);
  const single=singleDayBuys(d,d.asOf);
  const news=d.events?.[0];
  $('#ntStamp').textContent=`数据截至 ${d.asOf} · ${online?'联网版':'离线快照'}`;
  $('#ntBody').innerHTML=`${d.missing.length?`<p class="nt-note nt-warning">更新不完整，缺失或沿用缓存的来源：${esc(d.missing.join('、'))}</p>`:''}
    <div class="surface nt-metrics">
      <div><span>股票单日增持 · ${d.asOf.slice(5)}</span><b>${single?.length?nationalNumber(nationalSum(single,'shares'))+' 股':single?'未查到披露':'数据缺失'}</b><small>仅统计具名单日二级市场增持</small></div>
      <div><span>样本流通 A 股市值</span><b>${pure.length?nationalNumber(Math.round(value/1e8))+' 亿元':'—'}</b><small>${latest?.end||'暂无报告'} · 按期末股价</small></div>
      <div><span>样本持股公司</span><b>${pure.length?new Set(pure.map(r=>r.ticker)).size+' 家':'—'}</b><small>前十大流通股东 · 纯 A 股记录</small></div>
      <div><span>跟踪的宽基 ETF</span><b>${Object.keys(d.funds).length} 只</b><small>沪深两市 · 全市场份额</small></div>
    </div>
    <div class="nt-split">
      <section class="surface nt-panel" id="ntChart"></section>
      <section class="surface nt-panel"><div class="nt-head"><h2>机构持仓分布</h2><small>${latest?.end||''} · 亿元</small></div>
      <div class="nt-rank">${breakdown.map(r=>`<button title="${esc(r.name)} · 查看持仓" data-holder="${r.holder}"><span>${r.holder}</span><i><em style="width:${r.value?100*r.value/breakdown[0].value:0}%"></em></i><strong>${r.count?nationalNumber(+fix(r.value/1e8,1)):'—'}</strong></button>`).join('')}</div>
      <p class="nt-caption">按期末披露市值排序，点击机构查看持股。国新、诚通单列观察，持股用途以公告为准。</p></section>
    </div>
    ${news?`<div class="surface nt-news"><b>${ico('book',17)} 增持公告</b><span>${news.date} · ${esc(news.source)}</span>${nationalSource(news.url,news.title)}<small>公告日与买入日可能不同</small></div>`:''}
    <section class="surface nt-data"><div class="tabs">${[['stocks','股票持仓'],['funds','ETF 持有人'],['daily','每日跟踪'],['buys','增持记录']].map(([key,title])=>`<button data-nt="${key}">${title}</button>`).join('')}</div><div id="ntDetails"></div></section>
    <details class="surface nt-method"><summary>跟踪范围与数据来源</summary>
      <p>${Object.keys(d.institutions).join('、')}。按法人全称匹配，未穿透资管计划、联接基金或其他账户。股东榜只覆盖公开列名的持仓。季末增减也会受股本变动影响。</p>
      <p>仅将起止日期相同、披露股数的二级市场增持计入单日统计。区间合计不拆分，缺少披露时显示未知。ETF 份额由全体投资者共同改变，无法据此识别买方，份额拆分也可能造成跳变。</p>
      <p>${nationalSource('https://data.eastmoney.com/gdfx/','东方财富股东分析')}　${nationalSource('https://data.eastmoney.com/executive/gdzjc.html','股东增减持')}　${nationalSource('https://www.sse.com.cn/market/funddata/volumn/etfvolumn/','上交所 ETF 规模')}　${nationalSource(szFundUrl('159919'),'深交所 ETF 列表')}　核对时间 ${d.updated.replace('T',' ')} 北京时间</p>
    </details>`;
  all('[data-nt]').forEach(button=>button.onclick=()=>{nationalTab=button.dataset.nt;paintNationalTab(d)});
  all('[data-holder]').forEach(button=>button.onclick=()=>{
    nationalHolder=button.dataset.holder;nationalPeriod=latest?.end;nationalTab='stocks';nationalQuery='';
    paintNationalTab(d);$('.nt-data').scrollIntoView({block:'start'});
  });
  paintNationalChart(d);paintNationalTab(d);
}
const szFundUrl=code=>'https://www.szse.cn/api/report/ShowReport/data?SHOWTYPE=JSON&CATALOGID=1945&TABKEY=tab1&txtQueryKeyAndJC='+code;
function fundDelta(d,code,date,span=1){
  const previous=d.days[d.days.indexOf(date)-span];
  const current=d.volumes[date]?.[code],base=d.volumes[previous]?.[code];
  return current!=null&&base!=null?current-base:null;
}
function paintNationalChart(d){
  const code=nationalFund,days=d.days.slice(1),values=days.map(date=>fundDelta(d,code,date));
  const max=Math.max(1,...values.map(x=>Math.abs(x||0)));
  const latest=values.at(-1),week=fundDelta(d,code,d.asOf,5);
  const fmt=n=>n==null?'待积累':nationalChange(n)+' 亿份';
  $('#ntChart').innerHTML=`<div class="nt-head"><h2>ETF 每日份额变化</h2><select aria-label="选择跟踪 ETF" id="ntFund">${nationalOptions(Object.entries(d.funds).map(([k,v])=>[k,k+' '+v]),code)}</select></div>
    <div class="nt-summary"><strong class="${color(latest)}">${fmt(latest)}</strong><span>较前日</span><span>近 5 日 <b class="${color(week)}">${fmt(week)}</b></span></div>
    <div class="nt-plot"><div class="nt-axis"><span>+${fix(max/1e8,1)}</span><span>0</span><span>−${fix(max/1e8,1)}</span></div>
      <div class="nt-bars">${values.map((v,i)=>`<button data-nt-day="${days[i]}" aria-label="${days[i]} ${fmt(v)}" class="${v==null?'nt-gap':color(v)}"><i style="height:${Math.max(0.6,Math.abs(v||0)/max*49)}%"></i>${[0,5,10,15,19].includes(i)?`<small>${days[i].slice(5)}</small>`:''}</button>`).join('')}</div></div>
    <p class="nt-caption" id="ntHint"></p><p class="nt-caption">全市场份额变化，无法识别国家队买入量。灰点表示缺少相邻清算数据。</p>`;
  const hint=date=>{$('#ntHint').textContent=`${date}　份额变化 ${fmt(fundDelta(d,code,date))}　总份额 ${d.volumes[date][code]?money(d.volumes[date][code])+' 亿份':'待清算'}`};
  hint(nationalDay);
  $('#ntFund').onchange=e=>{nationalFund=e.target.value;paintNationalChart(d);if(nationalTab==='daily')paintNationalTab(d)};
  all('[data-nt-day]').forEach(button=>{
    const date=button.dataset.ntDay;
    button.onmouseenter=button.onfocus=()=>hint(date);
    button.onclick=()=>{nationalDay=date;nationalTab='daily';hint(date);paintNationalTab(d)};
  });
  $('.nt-bars').onmouseleave=()=>hint(nationalDay);
}
function paintNationalTab(d){
  all('[data-nt]').forEach(b=>{b.classList.toggle('active',b.dataset.nt===nationalTab);b.setAttribute('aria-pressed',String(b.dataset.nt===nationalTab))});
  const box=$('#ntDetails');
  if(nationalTab==='stocks')return nationalStocks(d,box);
  if(nationalTab==='funds')return nationalFunds(d,box);
  if(nationalTab==='daily'){
    const dates=d.days.slice(1).reverse();
    const rows=dates.map(date=>{
      const single=singleDayBuys(d,date),change=fundDelta(d,nationalFund,date);
      const news=d.events.filter(e=>e.date===date);
      return `<tr class="${date===nationalDay?'nt-selected':''}"><td>${date}</td><td>${single?.length?nationalNumber(nationalSum(single,'shares')):single?'未查到披露':'数据缺失'}</td>
        <td>${single?.map(r=>esc(r.holder+' · '+r.name)).join('、')||'—'}</td><td>${money(d.volumes[date][nationalFund])}</td><td class="${color(change)}">${nationalChange(change)}</td>
        <td>${news.map(e=>nationalSource(e.url,e.source)).join(' ')||'—'}</td></tr>`;
    });
    box.innerHTML=`<p class="nt-note">${nationalFund} ${d.funds[nationalFund]} · ${nationalFund.startsWith('1')?'深市从本地首次清算快照开始记录。':'上交所清算数据。'}买入量限样本机构公开披露的单日增持。查无记录时，实际买入量未知。</p>`+
      nationalTable(['交易日','单日披露增持（股）','机构与股票','ETF 总份额（亿份）','份额日变动（亿份）','当日增持公告'],rows,'暂无清算数据');
    const active=box.querySelector('.nt-selected');
    if(active)box.querySelector('.scroll').scrollTop=active.offsetTop-48;
    return;
  }
  box.innerHTML=`<div class="nt-head"><span>二级市场增持 · ${nationalSource('https://data.eastmoney.com/executive/gdzjc.html','股东增减持披露')}</span>
    <select id="ntKind" aria-label="增持时段"><option value="all">全部时段</option><option value="day">单日增持</option><option value="period">区间合计</option><option value="unknown">起日未披露</option></select></div><div id="ntBuys"></div>`;
  function show(){
    const kind=$('#ntKind').value;
    const type=r=>!r.start?'unknown':r.start===r.end?'day':'period';
    const rows=(d.buys||[]).filter(r=>kind==='all'||type(r)===kind).map(r=>`<tr><td>${r.start===r.end?r.end:(r.start||'起日未知')+' 至 '+r.end}</td><td>${r.start===r.end?'单日':'合计'}</td><td>${esc(r.holder)}</td><td>${nationalTicker(r)}</td><td>${nationalNumber(r.shares)}</td><td>${r.notice}</td></tr>`);
    $('#ntBuys').innerHTML=nationalTable(['增持日期','口径','机构','股票','增持股数','公告日'],rows,d.buys?'该时段暂无具名记录':'增持披露获取失败');
  }
  $('#ntKind').onchange=show;show();
}
function nationalStocks(d,box){
  const q=d.quarters.find(q=>q.end===nationalPeriod);
  if(!q){box.innerHTML='<p class="nt-note">暂无可用的股东数据</p>';return}
  box.innerHTML=`<div class="nt-head"><div class="nt-fields">
    <select id="ntPeriod" aria-label="报告期">${nationalOptions(d.quarters.map(q=>[q.end,q.end]),q.end)}</select>
    <select id="ntHolder" aria-label="选择机构">${nationalOptions([['','全部机构'],...Object.values(d.institutions).map(v=>[v,v])],nationalHolder)}</select>
    <input id="ntSearch" type="search" value="${esc(nationalQuery)}" placeholder="查找股票名称或代码" aria-label="查找持股"></div><small id="ntCount"></small></div>
    <div id="ntRows"></div><p class="nt-note">按同机构、同股票、同股类对比上季。缺少任一期时显示 —，榜单变化无法直接推算买卖。A/H 合并记录仅展示股数，排除在 A 股市值外。</p>`;
  const prior=d.quarters[d.quarters.indexOf(q)+1];
  const consecutive=prior&&Date.parse(q.end)-Date.parse(prior.end)<94*86400000;
  function show(){
    const rows=q.rows.filter(r=>(!nationalHolder||r.holder===nationalHolder)&&(r.ticker.includes(nationalQuery)||r.name.includes(nationalQuery)));
    const items=rows.map(r=>{
      const prev=consecutive&&prior.rows.find(p=>p.ticker===r.ticker&&p.holder===r.holder&&p.type===r.type);
      const diff=prev?r.shares-prev.shares:null;
      return `<tr><td>${nationalSource('https://data.eastmoney.com/stockdata/'+r.ticker+'.html',r.name)} <small>${r.ticker}</small></td><td>${r.holder}</td>
        <td>${nationalNumber(r.shares)}${r.type==='A股'?'':` <small>${esc(r.type)}</small>`}</td><td class="${color(diff)}">${diff==null?'—':diff===0?'持平':(diff>0?'+':'')+nationalNumber(diff)}</td>
        <td>${money(r.value)}</td><td>${numberText(r.ratio,'%')}</td><td>${r.notice}</td></tr>`;
    });
    $('#ntCount').textContent=`${new Set(rows.map(r=>r.ticker)).size} 家公司 · ${rows.length} 条记录`;
    $('#ntRows').innerHTML=nationalTable(['股票','机构','期末持股（股）','较上季（股）','市值（亿元）','占流通股','公告日'],items,'没有匹配的持股记录');
  }
  $('#ntPeriod').onchange=e=>{nationalPeriod=e.target.value;nationalStocks(d,box)};
  $('#ntHolder').onchange=e=>{nationalHolder=e.target.value;show()};
  $('#ntSearch').oninput=e=>{nationalQuery=e.target.value.trim();show()};show();
}
function nationalFunds(d,box){
  const rows=Object.entries(d.funds).sort().map(([code,name])=>{
    const history=d.reports[code]||[],latest=history[0],named=history.find(r=>r.rows?.length);
    const shares=holder=>named?.rows.find(r=>r.holder===holder)?.shares;
    const change=fundDelta(d,code,d.asOf);
    return `<tr><td><button class="blue" data-fund="${code}">${name} · ${code}</button></td><td>${named?reportLink(named,named.end):'—'}</td>
      <td>${money(shares('中央汇金'))}</td><td>${money(shares('汇金资管'))}</td>
      <td>${latest?reportLink(latest,latest.end+(latest.rows?.length?' 已列名':latest.rows?' 未见列名':' 未列名单')):'缺少报告'}</td>
      <td>${money(d.volumes[d.asOf][code])}</td><td class="${color(change)}">${nationalChange(change)}</td></tr>`;
  });
  box.innerHTML=`<p class="nt-note">单位为亿份。汇金两列取最近可核实的具名报告，持仓只对应报告期末。右侧为 ${d.asOf} 全市场清算份额。点击基金查看每日变化。</p>`+
    nationalTable(['宽基 ETF','具名报告期','中央汇金','汇金资管','最近半年报或年报','全市场份额','日变动'],rows,'暂无基金数据');
  all('[data-fund]').forEach(button=>button.onclick=()=>{nationalFund=button.dataset.fund;paintNationalChart(d);$('#ntChart').scrollIntoView({block:'center'})});
}
