// Actual page and image decoding, intercepted provider responses; no paid calls.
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
  for(const locale of ['zh-CN','en-US']){
   const context=await browser.newContext({locale,serviceWorkers:'block'}),page=await context.newPage();
   const calls=[],errors=[],unexpected=[];let resultImage='';
   page.on('pageerror',e=>errors.push(e.message));
   await context.addInitScript(()=>{localStorage.setItem('ff_model_nonelinear','Qwen-Image');localStorage.setItem('ff_image_resolution','4K');});
   await page.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.hostname==='analysis.topconf-paper-figure-gallery.cn'&&url.pathname.startsWith('/initial/jobs/')){
     if(req.method()==='PUT'){calls.push(req.postDataJSON());return route.fulfill({json:{state:'succeeded'}});}
     if(url.pathname.endsWith('/result'))return route.fulfill({json:{ok:true,status:200,text:JSON.stringify({data:[{b64_json:resultImage}]}),usedReferences:true}});
     unexpected.push(req.method()+' '+url.pathname);return route.abort();
    }
    if(url.pathname.endsWith('/models')){
     if(url.pathname.includes('/providers/')||['nonelinear.com.cn','www.nonelinear.com.cn'].includes(url.hostname)){
      const row=(id,kind)=>[id,'vendor','No','/','/','/','/','Yes','','2026-12-11',kind];
      const rows=[row('Qwen-Image','image'),row('Qwen-Image-Edit','image'),row('doubao-seedream-4-5-251128','image'),row('Doubao-Seedream-5.0-lite','image'),row('qwen3-vl-32b-instruct','LMM')];
      return route.fulfill({json:{headers:Array(11).fill('column'),total:rows.length,data:rows}});
     }
     return route.fulfill({json:{data:[{id:'qwen-image-2.0'},{id:'qwen-image-3.0-pro'}]}});
    }
    if(url.origin===origin&&url.pathname==='/forge/'){
     const response=await route.fetch();let html=await response.text();
     const injected='window.FF_NONELINEAR_BASE='+JSON.stringify(origin+'/api/nonelinear/v1');assert.ok(html.includes(injected));
     html=html.replace(injected,'window.FF_NONELINEAR_BASE="https://analysis.topconf-paper-figure-gallery.cn/v1"');
     const anchor='window.__ffReconstruct = () => runReconstruction();';assert.ok(html.includes(anchor));
     html=html.replace(anchor,anchor+`
      window.__domestic={
       refresh:()=>step3Catalog().refresh(),
       async generate(model,resolution){
        await revisionGallery.ready;revisionGallery.canGenerate=()=>true;
        revisionGallery.addInitial=async value=>{window.__accepted={width:value.width,height:value.height,route:value.route};throw Error('STEP3_ACCEPTED');};
        uploadedRefs.set('fixture1',{image:'images/reference-a.png'});uploadedRefs.set('fixture2',{image:'images/reference-b.png'});
        $('#imageResolution').add(new Option(resolution,resolution));$('#imageResolution').value=resolution;
        try{await genOaiImage('https://analysis.topconf-paper-figure-gallery.cn/v1',model,'fixture-key','A scientific method with two modules.','nonelinear',['fixture1','fixture2'],'');return '';}
        catch(e){return e.message;}
       }
      };`);
     return route.fulfill({response,body:html});
    }
    if(url.origin===origin)return route.continue();
    if(['POST','PUT'].includes(req.method()))unexpected.push(req.method()+' '+url.hostname+url.pathname);
    return route.abort();
   });
   await page.goto(origin+'/forge/');await page.waitForFunction(()=>window.__domestic&&document.querySelector('#provider option[value="nonelinear"]'));
   await page.locator('#provider').selectOption('nonelinear');await page.locator('#modeTabs [data-mode="image"]').click();
   await page.locator('#key').fill('fixture-key');await page.evaluate(()=>window.__domestic.refresh());
   const values=id=>page.locator(`#${id} option`).evaluateAll(os=>os.map(o=>o.value).filter(Boolean));
   const models=await values('model');assert.ok(models.includes('qwen-image-2.0'));assert.ok(models.includes('qwen-image-3.0-pro'));
   assert.ok(!models.includes('Qwen-Image'));assert.ok(!models.includes('Qwen-Image-Edit'));assert.notEqual(await page.locator('#model').inputValue(),'Qwen-Image');
   await page.locator('#figureRatio').selectOption('16:9');await page.locator('#model').selectOption('qwen-image-2.0');
   assert.deepEqual(await values('imageResolution'),['1K','2K']);
   assert.notEqual(await page.locator('#imageResolution').inputValue(),'4K');
   const before=calls.length,error=await page.evaluate(()=>window.__domestic.generate('qwen-image-2.0','4K'));
   assert.match(error,locale==='zh-CN'?/不支持.*4K/:/does not support.*4K/);assert.equal(calls.length,before);
   for(const [model,resolution,size] of [['qwen-image-2.0','2K','2048*1152'],['qwen-image-3.0-pro','2K','2048*1152'],['doubao-seedream-4-5-251128','4K','5504x3040']]){
    await page.locator('#model').selectOption(model);
    const [width,height]=size.split(/[x*]/).map(Number);
    resultImage=await page.evaluate(({width,height})=>{const c=document.createElement('canvas');c.width=width;c.height=height;return c.toDataURL('image/png').split(',')[1];},{width,height});
    const count=calls.length;
    assert.equal(await page.evaluate(({model,resolution})=>window.__domestic.generate(model,resolution),{model,resolution}),'STEP3_ACCEPTED');
    assert.equal(calls.length,count+1);const call=calls.at(-1);
    assert.equal(call.url,'https://analysis.topconf-paper-figure-gallery.cn/v1/images/generations');assert.equal(call.usedReferences,true);
    assert.equal(call.body.model,model);assert.equal(call.body.size,size);assert.equal(call.body.aspect_ratio,undefined);assert.equal(call.body.image.length,2);
    for(const ref of call.body.image)assert.match(ref,/^https:\/\//);
    assert.deepEqual(await page.evaluate(()=>({width:window.__accepted.width,height:window.__accepted.height})),{width,height});
   }
   await page.locator('#model').selectOption('Doubao-Seedream-5.0-lite');assert.deepEqual(await values('imageResolution'),['2K']);
   assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
   console.log('PASS '+locale+': domestic catalog/key merge, old Qwen/4K blocked, 2 reference images, Qwen 2/3 and Seedream native image decoding/acceptance, one submission per generation');
   await context.close();
  }
 }finally{if(browser)await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
