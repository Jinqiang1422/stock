(async function({el,id,db,call,signal,dCard,dNote,dSymbol,dTable,deskStock,esc}){
  const q=s=>el.querySelector(s),roles={fundamental:'基本面',technical:'技术面',capital:'资金面',intel:'新闻公告',risk:'风险'},direction={buy:'看多',hold:'中性',sell:'看空'};
  let data=await call('status'),timer,runId=sessionStorage.getItem('dsa-run')||'';
  const ai=data.config.model&&!data.preview;
  el.innerHTML='<div data-symbol></div>'+dCard('独立研究任务',dNote('仅主动运行时查询公开资料。选用 Codex 需确认并消耗现有额度。深度模式为五次独立研究与一次综合，不是交易指令。')+
    `<div class="d-form"><select id="pool" aria-label="研究范围"><option value="">当前个股</option>${runId?'<option value="batch" selected>最近选择的筛选结果</option>':''}</select><label>前 N 名<input id="count" type="number" value="3" min="1" max="10"></label><select id="mode" aria-label="研究方式"><option value="local">本机摘要</option>${ai?'<option value="single">Codex 单次</option><option value="agents">Codex 多角色深度</option>':''}</select><button class="primary" data-op="start">开始研究</button><a class="link" href="#desk-screen">去选择候选池</a></div><p role="status"></p><div data-jobs></div>`)+
    dCard('历史报告与会话',dNote('仅点保存后写入本机加密文件。分享仅含公开快照生成的摘要，不导出会话。'+(data.preview?'预览模式仅保存在内存。':''))+
    `<div class="d-form"><label><input type="checkbox" checked id="mine">当前股票</label><label>快照日期<input id="day" type="date"></label><button data-op="chat">保存问股助手本次会话</button></div><div data-compare></div><div data-history></div>`);
  dSymbol(el.firstChild,id,'deep');const msg=q('[role=status]');
  const button=(op,label,k)=>`<button class="link" data-op="${op}" data-report="${esc(k)}">${label}</button>`;
  function report(r,job){
    const title=deskStock(r.id)+' · '+esc(r.at)+' · '+esc(r.model);
    if(r.mode==='chat')return `<article>${title}<details><summary>会话记录</summary>${r.messages.map(x=>`<p>${esc(x.role==='user'?'提问':x.source)} · ${esc(x.content)}</p>`).join('')}${button('continue','回到问股助手',r.key)}</details>${button('delete','删除',r.key)}</article>`;
    return `<article>${title}<p>${esc(r.date)} · ${esc(r.source)} · ${direction[r.action]||'摘要'} ${r.score??''}</p><p class="d-message">${esc(r.summary)}</p>`+
      (r.opinions.length?`<details><summary>分歧 ${esc(r.conflict)} · 查看五个独立意见</summary>${dTable(['角色','方向','依据'],r.opinions.map(o=>[roles[o.agent_name],direction[o.signal],esc(o.reasoning)]))}</details>`:'')+
      `<div class="d-form" data-job="${esc(job||'')}">${job?button('save','保存报告',r.key):button('delete','删除',r.key)}${!job&&r.date===db.date&&r.revision===db.revision?button('track','转入决策草稿',r.key):''}${button('md','Markdown',r.key)+button('png','PNG 分享图',r.key)+button('copy','复制结论',r.key)}</div></article>`;
  }
  function history(){
    const entries=data.history.filter(r=>(!q('#mine').checked||r.id===id)&&(!q('#day').value||r.date===q('#day').value));
    const list=entries.filter(r=>r.mode!=='chat'&&r.id===id).sort((a,b)=>b.at.localeCompare(a.at));
    const panel=q('[data-compare]'),keys=list.map(r=>r.key).join(',');
    if(list.length<2)panel.replaceChildren();
    else if(panel.dataset.keys!==keys||!panel.firstChild){
      panel.dataset.keys=keys;
      const options=list.map((r,i)=>`<option value="${i}">${esc(r.at)} · ${esc(r.model)}</option>`).join('');
      panel.innerHTML=`<details><summary>当前股票 · 对照两份报告</summary><div class="d-form"><select aria-label="先前报告">${options}</select><select aria-label="对照报告">${options}</select></div><div data-diff></div></details>`;
      const [a,b]=panel.querySelectorAll('select');a.selectedIndex=1;
      panel.onchange=()=>{
        const [x,y]=[list[a.value],list[b.value]],out=q('[data-diff]');
        if(x===y){out.textContent='请选择不同的两份报告。';return}
        const delta=x.mode===y.mode&&x.model===y.model&&Number.isFinite(x.score)&&Number.isFinite(y.score)?y.score-x.score:null;
        out.innerHTML=dNote(delta==null?'摘要无分数或模型口径不同，不比较分差。':`对照报告评分变化 ${delta>0?'+':''}${delta} 分。`)+
          [x,y].map(v=>`<article><b>${esc(v.date)} · ${direction[v.action]||'摘要'} ${v.score??''}</b><p>${esc(v.summary)}</p></article>`).join('');
      };
      panel.onchange();
    }
    q('[data-history]').innerHTML=entries.map(x=>report(x)).join('')||dNote('未保存匹配的报告或会话。');
  }
  q('#mine').onchange=q('#day').onchange=history;
  function paint(){
    clearTimeout(timer);history();
    q('[data-jobs]').innerHTML=data.jobs.slice().reverse().map(j=>`<section data-job="${esc(j.key)}"><h3>完成 ${j.items.filter(i=>i.result).length} / ${j.items.length} ${j.running?button('cancel','取消',j.key):j.items.some(i=>!i.result)?button('retry','重试未完成项',j.key):''}</h3>`+j.items.map(i=>i.result?report(i.result,j.key):dNote(deskStock(i.id)+' · '+esc(i.status)+' '+esc(i.reason||''))).join('')+'</section>').join('');
    if(data.jobs.some(j=>j.running)&&!signal.aborted)timer=setTimeout(()=>reload().catch(e=>msg.textContent=e.message),2200);
  }
  async function reload(){data=await call('status');paint()}
  signal.addEventListener('abort',()=>clearTimeout(timer),{once:true});paint();
  function download(blob,filename){const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000)}
  function share(r,op){
    const title=`${r.name} ${r.id} · ${r.date}`,base=r.id+'-'+r.date;
    if(op==='copy')return navigator.clipboard.writeText(r.summary);
    if(op==='md')return download(new Blob([`# ${title}\n\n${r.brief||''}\n\n${r.summary}\n\n来源：${r.source} · ${r.model}。仅供研究。`],{type:'text/markdown;charset=utf-8'}),base+'.md');
    const canvas=document.createElement('canvas');canvas.width=1080;const c=canvas.getContext('2d');
    const lines=[];let line='';c.font='30px sans-serif';for(const ch of r.summary){if(ch==='\n'||c.measureText(line+ch).width>938){lines.push(line);line=''}if(ch!=='\n')line+=ch}lines.push(line);
    canvas.height=270+46*lines.length;c.fillStyle='#f6f9ff';c.fillRect(0,0,1080,canvas.height);c.fillStyle='#1554aa';c.font='bold 40px sans-serif';c.fillText('知势 · '+title,62,88);c.fillStyle='#182e45';c.font='30px sans-serif';lines.forEach((t,i)=>c.fillText(t,64,165+i*46));c.font='24px sans-serif';c.fillText(r.source+' · 仅供研究',64,canvas.height-48);canvas.toBlob(blob=>download(blob,base+'.png'));
  }
  el.onclick=async e=>{
    const b=e.target,{op,report:key}=b.dataset;if(!op)return;
    const r=data.history.find(x=>x.key===key)||data.jobs.flatMap(x=>x.items).find(x=>x.result?.key===key)?.result;
    b.disabled=true;msg.textContent='';try{
      if(['md','png','copy'].includes(op))return await share(r,op);
      if(op==='track'){
        sessionStorage.setItem('dsa-draft-'+r.id,r.key);location.hash='desk-decisions-'+r.id;return;
      }
      if(op==='continue'){
        if(!confirm('将所选记录载入当前会话？不会自动发送。'))return;
        sessionStorage.setItem('codex-chat-'+r.id,JSON.stringify(r.messages));location.hash='desk-chat-'+r.id;return;
      }
      const p={id,key:b.closest('[data-job]')?.dataset.job,report:key};
      if(op==='chat'){
        p.messages=JSON.parse(sessionStorage.getItem('codex-chat-'+id)||'[]');if(!p.messages.length)throw Error('当前股票没有会话。');
        if(!confirm('将当前会话加密保存在本机？'))return;
      }
      if(op==='delete'&&!(p.confirm=confirm('删除该条本机历史？')))return;
      if(op==='start'||op==='retry'){
        p.mode=op==='retry'?data.jobs.find(x=>x.key===p.key).mode:q('#mode').value;
        p.n=q('#count').valueAsNumber;p.runId=q('#pool').value?runId:null;
        if(p.mode!=='local'){
          if(!confirm(`将公开数据发送给 ${data.config.modelName}，每股 ${p.mode==='agents'?6:1} 次调用，批量最多 10 股。继续？`))return;
          p.configId=data.config.configId;p.consent='codex';
        }
      }
      await call(op,p);await reload();msg.textContent='已处理';
    }catch(error){msg.textContent=error.message}finally{b.disabled=false}
  };
})
