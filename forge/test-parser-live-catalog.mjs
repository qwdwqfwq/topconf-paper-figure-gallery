import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createParserModelCatalog} from './parser-model-catalog.mjs';

const base={provider:'nonelinear',base:'https://api.nonelinear.com.cn/v1',key:'',proto:'oai',defaults:['saved-chat'],snapshotAllowed:false};
const relay='https://analysis.topconf-paper-figure-gallery.cn/providers/';
const table=(rows)=>({headers:Array(11).fill('column'),total:rows.length,data:rows.map(([id,kind])=>[id,...Array(9).fill(''),kind])});
const details=()=>Response.json(table([['fresh-chat','LLM'],['fresh-image','image'],['website-only-old','LLM'],['fresh-audio','audio']]));
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(predicate){for(let i=0;i<100;i++){if(predicate())return;await wait(5);}assert.fail('Expected catalog transition');}
function fixture(options={}){
  const doc=Object.assign(new EventTarget(),{createElement:()=>({append(){}})});
  const select=Object.assign(new EventTarget(),{ownerDocument:doc,value:'',getAttribute:()=>null,replaceChildren(){this.value='';},append(){}});
  const status={dataset:{},textContent:''},values=new Map(),writes=[];
  let config={...base};
  const controller=createParserModelCatalog({select,status,readConfig:()=>config,readSaved:()=> 'saved-chat',language:()=> 'zh',
    isParserModel:id=>!id.includes('image')&&!id.includes('audio'),autoRefreshMs:0,retryMs:0,
    storage:{getItem:key=>values.get(key),setItem:(key,value)=>{writes.push(key);values.set(key,value);}},...options});
  return {controller,status,select,values,writes,setConfig:value=>{config=value;}};
}
test('no-key discovery uses the official API through the relay, with website modality and API membership',async()=>{
  const calls=[];
  const f=fixture({fetchImpl:async(url,options)=>{
    calls.push(url);assert.equal(options.credentials,'omit');assert.equal(options.cache,'no-store');assert.equal(options.headers,undefined);
    if(url===relay+'nonelinear-api/v1/models')return Response.json({data:['fresh-chat','fresh-image','fresh-audio','brand-new-chat']});
    assert.equal(url,relay+'nonelinear/models?offset=0&limit=500');return details();
  }});
  try{
    await f.controller.refresh();
    assert.equal(calls.length,2);
    assert.deepEqual(f.controller.getState().list,['fresh-chat','brand-new-chat']);
    assert.equal(f.controller.getState().source,'官网实时目录');assert.equal(f.select.value,'saved-chat');
    assert.deepEqual(f.writes,['ff_parser_official_v2_nonelinear']);
    assert.match(f.status.textContent,/填写有效 Key/);
  }finally{f.controller.dispose();}
});
test('a failed key catalog cannot prevent live public discovery or claim a successful key catalog',async()=>{
  const key='private-fixture-key';
  const f=fixture({fetchImpl:async(url)=>url===base.base+'/models'?new Response('',{status:401}):url.includes('nonelinear-api')?Response.json({data:['fresh-chat']}):details()});
  f.setConfig({...base,key});
  try{
    await f.controller.refresh();assert.equal(f.controller.getState().source,'官网实时目录');
    assert.deepEqual(f.controller.getState().list,['fresh-chat']);
    assert.match(f.status.textContent,/Key 目录读取失败.*HTTP 401/);
    assert.match(f.status.textContent,/尚未取得当前 Key 的完整目录/);
    assert.ok(!JSON.stringify([...f.values]).includes(key));assert.ok(!f.status.textContent.includes(key));
  }finally{f.controller.dispose();}
});

test('authenticated foreign models are merged into a domestic-only public catalog with authorization preserved',async()=>{
  const key='private-foreign-fixture-key';let keyCalls=0;
  const f=fixture({fetchImpl:async(url,options)=>{
    if(url===base.base+'/models'){
      keyCalls++;assert.equal(options.headers.Authorization,'Bearer '+key);
      return Response.json({data:['fresh-chat','gpt-foreign-fixture','claude-foreign-fixture','gemini-foreign-fixture']});
    }
    assert.equal(options.headers,undefined);
    return url.includes('nonelinear-api')?Response.json({data:['fresh-chat']}):details();
  }});
  f.setConfig({...base,key});
  try{
    await f.controller.refresh();assert.equal(keyCalls,1);
    assert.deepEqual(f.controller.getState().list,['fresh-chat','gpt-foreign-fixture','claude-foreign-fixture','gemini-foreign-fixture']);
    assert.equal(f.controller.getState().source,'官网实时目录 + Key 目录');
    assert.match(f.status.textContent,/Key 目录返回 3 个 GPT \/ Claude \/ Gemini/);
    assert.ok(!JSON.stringify([...f.values]).includes(key));
  }finally{f.controller.dispose();}
});

