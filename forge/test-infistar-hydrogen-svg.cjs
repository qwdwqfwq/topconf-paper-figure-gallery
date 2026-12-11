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
  const calls=[],nativeCalls=[],errors=[];let reply,segments=[],httpReplies=[];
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
       try{if(provider==='claude-native')await genAnthropicSVG('${origin}/fixture',''+model,'fixture-key','Two modules: input and output.',withReference?['svg-fixture']:[],'');else await genOaiSVG('${origin}/fixture',''+model,'fixture-key','Two modules: input and output.',provider,withReference?['svg-fixture']:[],'');return {rendered,audited};}
       catch(e){return {error:e.message,code:e.code,rendered,audited};}
      };`);
    return route.fulfill({response,body:html});
   }
   if(url.origin===origin&&['/fixture/chat/completions','/fixture/v1/messages'].includes(url.pathname)){
    calls.push(req.postDataJSON());return route.fulfill(httpReplies.length?httpReplies.shift():{contentType:'text/event-stream',body:reply});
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

  const sse=events=>events.map(e=>'data: '+JSON.stringify(e)+'\r\n\r\n').join('')+'data: [DONE]\r\n\r\n';
  const chatReply=(text,finish='stop')=>sse([{choices:[{index:0,delta:{reasoning_content:'ignore thoughts'}}]},...Array.from(text).map(c=>({choices:[{index:0,delta:{content:c}}]})),{choices:[{index:0,delta:{},finish_reason:finish}]},{choices:[],usage:{completion_tokens:100}}]);
  const valid='<svg xmlns="http://www.w3.org/2000/svg"><svg><text>中文 &amp; test</text></svg></svg>';
  for(const [provider,model] of [['infistar','gpt-6-sol'],['openai','gemini-4-hydrogen'],['ark','doubao-vision'],['ds','deepseek-chat'],['nonelinear','gpt-6-sol'],['custom','claude-opus']]){
    reply=chatReply(valid);result=await page.evaluate(([p,m])=>window.__hydrogenTest(p,m,true),[provider,model]);
    assert.equal(result.audited,1,JSON.stringify(result));assert.equal(result.rendered.svg,valid);
    const body=calls.at(-1);assert.equal(body.stream,true);assert.equal(body.max_completion_tokens??body.max_tokens,288000);
    if(provider!=='ds'){assert.equal(result.rendered.vision,true);assert.ok(body.messages[1].content[0].image_url.url.startsWith('data:image/'));}
  }
  reply=chatReply(valid,'length');result=await page.evaluate(()=>window.__hydrogenTest('infistar','gpt-6-sol',false));assert.equal(result.audited,0);assert.equal(result.code,'unfinished');
  for(const value of [sse([{choices:[{delta:{content:valid}}]}]),chatReply('<svg><g></svg>'),sse([{error:{message:'stream failed'}}])]){
    reply=value;result=await page.evaluate(()=>window.__hydrogenTest('openai','gemini-4-hydrogen',false));assert.equal(result.audited,0);assert.equal(result.rendered,null);
  }
  httpReplies=[{status:400,json:{error:{message:'max_completion_tokens is too large: 288000. This model supports at most 128000 completion tokens.'}}},{contentType:'text/event-stream',body:chatReply(valid)}];
  const capStart=calls.length;result=await page.evaluate(()=>window.__hydrogenTest('infistar','gpt-6-sol',true));assert.equal(result.audited,1);assert.equal(calls.length,capStart+2);assert.equal(calls.at(-2).max_completion_tokens,288000);assert.equal(calls.at(-1).max_completion_tokens,128000);assert.deepEqual(calls.at(-1).messages,calls.at(-2).messages);
  reply=sse([{type:'message_start',message:{role:'assistant'}},{type:'content_block_start',index:0,content_block:{type:'text',text:''}},{type:'content_block_delta',index:1,delta:{type:'thinking_delta',thinking:'hidden'}},{type:'content_block_delta',index:0,delta:{type:'text_delta',text:valid}},{type:'message_delta',delta:{stop_reason:'end_turn'}},{type:'message_stop'}]);
  result=await page.evaluate(()=>window.__hydrogenTest('claude-native','claude-opus',true));assert.equal(result.audited,1,JSON.stringify(result));assert.equal(result.rendered.svg,valid);assert.equal(calls.at(-1).stream,true);assert.equal(calls.at(-1).max_tokens,288000);assert.equal(calls.at(-1).messages[0].content[0].type,'image');
  reply=sse([{type:'content_block_delta',delta:{type:'text_delta',text:valid}},{type:'message_delta',delta:{stop_reason:'max_tokens'}},{type:'message_stop'}]);result=await page.evaluate(()=>window.__hydrogenTest('claude-native','claude-opus',true));assert.equal(result.audited,0);
  httpReplies=[{status:400,json:{error:{message:'vision unavailable'}}}];const noDrop=calls.length;result=await page.evaluate(()=>window.__hydrogenTest('claude-native','claude-opus',true));assert.equal(result.audited,0);assert.equal(calls.length,noDrop+1);assert.equal(calls.at(-1).messages[0].content[0].type,'image');
  const parserChecks=await page.evaluate(async valid=>{
    const {readStep3SvgStream,step3ImageBudget,supportedBudget}=await import('./step3-svg-stream.mjs');
    const parseXML=code=>new DOMParser().parseFromString(code,'image/svg+xml');
    const wire=': heartbeat\r\n\r\ndata: '+JSON.stringify({choices:[{index:0,delta:{content:valid}}]})+'\r\n\r\ndata: '+JSON.stringify({choices:[{index:0,delta:{},finish_reason:'stop'}]})+'\r\n\r\ndata: [DONE]\r\n\r\n';
    const bytes=new TextEncoder().encode(wire);let i=0;
    const response=new Response(new ReadableStream({pull(c){if(i===bytes.length)c.close();else c.enqueue(bytes.slice(i,i+++1));}}),{headers:{'content-type':'text/event-stream'}});
    const parsed=await readStep3SvgStream(response,{parseXML});
    const image={prompt:'keep',size:'1536x1024',generationConfig:{responseModalities:['IMAGE'],imageConfig:{aspectRatio:'3:2'}},contents:[{parts:[{inlineData:{data:'reference'}}]}]};
    const native=step3ImageBudget(image,true),rest=step3ImageBudget(image,false);
    return {exact:parsed.code===valid,native,restIdentity:rest===image,unchanged:!image.generationConfig.maxOutputTokens,contentsIdentity:native.contents===image.contents,limits:[supportedBudget(400,'max_tokens: 288000 > 64000, which is the maximum allowed',288000),supportedBudget(422,'max_tokens must be in range [1, 65536]',288000),supportedBudget(402,'max_tokens maximum 64000',288000)]};
  },valid);
  assert.ok(parserChecks.exact&&parserChecks.restIdentity&&parserChecks.unchanged&&parserChecks.contentsIdentity);assert.equal(parserChecks.native.generationConfig.maxOutputTokens,288000);assert.deepEqual(parserChecks.native.generationConfig.imageConfig,{aspectRatio:'3:2'});assert.deepEqual(parserChecks.limits,[64000,65536,null]);
  assert.deepEqual(errors,[]);
  console.log('PASS: all Step 3 SVG providers request SSE and 288000; native Hydrogen continuation, OAI/Anthropic streaming, UTF-8 packet splits, nested XML, reference preservation, explicit cap negotiation, interrupted/error rejection, and native-image budget with unchanged Images REST schema (synthetic responses; no paid calls).');
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
