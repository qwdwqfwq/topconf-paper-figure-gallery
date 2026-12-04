// Full-page integration: retry, filters, rendering, preview cancellation and errors.
const assert=require('node:assert/strict');
const path=require('node:path');
const http=require('node:http');
const {readFile}=require('node:fs/promises');
const {chromium}=require(process.env.REVISION_PLAYWRIGHT||'C:/Users/黎枭/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright-core');
(async()=>{
 let browser,server;
 try{
  const root=path.resolve(process.env.RETRIEVAL_TEST_ROOT||path.join(__dirname,'..'));
  const types={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.json':'application/json','.css':'text/css'};
  server=http.createServer(async(req,res)=>{
   try{
    let name=decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname);if(name.endsWith('/'))name+='index.html';
    const file=path.resolve(root,'.'+name);if(!file.startsWith(root+path.sep)){res.writeHead(403);return res.end();}
    const bytes=await readFile(file);res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream'});res.end(bytes);
   }catch{res.writeHead(404);res.end();}
  });await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin=`http://127.0.0.1:${server.address().port}`;
  browser=await chromium.launch({headless:true,...(process.env.REVISION_BUNDLED_BROWSER?{}:{executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'})});
  const page=await browser.newPage(),errors=[],heavy=[],searches=[],similar=[];
  page.on('pageerror',e=>errors.push(e.message));
  const ids=['fixture-a','fixture-b','fixture-c'];
  const figs=ids.map((id,i)=>({id,title:'Retrieval fixture '+id,venue:'iclr',year:2024,tier:'oral',pattern:'architecture',image:'fixture-image.svg',paper:''}));
  const catalog={version:'fixture-v1',N:3,ids,figs};
  let catalogs=0,failSearch=0,holdSimilar=null,slowSimilar=false;
  const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'Content-Type','Access-Control-Allow-Methods':'GET, POST, OPTIONS'};
  await page.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url());
   if(/\.onnx|\.wasm|(?:image|text)_emb\.bin|bm25\.json|retrieval-worker|transformers/.test(url.href))heavy.push(url.href);
   if(url.pathname.startsWith('/api/retrieval/v1/')){
    if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
    const reply=(json,status=200)=>route.fulfill({status,headers,json});
    if(url.pathname.endsWith('/catalog'))return ++catalogs===1?reply({error:'busy'},503):reply(catalog);
    const body=req.postDataJSON();assert.equal(body.version,catalog.version);
    if(url.pathname.endsWith('/search')){
     searches.push(body);if(failSearch)return reply({error:failSearch===409?'version':'busy'},failSearch);
     const order=body.query?[1,0,2]:[0,1,2];
     return reply({version:catalog.version,total:3,items:order.map(i=>({id:ids[i],i,score:95-i,reason:'fixture rank'}))});
    }
    if(url.pathname.endsWith('/similar')){
     similar.push(body);if(slowSimilar)await new Promise(resolve=>holdSimilar=resolve);
     const i=body.id===ids[0]?1:0;
     return reply({version:catalog.version,items:[{id:ids[i],i,score:88}]});
    }
    throw new Error('Unexpected retrieval endpoint');
   }
   if(url.pathname==='/fixture-image.svg')return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="30" height="20"/>'});
   if(url.origin===origin)return route.continue();
   return route.abort('blockedbyclient');
  });
  await page.goto(origin+'/forge/',{waitUntil:'domcontentloaded'});
  await page.locator('#bootRetry').waitFor({state:'visible'});
  assert.ok((await page.locator('#bootText').textContent()).includes('重试'));
  await page.locator('#bootRetry').click();
  await page.waitForFunction(()=>document.querySelector('#bootBanner').hidden);
  await page.locator('#searchBtn').click();
  await page.waitForFunction(()=>document.querySelectorAll('#grid .rc').length===3);
  assert.deepEqual(await page.locator('#grid .rc').evaluateAll(els=>els.map(e=>e.dataset.id)),ids);
  assert.equal(searches[0].query,'');assert.equal(searches[0].limit,3);
  await page.locator('#paper').fill('diffusion robot fixture');
  await page.locator('#venue').selectOption('iclr');await page.locator('#year').selectOption('2024');
  await page.locator('#tier').selectOption('oral');await page.locator('#pattern').selectOption('architecture');
  await page.locator('#searchBtn').click();
  await page.waitForFunction(()=>document.querySelector('#grid .rc')?.dataset.id==='fixture-b');
  assert.deepEqual(searches.at(-1).filters,{venue:'iclr',year:'2024',tier:'oral',pattern:'architecture'});
  assert.equal(searches.at(-1).query,'diffusion robot fixture');
  await page.locator('#grid .rc-preview').first().click();
  await page.locator('#forgeLbSimilar .sim-item').waitFor();
  assert.deepEqual(similar.at(-1).allowedIds,['fixture-b','fixture-a','fixture-c']);
  await page.locator('#forgeLbSimilar .sim-item').click();
  await page.waitForFunction(()=>document.querySelector('#forgeLbTitle').textContent==='Retrieval fixture fixture-a');
  await page.locator('#forgeLbClose').click();
  slowSimilar=true;
  await page.locator('#grid .rc-preview').first().click();
  await page.waitForFunction(()=>!document.querySelector('#forgeLightbox').hidden);
  while(!holdSimilar)await new Promise(resolve=>setTimeout(resolve,10));
  await page.locator('#forgeLbClose').click();holdSimilar();
  await page.waitForTimeout(100);
  assert.equal(await page.locator('#forgeLightbox').evaluate(el=>el.hidden),true);
  assert.equal(await page.locator('#forgeLbSimilar').evaluate(el=>el.hidden),true);
  slowSimilar=false;
  for(const status of [409,503]){
   failSearch=status;await page.locator('#searchBtn').click();
   await page.waitForFunction(()=>!document.querySelector('#searchBtn').disabled);
   assert.equal(await page.locator('#grid .rc').count(),3,'failed query retains existing results');
  }
  assert.deepEqual(heavy,[],'no browser model, embedding, BM25 or WASM requests');assert.deepEqual(errors,[]);
  console.log('PASS full-page server retrieval: initialization retry, browse, semantic query/filter payload, ranked metadata, similar results, preview cancellation, 409/503 recovery, no model downloads or page errors');
 }finally{if(browser)await browser.close();if(server)await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
