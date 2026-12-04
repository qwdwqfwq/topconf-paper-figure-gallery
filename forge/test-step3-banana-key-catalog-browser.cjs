// Exercise the real Step 3 catalog with name-only key results; no inference calls.
const assert=require('node:assert/strict');
const path=require('node:path');
const http=require('node:http');
const {readFile}=require('node:fs/promises');
const {chromium}=require(process.env.REVISION_PLAYWRIGHT||'C:/Users/黎枭/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright-core');
(async()=>{
 let browser,server;
 try{
  const testRoot=path.resolve(process.env.BANANA_TEST_ROOT||path.join(__dirname,'..'));
  const types={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.json':'application/json','.css':'text/css'};
  server=http.createServer(async(req,res)=>{
   try{
    let pathname=decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname);if(pathname.endsWith('/'))pathname+='index.html';
    const filename=path.resolve(testRoot,'.'+pathname);
    if(!filename.startsWith(testRoot+path.sep)){res.writeHead(403);return res.end();}
    const bytes=await readFile(filename);res.writeHead(200,{'Content-Type':types[path.extname(filename)]||'application/octet-stream'});res.end(bytes);
   }catch{res.writeHead(404);res.end();}
  });await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin=`http://127.0.0.1:${server.address().port}`;
  browser=await chromium.launch({headless:true,...(process.env.REVISION_BUNDLED_BROWSER?{}:{executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'})});
  const page=await browser.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.route(origin+'/catalog-regression',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="zh-CN"><body><select id="model"></select><select id="analysis"></select><p id="status"></p></body></html>'}));
  await page.goto(origin+'/catalog-regression');
  const result=await page.evaluate(async()=>{
   const {createStep3ModelCatalog}=await import('/forge/step3-model-catalog.mjs');
   const banana='gemini-nano-banana-2.1',storage=new Map();
   let config={provider:'nonelinear',base:'https://api.nonelinear.com.cn/v1',proto:'openai',key:'fixture-key',mode:'image',chat:[],image:[],vision:[],snapshotAllowed:false};
   let offline=false,explicitChat=false,lang='zh-CN';
   const requests=[];
   const row=(id,modality)=>[id,'vendor','No','/','/','/','/','Yes','fixture','2026-12-04',modality];
   const fetchImpl=async(url,options)=>{
    requests.push({url:String(url),method:options?.method||'GET'});
    if(offline)throw new TypeError('fixture offline');
    if(new URL(url).pathname==='/pricing')return new Response('<script id="public-site-pricing-data" type="application/json">'+JSON.stringify({success:true,data:[{model_name:'Qwen-Image',supported_endpoint_types:['image-generation']}]})+'</script>');
    const data=new URL(url).pathname==='/models'
     ? {headers:Array(11).fill('column'),data:[row('Qwen-Image','image'),row('gpt-chat-fixture','LMM'),row('claude-chat-fixture','LMM'),...(explicitChat?[row(banana,'LLM')]:[])],total:explicitChat?4:3}
     : {data:[{id:banana},{id:'gpt-chat-fixture'},{id:'claude-chat-fixture'}]};
    return new Response(JSON.stringify(data),{headers:{'Content-Type':'application/json'}});
   };
   const catalog=createStep3ModelCatalog({select:document.querySelector('#model'),analysisSelect:document.querySelector('#analysis'),status:document.querySelector('#status'),readConfig:()=>config,readSaved:()=>config.mode==='image'?'Qwen-Image':'',
    kindOf:id=>/image/i.test(id)?'image':'chat',isVisualModel:id=>/chat-fixture/.test(id),fetchImpl,storage:{getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value)},language:()=>lang,transportOptions:{retries:0},autoRefreshMs:0});
   const snapshot=()=>({selected:document.querySelector('#model').value,options:[...document.querySelector('#model').options].map(option=>({value:option.value,label:option.textContent})),accepted:catalog.isImageModel(banana)});
   await catalog.refresh();const image=snapshot();
   lang='en';document.dispatchEvent(new Event('langchange'));await new Promise(resolve=>setTimeout(resolve,0));const translated=snapshot();
   config={...config,mode:'svg'};await catalog.refresh();const svg=snapshot();
   offline=true;config={...config,mode:'image'};await catalog.refresh();const cached=snapshot();
   offline=false;explicitChat=true;await catalog.refresh();const authoritative=snapshot();
   explicitChat=false;config={...config,provider:'infistar',base:'https://infistar.cc/v1'};await catalog.refresh();const infistar=snapshot();
   config={...config,provider:'custom',base:'https://fixture.invalid/v1',image:[banana]};await catalog.refresh();const custom=snapshot();
   catalog.dispose();return {image,translated,svg,cached,authoritative,infistar,custom,requests};
  });
  const banana='gemini-nano-banana-2.1';
  for(const name of ['image','translated','cached','infistar']){
   assert.deepEqual(result[name].options.find(option=>option.value===banana),{value:banana,label:banana+'（推荐）'},name);
   assert.equal(result[name].accepted,true,name+' generation validation');
   assert.equal(result[name].options[0].value,banana,name+' Banana is first');
   assert.equal(result[name].selected,'Qwen-Image',name+' saved selection is preserved');
  }
  assert.deepEqual(result.svg.options.map(option=>option.value).sort(),['claude-chat-fixture','gpt-chat-fixture']);
  assert.equal(result.authoritative.options.some(option=>option.value===banana),false,'explicit public modality retains priority');
  assert.equal(result.custom.accepted,false,'provider-specific aliases do not change custom providers');
  assert.ok(result.requests.every(request=>request.method==='GET'&&/\/(models|pricing)(\?|$)/.test(request.url)),'catalog requests only');
  assert.deepEqual(errors,[]);
  // Also exercise the current full page, including its Tencent URL rewrites.
  const app=await browser.newPage();app.on('pageerror',error=>errors.push(error.message));
  await app.route('**/*',async route=>{
   const url=new URL(route.request().url());
   if(url.pathname==='/providers/nonelinear/models'||(['nonelinear.com.cn','www.nonelinear.com.cn'].includes(url.hostname)&&url.pathname==='/models')){
    const row=(id,kind)=>[id,'vendor','No','/','/','/','/','Yes','fixture','2026-12-04',kind];
    return route.fulfill({json:{headers:Array(11).fill('column'),data:[row('Qwen-Image','image'),row('gpt-chat-fixture','LMM'),row('claude-chat-fixture','LMM')],total:3}});
   }
   if(url.pathname.endsWith('/models'))return route.fulfill({json:{data:[{id:banana},{id:'gpt-chat-fixture'},{id:'claude-chat-fixture'}]}});
   if(url.origin===origin)return route.continue();return route.abort('blockedbyclient');
  });
  await app.goto(origin+'/forge/',{waitUntil:'domcontentloaded'});
  await app.waitForFunction(()=>document.querySelector('#provider')?.options.length>1);
  await app.locator('#provider').selectOption('nonelinear');
  await app.locator('#modeTabs [data-mode="image"]').click();
  await app.locator('#key').fill('fixture-key-only');
  await app.waitForFunction(()=>[...document.querySelector('#model').options].some(option=>option.value==='gemini-nano-banana-2.1'&&option.textContent==='gemini-nano-banana-2.1（推荐）'));
  assert.equal(await app.locator('#model option').first().getAttribute('value'),banana,'full page Banana is first');
  await app.locator('#model').selectOption(banana);assert.equal(await app.locator('#model').inputValue(),banana);
  await app.locator('#modeTabs [data-mode="svg"]').click();
  await app.waitForFunction(()=>document.querySelector('#step3CatalogStatus').textContent.includes('已合并当前 Key'));
  const chatOptions=await app.locator('#model option').evaluateAll(options=>options.map(option=>option.value));
  assert.ok(!chatOptions.includes(banana));
  assert.ok(chatOptions.includes('gpt-chat-fixture')&&chatOptions.includes('claude-chat-fixture'));
  assert.deepEqual(errors,[]);
  console.log('PASS Step 3 name-only banana: image classification, Banana first, saved selection, recommendation, raw model ID, SVG exclusion, language rerender, offline key cache, official metadata priority, Infistar and custom isolation; no inference calls');
 }finally{if(browser)await browser.close();if(server)await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
