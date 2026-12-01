const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require(process.env.REVISION_PLAYWRIGHT||'C:/Users/黎枭/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright-core');
(async()=>{
 const root=process.env.PROVIDER_OPTIONS_TEST_ROOT||__dirname;
 const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
 const start=html.indexOf('function initProviders(){');
 const end=html.indexOf('function restoreProviderState(',start);
 assert.ok(start>0&&end>start);
 const init=html.slice(start,end);
 const browser=await chromium.launch({headless:true,...(process.env.REVISION_BUNDLED_BROWSER?{}:{executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'})});
 try{
  for(const saved of [null,'infistar','nonelinear','oai']){
   const page=await browser.newPage();
   await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><select id="provider"></select>'}));
   await page.goto('http://provider-options.test/');
   await page.evaluate(saved=>{
    localStorage.setItem('figgal.lang','zh');
    localStorage.setItem('ff_key_oai','historical-key');
    if(saved!==null)localStorage.setItem('ff_provider',saved);
    window.MAN={providers:{oai:{label:'OpenAI'},sf:{},claude:{},custom:{}}};
    window.$=s=>document.querySelector(s);
    window.option=value=>{const o=document.createElement('option');o.value=value;return o;};
    window.refsText=(zh,en)=>GAL_I18N.lang==='zh'?zh:en;
    window.tt=k=>GAL_I18N.t(k);
    window.restoreProviderState=p=>{window.restored=p;};
    window.populateParserModels=()=>{};
   },saved);
   await page.addScriptTag({content:fs.readFileSync(path.join(root,'i18n.js'),'utf8')});
   await page.addScriptTag({content:fs.readFileSync(path.join(root,'i18n_forge.js'),'utf8')});
   await page.addScriptTag({content:init+';initProviders();'});
   const report=()=>page.evaluate(()=>({options:[...$('#provider').options].filter(o=>!o.hidden).map(o=>[o.value,o.textContent]),value:$('#provider').value,restored:window.restored,key:localStorage.getItem('ff_key_oai')}));
   const expected=saved===null?'infistar':saved==='oai'?'':saved;
   assert.deepEqual(await report(),{options:[['infistar','Infistar 无限星河（api聚合几十家模型）'],['nonelinear','非线智能 NoneLinear（api聚合几十家模型）']],value:expected,restored:expected,key:'historical-key'});
   await page.evaluate(()=>GAL_I18N.setLang('en'));
   assert.deepEqual((await report()).options,[['infistar','Infistar (API access to dozens of models)'],['nonelinear','NoneLinear (API access to dozens of models)']]);
   await page.evaluate(()=>GAL_I18N.setLang('zh'));
   assert.equal((await report()).value,expected);
   await page.close();
  }
  console.log('Provider dropdown: two options, exact labels, language switching and historical OpenAI selection passed in Chromium.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
