(async function({el,id,call,signal,db,esc,dCard,dTable,dNote,dMetrics,dSymbol,deskStock,fix}){
  const state=await call('catalog');
  if(signal.aborted)return;
  const {items,profiles}=state,cn=items.filter(s=>s.market_scope.includes('cn'));
  const labels={value:'价值',liquidity:'流动性',momentum:'动量',activity:'活跃度',stability:'稳定性',reversal:'反转',theme_heat:'题材热度',size:'规模',topic_alignment:'主题匹配',name:'名称',price:'股价（元）',amount:'成交额（元）',market_cap:'总市值（元）',total_mv:'总市值（元）',pe_ttm:'滚动市盈率',pe_ratio:'滚动市盈率',pb:'市净率',pb_ratio:'市净率',volume_ratio:'量比',turnover_rate:'换手率 %',change_pct:'涨跌幅 %',change_60d:'60 日涨幅 %',signal_score:'信号分',ma_bullish:'均线多头',price_above_ma20:'站上 MA20',macd_status:'MACD 状态',breakout_20d_pct:'20 日突破 %',range_20d_pct:'20 日振幅 %',volume_ratio_20d:'20 日量比',body_pct:'实体 %',pullback_to_ma20_pct:'距 MA20 %',consolidation_days_20d:'20 日整理天数',volatility_20d_pct:'20 日波动率 %',max_drawdown_20d_pct:'20 日最大回撤 %',atr_20_pct:'20 日 ATR %',exclude_st:'排除 ST、退市标识',hard_filters:'筛选条件',factor_weights:'因子权重',risk_profile:'风险条件'};
  const label=k=>esc(labels[k.replace(/^(require_)|(_min|_max|_whitelist)$/g,'')]||k)+(k.endsWith('_min')?' 下限':k.endsWith('_max')?' 上限':'');
  const value=x=>x==null?'缺失':typeof x==='boolean'?(x?'是':'否'):esc(x);
  const pairs=obj=>Object.entries(obj).map(([k,v])=>`${label(k)} ${Number.isFinite(v)?fix(v,3):value(v)}`).join(' · ');
  const details=(title,html)=>`<details><summary>${title}</summary>${html}</details>`;
  const button=(action,text)=>`<button type="button" class="link" data-do="${action}">${text}</button>`;
  const showJson=obj=>`<pre class="d-message">${esc(JSON.stringify(obj,null,2))}</pre>`;
  const q=s=>el.querySelector(s);
  el.innerHTML=dCard('多策略选股',dNote(`研究专用 · ${esc(db.date)} 收盘。手动运行才补查公开行情，不改变每日精选。${state.preview?'预览仅在内存保存。':''}`)+
    `<div class="d-form"><label>策略<select data-choice>${items.map(s=>`<option value="${esc(s.name)}">${esc(s.display_name)} · ${esc(s.name)}</option>`).join('')}</select></label><button class="primary" data-do="screen">运行筛选</button>${button('history','筛选历史与对比')}</div><div data-config></div>`)+
    dCard('单股条件核验',`<div data-symbol></div><div class="d-form">${button('check',`核验 ${esc(id.slice(2))} 的 ${cn.length} 个策略`)}</div>`)+
    '<p class="d-note" role="status"></p><div data-out></div>';
  dSymbol(q('[data-symbol]'),id,'screen');
  const out=q('[data-out]'),status=q('[role=status]'),choice=q('[data-choice]');
  function template(){
    const s=items.find(s=>s.name===choice.value),p=profiles[s.name],us=!cn.includes(s);
    q('[data-do=screen]').disabled=us;
    q('[data-config]').innerHTML=dNote(`${esc(s.description)} · 原版 ${esc(s.version)} · ${us?'美股数据未启用':p?.custom?'个人配置':'原始配置'} v${esc(p?.version??0)}`)+
      dNote('必需字段：'+[...s.required_snapshot_fields,...s.required_daily_fields].map(label).join('、'))+
      details('原始 YAML · 完整阈值、权重和风险规则',`<pre class="d-message">${esc(s.yaml)}</pre>`)+
      (us?'':details('编辑个人研究模板',`<form data-edit>${Object.entries(s.editable).map(([group,fields])=>`<b>${label(group)}</b><div class="d-form">${Object.entries(fields).map(([k,v])=>`<label>${label(k)}<input type="number" step="any" required name="${esc(group+'.'+k)}" value="${esc(p?.changes?.[group]?.[k]??v)}"></label>`).join('')}</div>`).join('')}<button class="primary">保存个人配置</button> ${button('reset','恢复原始配置')}</form>`));
    const form=q('[data-edit]');
    if(form)form.onsubmit=e=>{
      e.preventDefault();const changes={};
      for(const [field,v] of new FormData(form)){
        const [group,k]=field.split('.');
        if(Number(v)!==s.editable[group][k])(changes[group]??={})[k]=Number(v);
      }
      act('save',{changes});
    };
  }
  choice.onchange=()=>{template();status.textContent='';out.innerHTML=''};
  template();
  function single(data){
    return dCard(`${deskStock(data.id)} · ${esc(data.date)} 收盘`,dNote('逐项独立核验。硬条件通过不等于批量排名入选。风险分越高风险越大。'+(data.hasDaily?'':'缺少同日日线。'))+
      data.results.map(r=>{
        const fail=r.checks.filter(c=>c.status==='fail'),miss=r.checks.filter(c=>c.status==='missing');
        const summary=fail.length?`未过 ${fail.length} 项`:miss.length?'待核验':'满足';
        return details(`${esc(cn.find(s=>s.name===r.strategy)?.display_name)} · ${summary}${miss.length?' · 缺 '+miss.length+' 项':''} · 风险 ${value(r.risk_score)}`,
          dTable(['条件','实际','要求','判定'],r.checks.map(c=>[label(c.filter),value(c.current_value),value(c.threshold),({pass:'通过',fail:'不符',missing:'缺失'})[c.status]]))+
          dNote('风险命中：'+esc(r.risk_flags.join('、')||'无已知命中')+'。模板风险条件：'+pairs(r.risk_profile)));
      }).join(''));
  }
  function record(r,allowAI=false){
    const daily=r.stages.find(s=>s.phase==='daily');
    return dCard(`${esc(r.display_name)} · ${esc(r.date)} 收盘`,dNote(`${esc(r.at)} 北京时间 · 原版 ${esc(r.strategy_version)} · ${r.custom?'个人':'原始'} v${esc(r.version)} · ${esc(r.run_id)}`)+
      dMetrics([['初始股票池',value(r.snapshot_count)],['通过硬条件',value(r.after_filter_count)],['最终候选',value(r.candidate_count)]])+dNote('缺失家数：'+Object.entries(r.missing).map(([k,v])=>label(k)+' '+value(v)).join('、')+(daily?`。日线成功 ${value(r.daily_enrich_count)} / ${value(daily.count)}，只复核快照初排前 100 名。`:''))+
      dNote('按原始因子分、风险扣分、组合调整和评分卡得出最终排名。风险分越高风险越大。')+
      (r.picks.length?dTable(['排名','股票','因子分','风险分','风险扣分','组合扣分','评分卡调整','最终分'],r.picks.map(p=>[value(p.rank),`<a class="link" href="#desk-screen-${esc(p.id)}">${esc(p.name)} ${esc(p.code)}</a>`,value(p.screen_score),value(p.risk_score),value(p.risk_penalty),value(p.portfolio_penalty),value(p.post_analysis_score_deltas.scorecard),value(p.final_score)])):
        dNote('没有入选候选，请核对缺失字段和筛选过程。'))+
      (allowAI&&r.picks.length?`<a class="link" data-run="${esc(r.run_id)}" href="#desk-deep">前 N 名批量研究 →</a> `:'')+
      (allowAI&&state.canRerank&&r.picks.length?button('rerank','调用模型重排本次候选')+'<div data-ai></div>':'')+
      details('逐股因子与风险',dNote('实际权重：'+pairs(r.effective_factor_weights))+r.picks.map(p=>`<article><b>${esc(p.name)}</b><p>${pairs(p.factor_scores)}</p><p>风险：${esc(p.risk_flags.join('、')||'无已知命中')}</p></article>`).join(''))+
      details('筛选过程与数据质量',r.stages.map(s=>`<b>${s.phase==='daily'?'日线复核':'收盘快照'}</b>`+dTable(['淘汰条件','本步剔除','剩余','剔除样本'],s.steps.map(t=>[label(t.filter),value(t.removed),value(t.after),esc((t.samples||[]).map(x=>x.code).join('、'))]))).join('')+r.degradation.map(v=>dNote(esc(v))).join(''))+
      details('运行参数',showJson(r.config))+details('初始股票池',dNote(esc(r.pool.join('、')))));
  }
  let current;
  function history(){
    const options=state.history.map(h=>`<option value="${esc(h.run_id)}">${esc(h.date)} · ${esc(h.display_name)} v${esc(h.version)} · ${esc(h.candidate_count)} 只 · ${esc(h.at)}</option>`).join('');
    out.innerHTML=dCard('历史查询',options?`<div class="d-form"><label>筛选记录<select data-first>${options}</select></label><label>对照记录<select data-second><option value="">不对比</option>${options}</select></label>${button('detail','查看结果')} ${button('remove','删除首条所选记录')}</div>`:dNote('尚无筛选记录。'))+'<div data-details></div>';
  }
  let busy=false;
  async function act(op,params={}){
    if(busy)return;
    busy=true;choice.disabled=true;status.textContent='正在核验，请稍候…';
    const strategy=choice.value,version=profiles[strategy]?.version??0;
    try{
      if(op==='detail'){
        const ids=[q('[data-first]').value,q('[data-second]').value].filter(Boolean);
        const rs=await Promise.all(ids.map(async runId=>(await call('detail',{runId})).record));
        const [a,b]=rs;current=a;
        const diff=(x,y)=>x.picks.filter(p=>!y.picks.some(v=>v.code===p.code)).map(p=>p.name).join('、')||'无';
        q('[data-details]').innerHTML=(b?dCard('候选差异',dNote(`仅首组：${esc(diff(a,b))}。仅对照：${esc(diff(b,a))}。`)):'')+rs.map((r,i)=>record(r,!i)).join('');
      }else if(op==='remove'){
        if(!confirm('只删除首个下拉框选中的本机筛选记录？此操作不可撤销。')){status.textContent='已取消';return}
        state.history=(await call('remove',{runId:q('[data-first]').value,confirm:true})).history;
        current=null;history();
      }else if(op==='rerank'){
        const c=await call('config');
        if(!c.model)throw Error('未检测到 Codex。');
        if(!confirm(`将前 10 名以内的公开候选与量化证据发送给 ${c.modelName} 重排，使用现有额度。继续？`)){status.textContent='未调用模型';return}
        const data=await call(op,{runId:current.run_id,confirm:true,configId:c.configId,consent:'codex'});
        q('[data-ai]').innerHTML=dTable(['股票','原排名','量化评分','AI 排名','调整原因','风险','缺失'],data.rows.map(v=>{
          const p=current.picks.find(p=>p.code===v.code);
          return [value(v.code),value(p?.rank),value(p?.final_score),value(v.rank),value(v.reason),value(v.risks),value(v.missing)];
        }));
      }else{
        const data=await call(op,{strategy,version,id,...params});
        if(signal.aborted)return;
        if(op==='history'||op==='screen')state.history=data.history;
        if(op==='history')history();
        if(op==='screen'){current=data.record;out.innerHTML=record(current,true)}
        if(op==='check')out.innerHTML=single(data);
        if(op==='save'||op==='reset'){profiles[strategy]=data.profile;template();out.innerHTML=''}
      }
      status.textContent=op==='save'?'个人模板已保存。':op==='reset'?'已恢复原始配置。':'核验完成。';
    }catch(e){status.textContent=e.message+(op==='rerank'?' 原始排名已保留。':'')}
    finally{busy=false;choice.disabled=false}
  }
  el.onclick=e=>{if(e.target.dataset.run)sessionStorage.setItem('dsa-run',e.target.dataset.run);const action=e.target.closest('[data-do]')?.dataset.do;if(action)act(action)};
})
