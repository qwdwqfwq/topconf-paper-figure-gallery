const assert=require('node:assert/strict');
const http=require('node:http');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require(process.env.REVISION_PLAYWRIGHT||'C:/Users/黎枭/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright-core');

(async()=>{
 const root=process.env.REFERENCE_STREAM_TEST_ROOT||__dirname,requests=[];
 const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
 const started=deferred(),release=deferred();
 const expected={summary:'保留中文标题与三列布局',reference_count:1};
 const content=JSON.stringify(expected),event=data=>'data: '+JSON.stringify(data)+'\r\n\r\n';
 const server=http.createServer(async(req,res)=>{
  if(/^\/[a-z0-9-]+\.mjs$/.test(req.url)){
   res.writeHead(200,{'Content-Type':'text/javascript'});res.end(fs.readFileSync(path.join(root,req.url.slice(1))));return;
  }
  if(req.url!=='/v1/chat/completions'){res.writeHead(200,{'Content-Type':'text/html'});res.end('<!doctype html><title>Reference analysis streaming test</title>');return;}
  let raw='';for await(const chunk of req)raw+=chunk;
  requests.push({body:JSON.parse(raw),authorization:req.headers.authorization});
  res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-cache'});
  res.write(': heartbeat\r\n\r\n'+event({id:'offline-provider-request',choices:[{index:0,delta:{content:content.slice(0,12)}}]}));
  started.resolve();await release.promise;
  res.end(event({choices:[{index:0,delta:{content:content.slice(12)},finish_reason:null}]})+event({choices:[{index:0,delta:{},finish_reason:'stop'}]})+'data: [DONE]\r\n\r\n');
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+server.address().port;let browser;
 try{
  browser=await chromium.launch({headless:true,...(process.env.REVISION_BUNDLED_BROWSER?{}:{executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'})});
  const page=await browser.newPage();
  await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
  await page.goto(origin);
  await page.evaluate(async()=>{
   const {requestReferenceAnalysis}=await import('/step3-analysis-job.mjs');
   const {requestStep3Analysis}=await import('/step3-analysis-request.mjs');
   const body={model:'claude-opus-5-5',temperature:0.2,max_tokens:16000,reasoning_effort:'xhigh',messages:[{role:'user',content:[{type:'text',text:'归纳参考图'},{type:'image_url',image_url:{url:'data:image/png;base64,offline-fixture'}}]}]};
   window.originalBody=JSON.stringify(body);window.result=null;window.error=null;window.targets=[];
   const config={provider:'infistar',url:'https://infistar.cc/v1/chat/completions',init:{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer offline-fixture'},body:window.originalBody},storage:sessionStorage,fetchImpl:(url,init)=>{window.targets.push(url);return fetch('/v1/chat/completions',init);}};
   window.run=()=>requestStep3Analysis({model:body.model,url:config.url,key:'offline-fixture',request:()=>requestReferenceAnalysis(config)});
   window.pending=window.run().then(value=>{window.result=value;},error=>{window.error=error.message;});
  });
  await Promise.race([started.promise,new Promise((_,reject)=>setTimeout(()=>reject(Error('No analysis request')),10000))]);
  assert.deepEqual(await page.evaluate(()=>({result:window.result,error:window.error})),{result:null,error:null},'Partial model output must not reach generation');
  release.resolve();await page.waitForFunction(()=>window.result||window.error,null,{timeout:10000});
  const report=await page.evaluate(async()=>({result:window.result,error:window.error,again:await window.run(),targets:window.targets,original:JSON.parse(window.originalBody),saved:Object.values(sessionStorage).map(JSON.parse)}));
  assert.equal(report.error,null);
  assert.deepEqual(JSON.parse(report.result.choices[0].message.content),expected);
  assert.deepEqual(report.again,report.result);assert.equal(requests.length,1);
  assert.deepEqual(report.targets,['https://infistar.cc/v1/chat/completions']);
  assert.deepEqual(requests[0].body,{...report.original,stream:true});
  assert.equal(requests[0].authorization,'Bearer offline-fixture');
  assert.ok(!Object.hasOwn(report.original,'stream'));
  assert.equal(report.saved.length,1);assert.equal(report.saved[0].state,'complete');
  assert.ok(!JSON.stringify(report.saved).includes('offline-fixture'));
  console.log('Reference analysis browser test passed: real HTTP SSE, heartbeat, withheld partial output, complete Chinese JSON, unchanged vision/reasoning/token parameters, one paid submission, cached result, no credential/image persistence. Zero live API calls.');
 }finally{release.resolve();await browser?.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
})().catch(error=>{console.error(error);process.exitCode=1;});
