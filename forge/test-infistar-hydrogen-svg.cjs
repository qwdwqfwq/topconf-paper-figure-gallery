// Real browser XML validation and actual Step 3 entry, with synthetic API replies.
const assert=require('node:assert/strict');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require(process.env.REVISION_PLAYWRIGHT||'C:/Users/黎枭/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright-core');
(async()=>{
 const {createGalleryServer}=await import(pathToFileURL(path.resolve(__dirname,'../scripts/serve-nonelinear.mjs')).href);
 const server=createGalleryServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin=`http://127.0.0.1:${server.address().port}`;let browser;
 try{
  browser=await chromium.launch({headless:true,...(process.env.REVISION_BUNDLED_BROWSER==='1'?{}:{executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'})});
  const context=await browser.newContext({serviceWorkers:'block'}),page=await context.newPage();
  const calls=[],nativeCalls=[],errors=[];let reply,segments=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url());
   if(url.origin===origin&&url.pathname==='/forge/'){
    const response=await route.fetch();let html=await response.text();
    const anchor='window.__ffReconstruct = () => runReconstruction();';assert.ok(html.includes(anchor));
    html=html.replace(anchor,anchor+`
      window.__hydrogenTest=async(provider,model,withReference)=>{
       let rendered=null,audited=0;
       await revisionGallery.ready;revisionGallery.leave=()=>{};
       auditAndRepair=async svg=>{audited++;return {svg};};
       renderSVG=(svg,vision,ids,truncated)=>{rendered={svg,vision,ids,truncated};};
       const canvas=document.createElement('canvas');canvas.width=64;canvas.height=32;
       uploadedRefs.set('svg-fixture',{id:'svg-fixture',title:'Reference',venue:'upload',year:'',pattern:'reference',localURL:canvas.toDataURL('image/png')});
       try{await genOaiSVG('${origin}/fixture',''+model,'fixture-key','Two modules: input and output.',provider,withReference?['svg-fixture']:[],'');return {rendered,audited};}
       catch(e){return {error:e.message,code:e.code,rendered,audited};}
      };`);
    return route.fulfill({response,body:html});
   }
   if(url.origin===origin&&url.pathname==='/fixture/chat/completions'){
    calls.push(req.postDataJSON());return route.fulfill({json:reply});
   }
   if(url.origin===origin&&url.pathname==='/fixture/v1beta/models/gemini-4-hydrogen:streamGenerateContent'){
    assert.equal(url.searchParams.get('alt'),'sse');nativeCalls.push(req.postDataJSON());
    const segment=segments.shift();assert.ok(segment,'Unexpected extra native request');
    return route.fulfill(segment.http||{contentType:'text/event-stream',body:segment.events.map(e=>'data: '+JSON.stringify(e)+'\n\n').join('')});
   }
   if(url.origin===origin)return route.continue();
   return route.abort();
  });
  await page.goto(origin+'/forge/');await page.waitForFunction(()=>window.__hydrogenTest);
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="640" height="320"><svg><text>A &amp; B</text></svg></svg>';
  const response=(content,finish_reason='stop')=>({choices:[{message:{content},finish_reason}]});
  const unit=await page.evaluate(async({svg})=>{
   const {hydrogenSvgBody,hydrogenSvgResponse,isInfistarHydrogenSvg}=await import('./infistar-hydrogen-svg.mjs');
   const parseXML=s=>new DOMParser().parseFromString(s,'image/svg+xml');
   const options={parseXML,chinese:true},results=[];
   const response=(content,finish_reason='stop')=>({choices:[{message:{content},finish_reason}]});
   for(const value of [response(svg),response('```svg\n'+svg+'\n```','length'),response([{type:'text',text:svg}],'length')])results.push(hydrogenSvgResponse(value,options).code===svg);
   for(const value of [response('','length'),response('<svg><g>','length'),response('<svg><g></svg>','length'),response('<svg><svg></svg>','length'),response(svg,'content_filter'),response(svg,'tool_calls'),response(svg,null),{error:{message:'upstream failure'},choices:response(svg).choices}]){
    try{hydrogenSvgResponse(value,options);results.push(false);}catch{results.push(true);}
   }
   const body={model:'gemini-4-hydrogen',max_tokens:96000,messages:[{role:'user',content:'keep'}],temperature:0.3};
   const adapted=hydrogenSvgBody(body);
   return {results,adapted,original:body,sameMessages:adapted.messages===body.messages,matches:[isInfistarHydrogenSvg('infistar','gemini-4-hydrogen'),isInfistarHydrogenSvg('openai','gemini-4-hydrogen'),isInfistarHydrogenSvg('infistar','gpt-6-sol')]};
  },{svg});
  assert.ok(unit.results.every(Boolean));assert.equal(unit.original.max_tokens,96000);
  assert.equal(unit.adapted.max_tokens,288000);assert.equal(unit.adapted.reasoning_effort,'low');assert.ok(unit.sameMessages);assert.deepEqual(unit.matches,[true,false,false]);
  const event=(parts,finishReason,continuationToken,usageMetadata)=>({candidates:[{index:0,content:{parts},...(finishReason?{finishReason}:{}),...(continuationToken?{continuationToken}:{})}],...(usageMetadata?{usageMetadata}:{})});
  const run=()=>page.evaluate(()=>window.__hydrogenTest('infistar','gemini-4-hydrogen',false));
  // Break inside an attribute, an entity and text: concatenation must be exact.
  const split1=svg.indexOf('640')+1,split2=svg.indexOf('&amp;')+3;
  segments=[{events:[event([{text:'private reasoning',thought:true}]),event([{text:svg.slice(0,split1)}],'MAX_TOKENS','opaque-1')]},
   {events:[event([{text:svg.slice(split1,split2)}],'MAX_TOKENS','opaque-2')]},
   {events:[event([{text:svg.slice(split2)}],'STOP')]}];
  let result=await page.evaluate(()=>window.__hydrogenTest('infistar','gemini-4-hydrogen',true));
  assert.ok(result.rendered,JSON.stringify(result));assert.equal(result.rendered.svg,svg);assert.equal(result.audited,1);assert.equal(result.rendered.vision,true);assert.deepEqual(result.rendered.ids,['svg-fixture']);assert.equal(result.rendered.truncated,false);
  assert.equal(nativeCalls.length,3);const original=nativeCalls[0];
  assert.deepEqual(original.generationConfig,{maxOutputTokens:288000,temperature:0.3,thinkingConfig:{thinkingLevel:'LOW'}});
  assert.ok(original.systemInstruction.parts[0].text);assert.ok(original.contents[0].parts[0].inlineData.data);assert.match(original.contents[0].parts[0].inlineData.mimeType,/^image\//);
  assert.deepEqual(nativeCalls[1],{...original,continuationToken:'opaque-1'});assert.deepEqual(nativeCalls[2],{...original,continuationToken:'opaque-2'});
  segments=[{events:[event([{text:svg}],'STOP')]}];result=await run();assert.equal(result.audited,1);assert.equal(result.rendered.svg,svg);
  segments=[{events:[event([{text:'','thought':true}],'MAX_TOKENS',undefined,{candidatesTokenCount:65536,thoughtsTokenCount:11796})]}];
  result=await run();
  assert.equal(result.audited,0);assert.equal(result.rendered,null);assert.equal(result.code,'hydrogen_svg_incomplete');assert.match(result.error,/reasoning_tokens=11796/);
  assert.match(result.error,/288000/);
  segments=[{events:[event([{text:'<svg><g></svg>'}],'STOP')]}];result=await run();assert.equal(result.audited,0);assert.equal(result.rendered,null);
  segments=[{events:[event([{text:'<svg'}],'MAX_TOKENS','repeat')]},{events:[event([{text:'>'}],'MAX_TOKENS','repeat')]}];
  result=await run();assert.equal(result.code,'hydrogen_svg_continuation');assert.equal(result.audited,0);
  segments=[{events:[event([{thought:true,text:'hidden'}],undefined,'thought-only')]},{events:[event([{text:svg}],'STOP')]}];
  result=await run();assert.equal(result.rendered.svg,svg);
  for(const events of [[event([{text:svg}],'SAFETY')],[event([{text:svg}])],[{error:{message:'upstream stream error'}}]]){
   segments=[{events}];result=await run();assert.equal(result.code,'hydrogen_svg_upstream');assert.equal(result.audited,0);assert.equal(result.rendered,null);
  }
  segments=[{http:{status:402,contentType:'application/json',body:JSON.stringify({error:{message:'insufficient balance'}})}}];
  const before=nativeCalls.length;result=await run();assert.equal(result.audited,0);assert.equal(nativeCalls.length,before+1);assert.equal(segments.length,0);
  reply=response('<svg></svg>');
  result=await page.evaluate(()=>window.__hydrogenTest('infistar','gpt-6-sol',false));assert.equal(result.audited,1);assert.equal(calls.at(-1).max_completion_tokens,96000);assert.equal(calls.at(-1).reasoning_effort,undefined);
  reply=response('<svg></svg>','length');
  result=await page.evaluate(()=>window.__hydrogenTest('infistar','gpt-6-sol',false));assert.equal(result.audited,0);assert.equal(result.code,'unfinished');
  result=await page.evaluate(()=>window.__hydrogenTest('openai','gemini-4-hydrogen',false));assert.equal(result.audited,0);assert.equal(result.code,'unfinished');assert.equal(calls.at(-1).max_tokens,96000);
  assert.equal(calls.length,3,'Other models retain their existing request path');assert.deepEqual(errors,[]);
  console.log('PASS: actual Step 3 entry, native SSE, exact three-segment continuation, references, 288000 total budget, XML validation, missing/repeated tokens, interrupted/error streams, HTTP failures, and unchanged GPT/other-provider behavior (synthetic responses; no paid calls).');
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
