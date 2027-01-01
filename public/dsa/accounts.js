(async function({el,call,signal,esc,dCard,dTable,dNote,dMetrics}){
  const kinds={initial:'初始化现金',in:'转入',out:'转出',adjustIn:'现金调增',adjustOut:'现金调减',trade:'成交',dividend:'现金分红',bonus:'送股',transfer:'转增',split:'拆股',create:'新增账户',csv:'券商对账',snapshot:'记录资产快照'};
  const brokers={auto:'自动识别',huatai:'华泰',citic:'中信',cmb:'招商'};
  const riskNames={concentration:'单股集中度',exposure:'股票仓位',drawdown:'最大回撤',price_stale:'缺价或停牌（笔）',stop_loss:'持仓亏损',loss:'持仓亏损'};
  const money=(n,d=2)=>Number.isFinite(n)?n.toLocaleString('zh-CN',{minimumFractionDigits:d,maximumFractionDigits:d}):'待核验';
  const rate=n=>Number.isFinite(n)?money(n)+'%':'待核验';
  const ratio=(n,v)=>rate(v>0&&Number.isFinite(n)?100*n/v:null);
  const opts=map=>Object.entries(map).map(([k,v])=>`<option value="${esc(k)}">${esc(v)}</option>`).join('');
  const btn=label=>`<button class="primary">${label}</button>`;
  const num=(key,label,value='',step='any')=>`<label>${label}<input type="number" name="${key}" min="0" step="${step}" required value="${esc(String(value))}"></label>`;
  const code='<label>股票代码<input name="symbol" inputmode="numeric" required pattern="[0-9]{6}" maxlength="6" placeholder="六位代码"></label>';
  const form=(kind,body,title)=>`<form class="d-form" data-op="${kind}" autocomplete="off">${body}${btn(title||'预览')}</form>`;
  const alertTable=rows=>dTable(['日期','模拟触发项','观测值','阈值'],rows.map(x=>[esc(x.day),esc(riskNames[x.type]),money(x.value),money(x.threshold)]));
  let current,limits={},busy=false,tab='hold';
  function entries(v){
    const date=`<label>日期<input type="date" name="day" value="${esc(v.asOf)}" max="${esc(v.asOf)}" required></label>`;
    if(!v.scope)return dNote('请选择一个独立账户后录入，合并视图不接受流水。');
    if(v.totals.total_cash===null)return dNote('未初始化。请填首次成交前的实际现金，不要填写当前余额。')+form('initial',date+num('amount','期初现金（元）','','0.01'),'预览初始化');
    return `<h3>现金流水</h3>`+form('cash',date+`<select aria-label="资金方向" name="kind">${opts({in:'转入',out:'转出',adjustIn:'现金调增',adjustOut:'现金调减'})}</select>`+num('amount','金额（元）','','0.01')+'<label>备注<input name="note" maxlength="60"></label>')+
      `<h3>手工成交</h3>`+form('trade',date+code+'<select aria-label="方向" name="side"><option value="buy">买入</option><option value="sell">卖出</option></select>'+num('price','成交价')+num('quantity','股数','',1)+num('fee','手续费',0)+num('tax','税费',0)+'<label>成交编号<input name="uid" maxlength="60"></label>')+
      `<h3>券商对账单</h3>`+form('csv',`<select name="broker" aria-label="券商">${opts(brokers)}</select><input aria-label="成交明细" type="file" name="file" accept=".csv" required>`,'解析并预览')+
      dNote('仅导入人民币普通成交，CSV 不超过 512 KB、1000 行。按日期及文件内顺序记账，先排好同日成交。重叠字段请手选模板。缺少费税列时只按零试算，确认无此费用后才能导入。')+
      `<h3>公司行为</h3>`+form('corp',date+code+`<select name="kind" aria-label="公司行为">${opts({dividend:'现金分红',bonus:'送股',transfer:'转增',split:'拆股'})}</select>`+num('value','每股实收元或股数倍数'))+
      dNote('同日先分红再变更股数，最后处理成交。10 转 3 填 1.3；同日多项送转合并填总倍数。使用未复权收盘价，分红不要再记转入。');
  }
  function details(v,preview){
    const t=v.totals,r=v.risk,c=v.changes;
    const moves=v.selected.flatMap(a=>a.movements.map(x=>({...x,account:a.account_name}))).filter(x=>!preview||x.index>=c.start).sort((a,b)=>b.day.localeCompare(a.day)||b.index-a.index);
    const holdings=v.selected.flatMap(a=>a.positions.map(p=>[esc(a.account_name),esc(p.symbol+' '+p.name),money(p.quantity,0),money(p.avg_cost,4),money(p.fifo_cost,4),money(p.last_price),money(p.market_value_base),money(p.unrealized_pnl_base),ratio(p.market_value_base,t.total_market_value),ratio(p.market_value_base,t.total_equity)]));
    const summary=dMetrics([['可用现金',money(t.total_cash)],['股票市值',money(t.total_market_value)],['总资产',money(t.total_equity)],['净转入含期初',money(t.capital)],['累计损益含分红',money(t.pnl)],['股票仓位',rate(t.exposure)],['现金比例',rate(t.cashRatio)],['策略上限',rate(t.cap)],['剩余额度',money(t.available)]])+dNote('金额单位为元。剩余额度取现金与总资产 × 新仓上限减已持市值的较小值，最低为零。策略过期或数据不足时不估算。');
    const position=()=>dCard('账户与持仓',dTable(['账户','现金','市值','资产','累计损益','已实现 · 加权','已实现 · FIFO','浮盈 · 加权','浮盈 · FIFO','手续费','税费'],v.selected.map(a=>[esc(a.account_name),...[a.total_cash,a.total_market_value,a.total_equity,a.pnl,a.realized_pnl,a.fifo_realized,a.unrealized_pnl,a.fifo_unrealized,a.fee_total,a.tax_total].map(x=>money(x))]))+
      dTable(['账户','股票','股数','加权成本','FIFO 成本','收盘','市值','浮盈 · 加权','占持股','占总资产'],holdings)+dNote('默认按加权平均核算，FIFO 仅作对照。分红进入现金，不计入卖出已实现损益。'));
    const ledger=()=>dCard(preview?'本次待核验流水':'资金与成交明细',dTable(['日期','账户','类型','代码 / 名称','股数','成交价','成交额','手续费','税费','每股分红 / 倍数','现金变动','余额','成交编号 / 备注'],moves.map(x=>[esc(x.day),esc(x.account),esc(x.kind==='trade'?(x.side==='buy'?'买入':'卖出'):kinds[x.kind]),esc([x.symbol,x.name].filter(Boolean).join(' ')),x.quantity??'—',x.price??'—',x.price?money(x.price*x.quantity):'—',x.fee??'—',x.tax??'—',x.value??'—',money(x.delta),money(x.balance),esc(x.uid||x.note||'—')])));
    const history=()=>{
      const h=v.history,nav=h.map(p=>p.nav),lo=Math.min(...nav),span=Math.max(...nav)-lo||1;
      const line=h.length>1?`<svg role="img" aria-label="净值曲线" viewBox="0 0 500 90" style="width:100%;max-height:180px"><polyline fill="none" stroke="currentColor" stroke-width="2" points="${nav.map((n,i)=>`${3+494*i/(nav.length-1)},${85-80*(n-lo)/span}`).join(' ')}"/></svg>`:dNote('历史不足两期，净值变化和回撤待核验。');
      return dCard('资产快照与净值',line+dNote('只用已记录的收盘点及本次试算。首次正资产归一，转入、转出和现金调整按区间初外部资金处理，不计投资收益。合并仅取共同日期。')+dTable(['日期','资产','现金','股票市值','净转入','净值'],[...h].reverse().map(p=>[esc(p.day),money(p.total_equity),money(p.total_cash),money(p.total_market_value),money(p.capital),money(p.nav,6)])));
    };
    const risk=()=>dCard('风险试算 · 不发送通知',form('limits',Object.entries(r.limits).map(([k,n])=>num(k,riskNames[k]+' %',n,.01)).join(''),'模拟阈值')+
      dMetrics([['沪深京股票暴露',rate(t.exposure)],['人民币资产',t.total_equity>0?'100%':'待核验'],['180 日最大回撤',rate(r.drawdown?.max_drawdown_pct)],['当前回撤',rate(r.drawdown?.current_drawdown_pct)]])+
      dNote('个股及行业集中度以持股市值为分母。缺价时不计算集中度、总资产或剩余额度。止损按加权成本试算。')+
      alertTable(r.alerts.map(x=>({...x,day:v.asOf})))+
      dTable(['股票','持股市值占比'],(r.concentration?.top_positions||[]).map(p=>[esc(p.symbol),rate(p.weight_pct)]))+
      dTable(['行业','持股市值占比'],(r.industry?.top_sectors||[]).map(p=>[esc(p.sector==='UNCLASSIFIED'?'未分类':p.sector),rate(p.weight_pct)]))+
      dTable(['账户编号','接近或触及亏损线','亏损比例'],r.stop_loss.items.map(p=>[p.account_id,esc(p.symbol),rate(p.loss_pct)]))+
      dNote('当前前 60 只持股，取最近 20 次共同记录的日涨跌幅，至少 15 期。')+dTable(['股票甲','股票乙','收益相关系数'],v.pairs.map(p=>[esc(p.a),esc(p.b),money(p.r,3)]))+'<h3>已确认时的模拟触发记录</h3>'+alertTable([...v.log].reverse()));
    return dCard((v.scope?esc(v.selected[0].account_name):'合并账户')+' · '+esc(v.asOf)+' 收盘',summary)+
      (preview?(c.added?ledger():'')+position():({hold:position,flow:ledger,history,risk,edit:()=>dCard('录入与对账',entries(v))})[tab]());
  }
  function render(v,preview=false,message=''){
    if(signal.aborted)return;
    const c=v.changes;
    const head=preview?dCard('待核验 · 尚未写入',dNote(esc(message))+(c.broker?dNote(`${esc(brokers[c.broker])} · ${c.count} 行，新增 ${c.added}，跳过重复 ${c.duplicates}。字段：${esc(Object.values(c.columns).filter(Boolean).join('、'))}。费税列：${esc(c.fees.join('、')||'未提供')}。`):'')+
      (c.missingFees?.length?`<label><input data-zero type="checkbox"> 对账单缺少${esc(c.missingFees.join('、'))}列，我已核实这些缺项确实为零</label>`:'')+(c.invalidated?dNote(`补录将使 ${c.invalidated} 个历史快照失效。`):'')+`<div class="d-form">${v.token?'<button class="primary" data-confirm>确认写入独立账户</button>':''}<button data-cancel>取消预览</button></div>`):
      dCard('独立账户 · '+(v.temporary?'临时预览':'本机加密'),dNote('这里独立对账，不与正式交易账本或提醒同步。每次确认同时记录本期资产及模拟触发。')+'<a class="link" href="#holdings">我的持仓 · 记录操作、理由与核查消息 →</a>'+
        `<div class="d-form"><select aria-label="选择账户" data-account><option value="0">合并视图</option>${v.accounts.map(a=>`<option value="${a.id}" ${v.scope===a.id?'selected':''}>${esc(a.name)}</option>`).join('')}</select>`+Object.entries({hold:'持仓',edit:'录入与对账',flow:'流水',history:'净值',risk:'风险'}).map(([k,label])=>`<button data-tab="${k}" class="${k===tab?'primary':''}">${label}</button>`).join('')+'</div>'+
        form('create','<label>账户名称<input name="name" maxlength="30" required placeholder="不填券商账号"></label>','新增账户')+(v.totals.total_equity!=null?form('snapshot','','预览并记录快照'):'')+dNote(esc(message)));
    el.innerHTML='<div data-msg role="status"></div>'+head+(v.accounts.length?details(v,preview):dNote('请先新增账户，再明确确认期初现金。'));
    const exec=async fn=>{
      if(busy)return;
      busy=true;
      const msg=el.querySelector('[data-msg]');msg.textContent='正在核对…';
      try{await fn()}catch(e){msg.textContent=e.message;msg.scrollIntoView({block:'nearest'})}finally{busy=false}
    };
    const select=el.querySelector('[data-account]');
    if(select)select.onchange=()=>{const account=+select.value;select.value=v.scope;exec(()=>load(account))};
    for(const b of el.querySelectorAll('[data-tab]'))b.onclick=()=>{if(!busy){tab=b.dataset.tab;render(v)}};
    for(const f of el.querySelectorAll('form'))f.onsubmit=e=>{
      e.preventDefault();exec(async()=>{
        const action={kind:f.dataset.op,...Object.fromEntries(new FormData(f))};
        if(action.kind==='limits'){delete action.kind;return load(v.scope,'已更新本次模拟阈值。',action)}
        if(action.kind==='csv'){
          if(action.file.size>524288)throw Error('请分批导入，每批最多 512 KB。');
          const bytes=new Uint8Array(await action.file.arrayBuffer());let raw='';
          for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192));
          action.csv=btoa(raw);delete action.file;
        }
        const next=await call('preview',{account:v.scope,action,limits});
        render(next,true,kinds[action.kind]+' · 请核对以下结果，五分钟内有效。');
        el.scrollIntoView({block:'start'});
      });
    };
    const cancel=el.querySelector('[data-cancel]'),confirm=el.querySelector('[data-confirm]');
    if(cancel)cancel.onclick=()=>{if(!busy)render(current)};
    if(confirm)confirm.onclick=()=>exec(async()=>{
      const zero=el.querySelector('[data-zero]');
      if(zero&&!zero.checked)throw Error('请先核实缺少的费税，金额不为零请取消并补全明细。');
      const result=await call('confirm',{token:v.token,confirm:true,zeroFees:Boolean(zero?.checked)});
      delete v.token;current=v;tab=v.totals.total_cash==null?'edit':'hold';
      render(v,false,result.changes.broker?`导入完成，新增 ${c.added} 笔，跳过 ${c.duplicates} 笔重复成交。`:'已确认独立账户记录。');
    });
  }
  async function load(account,message='',settings=limits){
    current=await call('overview',{account,limits:settings});limits=settings;
    if(current.scope&&current.totals.total_cash===null)tab='edit';
    render(current,false,message);
  }
  await load(0);
})