test('a key returning only domestic models is distinguished from a failed request and no foreign access is invented',async()=>{
  const f=fixture({fetchImpl:async url=>url===base.base+'/models'||url.includes('nonelinear-api')?Response.json({data:['fresh-chat']}):details()});
  f.setConfig({...base,key:'domestic-only-fixture-key'});
  try{
    await f.controller.refresh();assert.deepEqual(f.controller.getState().list,['fresh-chat']);
    assert.match(f.status.textContent,/当前 Key 返回的目录不含 GPT \/ Claude \/ Gemini/);
    assert.doesNotMatch(f.status.textContent,/Key 目录读取失败/);
  }finally{f.controller.dispose();}
});

test('key network failure retries and recovers even when the public catalog succeeded',async()=>{
  let keyCalls=0;
  const f=fixture({retryMs:20,transportOptions:{retries:0},fetchImpl:async url=>{
    if(url===base.base+'/models')return ++keyCalls===1?new Response('',{status:503}):Response.json({data:['gpt-foreign-fixture']});
    return url.includes('nonelinear-api')?Response.json({data:['fresh-chat']}):details();
  }});
  f.setConfig({...base,key:'retry-fixture-key'});
  try{
    await f.controller.refresh();assert.equal(f.controller.getState().source,'官网实时目录');
    assert.match(f.status.textContent,/Key 目录读取失败.*HTTP 503/);assert.match(f.status.textContent,/将自动重试/);
    await until(()=>f.controller.getState().list.includes('gpt-foreign-fixture'));
    assert.equal(keyCalls,2);assert.doesNotMatch(f.status.textContent,/读取失败/);
  }finally{f.controller.dispose();}
});

test('a rejected key is reported without a recurring automatic retry or a claim that its cache is live',async()=>{
  let healthy=true,keyCalls=0;
  const f=fixture({retryMs:10,fetchImpl:async url=>{
    if(url===base.base+'/models'){keyCalls++;return healthy?Response.json({data:['gpt-foreign-fixture']}):new Response('',{status:403});}
    return url.includes('nonelinear-api')?Response.json({data:['fresh-chat']}):details();
  }});
  f.setConfig({...base,key:'cached-fixture-key'});
  try{
    await f.controller.refresh();healthy=false;await f.controller.refresh();
    assert.ok(f.controller.getState().list.includes('gpt-foreign-fixture'));
    assert.equal(f.controller.getState().source,'官网实时目录 + Key 缓存');
    assert.match(f.status.textContent,/Key 目录读取失败.*HTTP 403/);assert.match(f.status.textContent,/来自缓存，非实时/);
    await wait(45);assert.equal(keyCalls,2);
  }finally{f.controller.dispose();}
});

test('public success remains visibly incomplete while the key request is pending',async()=>{
  let resolveKey;const keyResponse=new Promise(resolve=>{resolveKey=resolve;});
  const f=fixture({fetchImpl:async url=>url===base.base+'/models'?keyResponse:url.includes('nonelinear-api')?Response.json({data:['fresh-chat']}):details()});
  f.setConfig({...base,key:'pending-fixture-key'});
  try{
    const pending=f.controller.refresh();await until(()=>f.controller.getState().source==='官网实时目录');
    assert.match(f.status.textContent,/正在读取当前 Key 目录/);
    resolveKey(Response.json({data:['gemini-foreign-fixture']}));await pending;
    assert.ok(f.controller.getState().list.includes('gemini-foreign-fixture'));
    assert.doesNotMatch(f.status.textContent,/正在读取/);
  }finally{f.controller.dispose();}
});

