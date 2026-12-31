import {makePush,encryptedStore} from './feishu.mjs';
import {pathTo} from './runtime.mjs';

export async function notifications({post,market,preview}){
  const storage=name=>preview?{load:async()=>null,save:async()=>{}}:encryptedStore(pathTo('data/'+name+'.local'));
  const push=preview?async()=>false:await makePush();
  post('feishu',async({snapshot,input,send})=>{
    if(!['status','enable','retry','disable'].includes(input?.op))return send({},400);
    try{return send(await push(snapshot,input.op,input))}catch{return send({problem:'无法保存本机加密配置，请检查系统权限及推送记录。'},503)}
  });
  return {storage,notify:text=>push(market(),'holdings',{text}),bound:()=>push(market(),'bound'),
    deliver:()=>push(market()).catch(()=>console.warn('飞书推送状态保存失败，请打开推送设置核对。'))};
}
