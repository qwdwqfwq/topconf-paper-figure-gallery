import {test} from 'node:test';
import assert from 'node:assert/strict';
import {requestReferenceAnalysis} from './step3-analysis-job.mjs';
import {collectAnalysisStream,requestDirectAnalysis} from './step3-analysis-direct.mjs';
import {requestStep3Analysis} from './step3-analysis-request.mjs';
const url='https://infistar.cc/v1/chat/completions';
let serial=0;
const sse=(text)=>new Response(text,{headers:{'Content-Type':'text/event-stream'}});
const events=(content='complete')=>'data: '+JSON.stringify({id:'provider-id',choices:[{index:0,delta:{content},finish_reason:null}]})+'\r\n\r\ndata: '+JSON.stringify({choices:[{index:0,delta:{},finish_reason:'stop'}]})+'\r\n\r\ndata: [DONE]\r\n\r\n';
function config(fetchImpl){
 const map=new Map();
 const body={model:'gpt-6.1-sol',temperature:.2,max_completion_tokens:16000,messages:[{role:'user',content:[{type:'image_url',image_url:{url:'data:image/png;base64,fixture-'+(++serial)}}]}]};
 return {provider:'infistar',url,init:{method:'POST',headers:{Authorization:'Bearer private-fixture','Content-Type':'application/json'},body:JSON.stringify(body)},fetchImpl,now:()=>100,uuid:()=>crypto.randomUUID(),storage:{getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v)},map};
}
test('cc reference analysis requests streaming once and preserves every original parameter',async()=>{
 let calls=0;const c=config(async(target,init)=>{
  calls++;assert.equal(target,url);assert.equal(init.method,'POST');assert.deepEqual(init.headers,c.init.headers);
  assert.deepEqual(JSON.parse(init.body),{...JSON.parse(c.init.body),stream:true});
  assert.ok(!Object.hasOwn(JSON.parse(c.init.body),'stream'));
  // A gateway may return complete JSON even when streaming was requested.
  return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:'complete'}}]}),{headers:{'Content-Type':'application/json'}});
 });
 const [a,b]=await Promise.all([requestReferenceAnalysis(c),requestReferenceAnalysis(c)]);
 assert.equal((await a.json()).choices[0].message.content,'complete');assert.deepEqual(await b.json(),await (await requestReferenceAnalysis(c)).json());assert.equal(calls,1);
 const record=JSON.parse([...c.map.values()][0]);assert.equal(record.state,'complete');
 assert.ok(!JSON.stringify(record).includes('private-fixture'));assert.ok(!JSON.stringify(record).includes('data:image'));
 // A refreshed module can return the persisted response without any provider or backend request.
 const refreshed=await import('./step3-analysis-direct.mjs?refresh='+serial);
 const result=await refreshed.requestDirectAnalysis({...c,slot:[...c.map.keys()][0],id:'unused'});
 assert.equal((await result.json()).choices[0].message.content,'complete');assert.equal(calls,1);
});
test('ai reference analysis streams Claude with unchanged vision, reasoning and token parameters',async()=>{
 let calls=0;const expected={reference_count:1,summary:'参考图归纳完成'};
 const c=config(async(target,init)=>{
  calls++;assert.equal(target,'https://infistar.ai/v1/chat/completions');
  assert.deepEqual(JSON.parse(init.body),{...JSON.parse(c.init.body),stream:true});
  return sse(': heartbeat\r\n\r\n'+events(JSON.stringify(expected)));
 });
 c.url='https://infistar.ai/v1/chat/completions';
 const body=JSON.parse(c.init.body);body.model='claude-opus-5-5';body.reasoning_effort='xhigh';body.max_tokens=16000;delete body.max_completion_tokens;c.init.body=JSON.stringify(body);
 const result=await (await requestReferenceAnalysis(c)).json();
 assert.equal(result.choices[0].finish_reason,'stop');assert.deepEqual(JSON.parse(result.choices[0].message.content),expected);assert.equal(calls,1);
});
test('unrecognized providers retain their original non-streaming fetch request',async()=>{
 const c=config(async(target,init)=>{assert.equal(target,c.url);assert.equal(init,c.init);assert.ok(!Object.hasOwn(JSON.parse(init.body),'stream'));return new Response('unchanged');});
 c.provider='custom';c.url='https://example.com/v1/chat/completions';
 assert.equal(await (await requestReferenceAnalysis(c)).text(),'unchanged');assert.equal(c.map.size,0);
});
test('unknown direct submission is never retried or switched to a backend, including reload',async()=>{
 let calls=0;const c=config(async()=>{calls++;throw TypeError('Failed to fetch private-fixture');});
 for(let i=0;i<2;i++)await assert.rejects(requestReferenceAnalysis(c),/不会自动再次调用模型/);
 const fresh=await import('./step3-analysis-direct.mjs?unknown='+serial);
 await assert.rejects(fresh.requestDirectAnalysis({...c,slot:[...c.map.keys()][0],id:'unused'}),/不会自动再次调用模型/);
 assert.equal(calls,1);assert.equal(JSON.parse([...c.map.values()][0]).state,'pending');
});
test('SSE parser handles UTF-8 and CRLF split at every byte without returning partial completion',async()=>{
 const bytes=new TextEncoder().encode(events('中文完整响应'));
 const response=new Response(new ReadableStream({start(c){for(const byte of bytes)c.enqueue(Uint8Array.of(byte));c.close();}}),{headers:{'Content-Type':'text/event-stream'}});
 assert.equal(JSON.parse(await collectAnalysisStream(response)).choices[0].message.content,'中文完整响应');
 for(const text of ['data: {"choices":[{"delta":{"content":"partial"}}]}\n\n','data: [DONE]\n\n'])await assert.rejects(collectAnalysisStream(sse(text)),/提前结束/);
});
test('HTTP and streamed provider errors retain their status, code and provider request id',async()=>{
 const c=config(async()=>new Response(JSON.stringify({error:{code:'quota',message:'quota exceeded'}}),{status:429,headers:{'x-request-id':'provider-quota'}}));
 const r=await requestReferenceAnalysis(c);assert.equal(r.status,429);assert.equal(r.headers.get('x-request-id'),'provider-quota');assert.equal((await r.json()).error.code,'quota');
 assert.equal(JSON.parse(await collectAnalysisStream(sse('data: {"error":{"code":"upstream_error","request_id":"provider-error"}}\n\n'))).error.request_id,'provider-error');
});
test('a whole-request deadline aborts the original POST once and leaves a pending guard',async()=>{
 let calls=0,aborted=false;const c=config(async(target,init)=>{calls++;return new Promise((resolve,reject)=>init.signal.addEventListener('abort',()=>{aborted=true;reject(init.signal.reason);},{once:true}));});
 await assert.rejects(requestReferenceAnalysis({...c,deadlineMs:10}),/不会自动再次调用模型/);
 assert.equal(calls,1);assert.equal(aborted,true);assert.equal(JSON.parse([...c.map.values()][0]).state,'pending');
});
test('storage failure prevents a paid request before an idempotency marker can be saved',async()=>{
 let calls=0;const c=config(async()=>{calls++;return sse(events());});c.storage.setItem=()=>{throw Error('storage unavailable');};
 await assert.rejects(requestReferenceAnalysis(c),/storage unavailable/);assert.equal(calls,0);
});
test('truncated direct streams retain HTTP evidence without falsely claiming no HTTP response',async()=>{
 const c=config(async()=>new Response('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n',{headers:{'Content-Type':'text/event-stream','x-request-id':'provider-partial'}}));
 await assert.rejects(requestStep3Analysis({model:'gpt-6.1-sol',url,key:'private-fixture',request:()=>requestReferenceAnalysis(c)}),error=>{
  assert.equal(error.analysisDiagnostic.kind,'response-read');assert.equal(error.analysisDiagnostic.httpStatus,200);assert.equal(error.analysisDiagnostic.requestId,'provider-partial');assert.match(error.message,/HTTP 200/);assert.doesNotMatch(error.message,/未取得 HTTP|private-fixture/);return true;
 });
});
