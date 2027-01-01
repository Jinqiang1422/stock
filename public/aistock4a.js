const {stagePage}=(()=>{
async function stagePage(signal,initialTab){
  $('#technical-detail').innerHTML='<div id="stageBoard" aria-live="polite" class="stage-board"></div>';
  const board=$('#stageBoard');
  const message=t=>board.innerHTML=`<div class="surface lab-note">${esc(t)}</div>`;
  if(!online)return message('请启动本机看板读取阶段跟踪。离线页不保存个人匹配结果。');
  message('正在读取本机阶段快照…');
  const tabs={buy:'放量突破',sell:'放量破位',personal:'持仓与自选',sector:'行业阶段',radar:'资金雷达',moves:'量能异动',dragon:'擒龙',first:'首板观察'};
  const txt=v=>esc(v??'—'),num=v=>numberText(v),rel=v=>Number.isFinite(v)?fix(v,1)+' pp':'—';
  const flow=v=>Number.isFinite(v)?`<span class="${color(v)}">${fix(v/1e8)}</span>`:'—';
  const stock=r=>lookup[r.code]?learnButton(r.code)+liveTag(r.code):txt(r.name||r.code);
  const badge=s=>s?`<b class="stage-tag stage-${Number(s[1])}">${esc(s)}</b>`:'—';
  let stageTab=Object.hasOwn(tabs,initialTab)?initialTab:'buy',stageQuery='',timer,running=false;
  let data,personal,seq=0;
  const shortTerm=['dragon','first'];
  const tabButton=key=>`<button data-stage="${key}" aria-pressed="${key===stageTab}">${tabs[key]}</button>`;
  signal.addEventListener('abort',()=>clearTimeout(timer),{once:true});
  async function update(refresh=false){
    const token=++seq;
    clearTimeout(timer);
    try{
      if(refresh)await api('aistock4a',{op:'refresh'},signal);
      const mine=stageTab==='personal';
      const r=await api('aistock4a',{op:'status',personal:mine,watch:mine?[...saved]:[]},signal);
      if(signal.aborted||token!==seq)return;
      if(!r.installed)return message('未安装 AIStock4A，请使用 Python 3.11+ 运行 scripts/setup-aistock4a.py。');
      ({data,personal}=r);
      const {status,canRun}=r;
      if(refresh||running!==status.running)void refreshTechnical();
      running=status.running;
      const action=status.running?`<span class="blue">更新中 · ${txt(status.step)}</span>`:
        `<button class="primary" id="stageRun" ${canRun?'':'disabled'}>更新盘后数据</button>`;
      const stale=data&&data.asOf!==db.date;
      const unmatched=data&&!stale&&db.revision&&data.revision!==db.revision;
      const delay=data?.sectors.filter(s=>s.asOf!==data.asOf)||[];
      const range=[...new Set(delay.map(s=>s.asOf))].sort();
      const alerts=[
        stale&&`阶段快照 ${data.asOf} 与知势 ${db.date} 不同日，不展示跨日匹配。`,
        unmatched&&'阶段数据与本次收盘版本未匹配，仅展示原结果。更新后再核对持仓和自选。',
        data&&data.total>data.sectors.length&&(data.total-data.sectors.length)+' 个行业缺少有效指数日线。',
        delay.length&&`${delay.length} 个行业指数仍为 ${range[0]}${range.length>1?' 至 '+range.at(-1):''} 历史数据。`,
        status.failed.length&&'未完成 · '+status.failed.join('、'),
      ].filter(Boolean);
      board.innerHTML=`<section class="surface stage-intro">
        <div class="stage-line"><h2>${data?txt(data.asOf)+' 收盘':'等待首次更新'} · AIStock4A</h2>
        ${action}</div>
        <p>${data?`个股阶段覆盖 ${data.universe} 只 · 成分股快照 ${data.covered}/${data.total} 个行业。`:''}独立研究信号，不改变每日精选。${canRun?'':'交易日 15:10 后取得当日收盘数据可更新。'}</p>
        ${alerts.map(a=>`<p class="stage-alert">${esc(a)}</p>`).join('')}
        ${data?`<div class="stage-indices">${data.indices.map(i=>`<div>${txt(i.name)} ${badge(i.asOf===data.asOf?i.sub:null)}<small>${i.asOf!==data.asOf?txt(i.asOf):'年线偏离 '+numberText(i.dev250,'%')}</small></div>`).join('')}</div>`:''}
      </section>
      <section class="surface stage-results" ${!data||stale?'hidden':''}>
        <div class="stage-tabs">${Object.keys(tabs).filter(k=>!shortTerm.includes(k)).map(tabButton).join('')}
          <details ${shortTerm.includes(stageTab)?'open':''}><summary class="link">短线研究 ${ico('down',14)}</summary>${shortTerm.map(tabButton).join('')}</details>
        </div>
        <div class="stage-line"><input id="stageSearch" type="search" placeholder="筛选名称、代码或行业" aria-label="筛选当前列表" value="${esc(stageQuery)}"><span id="stageCount"></span></div>
        <div id="stageTable"></div>
      </section>
      <details class="surface stage-intro"><summary>阶段与信号怎么看</summary>
        <p>S1 筑底、S2 上升、S3 顶部、S4 下跌。细分状态参考年线、5 周斜率、均线排列和相对强弱。RS60 是近 60 个交易日相对沪深 300 的涨幅差，单位为百分点。</p>
        <p>突破要求 S2 阶段收盘超过此前 60 日最高收盘，成交量达到含当日 50 日均量的 1.3 倍。破位取此前 60 日最低收盘，同样需要放量。突破防守线为关键点减去 1.5 倍 ATR20。回落、破位修复及假突破需要另行复核。</p>
        <p>知势按同日收盘价匹配上游行业成分股。上游优先取腾讯前复权日线，可能回退至新浪未复权日线，除权前后需核实。资金雷达展示重叠区间净额，无法证明机构身份或逐日连续流入。</p>
      </details>`;
      if($('#stageRun'))$('#stageRun').onclick=e=>{e.currentTarget.disabled=true;update(true)};
      const buttons=board.querySelectorAll('[data-stage]');
      buttons.forEach(button=>button.onclick=()=>{
        stageTab=button.dataset.stage;
        stageQuery=$('#stageSearch').value='';
        buttons.forEach(b=>b.setAttribute('aria-pressed',String(b===button)));
        if(stageTab==='personal'){
          $('#stageTable').textContent='正在核对持仓与自选…';
          $('#stageCount').textContent='';
          personal=null;
          void update();
        }else table();
      });
      if(data&&!stale){
        $('#stageSearch').oninput=e=>{stageQuery=e.target.value;table()};
        table();
      }
      if(status.running)timer=setTimeout(()=>update(),5000);
    }catch(e){
      if(token!==seq||signal.aborted)return;
      message(e.message);
      board.insertAdjacentHTML('beforeend','<button class="link" id="stageRetry">重新读取</button>');
      $('#stageRetry').onclick=()=>update();
    }
  }
  function table(){
    const d=data,tab=stageTab;
    let rows,cols,values,info;
    if(tab==='buy'||tab==='sell'){
      const buy=tab==='buy';
      rows=d.focus?.filter(r=>r.sig===tab);
      info=`近 10 个交易日 · ${d.from||'—'} 起 · ${buy?'观察池保留 S1/S2 的 A、B 档，最多 60 只。评分不代表胜率。':'最多 20 只，未入池的持仓请看「持仓与自选」。'}`;
      if(d.excluded)info+=' 突破与破位合计有 '+d.excluded+' 个候选未通过图表或数据核对，已剔除。';
      cols=['股票','信号日','当前阶段','当前状态','收盘','关键点','信号量比',...(buy?['防守线','质量分']:[]),'RS60','行业'];
      values=r=>[stock(r),txt(r.sig_date),badge(r.sub),
        buy?(r.status==='false_break'?'三日内假突破':r.close<=r.pivot?'已回落':'在关键点上方'):(r.close>=r.pivot?'已收回':'仍在下方'),
        num(r.close),num(r.pivot),numberText(r.vol_ratio,'×'),...(buy?[num(r.stop),`<button class="blue" data-grade="${esc(r.code)}">${txt(r.grade)} ${txt(r.quality)} ⓘ</button>`]:[]),rel(r.rs60),txt(r.industry)];
    }else if(tab==='personal'){
      rows=personal?.rows;
      info=!personal?'请先更新阶段数据并核对收盘版本。':(personal.held?'':'持仓账本不可用。')+'按本机代码匹配，显示上游最近记录的信号，可能早于观察池窗口。缺少覆盖不等于无风险。';
      cols=['股票','来源','阶段','收盘','年线','RS60','最近信号','信号日','关键点','防守线'];
      values=r=>[stock(r),[personal.held?.includes(r.code)&&'持仓',saved.has(r.code)&&'自选'].filter(Boolean).join(' / '),
        r.sub?badge(r.sub):'未覆盖',num(r.close),num(r.ma250),rel(r.rs60),r.unverified?'待核验':r.sig==='buy'?'突破':r.sig==='sell'?'破位':'—',txt(r.sig_date),r.sig&&!r.unverified?num(r.pivot):'—',r.sig==='buy'&&!r.unverified?num(r.stop):'—'];
    }else if(tab==='sector'){
      rows=[...d.sectors].sort((a,b)=>b.asOf.localeCompare(a.asOf)||(b.rs60??-Infinity)-(a.rs60??-Infinity));
      info='按行业指数日期和相对强弱排列。个股数据日期可与行业指数不同。';
      cols=['行业','指数日期','阶段','RS60','年线偏离','5 周斜率','最近切换','原阶段'];
      values=r=>[txt(r.name),txt(r.asOf),badge(r.sub),rel(r.rs60),numberText(r.dev250,'%'),numberText(r.slope_5w,'%'),txt(r.changed),txt(r.changed_from)];
    }else if(tab==='radar'){
      rows=d.radar?.rows;
      const s=d.radar?.source;
      info=`主力净额 · 亿元 · ${s?.source||'来源待核实'} ${s?.asof||''} ${s?.stale?'缓存已过期':''} ${s?.note||''}`;
      cols=['行业','涨跌幅','当日净额','近 5 日净额','近 20 日净额'];
      values=r=>[txt(r.name),yoy(r.chg),flow(r.main),flow(r.main5),flow(r.main20)];
    }else if(tab==='moves'){
      rows=d.moves;
      info=`行情返回 ${d.quotes??'—'} 只，展示同日量能异动。量比取行情源快照，与突破所用的 50 日均量口径不同。`;
      cols=['股票','类型','价格','涨跌幅','量比','行业'];
      values=r=>[stock(r),txt(r.tag),num(r.price),yoy(r.chg),numberText(r.vol_ratio,'×'),txt(r.industry)];
    }else if(tab==='dragon'){
      rows=d.dragon;info='潜龙池含异动候选，尚需下一交易日验证。监管提示是模型估计。';
      cols=['股票','行业','连板数','炸板次数','监管提示'];
      values=r=>[stock(r),txt(r.hybk||r.industry),txt(r.lbc),txt(r.zbc),txt(r.reg?.label)];
    }else{
      rows=d.first;info='从涨停池排除一字板、连板及 ST，供下一交易日观察。';
      cols=['股票','行业','首次封板','炸板次数'];
      values=r=>[stock(r),txt(r.industry),txt(r.first_seal),txt(r.zbc)];
    }
    const q=stageQuery.trim().toLowerCase();
    const filtered=rows?.filter(r=>[r.code,r.name,lookup[r.code]?.name,r.industry,r.hybk,r.sub,r.tag].some(x=>x?.toLowerCase().includes(q)));
    $('#stageCount').textContent=rows?`${filtered.length} / ${rows.length} 项`:'未生成';
    const empty=!rows?'该项暂无有效快照。':q?'没有匹配结果。':tab==='personal'?'还没有持仓或自选。':'本期没有匹配项。';
    const stars=!['personal','sector','radar'].includes(tab);
    $('#stageTable').innerHTML=`<p>${esc(info)}</p>${!filtered?.length?`<div class="lab-note">${empty}</div>`:
      `<div class="scroll"><table><thead><tr>${cols.map(c=>`<th>${c}</th>`).join('')}${stars?'<th>自选</th>':''}</tr></thead><tbody>${filtered.map(r=>`<tr>${values(r).map(c=>`<td>${c}</td>`).join('')}${stars?`<td>${lookup[r.code]?star(r.code):'—'}</td>`:''}</tr>`).join('')}</tbody></table></div>`}`;
  }
  board.onclick=e=>{
    const button=e.target.closest('[data-grade]');
    if(!button)return;
    const r=data.focus.find(x=>x.code===button.dataset.grade);
    if(!r)return;
    const labels={close_pos:'收盘位置',vol:'量能强度',base:'平台蓄势',heat:'热度',struct:'均线结构',risk:'风险控制'};
    const factors=Object.entries(labels).map(([key,label])=>`<tr><td>${label}</td><td>${numberText(r.detail?.[key])}</td></tr>`).join('');
    dialog(name(r.code)+' · 突破质量分',`<div class="doc"><p>${txt(r.sig_date)} · ${txt(r.grade)} 档 ${txt(r.quality)} 分，总分按分项未舍入值计算。</p>
      <p>信号收盘 ${num(r.price)} 元，前高 ${num(r.pivot)} 元，成交量为 50 日均量的 ${num(r.vol_ratio)} 倍。ATR20 为 ${numberText(r.atr20)} 元，防守线 ${num(r.stop)} 元。</p>
      <table><tbody>${factors}</tbody></table>
      <p>${r.status==='false_break'?'突破后三个交易日内曾跌回关键点下方。':'信号可能失效，请核实后续走势。'}</p>
      </div>`);
  };
  $('#technical-detail').addEventListener('technical-update',()=>{if(!running)void update()},{signal});
  await update();
}
return {stagePage};
})();
