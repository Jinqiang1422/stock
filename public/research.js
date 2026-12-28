let labTab='research', studyId=lookup.sz300476?'sz300476':db.picks[0] || db.stocks[0]?.id, radarState, labSequence=0;
let criteria=load('criteria',{growth:30, pe:20, amount:2, revenue:0, cash:true});
const numberText=(n,suffix='')=>Number.isFinite(n)?fix(n)+suffix:'—';
const yoy=n=>Number.isFinite(n)?pct(n):'—';
const money=n=>Number.isFinite(n)?fix(n/1e8):'—';
const labelStock=id=>lookup[id]?name(id):esc(id);
async function api(part,input){
  const r=await fetch('/api/'+part,{method:'POST',headers:{'X-Local':'1','Content-Type':'application/json'},body:JSON.stringify(input)});
  const data=await r.json();
  if(!r.ok)throw Error(data.problem||'暂时无法读取，请稍后重试。');
  if(data.date&&data.date!==db.date)throw Error('收盘数据已更新，请刷新页面。');
  return data;
}
function study(id){
  if(!lookup[id])return;
  if($('#modal').open)$('#modal').close();
  studyId=id;labTab='research';
  if(view==='lab'&&location.hash==='#lab'){lab();scrollTo(0,0)}else location.hash='lab';
}
function monitorButton(id){
  const on=radarState?.rows.some(row=>row.id===id);
  return `<button class="link" data-monitor="${id}" data-op="${on?'remove':'add'}">${on?'取消盯盘':'加入盯盘'}</button>`;
}
const learnButton=id=>`<button class="stocklink" data-action="study" data-id="${id}">${labelStock(id)} ${fullCode(id)}</button>`;
function stockForm(title){
  return `<form class="lab-form" id="symbolForm"><input aria-label="股票名称或代码" placeholder="输入股票名称或代码" autocomplete="off" list="symbols" required><datalist id="symbols"></datalist><button class="primary">${title}</button></form>`;
}
function bindSymbol(action){
  const form=$('#symbolForm'),input=form.querySelector('input');
  const findStocks=()=>{
    const q=input.value.trim().toLowerCase();
    return matchStocks(q,10);
  };
  input.oninput=()=>$('#symbols').innerHTML=findStocks().map(s=>`<option value="${code(s.id)}">${name(s.id)}</option>`).join('');
  form.onsubmit=e=>{
    e.preventDefault();const list=findStocks();
    const exact=list.find(s=>s.name===input.value.trim()||code(s.id)===input.value.trim());
    if(!exact&&list.length!==1)return notice('请选择唯一匹配的股票');
    action((exact||list[0]).id);input.value='';
  };
}
let unlockData,unlockPending,unlockExpiry=0;
function loadUnlocks(){
  if(unlockPending)return unlockPending;
  const today=cnClock().slice(0,10);
  if(unlockData?.start===today&&Date.now()<unlockExpiry)return Promise.resolve();
  unlockData=null;
  unlockPending=api('unlocks',{}).then(data=>{
    unlockData=data;unlockExpiry=Date.now()+(data.stale?60000:300000);
  }).catch(()=>{
    unlockData={start:today,failed:true};unlockExpiry=Date.now()+60000;
  }).finally(()=>{unlockPending=null});
  return unlockPending;
}
function unlockNote(){
  const d=unlockData;
  if(!d)return '正在核对限售股解禁安排…';
  if(d.failed)return '解禁数据暂不可用，请稍后重试。';
  return `${d.stale?'更新失败，显示缓存 · ':''}${esc(d.start)} 至 ${esc(d.end)} · ${esc(d.source)} ${esc(d.updated.slice(11,16))} · 占比按解禁前流通市值计算`;
}
function unlockPercent(e){
  return e.percent==null?'待核实':e.percent>0&&e.percent<0.01?'&lt;0.01%':fix(e.percent)+'%';
}
function unlockBrief(e){return esc(e.day.slice(5))+' · '+unlockPercent(e)}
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
  const none=rows&&!rows.length&&!unlockData.stale?'本期未查到匹配的解禁安排。':'';
  return `${text||''}<p class="lab-note">${none}${unlockNote()}${rows?.length?'。解禁不代表股东会卖出。':''}</p>`;
}
async function unlockCalendar(seq){
  const area=$('#labBody');
  area.innerHTML='<p class="lab-note">正在核对 A 股解禁日历…</p>';
  await loadUnlocks();
  if(!area.isConnected||seq!==labSequence)return;
  if(!unlockData?.events){area.innerHTML=`<p class="lab-note">${unlockNote()}</p>`;return}
  area.innerHTML=`<div class="lab-row"><h2>未来 30 日解禁 <small id="unlockCount"></small></h2>
    <div class="lab-form"><input type="search" id="unlockQuery" aria-label="查找解禁股票" placeholder="股票名称或代码"><label><input type="checkbox" id="unlockWatch"> 仅自选</label></div></div>
    <div class="lab-note">${unlockNote()}。仅展示看板 A 股范围，日期和数量以公司公告为准。解禁不代表股东会卖出。</div>
    <div id="unlockList"></div>`;
  function paint(){
    const q=$('#unlockQuery').value.trim().toLowerCase();
    const rows=unlockData.events.filter(e=>(!$('#unlockWatch').checked||saved.has(e.id))&&
      (e.id.includes(q)||lookup[e.id].name.toLowerCase().includes(q)));
    $('#unlockCount').textContent=new Set(rows.map(e=>e.id)).size+' 只 · '+rows.length+' 批';
    $('#unlockList').innerHTML=rows.length?`<div class="scroll"><table><thead><tr><th>解禁日期</th><th>股票</th><th>解禁数量</th><th>占比</th><th>限售股类型</th><th>来源</th></tr></thead><tbody>
      ${rows.map(e=>`<tr><td>${esc(e.day)}</td><td>${learnButton(e.id)}</td><td>${unlockShares(e)}</td><td>${unlockPercent(e)}</td><td>${esc(e.type)}</td><td>${unlockSource(e)}</td></tr>`).join('')}</tbody></table></div>`:'<p class="lab-note">当前范围没有匹配的解禁安排。</p>';
  }
  $('#unlockQuery').oninput=paint;$('#unlockWatch').onchange=paint;paint();
}
function lab(){
  const seq=++labSequence;
  $('#content').innerHTML=top(pages[labTab==='research'?'lab':labTab][0],'')+'<section class="surface list lab"><div id="labBody"></div></section>';
  if(!online){$('#labBody').innerHTML='<p class="lab-note">双击「启动看板.cmd」使用联网投研、盯盘和筛选。</p>';return}
  if(labTab==='unlocks')return unlockCalendar(seq);
  if(labTab==='ai')return aiResearch(seq);
  if(labTab==='screen')return screening();
  if(labTab==='radar'){
    $('#labBody').innerHTML=`<div class="lab-row">${stockForm('加入盯盘')}<form class="lab-form" id="thresholdForm"><label>涨跌幅 ± <input aria-label="提醒涨跌幅" type="number" min="0.1" max="30" step="0.1" required> %</label><button class="link">保存</button></form></div><div id="radarRows" aria-live="polite">正在读取监控状态…</div>`;
    bindSymbol(id=>changeRadar({op:'add',id}));
    $('#thresholdForm').onsubmit=e=>{e.preventDefault();changeRadar({op:'threshold',value:Number($('#thresholdForm input').value)})};
    if(radarState)paintRadar();
    void pollRadar();return;
  }
  const id=studyId;
  $('#labBody').innerHTML=`<div class="lab-row">${stockForm('查询')}<div class="lab-shortcuts">${[...new Set([...saved,...(radarState?.rows||[]).map(r=>r.id),...db.picks])].filter(k=>lookup[k]&&k!==id).slice(0,4).map(k=>`<button class="link" data-action="study" data-id="${k}">${name(k)}</button>`).join('')}</div></div><div id="studyEvidence">${evidenceSlot(id)}</div><div id="studyResult" aria-live="polite" class="lab-note">正在读取 ${labelStock(id)} 的财报、行情与公告…</div>`;
  bindSymbol(study);
  void attachEvidence($('#studyEvidence'));
  void loadUnlocks().then(()=>{
    if(seq===labSequence&&$('#studyUnlocks'))$('#studyUnlocks').innerHTML=unlockSummary([id]);
  });
  api('research',{id}).then(result=>{
    if(seq!==labSequence||!$('#studyResult'))return;
    $('#studyResult').className='';$('#studyResult').innerHTML=studyReport(result);
  }).catch(e=>{if(seq===labSequence&&$('#studyResult'))$('#studyResult').textContent=e.message});
}
function metricList(pairs){return `<div class="stats">${pairs.map(([k,v])=>`<div><span>${k}</span><b>${v}</b></div>`).join('')}</div>`}
function studyReport(r){
  const {stock:s,trend:t,valuation:v,financials,notices}=r;
  const f=financials[0], sim=t?.simulation;
  const metrics=metricList([['收盘价（元）',fix(s.close)],['滚动市盈率',numberText(v?.pe,' 倍')],['近 20 日涨跌幅',yoy(t?.change20)],['近 60 日涨跌幅',yoy(t?.change60)]]);
  const statements=financials.slice(0,5).map(row=>`<tr><td>${esc(row.period)}</td><td>${money(row.revenue)}</td><td>${yoy(row.revenueGrowth)}</td><td>${money(row.profit)}</td><td>${yoy(row.growth)}</td><td>${numberText(row.gross,'%')}</td><td>${numberText(row.cashPerShare)}</td></tr>`).join('');
  const news=notices?.slice(0,5).map(n=>`<div class="bulletin"><time>${esc(n.date)}</time>${n.url?`<a href="${esc(n.url)}" target="_blank" rel="noopener noreferrer">${esc(n.title)}</a>`:esc(n.title)}</div>`).join('');
  return `<div class="lab-row"><div class="line"><h2>${name(s.id)}</h2>${fullCode(s.id)}${star(s.id)}</div><div class="lab-shortcuts"><button class="link" data-action="stock" data-id="${s.id}">查看日线</button>${monitorButton(s.id)}</div></div>
    ${metrics}<div class="insight-text">${r.insights.map(esc).join(' ')||'部分数据暂缺，请稍后重试。'}</div>
    <h3>限售股解禁 <small>含今日的 30 个自然日</small></h3><div id="studyUnlocks">${unlockSummary([s.id])}</div>
    <h3>财报对比 <small>年初至报告期末累计 · 金额单位亿元</small></h3>
    ${f?`<div class="scroll"><table><thead><tr><th>报告期</th><th>营收</th><th>营收同比</th><th>归母净利</th><th>净利同比</th><th>毛利率</th><th>每股经营现金流（元）</th></tr></thead><tbody>${statements}</tbody></table></div>`:'<p class="lab-note">财务数据暂缺</p>'}
    <div class="study-grid"><section><h3>近期公告 <small>${esc(notices?.[0]?.source||'')}</small></h3>${news||`<p class="lab-note">${notices?'暂无公告':'公告源暂不可用'}</p>`}</section>
    <section><h3>单股策略回测</h3>${sim?`<p>${sim.start} 至 ${sim.end}</p>${sim.count?`<p>模拟 ${sim.count} 次，盈利 ${sim.wins} 次，累计净收益 <strong class="${color(sim.net)}">${pct(sim.net)}</strong>，已平仓净值最大回撤 ${pct(sim.drawdown)}。</p>`:'<p>区间内无模拟成交。</p>'}<p>单股技术信号，止盈 ${sim.hits} 次，止损 ${sim.stops} 次。持有上限 20 日，排除重叠交易，往返成本 0.15%。</p>`:'<p>日线不足，暂无法回测。</p>'}</section></div>
    <p class="lab-note">收盘与日线来自新浪、腾讯，财报来自东方财富。估值来源为${esc(v?.source||'暂缺')}。${r.authorized?'同花顺已连接。':'可双击「登录同花顺.cmd」授权，同花顺估值及公告将优先使用。'}</p>`;
}
function screening(){
  const fields=[['growth','归母净利同比 >（%）'],['pe','滚动市盈率 <（倍）'],['revenue','营收同比 ≥（%）'],['amount','成交额 ≥（亿元）']];
  $('#labBody').innerHTML=`<form id="filters" class="lab-form">${fields.map(([key,title])=>`<label>${title}<input name="${key}" type="number" step="any" value="${esc(criteria[key])}" ${key==='pe'?'min="0.01"':key==='amount'?'min="0"':''} required></label>`).join('')}
    <label><input type="checkbox" name="cash" ${criteria.cash?'checked':''}> 经营现金流为正</label><button class="primary">开始筛选</button></form>
    <p class="lab-note">按成交额排序，排除 ST、退市整理、N/C、无成交、亏损及市盈率非正的股票。</p><div id="matchList" aria-live="polite"></div>`;
  const form=$('#filters');
  let requestId=0;
  form.onsubmit=async e=>{
    e.preventDefault();const target=$('#matchList');
    const request=++requestId;
    const input=Object.fromEntries(fields.map(([key])=>[key,Number(form.elements[key].value)]));
    input.cash=form.elements.cash.checked;
    form.querySelector('button').disabled=true;
    target.innerHTML='<p class="lab-note">正在核对行情与财报…</p>';
    try{
      const data=await api('screen',input);
      if(!target.isConnected||request!==requestId)return;
      criteria=input;store('criteria',criteria);
      const {matches}=data;
      let limit=30,hide=false;
      function paint(){
        const ready=unlockData?.events&&!unlockData.stale;
        const byId=new Map();
        for(const event of unlockData?.events||[])if(!byId.has(event.id))byId.set(event.id,event);
        const filtered=ready&&hide?matches.filter(s=>!byId.has(s.id)):matches;
        target.innerHTML=`<div class="lab-row"><h2>符合条件 ${matches.length} 只</h2><span class="muted">${data.period} 财报 · 匹配 ${data.covered} / ${data.total} 只 · 东方财富</span></div>
          <div class="lab-note">${ready?`<label><input type="checkbox" id="skipUnlocks" ${hide?'checked':''}> 隐藏 30 日内有解禁安排的 ${matches.filter(s=>byId.has(s.id)).length} 只 · 显示 ${filtered.length} 只</label>　`:''}${unlockNote()}</div>
          <div class="scroll"><table><thead><tr><th>股票</th><th>收盘价</th><th>市盈率</th><th>净利同比</th><th>营收同比</th><th>成交额（亿）</th><th>最近解禁 / 占比</th><th>监控</th></tr></thead><tbody>
          ${filtered.slice(0,limit).map(s=>`<tr><td>${learnButton(s.id)}</td><td>${fix(s.close)}</td><td>${fix(s.pe)}</td><td>${yoy(s.growth)}</td><td>${yoy(s.revenueGrowth)}</td><td>${fix(s.amount/10000)}</td><td>${byId.has(s.id)?unlockBrief(byId.get(s.id)):ready?'—':'待核实'}</td><td>${monitorButton(s.id)}</td></tr>`).join('')}</tbody></table></div>
          ${limit<filtered.length?'<button class="link lab-note" id="moreResults">显示更多</button>':''}`;
        if($('#skipUnlocks'))$('#skipUnlocks').onchange=e=>{hide=e.target.checked;limit=30;paint()};
        if($('#moreResults'))$('#moreResults').onclick=()=>{limit+=30;paint()};
      }
      const loading=loadUnlocks();
      paint();
      await loading;
      if(target.isConnected&&request===requestId)paint();
    }catch(error){target.textContent=error.message}finally{form.querySelector('button').disabled=false}
  };
  form.requestSubmit();
}
function paintRadar(){
  if(!$('#radarRows')||!radarState)return;
  const {rows,events,warning,lastCheck,lastNews,threshold,active}=radarState;
  const field=$('#thresholdForm input');
  if(!field.value)field.value=threshold;
  const latest=events.slice(0,20).map(n=>`<div class="bulletin"><time>${esc(n.time.replace('T',' '))}</time><span>${labelStock(n.id)}　${esc(n.text)}</span></div>`).join('');
  $('#radarRows').innerHTML=`<p class="lab-note">${active?'交易时段':'当前休市'} · 每 30 秒核对相对昨收涨跌 ±${threshold}% 和 20 日均线穿越，每 15 分钟检查新公告。触发后在看板内提醒。</p>
    <div class="scroll"><table><thead><tr><th>监控股票</th><th>最新价</th><th>涨跌幅</th><th>报价时间</th><th>操作</th></tr></thead><tbody>${rows.map(({id,quote})=>`<tr><td>${learnButton(id)}</td><td>${numberText(quote?.price)}</td><td>${yoy(quote?.change)}</td><td>${quote?esc(quote.time.slice(11)):'等待交易时段报价'}</td><td>${monitorButton(id)}</td></tr>`).join('')}</tbody></table></div>
    <p class="lab-note">最近行情检查 ${esc(lastCheck.replace('T',' ')||'待开盘')}　公告检查 ${esc(lastNews.replace('T',' ')||'等待首次同步')}　${esc(warning)}</p>
    <h3>最近提醒</h3>${latest||'<p class="lab-note">暂无触发记录。首次同步以现有公告为基准。</p>'}`;
}
let radarRequest=0;
async function changeRadar(input){
  const ticket=++radarRequest;
  try{
    const result=await api('radar',input);
    if(ticket!==radarRequest)return;
    const last=radarState?.events[0];
    radarState=result;paintRadar();
    all('[data-monitor]').forEach(btn=>btn.outerHTML=monitorButton(btn.dataset.monitor));
    const event=result.events[0];
    if(input.op!=='status')notice('已保存盯盘设置');
    else if(event&&last!==undefined&&(last.key!==event.key||last.id!==event.id))notice(`${labelStock(event.id)} ${event.text}`);
    else if(event&&!last&&radarInitialized)notice(`${labelStock(event.id)} ${event.text}`);
    radarInitialized=true;
    const unread=event&&load('lastAlert','')!==event.id+event.key;
    const displaying=view==='lab'&&labTab==='radar'&&!document.hidden;
    if(unread&&displaying)store('lastAlert',event.id+event.key);
    all('#mainNav a[href="#radar"],#mainNav [data-group="research"] summary').forEach(el=>el.classList.toggle('unread',!!unread&&!displaying));
  }catch(error){
    if(input.op!=='status')notice(error.message);
    if($('#radarRows'))$('#radarRows').textContent=error.message;
  }
}
let radarInitialized=false;
const pollRadar=()=>changeRadar({op:'status'});
document.addEventListener('click',e=>{
  const button=e.target.closest('[data-monitor]');
  if(button)void changeRadar({op:button.dataset.op,id:button.dataset.monitor});
});
if(online){
  const checkRadar=()=>{if(!document.hidden)void pollRadar()};
  checkRadar();
  document.addEventListener('visibilitychange',checkRadar);
  setInterval(checkRadar,30000);
}
