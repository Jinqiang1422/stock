import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,access} from 'node:fs/promises';
import {createCodex,preferences,finalAnswer} from '../src/codex.mjs';
import {createStudio} from '../src/studio.mjs';

const resolve=async()=>({file:'codex.exe',modelName:'demo-model',servers:['my_server']});
const events=text=>[ {type:'turn.started'}, {type:'item.completed',item:{type:'agent_message',text}}, {type:'turn.completed'} ].map(o=>JSON.stringify(o)).join('\n');
const input={op:'chat',consent:'codex',messages:[{role:'user',content:'研究问题'}]};
const sample={op:'ocr',consent:'codex',image:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='};

test('读取 Codex 默认模型并隔离 MCP，不返回提供商密钥或配置路径',async()=>{
  const prefs=preferences(`model = "demo-model"\n[model_providers.hidden]\ntoken="private"\n[mcp_servers.my_server]\n[mcp_servers.my_server.env]\n`);
  assert.deepEqual(prefs,{modelName:'demo-model',servers:['my_server']});
  assert.equal(preferences('[profiles.demo]\nmodel="other"').modelName,undefined);
  const {configId,...visible}=await createCodex({resolve}).config();
  assert.ok(configId);assert.deepEqual(visible,{model:true,vision:true,modelName:'demo-model'});
  assert.deepEqual(await createCodex({resolve:async()=>{throw Error('private')}}).config(),{model:false,vision:false});
});
test('仅把数据传给标准输入，限制上下文、禁用工具、隔离工作目录并清理',async()=>{
  let dir;
  const run=async(file,args,{cwd,prompt})=>{
    dir=cwd;assert.equal(file,'codex.exe');assert.notEqual(cwd,process.cwd());
    assert.equal(args[args.indexOf('--model')+1],'demo-model');
    assert.ok(args.includes('read-only')&&args.includes('--ephemeral')&&args.includes('--no-subagents'));
    assert.ok(args.includes('mcp_servers.my_server.enabled=false'));assert.ok(args.includes('shell_tool'));
    assert.equal(args.at(-1),'-');assert.ok(!args.join(' ').includes('研究问题'));
    assert.ok(prompt.includes('研究问题')&&prompt.includes('公开数据'));assert.doesNotMatch(prompt,/不应发送|恶意参数/);
    return events('研究结果');
  };
  const cli=createCodex({resolve,run});
  const messages=[{role:'user',content:'不应发送'},...Array(8).fill(input.messages[0])];
  const answer=await cli.ask({...input,configId:(await cli.config()).configId,messages,model:'恶意参数',tools:'恶意参数',account:'不应发送'},{data:'公开数据'});
  assert.equal(answer.answer,'研究结果');await assert.rejects(access(dir));
});
test('截图只在明确确认后传入，成功、异常和非表格结果都清理临时图片',async()=>{
  for(const result of ['600000,100,12.34,2026-12-15','不能推断',null]){
    let path;
    const cli=createCodex({resolve,run:async(file,args,{prompt})=>{
      path=args[args.indexOf('--image')+1];assert.ok(!prompt.includes(sample.image));
      assert.equal((await readFile(path)).toString('base64'),sample.image);
      if(!result)throw Error('secret-key');return events(result);
    }});
    const authorized={...sample,configId:(await cli.config()).configId};
    await assert.rejects(cli.ask({...authorized,consent:undefined}),/确认/);
    await assert.rejects(cli.ask({...sample,image:'SGVsbG8='}),/PNG/);assert.equal(path,undefined);
    if(result?.startsWith('6'))assert.equal((await cli.ask(authorized)).answer,result);
    else await assert.rejects(cli.ask(authorized),e=>!e.message.includes('secret-key'));
    assert.ok(path);await assert.rejects(access(path));
  }
});
test('拒绝未完成的消息、工具事件、并发调用与旧页面无授权请求',async()=>{
  assert.throws(()=>finalAnswer(events('部分').split('\n').slice(0,-1).join('\n')));
  assert.throws(()=>finalAnswer('{"type":"item.started","item":{"type":"command_execution"}}\n'+events('OK')));
  const cli=createCodex({resolve,run:async()=>events('OK')});
  const first=cli.ask({...input,configId:(await cli.config()).configId},{});await assert.rejects(cli.ask(input,{}),/另一个请求/);await first;
  const snapshot={stocks:[]},app=createStudio({market:()=>snapshot,preview:true,codex:cli});
  for(const op of ['chat','ocr'])await assert.rejects(app.request({op}),/下线/);
  await assert.rejects(app.request({op:'reviewModel'}),/确认/);
  assert.equal((await app.request({op:'config'})).modelName,'demo-model');
});

test('更换模型或同名模型的服务配置后，旧确认不能继续发送对话或图片',async()=>{
  const cfg=await resolve();let calls=0;
  const cli=createCodex({resolve:async()=>cfg,run:async()=>{calls++;return events('OK')}});
  for(const update of [{modelName:'other'},{configHash:'provider-change'}]){
    const {configId}=await cli.config();
    Object.assign(cfg,update);
    for(const data of [input,sample])await assert.rejects(cli.ask({...data,configId}),/重新确认/);
    assert.notEqual((await cli.config()).configId,configId);
  }
  await assert.rejects(cli.ask(input),/重新确认/);assert.equal(calls,0);
  assert.equal((await cli.ask({...input,configId:(await cli.config()).configId})).answer,'OK');
});
test('仅记录实际返回的用量、耗时和结果，不保留提示词、回答或虚构费用',async()=>{
  const cli=createCodex({resolve,run:async()=>events('私人回答').replace('{"type":"turn.completed"}',JSON.stringify({type:'turn.completed',usage:{input_tokens:62,cached_input_tokens:40,output_tokens:15}}))});
  await cli.ask({...input,configId:(await cli.config()).configId},{});
  const {log}=cli.usage();assert.equal(log.length,1);assert.equal(log[0].input_tokens,62);
  assert.equal(log[0].cached_input_tokens,40);assert.equal(log[0].output_tokens,15);
  assert.ok(log[0].ok&&log[0].ms>=0);assert.doesNotMatch(JSON.stringify(log),/私人回答|研究问题|cost/);
});
