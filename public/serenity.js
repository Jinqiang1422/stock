const {serenityPage,leaveSerenity}=(()=>{
// The device automation writes the journal. This view only reads it.
function serenityTime(t){
  return new Date(Date.parse(t)+28800000).toISOString().slice(0,16).replace('T',' ');
}
function serenitySource(url){
  const host=new URL(url).hostname;
  const labels={'cninfo.com.cn':'巨潮资讯','sse.com.cn':'上交所','szse.cn':'深交所','bse.cn':'北交所','cnstock.com':'上海证券报'};
  return Object.entries(labels).find(([domain])=>host===domain||host.endsWith('.'+domain))?.[1]||host;
}
function serenityLink(url,label){
  return `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)} ↗</a>`;
}
function serenityArticle(post,author){
  const ids=post.ids.filter(id=>lookup[id]);
  const sources=post.evidence.map((url,i)=>serenityLink(url,(i+1)+' '+serenitySource(url))).join('');
  return `<article class="sx-post">
    <div class="sx-meta">${serenityLink('https://x.com/'+author.account,author.name)}<time>${serenityTime(post.time)}</time><span>${esc(post.type)}</span>${serenityLink(post.url,'原帖')}</div>
    <h2>${esc(post.summary)}</h2>
    <p><b>知势分析</b>${esc(post.analysis)}</p>
    ${ids.length?`<div class="sx-stocks">${ids.map(id=>`<div>${learnButton(id)}${star(id)}</div>`).join('')}</div>`:''}
    ${sources?`<div class="sx-sources">依据 ${sources}</div>`:''}
  </article>`;
}
let reloadSerenity;
function serenityPage(){
  const content=$('#content');
  content.innerHTML=`<div class="heading sx-head"><h1>X 观察</h1>
    ${online?'<button class="link" id="sxReload" title="重新读取本机分析记录">'+ico('refresh',16)+' 刷新记录</button>':''}</div>
    <section id="sxFeed">
      <div id="sxAccounts" role="group" aria-label="按账号筛选"></div>
      <div class="sx-status"><span id="sxChecked">正在读取本机监控记录…</span><span>北京时间 · 仅供研究，不参与每日精选</span></div>
      <div id="sxProblem" role="status" hidden class="warning"></div>
      <div class="sx-layout" hidden>
        <aside class="surface"><h2>关联股票</h2><p id="sxCount"></p><div id="sxList"></div></aside>
        <section class="surface sx-stream">
          <div class="stage-tabs" role="group" aria-label="帖子筛选">
            <button id="sxAll"></button><button id="sxRelated"></button><button id="sxSelected" hidden></button>
          </div>
          <div id="sxArticles"></div><button class="link" id="sxMore" hidden>查看更多</button>
        </section>
      </div>
    </section>`;
  const root=$('#sxFeed'),status=$('#sxChecked'),problem=$('#sxProblem'),reload=$('#sxReload');
  if(!online){
    status.innerHTML='离线页不含监控记录。<a href="http://127.0.0.1:5188/#serenity">打开本机看板 →</a>';
    return;
  }
  let data,account='',filter='all',limit=15,previous='';
  const accounts=$('#sxAccounts');
  const allBtn=$('#sxAll'),related=$('#sxRelated'),chosen=$('#sxSelected'),more=$('#sxMore');
  const list=$('#sxList'),articles=$('#sxArticles');
  function showStatus(){
    const current=data.accounts.filter(a=>!account||a.account===account);
    const alerts=[];
    status.innerHTML=current.map(a=>{
      if(a.failed)alerts.push(a.name+'记录读取失败');
      else if(a.missing)alerts.push(a.name+'尚无本机记录');
      else if(!a.checkedAt||Date.now()-Date.parse(a.checkedAt)>3600000)alerts.push(a.name+'检查时间未知或超过一小时未更新');
      if(a.pending)alerts.push(a.name+'待核对 '+a.pending+' 项');
      const stamp=a.checkedAt?serenityTime(a.checkedAt):'未确认';
      return serenityLink('https://x.com/'+a.account,a.name)+' '+stamp;
    }).join('　')+' · 每 30 分钟检查';
    problem.textContent=alerts.join(' · ');
    problem.hidden=!alerts.length;
  }
  function show(){
    const posts=data.posts.filter(p=>!account||p.account===account);
    const authors=new Map(data.accounts.map(a=>[a.account,a]));
    for(const btn of accounts.children)btn.setAttribute('aria-pressed',String(btn.dataset.account===account));
    const counts=new Map();
    for(const post of posts)for(const id of post.ids)if(lookup[id])counts.set(id,(counts.get(id)||0)+1);
    if(filter!=='all'&&filter!=='related'&&!counts.has(filter))filter='all';
    const matched=posts.filter(p=>p.ids.some(id=>lookup[id]));
    const rows=filter==='all'?posts:filter==='related'?matched:matched.filter(p=>p.ids.includes(filter));
    allBtn.textContent='全部 '+posts.length;
    related.textContent='关联 A 股 '+matched.length;
    allBtn.setAttribute('aria-pressed',filter==='all');
    related.setAttribute('aria-pressed',filter==='related');
    chosen.hidden=!counts.has(filter);
    if(!chosen.hidden)chosen.textContent=lookup[filter].name+' ×';
    $('#sxCount').textContent=counts.size?'按关联帖数排序 · 点击筛选':'暂无匹配的 A 股';
    list.innerHTML=[...counts].sort((a,b)=>b[1]-a[1]).map(([id,n])=>`
      <div class="sx-ticker">
        <button data-sx="${id}" aria-pressed="${filter===id}">${name(id)} <small>${code(id)}</small><span>${n} 条</span></button>
        ${liveTag(id)}
      </div>`).join('');
    articles.innerHTML=rows.slice(0,limit).map(p=>serenityArticle(p,authors.get(p.account))).join('')||
      '<p class="lab-note">暂无符合条件的帖子。</p>';
    more.hidden=rows.length<=limit;
  }
  accounts.onclick=e=>{
    const btn=e.target.closest('[data-account]');
    if(!btn||btn.dataset.account===account)return;
    account=btn.dataset.account;
    if(filter!=='related')filter='all';
    limit=15;
    showStatus();
    show();
  };
  function select(value){filter=value;limit=15;show()}
  allBtn.onclick=()=>select('all');
  related.onclick=()=>select('related');
  chosen.onclick=()=>select('all');
  list.onclick=e=>{
    const id=e.target.closest('[data-sx]')?.dataset.sx;
    if(id)select(filter===id?'all':id);
  };
  more.onclick=()=>{limit+=15;show()};
  async function read(manual=false){
    if(reload.disabled||!root.isConnected)return;
    reload.disabled=true;
    try{
      const result=await api('serenity',{});
      if(!root.isConnected)return;
      const key=JSON.stringify([result.accounts.map(a=>[a.account,a.count]),result.posts]);
      root.querySelector('.sx-layout').hidden=result.missing;
      data=result;
      showStatus();
      if(previous!==key){
        accounts.innerHTML=[{account:'',name:'全部账号',count:result.posts.length},...result.accounts]
          .map(a=>`<button data-account="${esc(a.account)}" title="${a.account?'@'+esc(a.account):'查看全部账号'}">${esc(a.name)} <small>${a.failed||a.missing?'—':a.count}</small></button>`).join('');
        show();previous=key;
      }
      if(manual&&!result.missing)notice('已读取本机记录');
    }catch(e){
      if(!root.isConnected)return;
      if(!data)status.textContent='读取失败';
      problem.hidden=false;
      problem.textContent=(data?'保留上次结果。':'')+e.message;
    }finally{reload.disabled=false}
  }
  reload.onclick=()=>read(true);
  reloadSerenity=read;
  void read();
}
function checkSerenity(){
  if(!document.hidden&&online&&view==='serenity')void reloadSerenity?.();
}
setInterval(checkSerenity,60000);
document.addEventListener('visibilitychange',checkSerenity);
function leaveSerenity(){reloadSerenity=undefined}
return {serenityPage,leaveSerenity};
})();
