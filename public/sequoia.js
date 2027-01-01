const {sequoiaPage}=(()=>{
const sxRules={
  ma_volume:'5 日均线上穿 20 日均线，成交量超过 20 日均量的 1.5 倍。',
  turtle:'收盘突破此前 20 日最高价，成交额超 1 亿元，收阳且较昨日上涨。优先按流通市值降序。',
  flag:'40 日内高低价比超过 1.6，近 10 日高低价比小于 1.15，低点守住高点的 80%，成交量低于此前 20 日均量的 60%。',
  shakeout:'昨日涨幅至少 9.5%，今日收阴、成交量超过昨日两倍，最低价不低于昨收。',
  limit_down:'昨日 20 日均线高于 60 日均线，今日跌幅至少 9.5%，成交量超过 20 日均量的两倍。注意急跌风险。',
  rps:'120 日涨幅排名处于市场前 10%，且收盘不低于 120 日最高价的 90%。',
  private_placement:'按发行日期筛选近 7 天的定向增发，最新在前。数据来自 AkShare，独立于行情扫描。'
};
function sequoiaPage(signal,initialTab){
  $('#technical-detail').innerHTML=`<div id="sx"><div role="status">${online?'正在读取扫描结果…':'离线页不执行扫描。请启动本机看板。'}</div></div>`;
  if(!online)return;
  const root=$('#sx');
  let active=initialTab||'all',state,filter='',size=40,timer,seq=0;
  signal.addEventListener('abort',()=>clearTimeout(timer),{once:true});
  const opNames={repair:'修复 Python 运行环境',scan:'同步并校验行情',validate:'校验最近收盘日',prepare:'准备 121 日行情',sync:'同步日线',backfill:'回填历史'};
  const providerName={tickflow:'TickFlow',baostock:'BaoStock',akshare:'AkShare',tushare:'Tushare Pro'};
  const options=(value,optional=false)=>(optional?'<option value="">无</option>':'')+state.providers.map(k=>`<option value="${k}" ${k===value?'selected':''}>${providerName[k]}</option>`).join('');
  async function request(op='status',extra={}){
    const token=++seq;
    clearTimeout(timer);
    try{
      const data=await api('sequoia',{op,...extra},signal);
      if(signal.aborted||token!==seq)return;
      const changed=state&&(!!state.busy!==!!data.busy||state.last?.when!==data.last?.when);
      if(op==='scan'||changed)void refreshTechnical();
      const repaint=!state||op!=='status'||changed||
        data.installed!==state.installed||JSON.stringify(state.config)!==JSON.stringify(data.config);
      state=data;
      if(repaint)paint();
      const {busy,last,labels}=state;
      $('#sxStatus').textContent=busy?'运行中 · '+(labels[busy.step]||opNames[busy.step])+' · '+busy.started.slice(11):
        state.failure||(!state.installed?'请先运行 scripts/setup-sequoia.py 安装扫描环境':state.preview?'预览模式 · 仅查看':
        last?last.when.replace('T',' ')+' · '+providerName[last.source]+' · '+({scan:'扫描',sync:'同步',backfill:'回填'})[last.op]+
        (last.note?' · '+last.note:last.op==='backfill'?'完成，写入 '+last.count+' 条':last.op==='sync'&&!last.day?' · 休市跳过':'完成'):'首次使用请先回填所选数据源的历史行情');
      if(op==='configure')notice('已保存扫描设置');
    }catch(e){
      if(signal.aborted||token!==seq)return;
      if(!state)root.textContent=e.message;else notice(e.message);
    }
    timer=setTimeout(()=>request(),state?.busy?2500:30000);
  }
  function paint(){
    const {market:m,notice:n,config:c,labels}=state;
    const locked=state.preview||state.busy||!state.installed?'disabled':'';
    const separate=n?.group&&(!m||n.marketDay===null||(n.marketDay??n.day)!==m.day);
    const sameClose=m&&m.day===db.date&&(!db.revision||m.revision===db.revision);
    const groups=[...(m?.groups||[]),...(n?.group?[n.group]:[])];
    const byCode=new Map();
    for(const g of groups)for(const symbol of g.codes){
      if(!byCode.has(symbol))byCode.set(symbol,[]);
      byCode.get(symbol).push(g.key);
    }
    // Keep an independent notice run out of a previous trading day's matches.
    const matches=s=>byCode.get(s).filter(k=>!separate||k!=='private_placement');
    const symbols=[...byCode.keys()].filter(s=>matches(s).length).sort((a,b)=>matches(b).length-matches(a).length);
    const multi=symbols.filter(s=>matches(s).length>1);
    const tabs=[['all','全部',symbols],['multi','多策略',multi],...Object.entries(labels).map(([k,label])=>[k,label,groups.find(g=>g.key===k)?.codes])];
    if(!tabs.some(([key])=>key===active))active='all';
    const disabled=state.preview||state.busy?'disabled':'';
    const expanded=$('#sxSettings')?.open;
    root.innerHTML=`<section class="surface sxTop">
      <div class="sxRow"><strong>Sequoia-X · ${m?esc(m.day)+' 收盘 · '+(m.shared?'知势快照 + ':'')+providerName[m.source]+(m.shared?' 历史':'')+' · '+m.covered.toLocaleString()+' 只':'暂无行情结果'}</strong>
      <button class="primary" id="sxRun" ${locked}>立即扫描</button></div>
      <div class="sxRow"><span id="sxStatus" role="status"></span><span>${c.daily?'交易日 19:15 自动扫描':'手动扫描'} · ${c.notify==='off'?'推送已关':c.notify==='cards'?'飞书卡片':'飞书摘要'}</span></div>
      <details id="sxSettings" ${expanded?'open':''}><summary>行情源、历史维护与推送设置</summary>
      <fieldset ${disabled}><div class="sxFields"><label>主行情源<select id="sxPrimary">${options(c.source)}</select></label>
      ${[0,1,2].map(i=>`<label>备用 ${i+1}<select class="sxFallback">${options(c.fallbacks[i],true)}</select></label>`).join('')}</div>
      <div class="sxTools"><label><input id="sxAuto" type="checkbox" ${c.daily?'checked':''}> 交易日 19:15 执行</label>
      <select aria-label="扫描推送" id="sxNotify">${[['off','不推送'],['dashboard','知势飞书摘要'],['cards','按策略分发飞书卡片']].map(([k,v])=>`<option value="${k}" ${c.notify===k?'selected':''}>${v}</option>`).join('')}</select>
      <button class="primary" id="sxSave">保存设置</button></div>
      <p>仅定时扫描会推送。摘要复用知势机器人，卡片及 Tushare 令牌在 data/sequoia/.env 配置。服务需保持运行。</p>
      <div class="sxTools"><label>维护数据源 <select id="sxSource">${options(c.source)}</select></label><button id="sxFill" class="link" ${locked}>回填历史</button><button id="sxSync" class="link" ${locked}>仅同步</button></div>
      <p>主备库分别维护，首次使用每个源时先回填。回填可能耗时较长，可切换页面。同步不会重算名单。</p></fieldset></details></section>
      ${m?.shared?`<p class="sxInfo">按知势收盘量价计算，历史截至前一交易日。未纳入 ${m.excluded?.length||0} 只有成交但历史或复权衔接未通过的股票。</p>`:''}
      ${m&&m.day!==db.date?`<p class="warning">形态名单取自 ${esc(m.day)}，看板快照为 ${esc(db.date)}。日期不同，收盘价和涨跌幅列留空。</p>`:''}
      ${m?.day===db.date&&!sameClose?'<p class="warning">扫描结果与本次收盘版本未匹配，仅展示原名单。收盘价和涨跌幅留空，暂不计入联合判断。</p>':''}
      ${separate?'<p class="warning">公告与本轮行情未匹配，仅在定向增发中展示，不计入形态重叠。</p>':''}
      <section class="surface list"><div class="sxTabs">${tabs.map(([k,label,list])=>`<button data-sx="${k}">${label} <b>${groups.find(g=>g.key===k)?.issues?'异常':list?.length??'—'}</b></button>`).join('')}</div>
      <div class="sxRow sxInfo"><span id="sxRule"></span><input type="search" id="sxFilter" placeholder="筛选名称或代码" aria-label="筛选扫描结果"></div>
      <div id="sxRows"></div></section>
      <p class="sxFoot">公告查询日 ${n?.day||'—'} · 形态和公告仅供研究。涨跌幅条件沿用原策略固定阈值，未按各板块涨跌停规则调整。点击股票查看知势详情。</p>`;
    function show(){
      const g=groups.find(g=>g.key===active);
      const codes=tabs.find(([k])=>k===active)[2];
      all('[data-sx]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.sx===active)));
      $('#sxRule').textContent=(g?.issues?'数据异常，名单可能不完整。':'')+(sxRules[active]||'同一股票合并展示，按命中策略数排序。多项命中不代表胜率。');
      const rows=(codes||[]).map(s=>{
        const id=(s.startsWith('6')?'sh':/^(4|8|92)/.test(s)?'bj':'sz')+s;
        const stock=lookup[id],title=stock?.name||m?.names[s]||s;
        return {id,s,title,stock};
      }).filter(r=>(r.s+r.title).toLowerCase().includes(filter.trim().toLowerCase()));
      $('#sxRows').innerHTML=rows.length?`<div class="scroll"><table><thead><tr><th>股票</th><th>收盘价</th><th>涨跌幅</th><th>命中条件</th><th>自选</th></tr></thead><tbody>${rows.slice(0,size).map(({id,s,title,stock})=>{
        const onlyNotice=separate&&active==='private_placement';
        const showQuote=!onlyNotice&&stock&&sameClose;
        return `<tr><td>${stock?`<button data-action="stock" data-id="${id}">${esc(title)}<small>${s}</small></button>`:esc(title)+' '+s}${stock?liveTag(id):''}</td>
        <td>${showQuote?fix(stock.close):'—'}</td><td class="${showQuote?color(stock.pct):''}">${showQuote?pct(stock.pct):'—'}</td>
        <td>${(onlyNotice?[active]:matches(s)).map(k=>'<span class="sxTag">'+labels[k]+'</span>').join('')}</td><td>${stock?star(id):'—'}</td></tr>`;
      }).join('')}</tbody></table></div>${rows.length>size?'<button id="sxMore" class="link">加载更多 · '+size+' / '+rows.length+'</button>':''}`:
        '<div class="empty">'+(!codes?'尚未扫描该策略':g?.issues?'本次未能计算，请稍后重试':filter?'没有匹配的股票':'本次没有股票满足条件')+'</div>';
      if($('#sxMore'))$('#sxMore').onclick=()=>{size+=80;show()};
    }
    $('#sxFilter').value=filter;
    $('#sxFilter').oninput=e=>{filter=e.target.value;size=40;show()};
    all('[data-sx]').forEach(b=>b.onclick=()=>{active=b.dataset.sx;size=40;show()});
    $('#sxRun').onclick=()=>request('scan');
    $('#sxSync').onclick=()=>request('sync',{source:$('#sxSource').value});
    $('#sxFill').onclick=()=>request('backfill',{source:$('#sxSource').value});
    $('#sxSave').onclick=()=>request('configure',{source:$('#sxPrimary').value,fallbacks:all('.sxFallback').map(x=>x.value).filter(Boolean),daily:$('#sxAuto').checked,notify:$('#sxNotify').value});
    show();
  }
  $('#technical-detail').addEventListener('technical-update',()=>{if(!state?.busy)void request()},{signal});
  void request();
}
return {sequoiaPage};
})();
