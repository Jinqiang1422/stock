function createImporter({studio,dCard,dTable,dNote,dError,positionsApi,db,code,esc,name,store,notice,watchlist}){
// Read only tabular values. Never evaluate workbook formulas, links, or macros.
async function workbook(file){
  const bytes=new Uint8Array(await file.arrayBuffer()),view=new DataView(bytes.buffer);
  const u16=p=>view.getUint16(p,true),u32=p=>view.getUint32(p,true);
  let end=bytes.length-22;
  while(end>=Math.max(0,bytes.length-65557)&&u32(end)!==0x06054b50)end--;
  if(end<0||u32(end)!==0x06054b50||u16(end+10)>1000)throw Error('请使用标准 xlsx 文件');
  const text=new TextDecoder(),docs={};let p=u32(end+16);
  for(let i=0;i<u16(end+10);i++){
    if(u32(p)!==0x02014b50)throw Error('表格目录错误');
    const fileName=text.decode(bytes.slice(p+46,p+46+u16(p+28)));
    if(['xl/sharedStrings.xml','xl/worksheets/sheet1.xml'].includes(fileName)){
      const offset=u32(p+42),start=offset+30+u16(offset+26)+u16(offset+28),raw=bytes.slice(start,start+u32(p+20));
      if(u32(p+24)>4000000||![0,8].includes(u16(p+10)))throw Error('请使用小于 4 MB 的普通工作表');
      let stream=new Blob([raw]).stream();if(u16(p+10)===8)stream=stream.pipeThrough(new DecompressionStream('deflate-raw'));
      const reader=stream.getReader();let size=0,parts=[];
      for(;;){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>4000000){await reader.cancel();throw Error('工作表过大')}parts.push(value)}
      const xml=await new Blob(parts).text();if(/<!DOCTYPE/i.test(xml))throw Error('不支持此表格');
      const doc=new DOMParser().parseFromString(xml,'application/xml');if(doc.querySelector('parsererror, f'))throw Error('请将公式转为值后重试');docs[fileName]=doc;
    }
    p+=46+u16(p+28)+u16(p+30)+u16(p+32);
  }
  const dict=Array.from(docs['xl/sharedStrings.xml']?.querySelectorAll('si')||[],s=>s.textContent),sheet=docs['xl/worksheets/sheet1.xml'];
  if(!sheet)throw Error('找不到首张工作表');
  return Array.from(sheet.querySelectorAll('row'),row=>{
    const values=[];
    for(const c of row.querySelectorAll('c')){
      const ref=c.getAttribute('r');if(!/^[A-D]\d+$/.test(ref))continue;
      const v=c.querySelector('v')?.textContent??c.textContent;values[ref.charCodeAt(0)-65]=c.getAttribute('t')==='s'?dict[+v]:v;
    }
    if(/^\d{1,5}$/.test(values[0]))values[0]=values[0].padStart(6,'0');
    if(/^\d{5}$/.test(values[3]))values[3]=new Date((Number(values[3])-25569)*86400000).toISOString().slice(0,10);
    return values.map(v=>v.replace(/[\r\n\t]/g,' ')).join('\t');
  }).join('\n');
}
async function deskImport(el){
  el.innerHTML=dCard('批量导入 · 本机预览',dNote('每行：六位代码、股数、含费成本、买入日期 YYYY-MM-DD。用逗号或制表符分隔；自选仅需第一列。xlsx 只读 sheet1 的 A–D 列。仅导入无交易历史的新持仓，已有记录不会被覆盖。')+
    `<div class="d-form"><select aria-label="导入类型" id="importType"><option value="watch">加入自选</option><option value="holding">登记期初持仓</option></select><input aria-label="选择文件" type="file" accept=".csv,.txt,.tsv,.xlsx,.png,.jpg,.jpeg"></div><textarea rows="6" placeholder="粘贴表格或选择文件，例如：300628,100,45.60,2026-12-15"></textarea>`+
    dNote('表格与粘贴内容在浏览器解析。图片识别会将整张图片发送至 Codex 配置的模型服务，须单独确认。仅使用已脱敏的图片；私人持仓请用表格导入。')+'<button class="primary" id="previewImport">预览并检查重复</button><div id="dPreview"></div>');
  const file=el.querySelector('[type=file]'),input=el.querySelector('textarea'),mode=el.querySelector('select'),out=el.querySelector('#dPreview');
  let version=0;const clear=()=>{version++;out.innerHTML=''};mode.onchange=input.oninput=clear;
  file.onchange=async()=>{
    clear();const f=file.files[0],v=version;if(!f)return;
    input.value='';
    try{
      if(f.size>3000000)throw Error('文件需小于 3 MB');
      let value;
      if(/^image\/(jpeg|png)$/.test(f.type)){
        const config=await studio('config');if(v!==version||!el.isConnected)return;
        if(!config.vision)throw Error('Codex 暂不可用，请粘贴文本或选择表格文件。');
        if(!confirm('将整张图片发送给 Codex（'+config.modelName+'）进行识别？会使用模型额度。请确认已遮盖身份、账号、真实持仓和交易明细。取消后不会发送。')){file.value='';out.textContent='已取消，图片未发送。';return}
        const url=await new Promise((ok,fail)=>{const r=new FileReader();r.onload=()=>ok(r.result);r.onerror=fail;r.readAsDataURL(f)});
        if(v!==version||!el.isConnected)return;
        out.textContent='Codex 正在识别，请在预览中逐项核对…';value=(await studio('ocr',{consent:'codex',configId:config.configId,image:url.split(',')[1]})).answer;
      }else if(/\.xlsx$/i.test(f.name))value=await workbook(f);
      else value=await f.text();
      if(v===version){input.value=value;out.textContent='已读取，请核对后点击预览。'}
    }catch(e){if(v===version)dError(out,e)}
  };
  el.querySelector('#previewImport').onclick=async()=>{
    clear();const v=version,holding=mode.value==='holding';
    try{
      const lines=input.value.trim().split(/\r?\n/).filter(x=>x.trim());if(/^(股票|证券)?代码/.test(lines[0]))lines.shift();
      if(!lines.length||lines.length>300)throw Error('一次可检查 1～300 行');
      const book=holding?await positionsApi({op:'status'}):null;if(v!==version)return;
      const seen=holding?new Set([...book.rows,...book.trades].map(t=>t.id)):new Set(watchlist()),items=[];
      const rows=lines.map(line=>{
        const [symbol,qty,price,date,...extra]=line.split(/[,，\t]/).map(s=>s.trim().replace(/^"(.*)"$/,'$1'));
        const s=db.stocks.find(x=>[x.id,x.name,code(x.id)].includes(symbol));
        const error=!s?'未匹配':seen.has(s.id)?'重复或已有':holding&&(extra.length||!/^[1-9]\d{0,8}$/.test(qty)||!/^\d{1,6}(\.\d{1,4})?$/.test(price)||!(+price>=.01)||!/^\d{4}-\d\d-\d\d$/.test(date))?'字段错误':'';
        if(!error){seen.add(s.id);items.push({id:s.id,qty,price,date})}
        return [esc(symbol),esc(s?.name??'—'),...holding?[esc(qty||''),esc(price||''),esc(date||'')]:[],error||'待确认'];
      });
      const blocked=!items.length||holding&&items.length!==lines.length;
      out.innerHTML=dTable(['输入','股票',...holding?['股数','含费成本','买入日']:[],'检查'],rows)+(blocked?dNote('请先修正重复、缺失或无效记录。持仓整批校验，不部分入账。'):
        `<form>${holding?items.map((s,i)=>`<article><b>${name(s.id)} · 持仓计划</b><div class="d-form"><input name="reason${i}" maxlength="200" required placeholder="建仓理由"><input name="days${i}" type="number" min="1" max="9999" required placeholder="预计交易日数"><input name="invalid${i}" maxlength="200" required placeholder="认错条件"></div></article>`).join(''):''}<button class="primary">确认${holding?'登记期初持仓':'加入自选'} ${items.length} 只</button></form>`);
      if(blocked)return;
      const form=out.querySelector('form');form.onsubmit=async e=>{
        e.preventDefault();if(v!==version||!confirm(`确认${holding?'写入本机交易账本':'加入浏览器自选'} ${items.length} 只？`))return;
        const b=form.querySelector('button');b.disabled=true;
        try{
          if(holding){const data=new FormData(form);await positionsApi({op:'import',revision:book.revision,items:items.map((s,i)=>({...s,plan:{reason:data.get('reason'+i),invalid:data.get('invalid'+i),days:+data.get('days'+i)}}))})}
          else{items.forEach(s=>watchlist().add(s.id));store('watch',[...watchlist()])}
          if(el.isConnected)location.hash=holding?'holdings':'watch';notice('已导入 '+items.length+' 只');
        }catch(e){notice(e.message);b.disabled=false}
      };
    }catch(e){dError(out,e)}
  };
}
return deskImport;
}
