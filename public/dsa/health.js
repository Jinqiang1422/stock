(async function({el,db,call,dCard,dTable,dMetrics,dNote,esc}){
  const s=await call('status'),names={health:'数据检查',channels:'通知与命令',screen:'多策略选股',chips:'筹码与资金',feeds:'财经资讯',decisions:'决策跟踪',rotation:'ETF 轮动',alarms:'批量预警',deep:'深度与历史',accounts:'资金账户'};
  const {model:m,usage:u,archive:a}=s,stamp=v=>esc(v||'未记录');
  const fields=[['收盘行情',s.closeSource,s.date,s.current===null?'日历待核':s.current?`${s.universe} 只`:'数据过期'],['本机资金采样','盘中实际观察',s.last,'详见主力资金覆盖'],['研究归档','本机信号',a.last,({ok:'正常',pending:'待归档',gap:'缺档 '+(a.count??'待核')+' 日',unverified:'未核验',failed:'失败',preview:'预览隔离'})[a.state]||'检查中'],['策略回测','本机模拟',db.backtestEnd,!db.backtestEnd?'未知':db.backtestEnd<db.date?'数据过期':'正常']];
  el.innerHTML=dCard('本机数据检查',dNote(`北京时间 ${esc(s.now)} · 查询不会启动行情采集。`)+dTable(['类型','来源','数据截止','状态'],fields.map(row=>row.map(stamp)))+dNote('缺失归档日：'+esc(a.missing?.join('、')||'未报告')+'。')+'<button class="link" data-action="sources">查看采样与收盘核验</button>')+
    dCard('研究模块 · 当前进程',dNote(`Python ${s.worker.running?'运行中':'按需启动'} · 启动 ${s.worker.starts} 次 · 请求 ${s.worker.requests} 次 · 排队及执行 ${s.worker.queued}。成功仅指请求完成，不保证行情完整。`)+dTable(['模块','最近成功','最近失败','运行状态'],Object.entries(names).map(([key,title])=>{const v=s.events[key]||{};return [`<a class="link" href="#desk-${key}">${title}</a>`,stamp(v.ok),stamp(v.failed),s.disabled.includes(key)?'已关闭':!v.ok&&!v.failed?'未使用':(v.failed||'')>(v.ok||'')?'上次失败':'正常']}))+'<button class="primary" id="doctor">检查上游依赖与可选来源</button><div id="providers"></div>')+
    dCard('Codex 用量',dMetrics([['模型',esc(m.modelName||'未检测到')],['运行',u.busy?'忙碌':m.model?'本机可用':'未配置'],['最近请求',u.log.length],['实际费用','不可用']])+dNote('跟随 Codex 当前模型。仅保留本进程最近 200 条调用的计数和耗时，不保存提示词。缓存输入是输入的一部分。')+
    (m.model&&!s.preview?'<button id="probe">测试连接（消耗额度）</button><span role="status"></span>':'')+dTable(['北京时间','模型','类型','毫秒','输入 / 输出 / 缓存输入','结果'],u.log.map(x=>[new Date(Date.parse(x.at)+28800000).toISOString().slice(0,19),esc(x.model),x.kind,x.ms,[x.input_tokens,x.output_tokens,x.cached_input_tokens].map(n=>n??'—').join(' / '),x.ok?'成功':'失败或取消'])));
  const q=x=>el.querySelector(x);
  q('#doctor').onclick=async e=>{
    const b=e.target,out=q('#providers');b.disabled=true;out.textContent='正在本机加载，不连接外部服务…';
    try{const r=await call('providers');out.innerHTML=dNote('Python '+esc(r.python)+' · 上游只读能力目录。未初始化独立采集器，不代表知势实际使用。')+dTable(['来源','市场','数据类型','状态'],r.providers.map(p=>[esc(p.label),esc(p.markets.join('、')),esc(p.datasets.join('、')),p.status==='unconfigured'?'未配置':'未启用']))+dNote('原飞书保持不变。以下是上游渠道能力，未授权发送。')+dTable(['渠道','格式','图像','发送'],r.channels.map(c=>[esc(c.channel),esc(c.markdown),c.supports_image?'支持':'否','关闭']))}
    catch(error){out.textContent=error.message}finally{b.disabled=false}
  };
  if(q('#probe'))q('#probe').onclick=async e=>{
    if(!confirm('仅发送连接测试文字，使用 Codex 现有额度。继续？'))return;
    e.target.disabled=true;const out=q('[role=status]');out.textContent='测试中…';
    try{await call('probe',{consent:'codex',configId:m.configId});out.textContent='连接成功'}catch(error){out.textContent=error.message}finally{e.target.disabled=false}
  };
})
