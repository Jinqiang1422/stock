(async function({el,id,call,esc,dCard,dNote,dSymbol,dTable,deskStock}){
  const q=s=>el.querySelector(s),opt=(v,t)=>`<option value="${esc(v)}">${esc(t)}</option>`;
  let data=await call('status'),filter='';
  el.innerHTML='<div data-symbol></div><section data-sources></section><p role="status"></p><section data-list></section>'+dCard('美元宏观数据 · FXMacroData',`<div class="d-form"><select aria-label="宏观指标" id="indicator">${Object.entries(data.indicators).map(([k,t])=>opt(k,t)).join('')}</select><button data-op="macro">查询公布值与日历</button></div><div data-macro></div>`)+
    dCard('海外舆情 · 仅限美股研究',`<div class="d-form"><input id="ticker" placeholder="美股代码"><textarea id="social" placeholder="已授权的 Adanos JSON，含 asOf、reddit、x 或 polymarket"></textarea><label><input type="checkbox" id="licensed">有权使用此数据</label><button data-op="social">本机解析</button></div><p data-context class="d-message"></p>`);
  dSymbol(q('[data-symbol]'),id,'feeds');
  const article=x=>`<article><small>${esc([x.level,x.kind,x.source,x.date||'发布时间待核'].join(' · '))}</small><h3>${x.url?`<a class="link" target="_blank" rel="noopener noreferrer" href="${esc(x.url)}">${esc(x.title)}</a>`:esc(x.title)}</h3><p>${esc(x.summary||'')}</p>${x.stocks.map(deskStock).join(' ')} ${esc(x.sectors.join('、'))}<small>采集 ${esc(x.at)} · ${esc(x.quality)}</small></article>`;
  function list(){q('[data-list]').innerHTML=dCard('历史资讯',`<select aria-label="来源筛选" id="sourceFilter">${opt('','全部来源')+data.sources.map(s=>opt(s.key,s.name)).join('')}</select>`+(data.items.filter(i=>!filter||filter===i.channel).map(article).join('')||dNote('暂无已采集内容。请先在来源管理中测试、启用，再手动采集。')));q('#sourceFilter').value=filter;q('#sourceFilter').onchange=e=>{filter=e.target.value;list()}}
  function paint(){
    q('[data-sources]').innerHTML=dCard('资讯来源 · 仅手动采集',dNote('测试不保存。个股来源查询当前股票，外部聚合内容须核对原文。导入请粘贴获授权的内容，不含私密信息。')+`<details open><summary>来源管理</summary><div class="d-form"><select id="template" aria-label="来源模板">${data.templates.filter(t=>!data.sources.some(s=>s.key===t.key)).map(t=>opt(t.key,t.name)).join('')+['rss','atom','newsnow'].map(f=>opt(f,'粘贴导入 · '+f))}</select><input id="feedName" placeholder="导入来源名称"><button data-op="add">添加来源</button><button data-op="all">采集已启用来源</button></div><textarea id="feedText" placeholder="手动来源粘贴 RSS、Atom 或 NewsNow 数据（40 KB 内）"></textarea>`+
      dTable(['来源','最近采集','状态','操作'],data.sources.map(s=>[esc(s.name),esc(s.last?.at||'未采集'),esc(s.last?.error|| (s.last?'新增 '+s.last.added+' 条':'—')),`<span data-key="${esc(s.key)}"><button data-op="test">测试</button><button data-op="toggle">${s.enabled?'暂停':'启用'}</button>${s.enabled?'<button data-op="fetch">采集</button>':''}</span>`]))+'</details><div data-sample></div>');list();
  }
  paint();let busy=false;
  el.onclick=async e=>{
    const op=e.target.dataset.op;if(!op||busy)return;
    const msg=q('[role=status]'),key=e.target.closest('[data-key]')?.dataset.key,source=data.sources.find(s=>s.key===key),format=q('#template').value;
    const params=op==='macro'?{indicator:q('#indicator').value}:op==='social'?{ticker:q('#ticker').value,text:q('#social').value,authorized:q('#licensed').checked}:op==='add'?{template:['rss','atom','newsnow'].includes(format)?'manual':format,format,name:q('#feedName').value}:{id,key,enabled:!source?.enabled,text:source?.manual?q('#feedText').value:undefined};
    busy=true;msg.textContent='正在核验…';e.target.disabled=true;
    try{
      const r=await call(op,params);msg.textContent='已处理';
      if(op==='test')q('[data-sample]').innerHTML=esc(r.error||'测试通过')+(r.sample||[]).map(article).join('');
      else if(op==='social')q('[data-context]').textContent=r.context||'没有可核验的内容';
      else if(op==='macro')q('[data-macro]').innerHTML=dNote(esc(r.at+' 北京时间 · '+r.errors.join('；')))+dTable(['发布时间','公布值','前值','一致预期','来源'],[...r.calendar,...r.history].map(x=>[esc(x.date),esc(x.actual??'—')+esc(x.unit||''),esc(x.previous??'—')+(x.inferred?'（前期公布）':''),esc(x.consensus??'—'),esc(x.source||'待核验')]));
      else{data=r;paint()}
    }catch(error){msg.textContent=error.message;if(op==='macro'||op==='social')q(op==='macro'?'[data-macro]':'[data-context]').textContent=error.message}
    finally{busy=false;e.target.disabled=false}
  };
})
