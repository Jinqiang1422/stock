'use strict';
const $=q=>document.querySelector(q),all=q=>Array.from(document.querySelectorAll(q));
const paths={search:'<circle cx="10.6" cy="10.6" r="7.4"/><path d="m16 16 5 5"/>',moon:'<path d="M20.9 13.1A9 9 0 0 1 10.8 3a9.1 9.1 0 1 0 10.1 10.1Z"/>',sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1"/>',star:'<path d="M12 2.6 15 9l7 .8-5.15 4.87L18.2 21 12 17.7 5.8 21l1.35-6.33L2 9.8 9 9Z"/>',calendar:'<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7.5 3v4m9-4v4M3 10h18m-13 5h1m3 0h1"/>',refresh:'<path d="M20 10a8 8 0 0 0-14-3L3 10m0-6v6h6M4 14a8 8 0 0 0 14 3l3-3m0 6v-6h-6"/>',info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9v.2"/>',book:'<path d="M3 4q4-2 9 1 5-3 9-1v15q-4-2-9 1-5-3-9-1zM12 5v15"/>',arrow:'<path d="m9 5 7 7-7 7"/>',x:'<path d="m6 6 12 12M18 6 6 18"/>',target:'<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',trend:'<path d="m2 17 7-7 4 4 8-9m-6 0h6v6"/>',shield:'<path d="m12 2 8 3v6q0 7-8 11-8-4-8-11V5zM9 12l2 2 4-5"/>',spark:'<path d="M10 3c1.4 6.6 2.4 7.6 9 9-6.6 1.4-7.6 2.4-9 9-1.4-6.6-2.4-7.6-9-9 6.6-1.4 7.6-2.4 9-9ZM19 1v6m-3-3h6m-3 13v5m-2.5-2.5h5"/>',chart:'<path d="M4 20V10m8 10V4m8 16v-7" stroke-width="3"/>',expand:'<path d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5"/>',plus:'<path d="M4 12h16M12 4v16"/>',down:'<path d="m5 9 7 7 7-7"/>'};
const ico=(name,size=18)=>`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${paths[name]}</svg>`;
all('[data-i]').forEach(e=>e.innerHTML=ico(e.dataset.i));
function load(k,f){try{return JSON.parse(localStorage.getItem('zhishi-'+k))??f}catch{return f}}
function store(k,v){try{localStorage.setItem('zhishi-'+k,JSON.stringify(v))}catch{notice('当前浏览器仅能临时保存设置')}}
const esc=t=>String(t).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const fix=(n,d=2)=>(Math.round((Number(n)+Math.sign(n)*1e-9)*10**d)/10**d).toFixed(d),pct=n=>(n>0?'+':'')+fix(n)+'%',color=n=>n>0?'up':n<0?'down':'neutral';
const lookup=Object.fromEntries(db.stocks.map(s=>[s.id,s]));
const name=id=>esc(lookup[id].name),code=id=>id.slice(2),exchange=id=>({sh:'沪',sz:'深',bj:'京'})[id.slice(0,2)];
const fullCode=id=>`<span class="code"><i class="${id.slice(0,2)}">${exchange(id)}</i>${code(id)}</span>`;
const online=location.protocol.startsWith('http');
let saved=new Set(load('watch',[]).filter(id=>lookup[id])),selected=db.picks[0],view='home',period=60,modalId='',toastTimer,updating=false;
const cnClock=()=>new Date(Date.now()+28800000).toISOString();
const target=new Date(db.targetDate),iso=target.toISOString().slice(0,10),targetText=`${target.getUTCMonth()+1}月${target.getUTCDate()}日 周${'日一二三四五六'[target.getUTCDay()]}`;
const old=()=>cnClock()>=iso+'T15:00';
let renderedAt;
function notice(txt){const e=$('#toast');clearTimeout(toastTimer);e.textContent=txt;e.hidden=false;toastTimer=setTimeout(()=>e.hidden=true,3000)}
function setTheme(dark){document.body.classList.toggle('night',dark);$('#theme').innerHTML=ico(dark?'sun':'moon',21);store('night',dark)}
setTheme(load('night',false));$('#theme').onclick=()=>setTheme(!document.body.classList.contains('night'));
function spark(vals,id,stock=false){
  const w=stock?130:98,h=stock?53:41,p=stock?5:2,min=Math.min(...vals),max=Math.max(...vals),dy=max-min||1;
  const points=vals.map((v,i)=>[+(p+(w-p*2)*i/Math.max(1,vals.length-1)).toFixed(2),+(p+(max-v)/dy*(h-p*2)).toFixed(2)]);
  const path='M'+points.join(' L');
  return `<svg aria-hidden="true" viewBox="0 0 ${w} ${h+3}" class="spark"><defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="currentColor" stop-opacity="${stock?.24:.18}"/><stop offset="100%" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs><path d="${path} V${h+2}H${p}Z" fill="url(#${id})"/><path d="${path}" stroke="currentColor" stroke-width="${stock?1.95:1.45}" fill="none" stroke-linejoin="round" stroke-linecap="round"/>${stock?`<circle cx="${w-p}" cy="${points.at(-1)[1]}" r="3.4" fill="currentColor" stroke="var(--card)" stroke-width="1.2"/>`:''}</svg>`;
}
$('#market').innerHTML=db.indices.map((s,i)=>`<button class="index ${color(s.pct)}" data-action="index" data-id="${i}" title="${s.name} · 查看分时走势"><div><div class="iname">${s.name}</div><div class="ivalue">${fix(s.close)} <small>${pct(s.pct)}</small></div></div>${spark(s.line.filter((_,j)=>j%3===0||j===s.line.length-1).map(p=>p[1]),'ix'+i)}</button>`).join('');
function star(id){const on=saved.has(id),text=(on?'移出自选':'加入自选');return `<button class="iconbtn star ${on?'on':''}" aria-pressed="${on}" data-action="star" data-id="${id}" title="${text}" aria-label="${text} ${name(id)}">${ico('star',21)}</button>`}
function top(title,sub,actions=''){
 return `<div class="heading"><div class="line"><h1>${title}</h1>${sub?`<span class="date">${ico('calendar',16)} ${sub}</span>`:''}</div><div class="line controls">${actions}<span class="stamp"><b></b>${db.date.slice(5)} 收盘数据</span><button data-action="refresh" aria-label="刷新行情" title="刷新行情" class="iconbtn refresh" ${updating?'disabled':''}>${ico('refresh',17)}</button><span class="sep"></span><button class="method" data-action="method">${ico('book',16)} 选股逻辑</button></div></div>`;
}
function render(){
  renderedAt=cnClock().slice(0,10)+'-'+old();
  const requested=location.hash.slice(1)||new URLSearchParams(location.search).get('view');
  view=requested==='positions'?'holdings':['watch','test','holdings','lab'].includes(requested)?requested:'home';
  all('nav a').forEach(a=>a.classList.toggle('active',a.hash==='#'+view));
  $('#stale').innerHTML=old()?`<p class="warning">当前为 ${db.date} 历史快照，参考价已过期。${online?'请刷新行情获取新分析。':'请运行启动脚本更新行情。'}</p>`:'';
  if(view==='lab'){lab();return}
  if(view==='holdings'){holdings();return}
  if(view==='home')home(); else if(view==='watch')watch(); else test();
}
function home(){
 const label=old()?'历史精选':iso===cnClock().slice(0,10)?'今日精选':iso===new Date(Date.now()+115200000).toISOString().slice(0,10)?'明日精选':'下个交易日精选';
 $('#content').innerHTML=top(label,(iso>'2026-12-31'?'预计 ':'')+targetText)+`<div class="picks">${db.picks.map((id,i)=>{
 const s=lookup[id],a=db.analysis[id];
 return `<article class="surface pick ${selected===id?'selected':''}" data-id="${id}"><button class="card-hit" data-action="select" data-id="${id}" aria-label="查看${name(id)}分析" aria-pressed="${selected===id}"></button><div class="line titleline"><span class="badge b${i}">0${i+1}</span><h2>${name(id)}</h2>${fullCode(id)}${star(id)}</div>
 <div class="entry"><div><div class="muted">参考买入价</div><strong><small>¥</small>${fix(a.buy)}</strong></div><div class="mini" title="近 30 个交易日收盘价">${spark(db.history[id].slice(-30).map(b=>b[2]),'st'+i,true)}</div></div>
 <div class="bottom"><div>收盘价 <b>${fix(s.close)}</b> <span class="${color(s.pct)}">${pct(s.pct)}</span></div><div>综合评分 <b class="blue">${fix(a.score,1)}</b></div></div></article>`}).join('')}</div><div id="analysis"></div>`;
 if(selected)detail();else $('#analysis').innerHTML='<div class="empty surface">本期没有满足全部条件的股票。</div>';
}
function chartBox(id){return `<div class="surface chartbox"><div class="line chartHead"><h2>${name(id)}</h2>${fullCode(id)}<div class="ranges">${[20,60,120].map(n=>`<button data-id="${n}" data-action="period" class="${period===n?'active':''}">${n}日</button>`).join('')}</div><button class="iconbtn expand" data-action="expand" aria-label="放大行情图" title="放大行情图">${ico('expand',17)}</button></div><div class="legend"></div><div class="plot" data-stock="${id}"></div></div>`}
function detail(){
 const a=db.analysis[selected],s=lookup[selected],n=a.trades.length,wins=a.trades.filter(t=>t.next>0).length;
 const items=[['trend','趋势动能',`近 5 日${a.gain>0?'上涨':'下跌'} <b class="${color(a.gain)}">${fix(Math.abs(a.gain))}%</b>，收盘价比 20 日均线（${fix(a.ma20)} 元）高 ${fix(100*(s.close/a.ma20-1))}%。`],['target','买入参考',`参考限价 <b class="blue">${fix(a.buy)} 元</b>，较收盘价低 ${fix((1-a.buy/s.close)*100)}%。未回落至该价，模拟订单不成交。`],['shield','波动风险',`14 日平均真实波幅为 ${fix(a.atr)} 元，占收盘价 <b>${fix(a.atrPct)}%</b>。${a.atrPct>4?'波动偏大，警惕隔夜跳空。':'留意隔夜低开风险。'}`]];
 $('#analysis').innerHTML=`<div class="analysis">${chartBox(selected)}<aside class="surface insight"><div class="line"><h2>${ico('spark',21)} 入选解读</h2><button class="link" data-action="score">评分详情 ${ico('arrow',14)}</button></div><div class="reasons">${items.map(([ic,t,d])=>`<div class="reason ${ic}"><span>${ico(ic,18)}</span><div><h3>${t}</h3><p>${d}</p></div></div>`).join('')}</div><button class="recap" data-action="backtest">${ico('chart',17)} 历史模拟 · ${n} 次成交，隔日盈利 ${wins} 次 ${ico('arrow',15)}</button></aside></div>`;
 drawAll();
}
function watch(){
 $('#content').innerHTML=top('我的自选','')+`<div class="surface list"><div class="listhead"><h2>自选股票 <span class="muted">${saved.size}</span></h2><button class="link" data-action="add">${ico('plus',17)} 添加股票</button></div>${saved.size?`<div class="scroll"><table><thead><tr>${['股票','收盘价','涨跌幅','最高','最低','成交额','自选'].map(v=>`<th>${v}</th>`).join('')}</tr></thead><tbody>${[...saved].map(id=>{const s=lookup[id];return `<tr><td><button class="stocklink" data-action="stock" data-id="${id}">${name(id)} ${fullCode(id)}</button></td><td>${fix(s.close)}</td><td class="${color(s.pct)}">${pct(s.pct)}</td><td>${fix(s.high)}</td><td>${fix(s.low)}</td><td>${fix(s.amount/10000)} 亿</td><td>${star(id)}</td></tr>`}).join('')}</tbody></table></div>`:`<div class="empty">${ico('star',38)}<h2>还没有自选股票</h2><p>搜索股票，或点击精选卡片上的星标加入自选。</p><button class="primary" data-action="add">搜索股票</button></div>`}</div>`;
}
function test(){
 if(!selected){$('#content').innerHTML=top('策略回测','')+'<div class="empty">本期没有可回测的精选股。</div>';return}
 const a=db.analysis[selected],ts=a.trades,n=ts.length,day=ts.filter(t=>t.day>0).length,next=ts.filter(t=>t.next>0).length;
 $('#content').innerHTML=top('策略回测','')+`<section class="surface list"><div class="tabs">${db.picks.map(id=>`<button class="${id===selected?'active':''}" data-action="test" data-id="${id}">${name(id)}</button>`).join('')}</div><p class="explain">当前入选股票近 240 个可评估信号日的单股模拟，不是历史选股业绩。按回落限价成交，隔日收盘卖出，假设往返成本 0.15%。</p><div class="stats">${[['模拟成交',n+' 次'],['当日收盘浮盈',`${day} 次 · ${fix(100*day/n,1)}%`],['隔日净盈利',`${next} 次 · ${fix(100*next/n,1)}%`],['平均隔日净收益',pct(ts.reduce((r,t)=>r+t.next,0)/n)]].map(([t,v])=>`<div><span>${t}</span><b>${v}</b></div>`).join('')}</div><div class="scroll"><table><thead><tr><th>模拟买入日</th><th>成交价（前复权）</th><th>收盘浮动盈亏</th><th>模拟卖出日</th><th>隔日净收益</th></tr></thead><tbody>${ts.map(t=>`<tr><td>${t.date}</td><td>${fix(t.fill,3)}</td><td class="${color(t.day)}">${pct(t.day)}</td><td>${t.exit}</td><td class="${color(t.next)}">${pct(t.next)}</td></tr>`).join('')}</tbody></table></div></section>`;
}
function draw(plot){
 const id=plot.dataset.stock,bars=db.history[id],w=plot.clientWidth,h=plot.clientHeight;
 if(!bars?.length||w<100||!h)return;
 const n=Math.min(period,bars.length),s=bars.slice(-n),start=bars.length-n;
 const r=w-48,step=(r-3)/n,X=i=>3+(i+.5)*step;
 const levels=[5,10,20].map((len,j)=>({len,col:['#f6a02c','#4778f7','#ab70e7'][j],values:s.map((k,i)=>start+i+1<len?null:bars.slice(start+i+1-len,start+i+1).reduce((v,d)=>v+d[2],0)/len)}));
 const vals=levels.flatMap(l=>l.values).filter(v=>v!=null),buy=db.picks.includes(id)?db.analysis[id].buy:null;
 const low=Math.min(...s.map(k=>k[4]),...vals,buy??Infinity),high=Math.max(...s.map(k=>k[3]),...vals);
 const span=(high-low||1)*1.12,top=high+span*.055,base=h-27,ph=h*.66,Y=v=>10+ph*(top-v)/span;
 const vol=Math.max(...s.map(k=>k[5])),cw=Math.max(1,step*.64);
 let svg=`<svg width="${w}" height="${h}" aria-label="${name(id)}近${n}个交易日前复权日K及成交量" role="img">`;
 const line=(a,b,c,d,cl='grid',more='')=>`<path d="M${a} ${b}L${c} ${d}" class="${cl}" ${more}/>`;
 const label=(x,y,t,anchor='start')=>`<text x="${x}" y="${y}" text-anchor="${anchor}">${t}</text>`;
 for(let j=0;j<=4;j++){
   const y=10+j*ph/4,val=top-j*span/4;
   svg+=line(0,y,r,y);if(!buy||Math.abs(Y(buy)-y)>15)svg+=label(w-1,y+4,fix(val),'end');
 }
 const count=w<480?4:6;
 for(let j=0;j<count;j++){
   const i=Math.round(j*(n-1)/(count-1));svg+=label(j===0?0:j===count-1?r:X(i),h-5,s[i][0].slice(5).replace('-','/'),j===0?'start':j===count-1?'end':'middle');
 }
 svg+=line(0,base,r,base)+label(w-1,base-2,'成交量','end');
 s.forEach(([,o,c,hi,lo,v],i)=>{
   const x=X(i),cl=c>=o?'up':'down',vh=(base-ph-28)*v/vol;
   svg+=`<g class="${cl}">${line(x,Y(hi),x,Y(lo),'wick')}<rect x="${x-cw/2}" y="${Math.min(Y(o),Y(c))}" width="${cw}" height="${Math.max(1.3,Math.abs(Y(c)-Y(o)))}" fill="currentColor" rx=".45"/><rect x="${x-cw/2}" y="${base-vh}" width="${cw}" height="${vh}" fill="currentColor" opacity=".53" rx=".5"/></g>`;
 });
 levels.forEach(({col,values})=>{const ps=values.map((v,i)=>v===null?'':X(i)+','+Y(v)).join(' ');svg+=`<polyline fill="none" stroke="${col}" points="${ps}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>`});
 if(buy){const y=Y(buy);svg+=line(0,y,r,y,'guide')+`<rect x="${w-47}" y="${y-10}" width="47" height="20" rx="4" fill="var(--blue)"/><text x="${w-23.5}" y="${y+4}" text-anchor="middle" style="fill:white">${fix(buy)}</text>`}
 plot.innerHTML=svg+`<g class="cross" visibility="hidden">${line(0,0,0,base,'hair')}</g></svg><div class="tip" hidden></div>`;
 const legend=plot.previousElementSibling;
 const setLegend=i=>legend.innerHTML=levels.map(l=>`<span style="color:${l.col}">MA${l.len} ${l.values[i]===null?'—':fix(l.values[i])}</span>`).join('')+(buy?'<span class="blue"><i></i>参考买入价</span>':'');
 setLegend(n-1);
 const tip=plot.querySelector('.tip'),cross=plot.querySelector('.cross');
 plot.onpointermove=e=>{
   const x=e.clientX-plot.getBoundingClientRect().left,i=Math.min(n-1,Math.max(0,Math.floor((x-3)/step))),[date,o,c,hi,lo,v]=s[i];
   setLegend(i);cross.setAttribute('visibility','visible');cross.setAttribute('transform',`translate(${X(i)},0)`);
   tip.hidden=false;tip.style.left=(x<w/2?w-tip.offsetWidth-12:6)+'px';
   tip.innerHTML=`<b>${date}</b>${[['开盘',fix(o)],['收盘',fix(c)],['最高',fix(hi)],['最低',fix(lo)],['成交量',fix(v/10000)+' 万手']].map(([k,v])=>`<div>${k}<b>${v}</b></div>`).join('')}`;
 };
 plot.onpointerleave=()=>{tip.hidden=true;cross.setAttribute('visibility','hidden');setLegend(n-1)};
}
const observer=new ResizeObserver(entries=>entries.forEach(e=>draw(e.target)));
function drawAll(){observer.disconnect();all('.plot').forEach(e=>{observer.observe(e);draw(e)})}
function dialog(title,html,wide=false){
 const m=$('#modal');m.classList.toggle('wide',wide);$('#sheet').innerHTML=`<div class="modalTitle"><h2>${title}</h2><button class="iconbtn" data-action="close" aria-label="关闭">${ico('x',22)}</button></div>${html}`;
 if(!m.open)m.showModal();m.scrollTop=0;drawAll();
}
$('#modal').onclick=e=>{if(e.target===$('#modal'))$('#modal').close()};
$('#modal').onclose=()=>{modalId='';$('#sheet').innerHTML='';drawAll()};
function method(){
 dialog('选股逻辑与数据来源',`<div class="doc"><h3>01　从 ${db.stocks.length.toLocaleString()} 只 A 股中初筛</h3><p>采用 ${db.date} 新浪财经沪深京收盘行情，剔除名称含 ST、退或以 N、C 开头的股票。要求成交额至少 2 亿元，换手率 0.35% 至 15%（不含），收盘价至少 4 元，高于开盘价，涨幅 0.2% 至 6%。按成交额取前 120 只。</p><h3>02　核验日线与风险</h3><p>腾讯财经前复权日线与收盘价一致且有至少 120 根日线的股票共 ${db.verified} 只。要求收盘高于 20 日均线，近 5 日涨幅不超过 12%，近 14 日平均真实波幅（ATR）占收盘价不超过 6%，历史模拟成交至少 12 次。共 ${db.qualified} 只进入评分排名，最多展示前 3 只。</p><h3>03　定价与排序</h3><p>参考买入价 = 收盘价 − 0.25 × ATR（至少回落 0.01 元），四舍五入到分。ATR 取当日最高价与昨收的较大值减去最低价与昨收的较小值，再对近 14 日取平均。价格仅用于下个交易日的限价模拟。</p><p>综合评分为 5 项指标的加权和：当日浮盈表现 35%、隔日净盈利表现 25%、均线与涨幅趋势 20%、相对成交量 10%、波动稳定性 10%。历史比例用 20 个中性样本平滑，减少小样本影响。评分不是预测概率。</p><h3>04　怎样模拟盈亏</h3><p>回看最多 240 个已知后续两日价格的信号日。要求收阳、上涨约 0.2% 至 6%、站上 20 日均线，且满足上述波动与 5 日涨幅限制。下一交易日最低价触及限价时，取开盘价与限价中较低者模拟成交；跳过买入或卖出日一字行情。买入日收盘只统计账面盈亏，下一有行情日按收盘价卖出，扣除假设的 0.15% 往返成本。</p><p>仅模拟当前候选股的历史相似信号，未还原每日全市场排名，存在样本选择偏差。未模拟排队、最低佣金、停牌无法退出及临时公告，触价不保证实际成交。历史结果不代表未来。</p><h3>行情与更新</h3><p>来源：新浪财经（个股收盘）、腾讯财经（指数分时、个股日线）。卡片折线为近 30 个交易日收盘走势。快照生成于北京时间 ${db.updated.replace('T',' ')}。${online?'本地服务运行时，工作日 15:10 后检查收盘数据。':'目前为独立快照，请运行启动脚本联网更新。'}交易日按周末与 2026 年交易所日历估算，后续年份请核对休市公告。</p></div>`);
}
function score(){
 const a=db.analysis[selected],t=a.trades,n=t.length;
 const rows=[['当日浮盈表现',35,0,`${n} 次模拟成交，当日收盘浮盈 ${t.filter(x=>x.day>0).length} 次`],['隔日净盈利表现',25,4,`隔日扣除模拟成本后盈利 ${t.filter(x=>x.next>0).length} 次`],['趋势动能',20,1,`5 日均线 ${fix(a.ma5)} 元，20 日均线 ${fix(a.ma20)} 元`],['成交量配合',10,2,`当日成交量为前 5 日均量的 ${fix(a.volRatio)} 倍`],['波动稳定性',10,3,`14 日平均真实波幅占收盘价 ${fix(a.atrPct)}%`]];
 dialog(name(selected)+' · 评分详情',`<div class="doc"><h3>综合评分 <b class="blue">${fix(a.score,1)} / 100</b></h3>${rows.map(([label,weight,i,desc])=>`<div class="factor"><b>${label}（权重 ${weight}%）</b><strong>${a.factors[i]}</strong><div><i style="width:${a.factors[i]}%"></i></div><p>${desc}</p></div>`).join('')}<p>综合评分用于候选股之间的相对排序，并非盈利概率。</p></div>`);
}
function indexDetail(i){
 const s=db.indices[i];dialog(esc(s.name)+' · 分时走势',`<div class="doc"><h2 class="${color(s.pct)}">${fix(s.close)}　${pct(s.pct)}</h2><p>${db.date}　昨收 ${fix(s.prev)}　最高 ${fix(Math.max(...s.line.map(p=>p[1])))}　最低 ${fix(Math.min(...s.line.map(p=>p[1])))}</p><div class="bigindex ${color(s.pct)}">${spark(s.line.map(p=>p[1]),'bigindex')}</div><div class="axis">09:30<span>11:30 / 13:00</span>15:00</div></div>`)
}
async function stock(id){
 $('#results').hidden=true;$('#query').value='';modalId=id;
 const s=lookup[id];dialog(`${name(id)} ${fullCode(id)}`,`<div class="stocksummary"><h2 class="${color(s.pct)}">${fix(s.close)}　${pct(s.pct)}</h2><div class="line"><button class="link" data-action="study" data-id="${id}">个股投研</button>${star(id)}</div></div><div class="brief">${db.date}　开盘 ${fix(s.open)}　最高 ${fix(s.high)}　最低 ${fix(s.low)}　换手 ${fix(s.turn)}%</div><div id="subchart" class="doc">正在读取日线…</div>`,true);
 try{
   if(!db.history[id]){
     if(!online)throw Error();
     const r=await (await fetch('/api/stock/'+id)).json();if(!r.bars?.length||r.date!==db.date)throw Error();db.history[id]=r.bars;
   }
   if(modalId!==id||!$('#subchart'))return;
   $('#subchart').innerHTML=chartBox(id);drawAll();
 }catch{if(modalId===id&&$('#subchart'))$('#subchart').textContent=online?'该股暂无可核验的日线，仅显示收盘快照。':'离线快照仅包含精选股日线。运行启动脚本可查询其他股票。'}
}
const query=$('#query'),results=$('#results');
function search(){
 const q=query.value.trim().toLowerCase();
 const rows=q?db.stocks.filter(s=>s.id.includes(q)||s.name.toLowerCase().includes(q)).slice(0,8):db.picks.map(id=>lookup[id]);
 results.hidden=false;results.innerHTML=`<div class="hint">${q?rows.length?'搜索结果':'未找到匹配的股票':'本期精选'}</div>`+rows.map(s=>`<div class="result"><button data-action="stock" data-id="${s.id}">${name(s.id)} ${fullCode(s.id)}<b class="${color(s.pct)}">${fix(s.close)}</b></button>${star(s.id)}</div>`).join('');
}
query.onfocus=query.oninput=search;
query.onkeydown=e=>{if(e.key==='Enter')results.querySelector('[data-action="stock"]')?.click();if(e.key==='Escape'){results.hidden=true;query.blur()}};
document.addEventListener('keydown',e=>{if(e.key==='/'&&!$('#modal').open&&e.target!==query){e.preventDefault();query.focus()}});
async function update(){
 if(updating)return;
 if(!online){dialog('更新行情','<div class="doc"><p>当前是离线快照。双击项目文件夹内的「启动看板.cmd」，即可打开支持联网更新的版本。</p></div>');return}
 updating=true;$('.refresh').disabled=true;
 try{
  const r=await fetch('/api/update',{method:'POST',headers:{'X-Local':'1'}});if(!r.ok)throw Error();const {date}=await r.json();
  if(date>db.date)location.reload();else notice('暂无更新，当前为 '+db.date+' 收盘数据');
 }catch{notice('未获取到完整收盘行情，保留 '+db.date+' 快照')}
 finally{updating=false;if($('.refresh'))$('.refresh').disabled=false}
}
document.addEventListener('click',e=>{
 if(!e.target.closest('#search'))results.hidden=true;
 const btn=e.target.closest('[data-action]');if(!btn)return;
 const id=btn.dataset.id;
 switch(btn.dataset.action){
 case 'select':selected=id;all('.pick').forEach(p=>{p.classList.toggle('selected',p.dataset.id===id);p.querySelector('.card-hit').setAttribute('aria-pressed',p.dataset.id===id)});detail();if(innerWidth<761)$('#analysis').scrollIntoView({behavior:'smooth',block:'start'});break;
 case 'star':{
  if(saved.has(id))saved.delete(id);else saved.add(id);store('watch',[...saved]);
  all(`.star[data-id="${id}"]`).forEach(el=>el.outerHTML=star(id));if(view==='watch')watch();notice(name(id)+(saved.has(id)?' 已加入自选':' 已移出自选'));break}
 case 'period':period=+id;all('.ranges button').forEach(b=>b.classList.toggle('active',b.dataset.id===id));drawAll();break;
 case 'expand':if($('#modal').open){$('#modal').close()}else dialog('行情走势',chartBox(selected),true);break;
 case 'method':method();break;
 case 'feishu':pushPanel();break;
 case 'close':$('#modal').close();break;
 case 'score':score();break;
 case 'backtest':location.hash='test';break;
 case 'test':selected=id;test();break;
 case 'add':query.focus();break;
 case 'stock':stock(id);break;
 case 'study':study(id);break;
 case 'index':indexDetail(+id);break;
 case 'refresh':update();break;
 }
});
function route(){
 render();scrollTo(0,0);
 if(location.hash==='#feishu'){history.replaceState(null,'',location.pathname+'#home');pushPanel()}
}
window.onhashchange=route;
setInterval(async()=>{
 if(document.hidden)return;
 if(renderedAt!==cnClock().slice(0,10)+'-'+old())render();
 if(!online)return;
 try{const s=await (await fetch('/api/status')).json();if(s.date>db.date&&!$('#modal').open)location.reload()}catch{}
},60000);


