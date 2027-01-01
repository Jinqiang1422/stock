(async function({el,call,esc,dCard,dTable,dNote,dMetrics,fix}){
  const q=s=>el.querySelector(s),val=v=>Number.isFinite(v)?fix(v):'待核验',percent=v=>Number.isFinite(v)?fix(v*100)+'%':'—';
  const weights=obj=>Object.entries(obj).map(([code,w])=>esc(code==='CASH'?'现金':code)+' '+percent(w)).join(' · ')||'无';
  const field=(label,key,n,min,max)=>`<label>${label}<input name="${key}" required type="number" step="any" min="${min}" max="${max}" value="${n}"></label>`;
  el.innerHTML=dCard('轮动研究 · 不操作账户',dNote('复用 DSA 绝对动量过滤，信号与模拟成交分开。按需请求东财或腾讯前复权日线。收益不代表未来表现。')+`<form class="d-form" id="etfTest">
    <label>风险池<input name="pool" required size="27" value="510300,510500,159915"></label><label>防守资产<input name="safe" placeholder="留空用现金" maxlength="6"></label>
    <select name="scoring_mode" aria-label="动量"><option value="return">区间收益</option><option value="vol_adjusted">风险调整</option><option value="trend_r2">趋势拟合</option><option value="composite">综合动量</option></select>
    <select name="weighting" aria-label="配比"><option value="equal">等权</option><option value="inverse_vol">反波动率</option></select>
    <select name="rebalance" aria-label="调仓"><option value="weekly">周调仓</option><option value="monthly">月调仓</option></select>
    ${field('年数','years',3,1,8)}${field('动量天数','lookback_days',60,5,500)}${field('波动天数','vol_lookback_days',20,2,500)}${field('持有只数','top_n',1,1,10)}${field('缓冲 %','switch_buffer_pct',2,0,100)}${field('单边成本 bp','cost_bps',10,0,500)}<button class="primary">运行回测</button></form><div id="etfOut"></div>`)+
    dCard('多市场代码核验',`<form class="d-form" id="symbolCheck"><input required aria-label="证券代码" name="symbol" maxlength="20" value="510300"><button>识别市场</button></form><p id="symbolInfo"></p>`+dNote('按快照日核对日历与代码，不代表已接通境外行情。'));
  function show(r){
    let html=dNote(`${esc(r.asOf)} · 下一交易日 ${esc(r.next||'待核验')} · ${r.due==null?'日历待核':!r.due?'未到调仓日':r.changed?'需模拟调仓':'维持'} · 目标 ${weights(r.target)} · 当前 ${weights(r.current)}`)+
      r.warnings.map(t=>dNote(esc(t))).join('')+dTable(['ETF','得分','年波动'],r.ranking.map(x=>[esc(x.code),val(x.score),percent(x.ann_vol)]))+
      dTable(['代码','来源','起止','有效日'],r.quality.map(x=>[esc(x.code),esc(x.source||'缺失'),esc((x.start||'—')+' 至 '+(x.end||'—')),x.bars??'—']));
    const b=r.backtest;if(!b)return html;
    const {curve,strategy:s,benchmark:ref}=b,levels=curve.flatMap(row=>row.slice(1)),lo=Math.min(...levels),hi=Math.max(...levels);
    const line=(index,color)=>`<polyline stroke="${color}" fill="none" stroke-width="2" points="${curve.map((row,i)=>`${800*i/Math.max(1,curve.length-1)},${155-150*(row[index]-lo)/(hi-lo||1)}`).join(' ')}"/>`;
    const compare=(label,rows)=>dTable([label,'累计收益','最大回撤','年化收益'],rows.map(x=>[esc(x.label??x.days),percent(x.total_return),percent(x.max_drawdown),percent(x.cagr)]));
    return html+dMetrics([['累计收益',percent(s.total_return)],['基准收益',percent(ref.total_return)],['最大回撤',percent(s.max_drawdown)],['调仓次数',b.trades.length]])+
      dNote(`${esc(curve[0][0])} 至 ${esc(curve.at(-1)[0])} · 净值 ${val(lo)} 至 ${val(hi)} · 蓝线为轮动，灰线为基准`)+`<svg viewBox="0 0 800 160" width="100%">${line(2,'#909aa7')}${line(1,'#3684df')}</svg>`+
      `<details><summary>调仓、参数敏感性及策略比较</summary>${compare('回看天数',b.sweep)}${compare('策略',b.comparison)}${dTable(['信号日','成交日','原配比','新配比','换手'],b.trades.map(t=>[esc(t.signal),esc(t.exec),weights(t.before),weights(t.after),percent(t.turnover)]))}</details>`;
  }
  for(const [key,out,op] of [['#etfTest','#etfOut','backtest'],['#symbolCheck','#symbolInfo','identify']])q(key).onsubmit=async e=>{
    e.preventDefault();const f=e.target,p=Object.fromEntries(new FormData(f)),b=f.querySelector('button');
    for(const n of f.querySelectorAll('[type=number]'))p[n.name]=n.valueAsNumber;
    if(p.pool)p.pool=p.pool.trim().split(/[,，\s]+/);b.disabled=true;q(out).textContent='正在核对…';
    try{const r=await call(op,p);q(out).innerHTML=p.symbol?esc(`${r.code} · ${r.label}${r.etf?' ETF':''} · ${r.calendar} · ${r.zone} · 下一交易日 ${r.next||'待核验'} · 上游可选提供器 ${r.providers.join('、')}`):show(r)}
    catch(error){q(out).textContent=error.message}finally{b.disabled=false}
  };
})
