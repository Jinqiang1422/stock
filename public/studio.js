const {studioPage,leaveStudio}=(()=>{
let deskSession;
const studio=(op,params={})=>api('studio',{op,...params},['chat','ocr'].includes(op)?deskSession.signal:undefined);
const deskStock=id=>lookup[id]?`<a class="link" href="#desk-report-${id}">${name(id)}</a>`:esc(id);
const dTable=(head,rows)=>`<div class="scroll"><table><thead><tr>${head.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(row=>`<tr>${row.map(cell=>`<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table></div>${rows.length?'':'<p class="d-note">当前没有符合条件的记录。</p>'}`;
const dCard=(title,content)=>`<section class="surface d-card"><h2>${title}</h2>${content}</section>`;
const dNote=text=>`<p class="d-note">${text}</p>`;
const dMetrics=rows=>`<div class="d-metrics">${rows.map(([k,v])=>`<div><small>${k}</small><b>${v}</b></div>`).join('')}</div>`;
const dPct=x=>Number.isFinite(x)?`<b class="${color(x)}">${pct(x)}</b>`:'—';
const dError=(el,e)=>{el.textContent=e.message};
async function studioPage({key,title,id}){
  deskSession=new AbortController();
  $('#content').innerHTML=top(title,db.date,key==='news'?'<a class="link" href="#sequoia-private_placement">定向增发 ↗</a>':'')+'<div class="desk"><section id="deskBody" aria-live="polite">正在核对数据…</section></div>';
  const el=$('#deskBody');
  if(!lookup[id]){el.innerHTML=dCard('股票不在当前快照中','<a class="link" href="#desk-'+key+'">重新选择股票</a>');return}
  if(!online){el.innerHTML=dCard('联网研究台',dNote('离线文件无法连接 Codex 和本机账本。请先运行「启动看板.cmd」，再打开当前页面。')+'<a class="link" href="http://127.0.0.1:5188/#desk-'+key+'-'+id+'">打开本机看板 →</a>');return}
  const signal=deskSession.signal;
  try{
    if(Object.hasOwn(deskPages,key)){
      await deskPages[key](el,id,key);
      if(['report','news'].includes(key))el.insertAdjacentHTML('afterbegin',researchLinks(id));
      if(['world','news'].includes(key))el.insertAdjacentHTML('beforeend','<a class="link" href="#desk-feeds">财经资讯与宏观日历 →</a>');
      return;
    }
    const url=db.researchModules?.[key];
    if(!url)throw Error('此模块未安装');
    const {default:show}=await import(url);
    if(signal.aborted)return;
    el.classList.add('dsa');
    const call=(op,params={})=>api('dsa',{...params,group:key,op},signal);
    await show({el,id,call,signal,db,lookup,saved,esc,code,name,notice,dCard,dTable,dNote,dMetrics,dPct,dSymbol,deskStock,fix,pct});
  }catch(e){
    if(signal.aborted)return;
    dError(el,e);const retry=document.createElement('button');retry.textContent='重试';retry.className='link';retry.onclick=render;el.append(retry);
  }
}
function dSymbol(root,id,key){
  root.innerHTML=`<form class="d-form"><input aria-label="研究股票" placeholder="名称或代码" value="${code(id)}" autocomplete="off" maxlength="18" required><button class="primary">查询</button>${[...new Set([...db.picks,...saved])].filter(v=>v!==id).slice(0,5).map(v=>`<a class="link" href="#desk-${key}-${v}">${name(v)}</a>`).join('')}</form>`;
  root.querySelector('form').onsubmit=e=>{
    e.preventDefault();const q=root.querySelector('input').value.trim().toLowerCase(),stock=db.stocks.find(s=>[s.id,code(s.id),s.name.toLowerCase()].includes(q));
    if(!stock)return notice('请输入完整名称或六位代码');
    location.hash=`desk-${key}-${stock.id}`;
  };
}
function admissionText(id){
  const a=db.analysis[id];
  if(!db.picks.includes(id)||!a)return '';
  const stage=db.strategy.trialSectors?'列入强势行业试仓范围':'通过市场与行业筛选';
  return `<article><b>${deskStock(id)} · ${fix(a.score)} 分</b><p>${esc(a.sector)}${stage}，行业相对市场强 ${numberText(a.strength)} 个百分点。收盘站上 MA20，近 5 日 ${yoy(a.gain)}，ATR 占比 ${numberText(a.atrPct,'%')}。</p><p>准入模拟 ${a.trades.length} 笔，净均值 ${yoy(a.net)}，止损 ${a.stops} 笔。评分达到 65 分，正式公告筛查未命中排除项。${a.withoutBest>0?'':'去掉最佳一笔后的均值不为正或样本不足，注意样本依赖。'}</p></article>`;
}
async function deskReview(el){
  const {pool,peers}=await studio('review'),r=db.strategy;
  const funnel=[['估值样本',r.total],['已披露',r.covered],['量价与财务',r.quality],['行业合格',r.sectorPass],['市值排序',pool],['日线核验池',r.scanned],['评分准入',r.ranked],['正式入选',db.picks.length]];
  el.innerHTML=dCard('正式策略 · '+esc(r.label||'待核验'),dNote(esc(r.problem||r.reasons?.join('；')||'市场条件符合')+'。'+(r.trialSectors?'强势行业例外：'+r.trialSectors.map(s=>esc(s.sector)).join('、')+'。':'')+`组合新仓上限 ${r.cap}% · ${esc(r.policy?.summary||'政策待核验')}`)+dMetrics(funnel.map(([k,n])=>[k,n??'—'])))+
    dCard('为什么是它？',db.picks.map(admissionText).join('')+dNote('同一日线核验池 · 仅列首个未通过环节。至少 5 笔模拟，净均值为正、止损不超过半数、评分 ≥ 65；再按 ATR 比例从低到高，每行业至多一只，核对公告。')+
    dTable(['股票','行业','判定','准入分','ATR 占比','已平仓','止损','净均值'],peers.map(p=>[deskStock(p.id),esc(p.sector),esc(p.reason),numberText(p.score),numberText(p.atr,'%'),p.n??'—',p.stops??'—',dPct(p.net)])));
}
const opinionKey=id=>'opinion-'+id;
function newsList(events){
  if(!events)return dNote('公告源暂不可用，不代表没有风险。');
  const effect={'风险线索':'核对金额与实际影响','订单与合作':'核对收入确认、交付及毛利','产品与产能':'核对投产、良率和订单','业绩':'核对利润与现金流','资本运作':'核对股本与估值','其他':'查阅原文'};
  return events.map(e=>`<div class="d-event"><small>${esc(e.date)} · ${esc(e.kind)}</small><a class="link" rel="noopener noreferrer" target="_blank" href="${esc(e.url)}">${esc(e.title)}</a><small>${effect[e.kind]}</small></div>`).join('')||dNote('返回的公告中没有近期记录。');
}
function reportPlan(id){
  const a=db.analysis[id];if(!a)return dNote('未进入当期正式精选，不生成交易价位。');
  const labels=['历史止盈','止损控制','技术趋势','行业强度','基本面','波动控制'],weights=[30,25,15,10,10,10];
  return (validPlan()?dMetrics([['次日限价',fix(a.buy)],['初始风险线',fix(a.lower)],['移动止盈启动',fix(a.upper)],['单股上限',a.weight+'%']]):dNote('计划过期或核验未完成，隐藏交易价位。'))+
    dNote(`正式评分 ${fix(a.score)} / 100 · 门槛 65。历史 ${a.trades.length} 笔，止损 ${a.stops} 笔，去掉最佳一笔后平均 ${yoy(a.withoutBest)}。评分不是胜率。`)+
    `<div class="d-factors">${a.factors.map((value,i)=>`<div><span>${labels[i]} · ${weights[i]}%</span><progress max="100" value="${value}"></progress><b>${value}</b></div>`).join('')}</div>`+
    dNote('计划只对下一交易日有效。核对跳空、停牌、行业强度、持仓名额和可用资金；不能成交不追补。');
}
async function deskReport(el,id){
  el.innerHTML='<div class="d-query"></div><div id="dReport">正在读取日线、财报与公告…</div>';
  dSymbol(el.firstChild,id,'report');const panel=el.lastChild;
  const [r,evidence]=await Promise.all([studio('report',{id}),api('evidence',{ids:[id]}).catch(()=>null)]);
  if(!el.isConnected)return;
  const {stock:s,f,t,group,rows,events,previous}=r,proof=evidence?.rows?.[id],yes=[],no=[],pending=[];
  function reason(known,ok,text,unknown){(known?ok?yes:no:pending).push(known?text:unknown)}
  reason(Number.isFinite(f?.growth),f?.growth>0,`归母净利同比 ${yoy(f?.growth)}`,'归母净利待核对');
  reason(Number.isFinite(f?.cashPerShare),f?.cashPerShare>0,`每股经营现金流 ${numberText(f?.cashPerShare,' 元')}`,'现金流待核对');
  reason(Number.isFinite(previous?.growth)&&Number.isFinite(f?.growth),f?.growth>previous?.growth,`归母增速较上期变化 ${numberText(f?.growth-previous?.growth,' 点')}`,'相邻两期增速待核对');
  reason(t,s.close>t?.ma20,`收盘 ${fix(s.close)}，MA20 ${numberText(t?.ma20)}`,'日线待核验');
  reason(group,group?.lead>0,`行业当日超额 ${numberText(group?.lead,' 点')}`,'行业待核验');
  if(t&&s.close>1.1*t.ma20)no.push('收盘高于 MA20 超过 10%，警惕回撤');
  if(events?.some(e=>e.kind==='风险线索'))no.push('近期公告出现风险关键词，需查原文');
  if(!events?.length)pending.push(events?'近 30 日未匹配公告，仍需核实':'公告源缺失');
  if(!proof?.funds)pending.push('无当日资金有效采样');
  if(r.cap===0)no.push('正式策略暂停新仓');
  if(r.selected&&db.analysis[id]?.stops*3>=db.analysis[id]?.trades.length)no.push('历史准入模拟止损占比至少三分之一');
  const note=growthNotes[id];
  if(note?.gap)rows[1].rule='个人记录，非自动确认：'+note.gap+' · '+note.catalyst+' / '+note.due+' · '+growthStatus(note,f?.period,catalystWindow());
  const tag=rows.filter(x=>x.hit).map(x=>x.name),texts=[yes,no,pending];
  const prev=load(opinionKey(id),[]).filter(o=>o.date<db.date).slice(0,29);
  const snap={date:db.date,decisionId:db.decisionId,close:s.close,score:r.score,tag,growth:f?.growth,risks:no};
  store(opinionKey(id),[snap,...prev]);
  panel.innerHTML=dCard(`${name(id)} ${fullCode(id)} ${star(id)} · ${r.selected?'正式入选':'独立观察'}`,
    `<div class="d-links"><a href="#desk-review-${id}">筛选过程</a><a href="#desk-alerts-${id}">设置预警</a>${monitorButton(id)}</div>`+
    dNote(`${esc(s.sector||'行业待核验')} · ${esc(r.sectorRisk||'策略待核验')} · ${esc(r.mood)} · ${esc(r.policy||'')} · 财报 ${esc(f?.period||'缺失')} / 披露 ${esc(f?.disclosed||'—')}`)+
    dMetrics([['收盘',fix(s.close)],['近 5 日',dPct(t?.ch5)],['滚动 PE',numberText(s.pe)],['营收同比',dPct(f?.revenueGrowth)],['归母同比',dPct(f?.growth)],['ROE',numberText(f?.roe,'%')]])+reportPlan(id))+
    dCard('多空复核 · '+(yes.length&&no.length?'证据有分歧':no.length?'关注风险':'仍需核验'),`<div class="d-grid">${['支持依据','反向证据','待验证'].map((k,i)=>`<article><b>${k}</b>${texts[i].map(t=>`<p>${esc(t)}</p>`).join('')||'<p>暂无，不代表没有风险</p>'}</article>`).join('')}</div>`+
    dNote(`同日交叉核对 · 形态 ${esc(proof?.patterns?.join('、')??'待核验')||'未命中'} · 净流入前十 ${proof?.funds?.net??'—'} 次 / ${evidence?.samples??'—'} 次采样 · 阶段 ${esc(proof?.stage?.phase??'待核验')}`)+
    `<form id="dCheck" class="d-form">${['核对公告与解禁','确认量价与行业','复核仓位和失效条件'].map((v,i)=>`<label><input type="checkbox" value="${i}"> ${v}</label>`).join('')}</form>`)+
    dCard(`策略对照 · ${tag.length} 项命中`,dNote('独立规则，不计入正式评分。代理形态不等于完整理论；条件有重叠，不将命中数视为胜率。')+`<div class="d-grid">${rows.map(x=>`<article class="${x.hit?'d-on':''}"><b>${esc(x.name)} · ${x.hit==null?'待核验':x.hit?'命中':'未命中'}</b><p>${esc(x.rule)}</p></article>`).join('')}</div>`)+
    dCard('近 30 日事件',newsList(events)+dNote('东方财富近 10 条公告中的标题线索，按收盘日期截取；非当日交易依据。'))+
    dCard('观点变化 · 本浏览器',dNote(prev.length?`对比 ${prev[0].date}，新增：${esc(tag.filter(x=>!prev[0].tag.includes(x)).join('、')||'无')}；退出：${esc(prev[0].tag.filter(x=>!tag.includes(x)).join('、')||'无')}`:'首次记录，后续按收盘日对比。')+dTable(['日期','收盘','评分','归母同比','命中','风险'],[snap,...prev].map(v=>[esc(v.date),numberText(v.close),numberText(v.score),yoy(v.growth),esc(v.tag.join('、')),esc(v.risks.join('；'))])));
  const ai=document.createElement('div');
  panel.firstElementChild.after(ai);
  const config=await studio('config').catch(()=>null);
  if(!el.isConnected)return;
  if(config?.model){
    ai.innerHTML=dCard('Codex 决策报告 · '+esc(config.modelName),dNote('点击后将该股公开研究数据发送至 Codex 当前配置的模型服务，使用现有额度。不读取持仓账本，不改变正式策略。')+'<button class="primary">生成六维复核</button><p class="d-message"></p>');
    const button=ai.querySelector('button'),output=ai.querySelector('.d-message');
    button.onclick=async()=>{
      button.disabled=true;output.textContent='Codex 正在复核，最多等待 2 分钟…';
      try{output.textContent=(await studio('chat',{id,consent:'codex',configId:config.configId,messages:[{role:'user',content:'按基本面、量价、行业、资金、事件、风险六个视角，分别列明有日期的数据、支持和反面证据。结尾给出分歧、待核验项与逻辑失效条件。缺少数据明确写待核验，不能用上榜次数推断机构意图，不能预测收益。'}]})).answer}
      catch(e){dError(output,e)}finally{button.disabled=false}
    };
  }else ai.innerHTML=dNote('暂未检测到可用的 Codex 命令行，当前展示规则报告。');
  const checks=all('#dCheck input'),key='checked-'+id;
  checks.forEach(b=>{b.checked=load(key,{}).decision===db.decisionId&&load(key,{}).list.includes(b.value);b.onchange=()=>store(key,{decision:db.decisionId,list:checks.filter(x=>x.checked).map(x=>x.value)})});
}
const growthNotes=load('growthNotes',{});
const catalystTypes=['产能释放','订单放量','行业周期反转'];
function catalystWindow(){
  const today=cnClock().slice(0,10),end=new Date(today);
  end.setUTCFullYear(end.getUTCFullYear()+1);
  if(end.getUTCDate()!==Number(today.slice(8)))end.setUTCDate(0);
  return {today,last:end.toISOString().slice(0,10)};
}
function growthStatus(note,period,window){
  if(!note)return '待核验';
  if(note.period!==period||note.due<window.today||note.due>window.last)return '需复核';
  return '已记录';
}
function growthReview(stock,period,refresh){
  const {id,pe}=stock, note=growthNotes[id]||{}, {today,last}=catalystWindow();
  dialog(`${name(id)} · 拐点核验`, `<form class="doc growth-review" id="growthReview">
    <p>${period} 财报 · 营业利润同比 ${yoy(stock.operatingGrowth)}，上期 ${yoy(stock.previousGrowth)}。请查阅个股投研中的财报和公告。</p>
    <label>主营利润加速的依据<input name="business" required maxlength="300" placeholder="核对主营分部，排除投资收益和低基数影响"></label>
    <label>预期差的依据<input name="gap" required maxlength="300" placeholder="市场预计多少？你的盈利判断为何不同？"></label>
    <div class="growth-pair"><label>未来一年催化剂<select name="catalyst" required><option value="">请选择</option>${catalystTypes.map(t=>`<option>${t}</option>`).join('')}</select></label>
    <label>预计兑现日<input type="date" min="${today}" max="${last}" name="due" required></label></div>
    <label>催化剂证据与来源<input name="source" required maxlength="300" placeholder="如公告日期、订单金额和交付安排"></label>
    <div class="lab-shortcuts"><h3>戴维斯双击 · 假设情景</h3><button class="link" type="button" id="growthExample">填入 2.5 × 2 示例</button></div>
    <div class="growth-pair"><label>每股收益变为原来的（倍）<input name="eps" type="number" step="any" min="0.01" required placeholder="例如 2.5"></label>
    <label>市盈率变为原来的（倍）<input name="multiple" type="number" step="any" min="0.01" required placeholder="例如 2"></label></div>
    <output aria-live="polite"></output>
    <p>倍数为个人假设，不是收益预测。记录只保存在此浏览器。${note.period?`上次记录对应 ${esc(note.period)} 财报。`:''}</p>
    <div class="lab-shortcuts"><button class="primary">保存核验</button>${note.period?'<button type="button" class="link" id="clearGrowth">清除记录</button>':''}</div>
  </form>`);
  const form=$('#growthReview'), fields=form.elements;
  for(const key of ['business','gap','catalyst','due','source','eps','multiple'])if(note[key]!=null)fields[key].value=note[key];
  function preview(){
    const eps=fields.eps.valueAsNumber,multiple=fields.multiple.valueAsNumber;
    form.querySelector('output').textContent=eps>0&&multiple>0&&Number.isFinite(eps*multiple)&&Number.isFinite(pe*multiple)
      ? `PE ${fix(pe)} → ${fix(pe*multiple)} 倍 · ${eps} × ${multiple} = 原股价的 ${fix(eps*multiple)} 倍${eps>1&&multiple>1?'':'（不满足双击）'}`:'请输入有效倍数';
  }
  $('#growthExample').onclick=()=>{fields.eps.value=2.5;fields.multiple.value=2;preview()};
  form.oninput=preview;preview();
  const save=()=>{store('growthNotes',growthNotes);$('#modal').close();refresh()};
  if($('#clearGrowth'))$('#clearGrowth').onclick=()=>{delete growthNotes[id];save()};
  form.onsubmit=e=>{
    e.preventDefault();
    const record=Object.fromEntries(new FormData(form));
    if(!record.business.trim()||!record.gap.trim()||!record.source.trim())return notice('请补充核验依据');
    const eps=Number(record.eps),multiple=Number(record.multiple);
    if(!Number.isFinite(eps*multiple)||!Number.isFinite(pe*multiple))return notice('请检查情景倍数');
    growthNotes[id]={...record,period,eps,multiple};save();
  };
}
function deskGrowth(el){
  const defaults={marketCapMin:50,marketCapMax:350,growthMin:0,accelerationMin:0,lowPeg:false},stored=load('inflectionCriteria',defaults);
  el.innerHTML=dCard('小市值成长拐点 · 独立研究',`<form id="growthFilters" class="d-form">${Object.entries({marketCapMin:'总市值下限（亿）',marketCapMax:'总市值上限（亿）',growthMin:'营业利润同比 > %',accelerationMin:'增速提升 > 点'}).map(([k,v])=>`<label>${v}<input name="${k}" required type="number" min="${k.startsWith('market') ? 0.01 : 0}" step="any" value="${esc(stored[k]??defaults[k])}"></label>`).join('')}<label><input name="lowPeg" type="checkbox" ${stored.lowPeg?'checked':''}> 历史 PEG ≤ 1</label><button class="primary">筛选</button></form>`+
    dNote('东方财富 · 正营业利润与正 PE，按相邻两期累计同比增速提升排序。营业利润不等于主营利润；历史 PEG = PE ÷ 归母净利同比百分数，不等于未来预期差。点「待核验」记录主营、预期差、未来一年催化剂和戴维斯双击情景。'))+'<div id="growthList"></div>';
  const form=el.querySelector('form'),out=el.lastChild;
  form.onsubmit=async e=>{
    e.preventDefault();const filters=Object.fromEntries(Object.keys(defaults).map(k=>[k,k==='lowPeg'?form.elements[k].checked:form.elements[k].valueAsNumber]));
    if(filters.marketCapMin>filters.marketCapMax)return notice('市值下限不能高于上限');
    out.textContent='核对总市值和两期利润表…';form.querySelector('button').disabled=true;
    try{
      const data=await studio('growth',{filters});if(!out.isConnected)return;
      store('inflectionCriteria',filters);
      out.innerHTML=dCard(`${data.matches.length} 只初筛候选`,dNote(`${data.previousPeriod} → ${data.period} · 覆盖 ${data.covered}/${data.total}，缺 ${data.missing} 只 · 财报从披露次日起计入。`)+`<div class="d-form"><label><input type="checkbox" id="qualityOnly"> 营收增长、现金流和 ROE 为正</label><label><input type="checkbox" id="doubleOnly"> 已记录催化剂且假设盈利与估值双升</label><input type="search" aria-label="筛选候选" placeholder="代码或名称"></div><div id="growthRows"></div>`);
      let limit=30;const root=out.querySelector('#growthRows');
      function paint(){
        const window=catalystWindow(),status=id=>growthStatus(growthNotes[id],data.period,window),q=out.querySelector('[type=search]').value.trim();
        const list=data.matches.filter(s=>{
          if(!s.name.includes(q)&&!s.id.includes(q))return false;
          if(out.querySelector('#qualityOnly').checked&&!(s.cash>0&&s.revenue>0&&s.roe>0))return false;
          return !out.querySelector('#doubleOnly').checked||status(s.id)==='已记录'&&growthNotes[s.id].eps>1&&growthNotes[s.id].multiple>1;
        });
        root.innerHTML=dNote(`当前 ${list.length} 只 · 倍数为个人假设，不是目标价。`)+dTable(['股票','核验 / 催化剂','总市值（亿）','营业利润同比','上期同比','提升（点）','营收同比','ROE','毛利率','每股经营现金流','PE','历史 PEG','情景','盯盘'],list.slice(0,limit).map(s=>{
          const note=growthNotes[s.id],label=status(s.id),ok=label==='已记录';
          return [deskStock(s.id)+star(s.id),`<button class="link" data-gr="${s.id}">${label}${ok?' · '+esc(note.catalyst):''}</button>`,fix(s.marketCap),yoy(s.operatingGrowth),yoy(s.previousGrowth),fix(s.growthAcceleration),yoy(s.revenue),numberText(s.roe,'%'),numberText(s.gross,'%'),numberText(s.cash),fix(s.pe),numberText(s.peg),ok?fix(note.eps*note.multiple)+'×'+(note.eps>1&&note.multiple>1?'':' 非双击'):'—',monitorButton(s.id)];
        }))+ (limit<list.length?'<button class="link" id="growthMore">显示更多</button>':'');
        root.querySelectorAll('[data-gr]').forEach(b=>b.onclick=()=>growthReview(list.find(s=>s.id===b.dataset.gr),data.period,paint));
        const more=root.querySelector('#growthMore');if(more)more.onclick=()=>{limit+=30;paint()};
      }
      out.oninput=()=>{limit=30;paint()};paint();
    }catch(e){dError(out,e)}finally{form.querySelector('button').disabled=false}
  };form.requestSubmit();
}
async function deskHeat(el){
  const sets=load('themeGroups',[]);
  const {groups,phase,trend}=await studio('heat',{groups:sets.map(x=>x.ids)});if(!el.isConnected)return;
  const mood=trend.at(-1);
  el.innerHTML=dCard(`情绪周期 · ${esc(phase)}`,dMetrics([['情绪分',mood?.score??'—'],['昨日涨停今均值',dPct(mood?.raw[0])],['炸板率',numberText(mood?.raw[3],'%')],['连板率',numberText(mood?.raw[4],'%')],['成交额变化',dPct(mood?.raw[6])],['热门行业延续',numberText(mood?.raw[7],'%')]])+dNote('辅助划分：低于 30 为冰点，单日降 ≥12 点为退潮，80 以上为高潮，其余回落为分化、随分值上升分修复 / 启动 / 发酵。'+(phase==='高潮'||phase==='退潮'?'优先复核高位回撤风险。':'关注上涨广度与行业持续性。')))+
    dCard('题材与行业持续性',`<form class="d-form"><input name="title" aria-label="主题名" required maxlength="16" placeholder="自建题材，如 AI 办公"><input name="codes" aria-label="成分代码" required placeholder="六位代码，逗号分隔"><button class="primary">跟踪题材</button></form>`+
    dNote('东方财富收盘行业及自定义成分 · 相对全市场等权均值的超额百分点逐日求和。自建题材按当前名单回看，非历史成分；不足不补算。')+
    dTable(['分组','阶段','上涨占比','1日','3日','5日','10日','领涨样本'],groups.sort((a,b)=>Number(b.key.startsWith('@'))-Number(a.key.startsWith('@'))).map(g=>{
      const index=Number(g.key.slice(1)),custom=g.key.startsWith('@');
      return [custom?`${esc(sets[index].name)} <button class="link" data-theme-remove="${index}">移除</button>`:esc(g.key),esc(g.stage),numberText(g.breadth,'%'),...g.sums.map(x=>numberText(x)),g.leaders.map(deskStock).join(' · ')];
    })));
  const form=el.querySelector('form');form.onsubmit=e=>{
    e.preventDefault();const ids=[...new Set(form.elements.codes.value.trim().split(/[,，\s]+/).map(q=>/^\d{6}$/.test(q)&&matchStocks(q,1)[0]?.id))];
    if(ids.some(x=>!x)||ids.length>50||sets.length>=12||!form.elements.title.value.trim())return notice('请检查代码，最多 12 组，每组 50 只');
    store('themeGroups',[...sets,{name:form.elements.title.value.trim(),ids}]);render();
  };
  el.querySelectorAll('[data-theme-remove]').forEach(b=>b.onclick=()=>{sets.splice(+b.dataset.themeRemove,1);store('themeGroups',sets);render()});
}
async function deskWorld(el){
  const r=await studio('world');
  el.innerHTML=dCard('海外指数与科技股',dNote('腾讯行情 · 各市场原始报价时间，不是同步交易快照。仅供隔夜关联观察。')+dTable(['标的','代码','最新价','涨跌','报价时间'],r.quotes.map(s=>[esc(s.name||'暂缺'),s.id,numberText(s.price),dPct(s.pct),esc(s.at||'—')])))+
    dCard('商品与汇率',dNote('新浪行情 · 期货相对行情源参考结算价、汇率相对参考价，时间按来源显示。')+dTable(['标的','报价','变动','报价时间'],r.macro.map(s=>[esc(s.name),Number.isFinite(s.price)?fix(s.price,4):'—',dPct(s.pct),esc(s.at||'—')])))+
    dCard('ETF 轮动观察',dNote(`截至 ${db.date} · 前复权 5 日涨幅 × 40% + 20 日涨幅 × 60%，按动量降序。${r.etf.filter(s=>Number.isFinite(s.score)).length}/${r.etf.length} 只有完整数据，不以未复权行情补算；非资产配置建议。`)+dTable(['ETF','代码','5日','20日','动量'],r.etf.map(s=>[esc(s.name),s.id,dPct(s.week),dPct(s.month),numberText(s.score)])));
}
async function deskNews(el,id){
  el.innerHTML='<div class="d-query"></div><div id="dEvents"></div>';
  dSymbol(el.firstChild,id,'news');const root=el.lastChild;
  const policy=db.strategy.policy?.events??[];
  root.innerHTML=dCard('政策与公开信息',`<div class="d-links"><a href="#serenity">X 观察 →</a><a href="#desk-growth-${id}">记录催化剂 →</a></div>`+policy.slice(0,5).map(e=>`<p>${esc(e.date)} · ${esc(e.source)}　${/^https:\/\//.test(e.url)?`<a class="link" href="${esc(e.url)}" target="_blank" rel="noopener noreferrer">${esc(e.title)}</a>`:esc(e.title)}</p>`).join(''))+dNote('公告取东方财富最新 10 条与基准日近 30 天的交集。仅按标题分类，不自动判断兑现或涨跌。');
  const headlines=document.createElement('div');root.append(headlines);
  headlines.textContent='正在核对新闻标题…';
  studio('news',{id}).then(({items,at})=>{
    headlines.innerHTML=dCard(name(id)+' · 最新新闻',dNote('东方财富搜索 · '+esc(at.replace('T',' '))+' · 仅列近 30 日标题匹配项，非完整新闻库。可能晚于收盘基准，未参与入选判断。')+
      (items.length?items.map(e=>`<div class="d-event"><small>${esc(e.date)} · ${esc(e.source)} · ${esc(e.kind)}</small><a class="link" rel="noopener noreferrer" target="_blank" href="${esc(e.url)}">${esc(e.title)}</a></div>`).join(''):dNote('搜索结果中没有匹配标题。')));
  }).catch(()=>{headlines.textContent='新闻源暂不可用，仍可单独核对公告。'});
  const ids=[...new Set([id,...db.picks,...saved])];let cursor=0;
  const more=document.createElement('button');more.className='link';root.append(more);
  more.onclick=async()=>{
    more.disabled=true;more.textContent='核对公告…';
    for(const sym of ids.slice(cursor,cursor+5)){
      if(!root.isConnected)return;
      try{const {events}=await studio('report',{id:sym});more.insertAdjacentHTML('beforebegin',dCard(deskStock(sym),newsList(events)))}catch{more.insertAdjacentHTML('beforebegin',dNote(`${name(sym)} 公告待核验`))}
      cursor++;
    }
    more.hidden=cursor>=ids.length;more.textContent=`继续查询自选（余 ${ids.length-cursor} 只）`;more.disabled=false;
  };more.click();
}
async function deskHistory(el){
  el.innerHTML=dCard('信号追踪 · 策略实验室',`<div class="d-form"><label>样本窗口<select id="dWindow">${[120,60,20].map(n=>`<option value="${n}">${n} 交易日</option>`).join('')}</select></label><label>评价周期<select id="dHorizon">${[5,1,3,10,20].map(n=>`<option value="${n}">${n} 日</option>`).join('')}</select></label><label>信号<select id="dTag"></select></label></div>`+dNote('自启用起记录实际核验池。信号日收盘起算，复合后续涨跌幅，不模拟成交、仓位和费用；相对沪深 300。缺失、未满窗口不计，不以今天的标签回填历史。')+'<div id="dResults"></div>');
  const win=el.querySelector('#dWindow'),n=el.querySelector('#dHorizon'),tag=el.querySelector('#dTag'),out=el.querySelector('#dResults');
  win.onchange=async()=>{
    win.disabled=true;out.textContent='核对历史收盘档案…';
    try{
      const {rows,board,archive}=await studio('history',{window:+win.value});
      const status=archiveText(archive,true);
      if(['failed','unverified'].includes(archive?.state)){
        tag.innerHTML='';tag.onchange=n.onchange=null;
        out.textContent=status+'。暂不展示统计，请稍后重试。';return;
      }
      tag.innerHTML=['全部',...new Set(rows.flatMap(s=>s.tags))].map(k=>`<option>${esc(k)}</option>`).join('');
      tag.onchange=n.onchange=()=>{
        const ranking=board.filter(x=>x.n===+n.value).sort((a,b)=>b.extra-a.extra),list=rows.filter(x=>tag.value==='全部'||x.tags.includes(tag.value));
        out.innerHTML=(status?dNote(esc(status)):'')+(ranking.length?dTable(['策略','样本','上涨率','平均回报','超额（点）','盈亏比','最差单笔','研究权重'],ranking.map(x=>[esc(x.tag),x.count,numberText(x.hit,'%'),dPct(x.mean),numberText(x.extra),numberText(x.ratio),dPct(x.worst),numberText(x.weight,'×')])):dNote('暂无达到所选周期且数据完整的样本。'))+
          dNote('权重仅供研究：30 笔起按平滑上涨率的两倍计算，限制在 0.8～1.2。样本可重叠，不调整正式策略。')+
          `<h3>逐笔观察 · ${list.length} 条</h3>`+dTable(['信号日','股票','标签','1日','3日','5日','10日','20日'],list.slice(0,200).map(s=>[s.date,deskStock(s.id),esc(s.tags.join(' · ')||'无'),...[1,3,5,10,20].map(n=>dPct(s.forward[n]?.net))]))+(list.length>200?dNote('仅展示最近 200 条，统计包含全部样本。'):'');
      };tag.onchange();
    }catch(e){dError(out,e)}finally{win.disabled=false}
  };await win.onchange();
}
async function deskRisk(el){
  const {items,summary,asOf,pairs}=await studio('risk');
  if(!items.length){el.innerHTML=dCard('组合风险',dNote('暂无持仓，未计算风险。')+'<div class="d-links"><a href="#holdings">登记持仓</a><a href="#desk-imports">批量导入</a></div>');return deskEquity(el)}
  const total=summary.value,comparable=Number.isFinite(total)&&total>0&&items.every(x=>x.date&&Number.isFinite(x.value)&&x.qty>0)&&new Set(items.map(x=>x.date)).size===1;
  const hasStops=items.every(x=>Number.isFinite(x.lower)&&x.lower>0);
  const sectors=new Map();let loss=0;
  for(const p of items){
    const sector=p.sector||'行业待核实';
    if(comparable){sectors.set(sector,(sectors.get(sector)||0)+p.value);if(hasStops)loss+=Math.max(0,p.value-p.lower*p.qty)}
  }
  const ranked=[...sectors].sort((a,b)=>b[1]-a[1]);
  el.innerHTML=dCard('持仓压力测试',dNote(`本机账本 ${esc(asOf)} · 占比按已登记股票市值计算。估值缺项或跨日时不显示组合测算。跳空、费用与无法卖出可能扩大损失。`)+dMetrics([['股票市值',comparable?cashText(total):'待核验'],['到风险线的额外损失',comparable&&hasStops?cashText(loss):'—'],['整体下跌 5%',comparable?cashText(-.05*total):'—'],['整体下跌 10%',comparable?cashText(-.1*total):'—']])+
    (comparable?`<div class="d-form"><label>假设可用现金（元）<input type="number" min="0" step="0.01" id="freeCash" placeholder="仅本次试算"></label><output id="exposure">未提供现金，不推算总资产</output></div>`+dTable(['行业','市值','持仓占比','仅该行业下跌 10%'],ranked.map(([k,v])=>[esc(k),cashText(v),numberText(100*v/total,'%'),cashText(-.1*v)])):'') )+
    dCard('投资逻辑复核',dNote('对照原计划、价格与时间条件。不能从价格推断订单是否兑现；点击股票核对最新财报、事件和反向证据，不自动修改持仓判断。')+
    `<div class="d-grid">${items.map(p=>{
      const flags=[];if(p.price>0&&p.price<=p.lower*1.02)flags.push('已触及或接近止损线');
      if(p.ma20>0&&p.price>0&&p.price<p.ma20)flags.push('价格低于收盘 MA20');
      if(p.plan&&p.held>=p.plan.days)flags.push('持有计划到期');
      if(comparable&&p.value/total>.3)flags.push('单股占持仓超过 30%');
      if(!p.ma20||!p.price)flags.push('行情待补');
      if(!(p.lower>0))flags.push('风险线待核验');
      return `<article><b>${deskStock(p.id)} · ${comparable?numberText(100*p.value/total,'%'):'—'}</b><p>${esc(p.date||'未估值')} · 价格 ${numberText(p.price)} / 风险线 ${numberText(p.lower)} / MA20 ${numberText(p.ma20)}</p><p>依据　${esc(p.plan?.reason||'待补写')}</p><p>失效　${esc(p.plan?.invalid||'待补写')}</p><p>${p.held??'—'} 日 / 计划 ${p.plan?.days??'—'} 日</p><strong>${flags.join(' · ')||'未发现上述量价或期限风险'}</strong><p><a class="link" href="#holdings">记录每日判断 →</a></p></article>`;
    }).join('')}</div>`)+dCard('持仓联动',dNote('最近 20 根收盘日线的收益率，至少 15 个同日有效样本；绝对相关系数 ≥ 0.8 单列提示。')+
    dTable(['股票 A','股票 B','相关系数','观察'],pairs.map(p=>[deskStock(p.a),deskStock(p.b),numberText(p.r),p.r==null?'样本待核实':p.r>=.8?'同向集中':p.r<=-.8?'强反向':'—'])));
  void deskEquity(el);
  const input=el.querySelector('#freeCash');if(input)input.oninput=()=>{const n=input.valueAsNumber;el.querySelector('output').textContent=n>=0?`股票 + 现金 ${cashText(n+total)} 元 · 股票占 ${fix(100*total/(n+total))}% · 按策略上限剩余 ${validPlan()?cashText(Math.min(n,Math.max(0,(total+n)*db.strategy.cap/100-total))):'待核验'} 元`:'请输入非负现金金额'};
}
async function deskRules(el,id,key){
  const r=await studio('automation'),brief=key==='brief';
  if(!el.isConnected)return;
  const direction={ge:'≥',le:'≤',up:'上穿',down:'下穿'};
  const form=brief?`<p class="d-message">${esc(r.summary)}</p><form class="d-form">${Object.entries(r.slots).map(([time,label])=>`<label><input type="checkbox" name="time" value="${time}" ${r.enabled.includes(time)?'checked':''}> ${time} ${label}</label>`).join('')}<label><input type="checkbox" name="notify" ${r.notify?'checked':''}> 同步到已绑定飞书</label><button class="primary">保存时间</button></form>`:
    `<form><div class="d-form"><label>股票代码<input name="symbol" pattern="[0-9]{6}" required value="${code(id)}"></label><label>冷却<select name="minutes">${[15,30,60,1440].map(n=>`<option value="${n}">${n} 分钟</option>`).join('')}</select></label><label><input type="checkbox" name="notify"> 同步到已绑定飞书</label></div><div id="conditions"></div><div class="d-form"><button type="button" class="link" id="addCond">＋ 同时满足</button><button class="primary">启用规则</button></div></form>`+
    dTable(['股票','条件','冷却','通知','操作'],r.rules.map(v=>[deskStock(v.id),v.conditions.map(c=>esc(r.fields[c.field]+direction[c.op]+c.value)).join(' 且 '),v.minutes+' 分钟',v.notify?'看板与飞书':'仅看板',`<button class="link" data-del-rule="${v.key}">移除</button>`]));
  el.innerHTML=dCard(brief?'简报订阅 · 北京时间':'组合条件预警',dNote((r.preview?'预览模式：不持久化、不执行定时任务。':'正式服务运行时有效。')+(brief?'仅交易日指定分钟生成，错过不补发；推送不含个人账本。':'最多 30 条，每条 1～4 个条件。盘中价格取有效采样，日线指标及量比以最近完整收盘为准，公告按当天标题。纯日线条件仅在收盘后判断；当日公告和收盘提醒每条最多一次。盘中价格穿越需两次递增报价，间隔不超过 90 秒；服务断开或数据陈旧可能漏报。'))+form)+
    dCard('提醒与简报记录',`<button class="link" id="reloadRules">刷新记录</button><div id="deskLog">${deskLog(r.log)}</div>`);
  latestDeskEvent=r.log[0]?r.log[0].stamp+r.log[0].key:'';
  const f=el.querySelector('form'),fields=f.elements;
  async function run(input,button){button.disabled=true;try{await studio('automation',input);if(el.isConnected)render()}catch(e){notice(e.message);button.disabled=false}}
  if(!brief){
    const box=el.querySelector('#conditions');
    function append(){
      if(box.children.length>=4)return;
      const row=document.createElement('div');row.className='d-form';
      row.innerHTML=`<select aria-label="指标">${Object.entries(r.fields).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select><select aria-label="方向">${Object.entries(direction).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select><input aria-label="阈值" type="number" step="any" required placeholder="阈值"><button type="button" class="link">移除</button>`;
      const [metric,op,value,remove]=row.children;
      metric.onchange=()=>{op.disabled=['news','net'].includes(metric.value);if(op.disabled)op.value='ge';value.type=metric.value==='news'?'text':'number';value.value='';value.placeholder=metric.value==='news'?'例如 中标':'阈值'};
      remove.onclick=()=>{if(box.children.length>1)row.remove()};box.append(row);
    }
    append();el.querySelector('#addCond').onclick=append;
    el.querySelectorAll('[data-del-rule]').forEach(b=>b.onclick=()=>run({action:'remove',key:b.dataset.delRule},b));
  }
  f.onsubmit=e=>{
    e.preventDefault();const notify=fields.notify.checked;
    if(notify&&!confirm('将此类提醒内容发送至已绑定的飞书群，确认启用？'))return;
    const input=brief?{action:'schedule',enabled:new FormData(f).getAll('time'),notify}:{action:'add',notify,id:matchStocks(fields.symbol.value,1)[0]?.id,minutes:+fields.minutes.value,
      conditions:[...f.querySelectorAll('#conditions .d-form')].map(row=>{const [a,b,c]=row.children;return {field:a.value,op:b.value,value:c.type==='text'?c.value:c.valueAsNumber}})};
    void run(input,f.querySelector('.primary'));
  };el.querySelector('#reloadRules').onclick=refreshDeskLog;
}
let localQuestions=load('rulesOnly',false)===true;
async function deskChat(el,id){
  const {model,modelName,configId}=await studio('config');
  if(!el.isConnected)return;
  const key='codex-chat-'+id;
  let messages=[];
  try{
    const stored=JSON.parse(sessionStorage.getItem(key)||'[]');
    if(Array.isArray(stored))messages=stored.filter(m=>['assistant','user'].includes(m?.role)&&typeof m.content==='string').slice(-16);
  }catch{}
  const privacy=model?`<label class="chat-mode"><input type="checkbox" id="rulesOnly" ${localQuestions?'checked':''}> 仅用本机规则查询，不发送给 Codex</label>
    <p class="d-note" id="sendNotice"></p>`:dNote('未检测到可用的 Codex 命令行，目前仅提供规则查询。');
  el.innerHTML=`<div class="d-query"></div><div class="chat-layout">
    <aside class="surface d-card"><h2>${name(id)} ${fullCode(id)}</h2>
      <div class="chat-price">${numberText(lookup[id].close)} ${dPct(lookup[id].pct)} <small>收盘</small></div>
      <div class="chat-tools"><a class="link" href="#desk-news-${id}">事件情报 ${ico('arrow',14)}</a></div>
    </aside>
    <section class="surface d-card chat-panel">
      ${privacy}
      <div class="d-links"><button>为什么入选？</button><button>有哪些风险？</button><button>策略共振如何？</button><button>最近公告？</button></div>
      <div id="conversation"></div>
      <form class="d-form"><textarea aria-label="研究问题" required maxlength="1200" rows="3" placeholder="输入关于${name(id)}的问题，请勿填写私人信息"></textarea>
        <button class="primary">提问</button><button class="link" type="button" id="clearChat">清除本次会话</button></form>
    </section></div>`;
  dSymbol(el.firstChild,id,'chat');
  const out=el.querySelector('#conversation'),form=el.querySelector('.chat-panel form');
  const button=form.querySelector('.primary'),q=form.querySelector('textarea'),clear=form.querySelector('#clearChat');
  const rulesOnly=el.querySelector('#rulesOnly'),shortcuts=el.querySelectorAll('.d-links button');
  function ready(){
    button.textContent=model&&!localQuestions?'发送给 Codex':'规则查询';
    if(model)el.querySelector('#sendNotice').textContent=localQuestions?'仅匹配下方四类问题，不调用模型。':
      `点击快捷问题或发送会将公开快照和最近 8 条同配置对话发给 ${modelName}，使用 Codex 额度。勿填交易明细或密钥。`;
  }
  if(rulesOnly)rulesOnly.onchange=()=>{localQuestions=rulesOnly.checked;store('rulesOnly',localQuestions);ready()};
  function paint(rows=messages){
    out.innerHTML=rows.map(m=>`<article class="${m.role==='user'?'d-on':''}"><small>${m.role==='user'?'提问':esc(m.source||'回答')} · ${esc(m.day)}</small><p class="d-message">${esc(m.content)}</p></article>`).join('');
    if(out.lastElementChild)out.scrollTop=out.lastElementChild.offsetTop-out.firstElementChild.offsetTop;
    clear.hidden=!rows.length;
  }
  function save(rows){
    messages=rows.slice(-16);paint();
    try{if(messages.length)sessionStorage.setItem(key,JSON.stringify(messages));else sessionStorage.removeItem(key)}
    catch{notice('浏览器无法保存会话，请勿关闭本页')}
  }
  ready();paint();clear.onclick=()=>save([]);
  shortcuts.forEach(b=>b.onclick=()=>{q.value=b.textContent;form.requestSubmit()});
  form.onsubmit=async e=>{
    e.preventDefault();const prompt=q.value.trim();if(button.disabled||!prompt)return;
    const useAI=model&&!localQuestions;
    const meta={day:db.date,version:db.decisionId,source:useAI?'Codex · '+modelName:'本机规则',configId:useAI?configId:null};
    const pending=[...messages,{...meta,role:'user',content:prompt}];
    const controls=[button,q,clear,...shortcuts];if(rulesOnly)controls.push(rulesOnly);
    controls.forEach(c=>c.disabled=true);paint(pending);q.value='';button.textContent='分析中…';
    try{
      let answer;
      if(useAI){
        const recent=pending.filter(m=>m.day===db.date&&m.version===db.decisionId&&m.source===meta.source&&m.configId===configId)
          .slice(-8).map(m=>({role:m.role,content:m.content.slice(0,1800)}));
        answer=(await studio('chat',{id,consent:'codex',configId,messages:recent})).answer;
      }else answer=ruleAnswer(prompt,id,await studio('report',{id}));
      if(el.isConnected)save([...pending,{...meta,role:'assistant',content:answer}]);
    }catch(error){
      if(!el.isConnected)return;
      paint();q.value=prompt;
      const warning=document.createElement('p');warning.className='warning';warning.textContent=error.message;out.append(warning);
    }finally{controls.forEach(c=>c.disabled=false);ready()}
  };
}
function ruleAnswer(prompt,id,r){
  const a=db.analysis[id];
  if(/公告|消息/.test(prompt))return r.events?.map(x=>`${x.date} ${x.title}`).join('\n')||(r.events?'暂无可核验公告':'公告数据待核验');
  if(/风险|反证/.test(prompt))return `风险核对：${db.strategy.reasons?.join('，')||'市场风险待核实'}。近期风险标题 ${r.events?.filter(e=>e.kind==='风险线索').length??'待核验'}，止损样本 ${a?.stops??'—'} / ${a?.trades.length??'—'}。`;
  if(/入选|评分/.test(prompt))return r.selected&&a?`正式评分 ${fix(a.score)}，行业超额 ${fix(a.strength)} 点，近 5 日 ${pct(a.gain)}，模拟均值 ${pct(a.net)}。详见入选复盘。`:'不在正式精选中，核对入选复盘与数据覆盖。';
  if(/策略|共振/.test(prompt))return '规则命中：'+(r.rows.filter(x=>x.hit).map(x=>x.name).join('、')||'暂无');
  return '规则模式仅支持上方四类问题。';
}
async function deskEquity(el){
  const root=document.createElement('div');el.append(root);
  const request=input=>studio('automation',{action:'equity',...input});
  function paint({points,drawdown,version,preview}){
    const last=points.at(-1);
    root.innerHTML=dCard('组合最大回撤 · 手记',dNote('按交易日收盘总资产（含现金）逐次记录，净投入为两次记录间的外部转入减转出，假设在期末发生。只反映记录点之间的变化，不包含盘中回撤。'+(preview?'预览模式仅临时保存。':'仅在本机加密保存，不参与推送。'))+
      dMetrics([['记录数',points.length],['单位净值',last?fix(last.nav,4):'—'],['当前回撤',dPct(last?.dip)],['最大回撤',dPct(drawdown)]])+
      `<form class="d-form"><label>收盘日<input required name="day" type="date" max="${db.date}" value="${db.date}"></label><label>总资产（元）<input required name="total" type="number" min="0.01" step="0.01"></label><label>净投入（元）<input required name="net" type="number" step="0.01" value="0" ${last?'':'readonly'}></label><button class="primary">记录资产</button>${last?'<button type="button" class="link">撤销最近一笔</button>':''}</form>`+
      (last?dTable(['最近记录','总资产','净投入','净值','回撤'],points.slice(-10).reverse().map(p=>[esc(p.date),cashText(p.total),cashText(p.net),fix(p.nav,4),dPct(p.dip)])):dNote('至少需要两个不同交易日的记录，首笔净投入填 0。')));
    const form=root.querySelector('form');
    async function save(edit,day){
      const {total,net}=form.elements;
      if(edit==='append'&&(day<=last?.date||total.valueAsNumber<=net.valueAsNumber))return notice('请选择更晚的收盘日，并核对净投入');
      try{paint(await request({edit,version,day,total:total.valueAsNumber,net:net.valueAsNumber}))}catch{notice('未保存，请刷新并检查交易日与金额')}
    }
    form.onsubmit=e=>{e.preventDefault();void save('append',form.elements.day.value)};
    if(last)form.querySelector('.link').onclick=()=>{if(confirm('撤销 '+last.date+' 的总资产记录？'))void save('remove',last.date)};
  }
  try{paint(await request())}catch{root.textContent='本机资产记录暂不可用'}
}
function deskLog(log){
  return log.slice(0,60).map(v=>`<article><small>${esc(v.stamp)} · ${esc(v.delivery)}</small><p class="d-message">${esc(v.text)}</p></article>`).join('')||(dNote('暂无触发。'));
}
let latestDeskEvent;
async function refreshDeskLog(){
  if(!online||document.hidden)return;
  try{
    const {log}=await studio('automation',{action:'log'});
    const id=log[0]?log[0].stamp+log[0].key:'';
    if(latestDeskEvent!==undefined&&id&&id!==latestDeskEvent)notice('有新的研究提醒，前往智能预警查看');
    latestDeskEvent=id;
    const box=$('#deskLog');if(box)box.innerHTML=deskLog(log);
  }catch{/* A background failure must not erase an in-progress form. */}
}
if(online)setInterval(refreshDeskLog,30000);
const deskImport=createImporter({studio,dCard,dTable,dNote,dError,positionsApi,db,code,esc,name,store,notice,watchlist:()=>saved});
const deskPages={
  heat:deskHeat,news:deskNews,
  world:deskWorld,brief:deskRules,
  review:deskReview,report:deskReport,
  growth:deskGrowth,history:deskHistory,
  alerts:deskRules,chat:deskChat,
  imports:deskImport,risk:deskRisk
};
return {studioPage,leaveStudio:()=>deskSession?.abort()};
})();
