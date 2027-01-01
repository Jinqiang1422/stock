import http from 'node:http';
import {acceptsGzip} from './snapshots.mjs';

export const stale={problem:'收盘数据已更新，请刷新页面。'};

// Read the active state only after the whole request has arrived. Handlers
// retain that snapshot across awaits and check it again before returning reads.
export function localServer({port,state,pageFor}){
  const routes=new Map();
  const encoded=new WeakMap();
  function cachedJson(body){
    let bytes=encoded.get(body);
    if(!bytes){
      bytes=Buffer.from(JSON.stringify(body));
      encoded.set(body,bytes);
    }
    return bytes;
  }
  function register(name,method,run,options={}){
    if(routes.has(name))throw Error('重复接口 '+name);
    routes.set(name,{method,run,...options});
  }
  const server=http.createServer(async(req,res)=>{
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Type','application/json; charset=UTF-8');
    let route;
    const send=(body,status=200)=>{
      res.statusCode=status;
      res.end(status===200&&route?.cacheJson?cachedJson(body):JSON.stringify(body));
    };
    try{
      if(!['localhost:'+port,'127.0.0.1:'+port].includes(req.headers.host))return send({},403);
      // Page bookmarks can carry query parameters; keep API matching strict.
      const pagePath=req.url.split('?',1)[0];
      const asset=/^\/assets\/[a-f0-9]{64}\.(js|json)$/.exec(req.url);
      if(req.method==='GET'&&(asset||['/','/index.html'].includes(pagePath))){
        const root=await pageFor(state().data);
        const page=asset?root.assets.get(req.url):root;
        if(!page)return send(stale,409);
        const compressed=acceptsGzip(req.headers['accept-encoding']);
        if(asset)res.setHeader('Cross-Origin-Resource-Policy','same-origin');
        if(!asset||asset[1]==='js')res.setHeader('Content-Type',asset?'text/javascript; charset=UTF-8':'text/html; charset=UTF-8');
        res.setHeader('Vary','Accept-Encoding');
        res.setHeader('Cache-Control',asset?'private, max-age=86400, immutable':'private, no-cache');
        res.setHeader('ETag',page.etag);
        if(req.headers['if-none-match']===page.etag){
          res.writeHead(304);res.end();return;
        }
        if(compressed)res.setHeader('Content-Encoding','gzip');
        res.end(compressed?page.gzip:page.html);return;
      }
      const [,name,id]=/^\/api\/([a-z0-9-]+)(?:\/([^/?#]+))?$/.exec(req.url)||[];
      route=routes.get(name);
      if(!route||!!route.withId!==!!id)return send({},404);
      if(req.method!==route.method)return send({},403);
      let input,size=0;
      if(route.method==='POST'){
        if(req.headers['x-local']!=='1'||req.headers.origin!=='http://'+req.headers.host||
           req.headers['content-type']!=='application/json')return send({},403);
        const chunks=[];
        for await(const chunk of req){
          size+=chunk.length;
          if(size>(route.limit??2048))return send({},413);
          chunks.push(chunk);
        }
        try{input=JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{return send({},400)}
        if(!input||typeof input!=='object'||Array.isArray(input))return send({},400);
      }
      const {data:snapshot,stocks,reports}=state();
      if(route.versioned&&(input.date!==snapshot.date||input.revision!==snapshot.revision||
         input.decisionId!==snapshot.decisionId))return send(stale,409);
      await route.run({snapshot,stocks,reports,input,size,id,send,req,res});
    }catch{send({error:'数据暂不可用'},503)}
  });
  return {
    get:(name,run,options)=>register(name,'GET',run,options),
    post:(name,run,options)=>register(name,'POST',run,options),
    listen:()=>server.listen(port,'127.0.0.1',()=>console.log('http://127.0.0.1:'+port))
  };
}
