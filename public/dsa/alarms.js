(async function({el,id,call,signal,db,saved,esc,code,dCard,dTable,dNote,dMetrics,deskStock}){
  const $=selector=>el.querySelector(selector);
  const scopes={single:'单只股票',watch:'全部自选股',holdings:'正式持仓',account:'指定独立账户'};
  const periods={live:'盘中报价',daily:'日线收盘',five:'持仓 5 分钟信号'};
  const conditions={above:'价格 ≥',below:'价格 ≤',up:'涨幅 ≥',down:'跌幅 ≥'};
  const technical={sell:'卖出信号',hold:'持有信号',add:'技术观察信号'};
  const states={simulated:'模拟命中',triggered:'本地触发',miss:'未达标',cooldown:'已抑制',skipped:'跳过',failed:'核验失败'};
  const opts=items=>Object.entries(items).map(([key,text])=>`<option value="${esc(key)}">${esc(text)}</option>`).join('');
  const stamp=t=>esc(t?.replace('T',' ')||'—');
  const number=n=>Number.isFinite(n)?String(+n.toFixed(4)):'—';
  const unit=r=>['up','down'].includes(r.direction)?'%':' 元';
  const condition=r=>r.period==='five'?esc(technical[r.direction]):esc(conditions[r.direction])+` ${number(r.threshold)}${unit(r)}`;
  const observed=(r,x)=>r.period==='five'?esc(x.value??'—'):Number.isFinite(x.value)?number(x.value)+unit(r):'—';
  let data=await call('status'),busy=false,detail=null,otherWatch=null;
  if(signal.aborted)return;
  const watch=()=>otherWatch??[...saved];
  const accounts=()=>Object.fromEntries((data.accounts??[]).map(a=>[a.id,a.name]));
  const target=r=>r.scope==='single'?deskStock(r.symbol):r.scope==='account'?esc(accounts()[r.account]||'独立账户待核验'):esc(scopes[r.scope]);
  const action=(op,label,r)=>`<button class="link" data-op="${op}" data-rule="${r.id}">${label}</button>`;
  el.innerHTML=dCard('批量预警 · '+(data.temporary?'临时预览':'仅本机记录'),
    dNote('新规则默认暂停。单股、正式持仓和独立账户由正式服务每 15 秒检查。自选股只在本页打开时每 15 秒检查，离开本页即停止。浏览器后台可能延迟。')+
    dNote('不发送通知，不下单。模拟只读，即使规则暂停也能试算，不改变触发历史或冷却。每条规则按股票分别冷却。')+
    `<form class="d-form" autocomplete="off">
      <label>范围<select name="scope">${opts(scopes)}</select></label>
      <label data-stock>股票<input name="symbol" placeholder="代码或完整名称" value="${esc(code(id))}" maxlength="20" required></label>
      <label data-account>独立账户<select name="account"></select></label>
      <label>确认方式<select name="period">${opts(periods)}</select></label>
      <label>条件<select name="direction">${opts(conditions)}</select></label>
      <label data-limit><span>阈值（元）</span><input name="threshold" type="number" step="any" min="0.000001" max="1000000" value="10" required></label>
      <label>冷却（分钟）<input name="cooldown" type="number" step="1" min="1" max="1440" value="30" required></label>
      <button value="test">一次模拟</button><button value="create" class="primary">保存为暂停</button>
    </form><div data-tip></div><p role="status" data-msg></p>`)+
    '<div data-rules></div><div data-view></div><div data-logs></div>';
  const form=$('form'),f=form.elements;
  function fields(){
    const scope=f.scope.value;
    f.period.querySelector('[value=five]').disabled=scope!=='holdings';
    if(scope!=='holdings'&&f.period.value==='five')f.period.value='live';
    const five=f.period.value==='five';
    if(!Object.hasOwn(five?technical:conditions,f.direction.value))f.direction.innerHTML=opts(five?technical:conditions);
    for(const [key,selector,enabled] of [['symbol','[data-stock]',scope==='single'],['account','[data-account]',scope==='account'],['threshold','[data-limit]',!five]]){
      f[key].disabled=!enabled;$(selector).style.display=enabled?'':'none';
    }
    $('[data-limit] span').textContent=['up','down'].includes(f.direction.value)?'阈值（%）':'阈值（元）';
    const tip=five?'只读取正式持仓已确认的 5 分钟技术信号，未结束的 K 线和无效报价不触发。':f.period.value==='daily'?
      '模拟用最近已核验交易日收盘。正式检查只在当日收盘快照发布后进行。':'只使用交易时段内有效成交报价。超过 15 秒、停牌、缺价或午休时跳过，不用缓存估值替代。';
    $('[data-tip]').innerHTML=dNote(tip+(scope==='account'&&!data.accounts?.length?' 请先在<a class="link" href="#desk-accounts">独立账户</a>核对记录。':''));
  }
  form.onchange=fields;
  function params(){
    const r={scope:f.scope.value,period:f.period.value,direction:f.direction.value,cooldown:f.cooldown.valueAsNumber};
    if(r.scope==='single'){
      const q=f.symbol.value.trim().toLowerCase();
      r.symbol=db.stocks.find(s=>[s.id,code(s.id),s.name.toLowerCase()].includes(q))?.id;
      if(!r.symbol)throw Error('请填写当前快照中的六位股票代码或完整名称。');
    }
    if(r.scope==='account')r.account=+f.account.value;
    if(r.period!=='five')r.threshold=f.threshold.valueAsNumber;
    if(r.scope==='watch')r.watch=watch();
    return r;
  }
  function renderDetail(result){
    if(!result){$('[data-view]').innerHTML='';return}
    const {rule:r,rows,at,simulation,reason}=result;
    $('[data-view]').innerHTML=dCard((simulation?'一次模拟':'最近检查')+' · '+target(r)+' · '+condition(r),
      dNote(`${stamp(at)} 北京时间 · 共 ${result.count??rows.length} 只，显示 ${rows.length} 只。${esc(reason||'')}${simulation?'忽略冷却，仅显示原冷却截止时间。不发送，不记录。':'仅本机记录，不发送。'}`)+
      dTable(['股票','结果','观察值','行情 / 确认时间','原因','冷却截止'],rows.map(x=>[deskStock(x.id),esc(states[x.status]),observed(r,x),stamp(x.stamp),esc(x.reason||'—'),stamp(x.until)])));
  }
  function render(){
    const prior=f.account.value;
    f.account.innerHTML=opts(accounts());
    if(prior&&accounts()[prior])f.account.value=prior;
    fields();
    $('[data-rules]').innerHTML=dCard('本地规则',dMetrics([['已启用',data.rules.filter(r=>r.enabled).length],['规则总数',data.rules.length],['当前自选',watch().length],['保留触发',data.history.length]])+
      dTable(['编号','范围','确认方式','条件','冷却','状态','最近检查','操作'],data.rules.map(r=>{
        const last=data.last[r.id];
        return [r.id,target(r),esc(periods[r.period]),condition(r),r.cooldown+' 分钟',r.enabled?'已启用':'暂停',last?stamp(last.at)+' '+action('last',`${last.count} 只`,r):'暂无记录',
          [action('test','模拟',r),action(r.enabled?'pause':'enable',r.enabled?'暂停':'启用 / 恢复',r),action('remove','删除',r)].join(' · ')];
      })));
    $('[data-logs]').innerHTML=dCard('触发历史 · 最近 500 条',dTable(['检查时间','规则','股票','条件','观察值','行情时间','冷却截止','通知结果'],data.history.map(x=>[stamp(x.at),x.rule,deskStock(x.id),condition(x),observed(x,x),stamp(x.stamp),stamp(x.until),esc(x.notification)])))+
      dCard('异常与跳过 · 最近 100 条',dNote('连续相同异常只记首次。逐股原因可查看规则的最近检查。')+dTable(['时间','规则','原因'],data.errors.map(x=>[stamp(x.at),x.rule,esc(x.reason)])));
    if(detail&&!detail.simulation){
      const r=data.rules.find(x=>x.id===detail.rule.id);
      detail=r&&data.last[r.id]?{rule:r,...data.last[r.id]}:null;
    }
    renderDetail(detail);
  }
  async function perform(fn,background=false){
    if(busy||signal.aborted)return;
    busy=true;
    if(!background)$('[data-msg]').textContent='正在核验…';
    try{
      const text=await fn();
      if(signal.aborted)return;
      if(!background)$('[data-msg]').textContent=text||'';
      render();
    }catch(e){if(!signal.aborted)$('[data-msg]').textContent=e.message}
    finally{busy=false}
  }
  async function simulate(input){
    detail=await call('test',input);
    return `模拟完成，${detail.rows.filter(x=>x.hit).length} 只命中。未改动历史和冷却。`;
  }
  form.onsubmit=e=>{
    e.preventDefault();
    perform(async()=>{
      const draft=params();
      if(e.submitter?.value!=='create')return simulate(draft);
      await call('create',draft);data=await call('status');detail=null;
      return '已保存，尚未启用。';
    });
  };
  $('[data-rules]').onclick=e=>{
    const button=e.target.closest('[data-op]');if(!button)return;
    const {op,rule}=button.dataset,ruleId=+rule,r=data.rules.find(x=>x.id===ruleId);
    if(op==='remove'&&!confirm('删除这条本地规则？已记录的历史仍会保留。'))return;
    perform(async()=>{
      if(op==='last'){detail={rule:r,...data.last[ruleId]};return}
      if(op==='test')return simulate({ruleId,...(r.scope==='watch'?{watch:watch()}:{})});
      await call(op,{ruleId,confirm:op==='remove'});data=await call('status');detail=null;
      return op==='remove'?'已删除本地规则。':op==='pause'?'规则已暂停，保留原冷却。':'已启用，是否完成检查请看最近检查时间。';
    });
  };
  const refresh=()=>perform(async()=>{
    if(data.rules.some(r=>r.enabled&&r.scope==='watch'))await call('watch',{watch:watch()});
    data=await call('status');
  },true);
  window.addEventListener('storage',e=>{
    if(e.key==='zhishi-watch'||e.key===null){
      try{const list=JSON.parse(e.newValue??'[]');if(Array.isArray(list))otherWatch=list}catch{}
    }
  },{signal});
  const timer=setInterval(refresh,15000);
  signal.addEventListener('abort',()=>clearInterval(timer),{once:true});
  render();
})
