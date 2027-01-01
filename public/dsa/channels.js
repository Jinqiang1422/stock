(async function({el,id,call,signal,db,esc,code,dCard,dNote}){
  const $=selector=>el.querySelector(selector),symbol=code(id);
  const shortcuts=[['行情',`/analyze ${symbol}`],['研究',`/research ${symbol}`],['市场复盘','/market'],['历史报告',`/history ${symbol}`],
    ['批量研究',`/batch ${symbol} ${symbol==='000001'?'600000':'000001'}`],['任务状态','/status'],['帮助','/help']];
  el.innerHTML=dCard('消息模拟',
    dNote(`仅使用 ${esc(db.date)} 北京时间收盘快照。此页不配置、不发送，不影响已有飞书通知。`)+
    `<form class="d-form" data-preview autocomplete="off"><label>股票代码 <input name="symbol" size="10" inputmode="numeric" pattern="[0-9]{6}" value="${esc(symbol)}" maxlength="6" required></label>
      <button class="primary">预览六个渠道</button></form><div data-output role="status"></div>`+
    dNote('飞书、企业微信、Telegram、Discord、Slack 和邮件均只生成本机样稿。'))+
    dCard('本机只读对话',dNote('点选示例后可修改代码。批量最多 10 只，历史只查公开研究归档。不读自选或账户，不调用模型。请勿输入私人信息或凭据。')+
    `<div class="d-links">${shortcuts.map(([label],i)=>`<button class="link" data-example="${i}">${label}</button>`).join('')}</div>
     <form class="d-form" data-chat autocomplete="off"><input name="text" aria-label="本机命令" maxlength="120" size="32" value="/analyze ${esc(symbol)}" spellcheck="false" required>
      <button class="primary">查询</button><button class="link" type="reset">清空本页对话</button></form>
     <div data-log role="log"></div>`+dNote('只在本页保留最近 10 条查询，离页即清空。'));
  const preview=$('[data-preview]'),chat=$('[data-chat]'),output=$('[data-output]'),log=$('[data-log]');
  function bind(form,box,action){
    form.onsubmit=async event=>{
      event.preventDefault();
      if(form.getAttribute('aria-busy')==='true'||signal.aborted)return;
      form.setAttribute('aria-busy','true');
      for(const field of form.elements)field.disabled=true;
      const status=document.createElement('p');status.textContent='正在本机核对…';
      if(box===output)box.replaceChildren(status);else box.prepend(status);
      try{
        const html=await action();
        if(signal.aborted)return;
        status.remove();
        if(box===output)box.innerHTML=html;
        else box.insertAdjacentHTML('afterbegin',html);
      }catch(error){if(!signal.aborted)status.textContent=error.message}
      finally{
        while(box.children.length>10)box.lastElementChild.remove();
        form.removeAttribute('aria-busy');
        for(const field of form.elements)field.disabled=false;
      }
    };
  }
  bind(preview,output,async()=>{
    const target=preview.elements.symbol.value.trim();
    const stock=db.stocks.find(s=>code(s.id)===target);
    if(!stock)throw Error('请输入收盘快照中存在的六位股票代码。');
    const data=await call('preview',{id:stock.id});
    return `<article><b>公开消息 · 未发送</b><p class="d-message">${esc(data.body)}</p></article>`+
      dNote('展开查看各渠道格式。大小按模拟内容的 UTF-8 JSON 计算，邮件 HTML 只显示源码。')+
      data.rows.map(r=>`<details><summary>${esc(r.label)} · ${esc(r.format)} · ${esc(r.bytes)} 字节</summary>
        <pre>${esc(JSON.stringify(r.payload,null,2))}</pre></details>`).join('');
  });
  for(const button of el.querySelectorAll('[data-example]'))button.onclick=()=>{
    const field=chat.elements.text;
    if(field.disabled)return;
    field.value=shortcuts[button.dataset.example][1];field.focus();field.select();
  };
  chat.onreset=()=>log.replaceChildren();
  bind(chat,log,async()=>{
    const text=chat.elements.text.value.trim();
    const {reply}=await call('command',{text});
    return `<article><b>${esc(text)}</b><p class="d-message">${esc(reply)}</p></article>`;
  });
})