async function pushPanel(op='status',input={}){
 if(!online){dialog('飞书推送','<div class="doc"><p>离线快照不能发送消息。请双击「启动看板.cmd」，在联网看板里设置飞书推送。</p></div>');return}
 if(op==='status')dialog('飞书推送','<div class="doc" id="fsPanel">正在读取本机设置…</div>');
 const panel=$('#fsPanel');if(!panel)return;
 panel.querySelectorAll('button').forEach(b=>b.disabled=true);
 const result=panel.querySelector('[role="status"]');if(result)result.textContent=op==='disable'?'正在解除绑定…':'正在核对发送状态…';
 let state;
 try{
   const res=await fetch('/api/feishu',{method:'POST',headers:{'Content-Type':'application/json','X-Local':'1'},body:JSON.stringify({op,...input})});
   state=await res.json();
   if(!res.ok||state.problem){throw Error(state.problem||'无法读取设置，请重新启动看板。')}
 }catch(err){
   (result||panel).textContent=err.message==='Failed to fetch'?'无法连接本地服务，请重新启动看板。':err.message;
   panel.querySelectorAll('button').forEach(b=>b.disabled=false);return;
 }
 if(!panel.isConnected)return;
 const {ready,enabled,lastSent,date,preview,error}=state;
 const sent=lastSent===date;
 const message=error||(!enabled?(op==='disable'?'已停用，并移除本机保存的机器人地址和密钥。':'尚未连接飞书群。'):sent?`飞书已接收 ${date} 的选股消息。`:lastSent?`上次推送：${lastSent}`:'已绑定，等待当天收盘数据。');
 panel.innerHTML=`<div class="pushHeader"><h3>交易日收盘后自动发送</h3><span class="${error?'up':enabled?'down':'muted'}">${error?'需检查':enabled?'已启用':'未启用'}</span></div>
 <p>北京时间 15:10 起，当天行情核验完成后发送一次。请保持本地看板服务运行，休市或行情过期不发送。</p>
 <div role="status" class="${error?'up':''}">${esc(message)}</div>
 <details class="pushPreview"><summary>${date} 收盘建议预览${ready?'':'（仅供查看）'}</summary><pre>${esc(preview)}</pre></details>
 ${enabled?`<div class="pushBtns">${ready&&!sent?'<button type="button" class="primary" id="retryPush">重试本期推送</button>':''}<button type="button" id="disablePush">停用并解除绑定</button></div>`:''}
 <details class="pushSetup" ${enabled?'':'open'}><summary>${enabled?'更换机器人或更新签名':'连接飞书群'}</summary>
 <p>飞书群右上角「…」→ 设置 → 群机器人 → 添加机器人 → 自定义机器人。如使用关键词，请设置「知势」。</p>
 <form id="fsSetup" method="post" autocomplete="off"><label>机器人 Webhook 地址<input type="password" required name="hook" autocomplete="new-password" maxlength="220" placeholder="粘贴飞书自定义机器人的地址"></label>
 <label>签名密钥 <span class="muted">（仅开启签名校验时填写）</span><input type="password" name="secret" autocomplete="new-password" maxlength="256" placeholder="未启用签名校验可留空"></label>
 <p>地址与密钥由本机 Windows 账户加密保存。发送每日精选和已登记持仓的触发提醒，不发送自选列表。${ready?'保存时会向目标群发送本期建议，已送达的同一机器人不重复发送。':'保存后从下一次有效收盘开始推送。'}</p>
 <button class="primary">${ready?'保存并发送本期建议':'保存并启用推送'}</button></form></details>`;
 panel.querySelector('form').onsubmit=e=>{
   e.preventDefault();const form=e.currentTarget;
   const hook=form.elements.hook.value.trim(),secret=form.elements.secret.value.trim();
   if(!/^https:\/\/open\.feishu\.cn\/open-apis\/bot\/v2\/hook\/[a-zA-Z0-9_-]{16,128}$/.test(hook)){
     form.elements.hook.setCustomValidity('请使用飞书自定义机器人的完整 Webhook 地址');form.elements.hook.reportValidity();form.elements.hook.oninput=()=>form.elements.hook.setCustomValidity('');return;
   }
   form.reset();pushPanel('enable',{hook,secret});
 };
 if($('#disablePush'))$('#disablePush').onclick=()=>{if(confirm('停用每日推送，并清除本机保存的机器人地址和密钥？'))pushPanel('disable')};
 if($('#retryPush'))$('#retryPush').onclick=()=>{if(confirm('请先确认群里没有本期消息，以免重复发送。继续重试吗？'))pushPanel('retry')};
}