test('switching keys never mixes private foreign models from a previous key into the new catalog',async()=>{
  const f=fixture({fetchImpl:async(url,options)=>{
    if(url===base.base+'/models')return Response.json({data:options.headers.Authorization==='Bearer overseas-fixture'?['gpt-foreign-fixture']:['fresh-chat']});
    return url.includes('nonelinear-api')?Response.json({data:['fresh-chat']}):details();
  }});
  try{
    f.setConfig({...base,key:'overseas-fixture'});await f.controller.refresh();assert.ok(f.controller.getState().list.includes('gpt-foreign-fixture'));
    f.setConfig({...base,key:'domestic-fixture'});await f.controller.refresh();
    assert.deepEqual(f.controller.getState().list,['fresh-chat']);assert.match(f.status.textContent,/目录不含 GPT/);
  }finally{f.controller.dispose();}
});
test('offline cache stays explicitly non-live and automatically recovers without a manual refresh',async()=>{
  let healthy=false;
  const f=fixture({retryMs:20,fetchImpl:async url=>{if(!healthy)throw Error('network');return url.includes('/v1/models')?Response.json({data:['fresh-chat']}):details();}});
  const shared=JSON.stringify({updated:Date.now(),models:['step3-only']});
  f.values.set('ff_step3_official_v1_nonelinear',shared);
  f.values.set('ff_parser_official_v2_nonelinear',JSON.stringify({updated:Date.now(),models:['cached-chat'],kinds:{'cached-chat':'chat'}}));
  try{
    await f.controller.refresh();assert.equal(f.controller.getState().source,'官网缓存（非实时）');assert.match(f.status.textContent,/自动重试/);
    healthy=true;await until(()=>f.controller.getState().source==='官网实时目录');
    assert.deepEqual(f.controller.getState().list,['fresh-chat']);assert.equal(f.values.get('ff_step3_official_v1_nonelinear'),shared);
  }finally{f.controller.dispose();}
});
test('public API failure falls back to a live official website instead of a stale snapshot',async()=>{
  const f=fixture({fetchImpl:async url=>{if(url.includes('/v1/models'))throw Error('CORS');return details();}});
  try{await f.controller.refresh();assert.equal(f.controller.getState().source,'官网实时目录');assert.deepEqual(f.controller.getState().list,['fresh-chat','website-only-old']);}
  finally{f.controller.dispose();}
});
test('public API remains live when the website metadata endpoint is unavailable',async()=>{
  const f=fixture({fetchImpl:async url=>{if(!url.includes('/v1/models'))throw Error('offline metadata');return Response.json({data:['brand-new-chat','fresh-image']});}});
  try{await f.controller.refresh();assert.equal(f.controller.getState().source,'官网实时目录');assert.deepEqual(f.controller.getState().list,['brand-new-chat']);}
  finally{f.controller.dispose();}
});
test('public fetch and body deadlines are bounded, and dispose cancels pending retry',async()=>{
  for(const phase of ['fetch','body']){
    let calls=0;const never=new Promise(()=>{});
    const f=fixture({retryMs:25,transportOptions:{officialTimeoutMs:12},fetchImpl:async url=>{
      calls++;return phase==='fetch'?never:{ok:true,json:()=>never,text:()=>never};
    }});
    const started=Date.now();await f.controller.refresh();assert.ok(Date.now()-started<400);
    assert.match(f.status.textContent,/自动重试/);f.controller.dispose();
    const before=calls;await wait(50);assert.equal(calls,before);
  }
});
test('an old provider request cannot overwrite the new configuration or persist a stale result',async()=>{
  let resolveApi;const api=new Promise(resolve=>{resolveApi=resolve;});
  const f=fixture({fetchImpl:async url=>url.includes('/v1/models')?api:details()});
  const pending=f.controller.refresh();await wait(0);
  f.setConfig({...base,provider:'custom',base:'https://custom.invalid/v1',defaults:['custom-chat']});
  await f.controller.refresh();resolveApi(Response.json({data:['fresh-chat']}));await pending;
  try{assert.deepEqual(f.controller.getState().list,['custom-chat']);assert.equal(f.writes.length,0);}
  finally{f.controller.dispose();}
});
test('connectivity restoration triggers immediate synchronization and dispose removes the listener',async()=>{
  const events=new EventTarget(),originalAdd=globalThis.addEventListener,originalRemove=globalThis.removeEventListener;
  globalThis.addEventListener=events.addEventListener.bind(events);globalThis.removeEventListener=events.removeEventListener.bind(events);
  let healthy=false,calls=0;
  const f=fixture({fetchImpl:async url=>{calls++;if(!healthy)throw Error('offline');return url.includes('/v1/models')?Response.json({data:['fresh-chat']}):details();}});
  try{
    await f.controller.refresh();healthy=true;events.dispatchEvent(new Event('online'));
    await until(()=>f.controller.getState().source==='官网实时目录');f.controller.dispose();
    const before=calls;events.dispatchEvent(new Event('online'));await wait(5);assert.equal(calls,before);
  }finally{f.controller.dispose();globalThis.addEventListener=originalAdd;globalThis.removeEventListener=originalRemove;}
});
