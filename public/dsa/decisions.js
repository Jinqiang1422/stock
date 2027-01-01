(async function({el,id,call,esc,dCard,dTable,dNote,dSymbol,deskStock,fix}){
 const act={buy:'买入',add:'加仓',hold:'持有',reduce:'减仓',sell:'卖出',watch:'观察',avoid:'回避',alert:'预警'},status={active:'有效',expired:'到期',invalid:'失效',closed:'关闭',archived:'归档'},styles={conservative:'保守',balanced:'均衡',aggressive:'进取'};
 const q=s=>el.querySelector(s),options=(obj,value)=>Object.entries(obj).map(([k,t])=>`<option value="${k}" ${k===value?'selected':''}>${t}</option>`).join(''),fields={source:'报告来源',model:'模型版本',strategy:'策略版本',thesis:'核心逻辑',support:'支持证据',against:'反向证据',catalyst:'催化',risk:'风险',invalid:'失效条件',next:'下一观察'};
 const detail=r=>dNote(esc(`${r.at} · 数据 ${r.asOf} · ${r.source} · ${act[r.action]} · ${r.score} 分 · ${r.horizon} · 质量 ${r.quality} · ${r.regime||'未知'}`))+
  (r.normalized!==r.action?dNote('评分与原始动作有分歧。DSA 提取为「'+act[r.normalized]+'」，保留原始「'+act[r.action]+'」供跟踪。'):'')+
  dTable(['风格','重评动作','评分','防护检查'],r.profiles.map(p=>[styles[p.profile],act[p.action],p.score,esc(p.violations.join('、')||'通过')]))+Object.entries(fields).filter(([k])=>r[k]).map(([k,v])=>`<p>${v} · ${esc(r[k])}</p>`).join('')+
  (r.opinions.length?dTable(['策略','方向','依据','确信度'],r.opinions.map(o=>[esc(o.skill),act[o.signal],esc(o.reason),o.confidence])):'')+`<details><summary>观点分歧、共识及结构化逻辑</summary><pre class="d-message">${esc(JSON.stringify({共识:r.synthesis,逻辑:r.artifact},null,2))}</pre></details>`;
 let {rows}=await call('list');
 el.innerHTML='<div data-symbol></div>'+dCard('决策信号 · 仅研究',dNote('手动记录已有报告，来源与证据由你核验。按实际登记时间之后的首个收盘价跟踪，不能回填历史或下单。三种风格只做同源对比。')+
 `<details><summary>录入报告并比较决策风格</summary><form class="d-form"><label>动作<select name="action">${options(act,'watch')}</select></label><label>原评分<input name="score" type="number" min="0" max="100" required></label><select aria-label="观察天数" name="horizon">${[1,3,5,10,20].map(n=>`<option value="${n}d">${n} 日</option>`).join('')}</select>${Object.entries(fields).map(([k,t])=>`<label>${t}<input name="${k}" maxlength="500" ${['source','thesis'].includes(k)?'required':''}></label>`).join('')}<label>目标价<input type="number" step="any" name="target"></label><label>风险价<input type="number" step="any" name="stop"></label><textarea name="opinions" placeholder="独立观点，每行：策略名|看多/中性/看空|确信度0至1|依据"></textarea><button value="preview">预览风格</button><button value="save" class="primary">保存本机记录</button></form></details><div data-preview></div>`)+
 dCard('历史与复盘',`<div class="d-form"><select id="state">${options({all:'全部状态',...status})}</select><label><input type="checkbox" id="single" checked>仅当前股</label><button id="evaluate">核验当前股后验表现</button></div><p role="status"></p><div data-eval></div><div data-history></div>`);
 dSymbol(q('[data-symbol]'),id,'decisions');
 const msg=q('[role=status]');
 function paint(){q('[data-history]').innerHTML=rows.filter(r=>(!q('#single').checked||r.id===id)&&(q('#state').value==='all'||r.state===q('#state').value)).map(r=>`<details><summary>${esc(r.name)} · ${esc(r.at)} · ${act[r.action]} · ${status[r.state]}</summary>${deskStock(r.id)}${detail(r)}<div class="d-form"><select>${options(Object.fromEntries(Object.entries(status).filter(([key])=>key!=='expired')),r.state)}</select><input placeholder="反馈" value="${esc(r.feedback||'')}"><button data-key="${esc(r.key)}">更新状态</button></div></details>`).join('')||dNote('暂无符合条件的信号。不会推算过往观点。')}
 q('#state').onchange=q('#single').onchange=paint;paint();
 const val=x=>Number.isFinite(x)?fix(x)+'%':'—';
 async function go(b,op,p){b.disabled=true;msg.textContent='正在核验…';try{
   const r=await call(op,p);
   if(op==='evaluate'){
     const byKey=new Map(rows.map(v=>[v.key,v]));
     const result={neutral:'中性',hit:'命中',miss:'未中',pending:'未成熟',missing:'数据不足',observe:'非方向性',unable:'无法评价'};
     q('[data-eval]').innerHTML=dNote('买入/加仓评上涨，持有评未跌，减仓/卖出/回避评未涨。观察/预警不计方向胜率。收益非账户盈亏，价格不可比时不判断触价。')+dTable(['信号时间','市场环境','策略版本','基准日','天数','方向','涨跌','超沪深300','目标/风险触及','保守/均衡/进取'],r.windows.map(w=>[esc(byKey.get(w.key)?.at),esc(byKey.get(w.key)?.regime||'未知'),esc(byKey.get(w.key)?.strategy||'未填'),esc(w.anchor),w.days,esc(result[w.outcome]||w.outcome),val(w.net),val(w.excess),[w.target,w.stop].map(x=>x===false?'否':esc(x||'—')).join(' / '),Object.keys(styles).map(k=>esc(result[w.profiles[k]]||'—')).join(' / ')]))+dTable(['策略','周期','有效','未成熟','无法评','命中率','方向收益','样本','研究权重'],r.stats.buckets.map(x=>[esc(x.skill_id),esc(x.horizon),x.evaluated,x.pending,x.unable,val(x.hit_rate_pct),val(x.avg_directional_return_pct),x.sample_sufficient?'充足':'观察',esc(r.weights[x.skill_id]??'—')]))
   }else{rows=r.rows;paint();q('[data-preview]').innerHTML=r.preview?detail(r.preview):'';q('[data-eval]').innerHTML=''}
   msg.textContent=op==='save'?'已保存':'核验完成';
 }catch(error){msg.textContent=error.message}finally{b.disabled=false}}
 q('details form').onsubmit=e=>{e.preventDefault();const v=Object.fromEntries(new FormData(e.target));for(const k of ['target','stop','score'])v[k]=v[k]?Number(v[k]):null;
 v.opinions=v.opinions.split('\n').filter(s=>s.trim()).map(line=>{const [skill,t,c,reason]=line.split('|').map(s=>s.trim());return {skill,signal:({看多:'buy',看空:'sell',中性:'hold'})[t],confidence:c?Number(c):null,reason}});go(e.submitter,e.submitter.value,{...v,id})};
 const draftKey='dsa-draft-'+id,report=sessionStorage.getItem(draftKey);
 if(report){
   sessionStorage.removeItem(draftKey);
   try{
     const {draft}=await call('draft',{id,report}),f=q('details form');
     for(const [key,value] of Object.entries(draft))if(value!=null)f.elements.namedItem(key).value=value;
     f.closest('details').open=true;
     f.insertAdjacentHTML('beforebegin',dNote('已带入当前快照报告的前 500 字，尚未保存。请核对动作、评分、周期和证据。未评分的摘要须自行填写。按本次保存时间跟踪，不回填报告生成日。'));
   }catch(error){msg.textContent=error.message}
 }
 q('#evaluate').onclick=e=>go(e.target,'evaluate',{id});q('[data-history]').onclick=e=>{const b=e.target;if(b.dataset.key)go(b,'update',{key:b.dataset.key,state:b.parentNode.querySelector('select').value,feedback:b.parentNode.querySelector('input').value})};
})