let portfolio=null,positionsVersion=0;
async function positionsApi(input){
 const resp=await fetch('/api/positions',{method:'POST',headers:{'Content-Type':'application/json','X-Local':'1'},body:JSON.stringify(input)});
 const result=await resp.json();
 if(!resp.ok||result.problem)throw Error(result.problem||'监控服务暂时不可用');
 return result;
}
function holdings(){
 $('#stale').innerHTML='';
 $('#content').innerHTML=`<div class="heading"><div class="line"><h1>持仓监控</h1><span class="date">本机服务</span></div><button id="newPosition" class="primary" disabled>${ico('plus',17)} 登记买入</button></div><section id="portfolio" aria-live="polite"></section>`;
 if(!online){$('#portfolio').innerHTML='<div class="surface empty">离线快照不含持仓信息。请双击「启动看板.cmd」使用盘中监控。</div>';return}
 $('#newPosition').onclick=()=>editPosition();refreshPositions();
}
async function refreshPositions(){
 const version=++positionsVersion,area=$('#portfolio');if(!area)return;
 try{
  const data=await positionsApi({op:'status'});
  if(!area.isConnected||positionsVersion!==version)return;
  portfolio=data;paintPositions();
 }catch(e){if(area.isConnected&&positionsVersion===version){$('#newPosition').disabled=true;area.innerHTML=`<div class="warning">${esc(e.message==='Failed to fetch'?'未连接到监控服务，请重新启动看板。':e.message)}</div>`}}
}
const moneyFormat=new Intl.NumberFormat('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
const cashText=n=>Number.isFinite(n)?moneyFormat.format(n):'—';
const profitText=n=>n>0?'+'+cashText(n):cashText(n);
const tradeLabels={opening:'期初',buy:'买入',sell:'卖出'};
let tradeFilter='',tradeLimit=20;
function holdingRow(p){
 const legacy=p.qty==null;
 const ratio=legacy?(p.mark?(p.mark.price/p.cost-1)*100:null):p.returnPct;
 const priced=p.mark?`${fix(p.mark.price)}<small>${p.mark.time||p.mark.date.slice(5)+' 收盘'}</small>`:'—';
 const actions=legacy?`<button class="blue" data-opening="${p.id}">补录股数</button><button class="muted" data-remove="${p.id}">移除</button>`:
   `<button class="blue" data-buy="${p.id}">买入</button><button class="blue" data-sell="${p.id}">卖出</button>`;
 return `<tr><td><b>${esc(p.name)}</b><small>${code(p.id)} · ${p.bought}</small></td>
 <td data-label="持有 / 可卖">${legacy?'<span class="muted">待补录</span>':p.qty+'<small>可卖 '+p.available+'</small>'}</td>
 <td data-label="每股成本">${p.cost}<small>${legacy?'':cashText(p.basis)+' 元'}</small></td>
 <td data-label="现价 / 市值">${priced}${!legacy&&p.value!=null?`<small>市值 ${cashText(p.value)}</small>`:''}</td>
 <td data-label="浮动盈亏"><b class="${color(p.floating)}">${profitText(p.floating)}</b>${ratio!=null?`<small class="${color(ratio)}">${pct(ratio)}</small>`:''}</td>
 <td data-label="已实现盈亏" class="${color(p.realized)}">${profitText(p.realized)}</td>
 <td data-label="止盈 / 止损"><span class="up">${fix(p.upper)}</span><small class="down">${fix(p.lower)}</small></td>
 <td>${actions}</td></tr>`;
}
function ledgerPanel(trades){
 const stocks=new Map(trades.map(t=>[t.id,t.name]));
 if(!stocks.has(tradeFilter))tradeFilter='';
 const shown=trades.filter(t=>!tradeFilter||t.id===tradeFilter);
 const subtotal=shown.reduce((sum,t)=>sum+Math.round(t.pnl*100),0)/100;
 return `<section class="surface list positionList ledger">
 <div class="listhead"><h2>交易明细 <span class="muted">${shown.length} 笔</span></h2>
 ${trades.length?`<select id="tradeFilter" aria-label="按股票筛选交易"><option value="">全部股票</option>${[...stocks].map(([id,n])=>`<option value="${id}" ${id===tradeFilter?'selected':''}>${esc(n)} ${code(id)}</option>`).join('')}</select>`:''}</div>
 ${tradeFilter?`<p class="tradeHint">该股累计已实现盈亏 <b class="${color(subtotal)}">${profitText(subtotal)} 元</b></p>`:''}
 ${shown.length?`<div class="scroll"><table><thead><tr><th>股票 / 成交日</th><th>方向</th><th>成交价</th><th>股数</th><th>成交额</th><th>税费</th><th>本笔盈亏</th><th>剩余股数 / 成本</th><th>操作</th></tr></thead>
 <tbody>${shown.slice(0,tradeLimit).map(t=>`<tr>
 <td><b>${esc(t.name)}</b> ${code(t.id)}<small>${t.date}</small></td>
 <td data-label="方向"><b class="${t.side==='sell'?'down':t.side==='buy'?'up':'muted'}">${tradeLabels[t.side]}</b></td>
 <td data-label="成交价">${t.price}</td><td data-label="股数">${t.qty}</td><td data-label="成交额">${cashText(t.amount)}</td>
 <td data-label="税费">${cashText(t.fee)}</td><td data-label="本笔盈亏" class="${color(t.pnl)}">${profitText(t.pnl)}</td>
 <td data-label="剩余股数 / 成本">${t.balance}<small>${t.avgCost??'已清仓'}</small></td>
 <td><button class="blue" data-correct="${t.key}">更正</button><button class="muted" data-void="${t.key}">撤销</button></td></tr>`).join('')}</tbody></table></div>
 ${shown.length>tradeLimit?'<button id="moreTrades" class="blue">加载更多交易</button>':''}`:'<p class="tradeHint">登记买入和卖出后，可在这里查看每笔成交、税费和盈亏。清仓后仍保留记录。</p>'}</section>`;
}
function paintPositions(){
 const {active,bound,rows,lastCheck,warning,trades,summary:s,revision}=portfolio;
 const area=$('#portfolio');if(!area)return;
 if(!s){area.innerHTML='<p class="warning">请重启本机看板服务以使用交易记录。</p>';return}
 $('#newPosition').disabled=false;
 const records=rows.flatMap(p=>['profit','loss'].filter(k=>p[k]).map(k=>({...p[k],id:p.id,name:p.name,side:k}))).sort((a,b)=>b.at.localeCompare(a.at));
 const mark={sent:'飞书已接收',failed:'发送失败，触发持续时重试',unknown:'未确认送达，请检查群消息'};
 const status=!rows.length?'暂无持仓':active?'盘中检查中':'非监控时段';
 const markup=`<section class="surface pnlSummary"><div class="stats">
 ${[['持仓市值',s.value],['浮动盈亏',s.floating],['累计已实现盈亏',s.realized],['累计总盈亏',s.total]].map(([label,n],i)=>`<div><span>${label}（元）</span><b class="${i?color(n):''}">${i?profitText(n):cashText(n)}</b></div>`).join('')}</div>
 <div class="monitorLine"><span>${ico('chart',17)} ${status}${active&&lastCheck?' · '+esc(lastCheck.slice(11)):''}</span><span>每 15 秒检查 · 止盈 +10% / 止损 −5%</span><button class="link" data-action="feishu">飞书${bound?'已绑定':'未绑定'} ${ico('arrow',14)}</button></div></section>
 ${s.missing||s.unpriced?`<p class="warning">${s.missing?s.missing+' 只原持仓待补录股数。':''}${s.unpriced?s.unpriced+' 只持仓暂无有效估值。':''}市值、浮动盈亏和总盈亏待数据齐全后显示。</p>`:''}
 ${!bound?'<p class="warning">飞书尚未绑定，无法发送持仓提醒。</p>':''}${warning&&active?`<p class="warning">${esc(warning)}</p>`:''}
 <div class="surface list positionList"><div class="listhead"><h2>我的持仓 <span class="muted">${rows.length} 只</span></h2><span class="muted">手动记账 · 单位为元、股</span></div>
 ${!rows.length?`<div class="empty"><span class="signal blue">${ico('target',32)}</span><h2>${trades.length?'当前已清仓':'还没有登记持仓'}</h2><p>按已成交的价格和股数记账，自动计算成本、盈亏与提醒价。</p><button class="primary" id="firstPosition">登记买入</button></div>`:`<div class="scroll"><table><thead><tr><th>股票 / 最近买入</th><th>持有 / 可卖</th><th>每股成本</th><th>现价 / 市值</th><th>浮动盈亏</th><th>已实现盈亏</th><th>止盈 / 止损</th><th>操作</th></tr></thead><tbody>${rows.map(holdingRow).join('')}</tbody></table></div>`}</div>
 ${ledgerPanel(trades)}
 ${records.length?`<div class="surface list positionList"><div class="listhead"><h2>最近触发记录</h2></div>${records.map(r=>`<div class="alertRow"><span class="${r.side==='profit'?'up':'down'}">${r.side==='profit'?'止盈':'止损'}</span><b>${esc(r.name)} · ${fix(r.price)} 元</b><span>${r.quoteTime.replace('T',' ')}</span><span>${mark[r.state]}</span></div>`).join('')}</div>`:''}
 <div class="surface positionNotes"><h3>记账与提醒规则</h3><p>按成交日期计算，同日按录入顺序。买入税费计入加权平均成本，卖出按比例结转成本并扣除卖出税费。累计总盈亏 = 已实现盈亏 + 浮动盈亏。未计未来卖出费用及分红送转。</p>
 <p>优先按当日有效报价估值，午休和收盘后可使用该时段末的报价，缺失时使用标明日期的收盘价。仅盘中有效报价触发飞书提醒，每股每日每个方向一次。需保持联网并运行服务，短暂触价可能漏报。</p>
 <p>交易记录加密保存在本机。不会向券商下单，飞书提醒不包含股数或交易明细。</p></div>`;
 if(area.innerHTML!==markup){
   const scrolls=[...area.querySelectorAll('.scroll')].map(el=>el.scrollLeft);
   area.innerHTML=markup;
   area.querySelectorAll('.scroll').forEach((el,i)=>el.scrollLeft=scrolls[i]||0);
 }
 if($('#firstPosition'))$('#firstPosition').onclick=()=>editPosition();
 if($('#tradeFilter'))$('#tradeFilter').onchange=e=>{tradeFilter=e.target.value;tradeLimit=20;paintPositions()};
 if($('#moreTrades'))$('#moreTrades').onclick=()=>{tradeLimit+=20;paintPositions()};
 for(const side of ['opening','buy','sell'])area.querySelectorAll('[data-'+side+']').forEach(b=>b.onclick=()=>editPosition(rows.find(p=>p.id===b.dataset[side]),side));
 area.querySelectorAll('[data-correct]').forEach(b=>b.onclick=()=>{
   const t=trades.find(x=>x.key===b.dataset.correct);
   editPosition(t,t.side,t);
 });
 area.querySelectorAll('[data-void],[data-remove]').forEach(b=>b.onclick=async()=>{
   const t=trades.find(x=>x.key===b.dataset.void);
   const p=rows.find(x=>x.id===b.dataset.remove);
   if(!confirm(t?`撤销 ${t.name} ${t.date} 的${tradeLabels[t.side]}记录（${t.qty} 股）？后续持仓和盈亏将重新计算。`:`移除 ${p.name} 的原持仓并停止监控？此操作不记录卖出和盈亏。`))return;
   b.disabled=true;
   try{await positionsApi(t?{op:'void',key:t.key,id:t.id,revision}:{op:'remove',id:p.id,revision});notice(t?'已撤销并重新计算':'已移除原持仓')}
   catch(e){notice(e.message)}
   finally{await refreshPositions()}
 });
}
function editPosition(p,side='buy',original=null){
 const today=cnClock().slice(0,10),revision=portfolio.revision;
 const opening=side==='opening',selling=side==='sell';
 const title=original?'更正'+tradeLabels[side]+'记录':opening?'补录期初持仓':'登记'+tradeLabels[side];
 const hint=opening?'按原成本与买入日补录当时持有的股数，已含费用。期初记录之前的盈亏不计入。':
   original?'保存后将按日期重新计算后续交易和盈亏。':
   selling?`持有 ${p.qty} 股，今天可卖 ${p.available} 股。请按实际成交填写，清仓后保留交易明细。`:
   '只登记已成交的买入。税费可填佣金、印花税等费用合计，留空按 0 元计算。';
 dialog(title,`<form id="posForm" class="doc" method="post" autocomplete="off">
 <label>股票名称或代码<input id="posSymbol" placeholder="例如 600000 或 浦发银行" required maxlength="24" ${p?`value="${esc(p.name)} ${code(p.id)}" readonly`:''}></label><div id="posOptions" hidden></div>
 <div class="posPair"><label>${opening?'每股成本':'成交价'}（元）<input id="posCost" type="number" min="0.01" step="0.0001" max="999999.9999" required placeholder="每股价格" value="${original?.price??(opening?p.cost:'')}"></label>
 <label>${opening?'持仓':'成交'}股数（股）<input id="posQty" type="number" min="1" step="1" max="999999999" required placeholder="填写实际股数" value="${original?.qty??''}"></label></div>
 <div class="posPair"><label>${opening?'买入':'成交'}日期<input type="date" id="posDate" required max="${today}" value="${original?.date??(opening?p.bought:today)}"></label>
 <label>税费合计（元）<input id="posFee" type="number" min="0" max="999999999.99" step="0.01" placeholder="0.00" value="${original?.fee??''}" ${opening?'disabled':''}></label></div>
 <div class="posPreview"><div>${opening?'期初金额':'成交额'}（元）<b id="grossValue">—</b></div><div>${selling?'净收款':opening?'每股成本':'总支出'}（元）<b class="blue" id="netValue">—</b></div></div>
 <p>${hint} 仅记账，不会下单。</p>
 <div class="up" role="status" id="posError"></div><button class="primary">${original?'保存更正':opening?'保存期初持仓':'确认记录'+tradeLabels[side]}</button></form>`);
 const form=$('#posForm'),sym=$('#posSymbol'),cost=$('#posCost'),qty=$('#posQty'),fee=$('#posFee'),box=$('#posOptions'),error=$('#posError');let id=p?.id;
 const choose=s=>{id=s.id;sym.value=s.name+' '+code(id);box.hidden=true;cost.focus()};
 sym.oninput=()=>{
   const q=sym.value.trim().toLowerCase();id=null;box.hidden=!q;if(!q)return;
   const list=db.stocks.filter(s=>s.id.includes(q)||s.name.toLowerCase().includes(q)).slice(0,6);
   box.innerHTML=list.map(s=>`<button type="button">${esc(s.name)} ${fullCode(s.id)}</button>`).join('')||'<p>没有匹配的股票</p>';
   [...box.querySelectorAll('button')].forEach((b,i)=>b.onclick=()=>choose(list[i]));
 };
 sym.onkeydown=e=>{if(e.key==='Enter'&&!box.hidden){e.preventDefault();box.querySelector('button')?.click()}};
 const match=()=>{if(!id){const q=sym.value.trim().toLowerCase();id=db.stocks.find(s=>s.id===q||code(s.id)===q||s.name.toLowerCase()===q)?.id}box.hidden=true};
 cost.onfocus=match;
 function preview(){
   const valid=cost.validity.valid&&qty.validity.valid&&fee.validity.valid;
   const cents=valid?Number((BigInt(Math.round(+cost.value*10000))*BigInt(+qty.value)+50n)/100n):NaN;
   $('#grossValue').textContent=cashText(cents/100);
   $('#netValue').textContent=opening?(cost.value||'—'):cashText((cents+(selling?-1:1)*Math.round(+fee.value*100))/100);
 }
 form.oninput=preview;preview();
 form.onsubmit=async e=>{
  e.preventDefault();match();if(!id){error.textContent='请从列表中选择股票，或填写完整代码。';return}
  const btn=form.querySelector('.primary');if(btn.disabled)return;
  btn.disabled=true;
  try{
    await positionsApi({op:original?'correct':'trade',revision,id,key:original?.key,side,price:cost.value,qty:qty.value,fee:fee.value||0,date:$('#posDate').value});
    if(form.isConnected)$('#modal').close();
    tradeFilter='';tradeLimit=20;notice('已保存，持仓和盈亏已更新');await refreshPositions();
  }catch(e){error.textContent=e.message;btn.disabled=false}
 };
 (opening?qty:p?cost:sym).focus();
}
setInterval(()=>{if(view==='holdings'&&online&&!document.hidden&&!$('#modal').open)refreshPositions()},15000);
$('#modal').addEventListener('close',()=>{if(view==='holdings'&&online)refreshPositions()});
let labTab='research', studyId=lookup.sz300476?'sz300476':db.picks[0], radarState, labSequence=0;
let criteria=load('criteria',{growth:30, pe:20, amount:2, revenue:0, cash:true});
const numberText=(n,suffix='')=>Number.isFinite(n)?fix(n)+suffix:'—';
const yoy=n=>Number.isFinite(n)?pct(n):'—';
const money=n=>Number.isFinite(n)?fix(n/1e8):'—';
const labelStock=id=>lookup[id]?name(id):esc(id);
async function api(part,input){
  const r=await fetch('/api/'+part,{method:'POST',headers:{'X-Local':'1','Content-Type':'application/json'},body:JSON.stringify(input)});
  const data=await r.json();
  if(!r.ok)throw Error(data.problem||'暂时无法读取，请稍后重试。');
  if(data.date&&data.date!==db.date)throw Error('收盘数据已更新，请刷新页面。');
  return data;
}
function study(id){
  if(!lookup[id])return;
  if($('#modal').open)$('#modal').close();
  studyId=id;labTab='research';
  if(view==='lab'){lab();scrollTo(0,0)}else location.hash='lab';
}
function monitorButton(id){
  const on=radarState?.rows.some(row=>row.id===id);
  return `<button class="link" data-monitor="${id}" data-op="${on?'remove':'add'}">${on?'取消盯盘':'加入盯盘'}</button>`;
}
const learnButton=id=>`<button class="stocklink" data-action="study" data-id="${id}">${labelStock(id)} ${fullCode(id)}</button>`;
function stockForm(title){
  return `<form class="lab-form" id="symbolForm"><input aria-label="股票名称或代码" placeholder="输入股票名称或代码" autocomplete="off" list="symbols" required><datalist id="symbols"></datalist><button class="primary">${title}</button></form>`;
}
function bindSymbol(action){
  const form=$('#symbolForm'),input=form.querySelector('input');
  const findStocks=()=>{
    const q=input.value.trim().toLowerCase();
    return db.stocks.filter(s=>s.id.includes(q)||s.name.toLowerCase().includes(q)).slice(0,10);
  };
  input.oninput=()=>$('#symbols').innerHTML=findStocks().map(s=>`<option value="${code(s.id)}">${name(s.id)}</option>`).join('');
  form.onsubmit=e=>{
    e.preventDefault();const list=findStocks();
    const exact=list.find(s=>s.name===input.value.trim()||code(s.id)===input.value.trim());
    if(!exact&&list.length!==1)return notice('请选择唯一匹配的股票');
    action((exact||list[0]).id);input.value='';
  };
}
function lab(){
  const seq=++labSequence;
  $('#content').innerHTML=top('投研选股',db.date)+`<section class="surface list lab">
    <div class="tabs">${[['research','个股投研'],['radar','自动盯盘'],['screen','量化选股']].map(([key,title])=>`<button data-lab="${key}" class="${key===labTab?'active':''}">${title}</button>`).join('')}</div>
    <div id="labBody"></div></section>`;
  if(!online){$('#labBody').innerHTML='<p class="lab-note">双击「启动看板.cmd」使用联网投研、盯盘和筛选。</p>';return}
  if(labTab==='screen')return screening();
  if(labTab==='radar'){
    $('#labBody').innerHTML=`<div class="lab-row">${stockForm('加入盯盘')}<form class="lab-form" id="thresholdForm"><label>涨跌幅 ± <input aria-label="提醒涨跌幅" type="number" min="0.1" max="30" step="0.1" required> %</label><button class="link">保存</button></form></div><div id="radarRows" aria-live="polite">正在读取监控状态…</div>`;
    bindSymbol(id=>changeRadar({op:'add',id}));
    $('#thresholdForm').onsubmit=e=>{e.preventDefault();changeRadar({op:'threshold',value:Number($('#thresholdForm input').value)})};
    if(radarState)paintRadar();
    void pollRadar();return;
  }
  const id=studyId;
  $('#labBody').innerHTML=`<div class="lab-row">${stockForm('查询')}<div class="lab-shortcuts">${[...new Set([...saved,...(radarState?.rows||[]).map(r=>r.id),...db.picks])].filter(k=>lookup[k]&&k!==id).slice(0,4).map(k=>`<button class="link" data-action="study" data-id="${k}">${name(k)}</button>`).join('')}</div></div><div id="studyResult" aria-live="polite" class="lab-note">正在读取 ${labelStock(id)} 的财报、行情与公告…</div>`;
  bindSymbol(study);
  api('research',{id}).then(result=>{
    if(seq!==labSequence||!$('#studyResult'))return;
    $('#studyResult').className='';$('#studyResult').innerHTML=studyReport(result);
  }).catch(e=>{if(seq===labSequence&&$('#studyResult'))$('#studyResult').textContent=e.message});
}
function metricList(pairs){return `<div class="stats">${pairs.map(([k,v])=>`<div><span>${k}</span><b>${v}</b></div>`).join('')}</div>`}
function studyReport(r){
  const {stock:s,trend:t,valuation:v,financials,notices}=r;
  const f=financials[0], sim=t?.simulation;
  const metrics=metricList([['收盘价（元）',fix(s.close)],['滚动市盈率',numberText(v?.pe,' 倍')],['近 20 日涨跌幅',yoy(t?.change20)],['近 60 日涨跌幅',yoy(t?.change60)]]);
  const statements=financials.slice(0,5).map(row=>`<tr><td>${esc(row.period)}</td><td>${money(row.revenue)}</td><td>${yoy(row.revenueGrowth)}</td><td>${money(row.profit)}</td><td>${yoy(row.growth)}</td><td>${numberText(row.gross,'%')}</td><td>${numberText(row.cashPerShare)}</td></tr>`).join('');
  const news=notices?.slice(0,5).map(n=>`<div class="bulletin"><time>${esc(n.date)}</time>${n.url?`<a href="${esc(n.url)}" target="_blank" rel="noopener noreferrer">${esc(n.title)}</a>`:esc(n.title)}</div>`).join('');
  return `<div class="lab-row"><div class="line"><h2>${name(s.id)}</h2>${fullCode(s.id)}${star(s.id)}</div><div class="lab-shortcuts"><button class="link" data-action="stock" data-id="${s.id}">查看日线</button>${monitorButton(s.id)}</div></div>
    ${metrics}<div class="insight-text">${r.insights.map(esc).join(' ')||'部分数据暂缺，请稍后重试。'}</div>
    <h3>财报对比 <small>年初至报告期末累计 · 金额单位亿元</small></h3>
    ${f?`<div class="scroll"><table><thead><tr><th>报告期</th><th>营收</th><th>营收同比</th><th>归母净利</th><th>净利同比</th><th>毛利率</th><th>每股经营现金流（元）</th></tr></thead><tbody>${statements}</tbody></table></div>`:'<p class="lab-note">财务数据暂缺</p>'}
    <div class="study-grid"><section><h3>近期公告 <small>${esc(notices?.[0]?.source||'')}</small></h3>${news||`<p class="lab-note">${notices?'暂无公告':'公告源暂不可用'}</p>`}</section>
    <section><h3>单股策略回测</h3>${sim?`<p>${sim.start} 至 ${sim.end}</p>${sim.count?`<p>模拟 ${sim.count} 次，盈利 ${sim.wins} 次，累计净收益 <strong class="${color(sim.net)}">${pct(sim.net)}</strong>，已平仓净值最大回撤 ${pct(sim.drawdown)}。</p>`:'<p>区间内无模拟成交。</p>'}<p>按每日精选的单股信号模拟，排除重叠交易，扣除往返 0.15% 费用。未回测全市场筛选组合。</p>`:'<p>日线不足，暂无法回测。</p>'}</section></div>
    <p class="lab-note">收盘与日线来自新浪、腾讯，财报来自东方财富。估值来源为${esc(v?.source||'暂缺')}。${r.authorized?'同花顺已连接。':'可双击「登录同花顺.cmd」授权，同花顺估值及公告将优先使用。'}</p>`;
}
function screening(){
  const fields=[['growth','归母净利同比 > %'],['pe','滚动市盈率 < 倍'],['revenue','营收同比 ≥ %'],['amount','成交额 ≥ 亿元']];
  $('#labBody').innerHTML=`<form id="filters" class="lab-form">${fields.map(([key,title])=>`<label>${title}<input name="${key}" type="number" step="any" value="${esc(criteria[key])}" ${key==='pe'?'min="0.01"':key==='amount'?'min="0"':''} required></label>`).join('')}
    <label><input type="checkbox" name="cash" ${criteria.cash?'checked':''}> 经营现金流为正</label><button class="primary">开始筛选</button></form>
    <p class="lab-note">剔除 ST、退市整理、N/C 开头、无成交、亏损及市盈率非正的股票。按成交额降序排列，点击股票查看投研与模拟。</p><div id="matchList" aria-live="polite"></div>`;
  const form=$('#filters');
  form.onsubmit=async e=>{
    e.preventDefault();const target=$('#matchList');
    const input=Object.fromEntries(fields.map(([key])=>[key,Number(form.elements[key].value)]));
    input.cash=form.elements.cash.checked;
    form.querySelector('button').disabled=true;
    target.innerHTML='<p class="lab-note">正在核对行情与财报…</p>';
    try{
      const data=await api('screen',input);
      if(!target.isConnected)return;
      criteria=input;store('criteria',criteria);
      const {matches}=data;
      let limit=30;
      function paint(){
        target.innerHTML=`<div class="lab-row"><h2>符合条件 ${matches.length} 只</h2><span class="muted">${data.period} 财报 · 匹配 ${data.covered} / ${data.total} 只 · 东方财富</span></div>
          <div class="scroll"><table><thead><tr><th>股票</th><th>收盘价</th><th>市盈率</th><th>净利同比</th><th>营收同比</th><th>成交额（亿）</th><th>监控</th></tr></thead><tbody>
          ${matches.slice(0,limit).map(s=>`<tr><td>${learnButton(s.id)}</td><td>${fix(s.close)}</td><td>${fix(s.pe)}</td><td>${yoy(s.growth)}</td><td>${yoy(s.revenueGrowth)}</td><td>${fix(s.amount/10000)}</td><td>${monitorButton(s.id)}</td></tr>`).join('')}</tbody></table></div>
          ${limit<matches.length?'<button class="link lab-note" id="moreResults">显示更多</button>':''}`;
        if($('#moreResults'))$('#moreResults').onclick=()=>{limit+=30;paint()};
      }
      paint();
    }catch(error){target.textContent=error.message}finally{form.querySelector('button').disabled=false}
  };
  form.requestSubmit();
}
function paintRadar(){
  if(!$('#radarRows')||!radarState)return;
  const {rows,events,warning,lastCheck,lastNews,threshold,active}=radarState;
  const field=$('#thresholdForm input');
  if(!field.value)field.value=threshold;
  const latest=events.slice(0,20).map(n=>`<div class="bulletin"><time>${esc(n.time.replace('T',' '))}</time><span>${labelStock(n.id)}　${esc(n.text)}</span></div>`).join('');
  $('#radarRows').innerHTML=`<p class="lab-note">${active?'交易时段':'当前休市'} · 每 30 秒核对相对昨收涨跌 ±${threshold}% 和 20 日均线穿越，每 15 分钟检查新公告。触发后在看板内提醒。</p>
    <div class="scroll"><table><thead><tr><th>监控股票</th><th>最新价</th><th>涨跌幅</th><th>报价时间</th><th>操作</th></tr></thead><tbody>${rows.map(({id,quote})=>`<tr><td>${learnButton(id)}</td><td>${numberText(quote?.price)}</td><td>${yoy(quote?.change)}</td><td>${quote?esc(quote.time.slice(11)):'等待交易时段报价'}</td><td>${monitorButton(id)}</td></tr>`).join('')}</tbody></table></div>
    <p class="lab-note">最近行情检查 ${esc(lastCheck.replace('T',' ')||'待开盘')}　公告检查 ${esc(lastNews.replace('T',' ')||'等待首次同步')}　${esc(warning)}</p>
    <h3>最近提醒</h3>${latest||'<p class="lab-note">暂无触发记录。首次同步以现有公告为基准。</p>'}`;
}
let radarRequest=0;
async function changeRadar(input){
  const ticket=++radarRequest;
  try{
    const result=await api('radar',input);
    if(ticket!==radarRequest)return;
    const last=radarState?.events[0];
    radarState=result;paintRadar();
    all('[data-monitor]').forEach(btn=>btn.outerHTML=monitorButton(btn.dataset.monitor));
    const event=result.events[0];
    if(input.op!=='status')notice('已保存盯盘设置');
    else if(event&&last!==undefined&&(last.key!==event.key||last.id!==event.id))notice(`${labelStock(event.id)} ${event.text}`);
    else if(event&&!last&&radarInitialized)notice(`${labelStock(event.id)} ${event.text}`);
    radarInitialized=true;
    const unread=event&&load('lastAlert','')!==event.id+event.key;
    const displaying=view==='lab'&&labTab==='radar'&&!document.hidden;
    if(unread&&displaying)store('lastAlert',event.id+event.key);
    $('nav a[href="#lab"]').classList.toggle('unread',!!unread&&!displaying);
  }catch(error){
    if(input.op!=='status')notice(error.message);
    if($('#radarRows'))$('#radarRows').textContent=error.message;
  }
}
let radarInitialized=false;
const pollRadar=()=>changeRadar({op:'status'});
document.addEventListener('click',e=>{
  const tab=e.target.closest('[data-lab]'),button=e.target.closest('[data-monitor]');
  if(tab){labTab=tab.dataset.lab;lab()}
  if(button)void changeRadar({op:button.dataset.op,id:button.dataset.monitor});
});
if(online){void pollRadar();setInterval(pollRadar,30000)}
route();
