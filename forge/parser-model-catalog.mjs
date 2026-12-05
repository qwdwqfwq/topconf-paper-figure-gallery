// Parser discovery only. Generation/reconstruction transports remain independent.
import {nonelinearCatalog} from './parser-nonelinear-catalog.mjs?v=20261114';
import {officialCatalogUrls,fetchOfficialCatalog} from './step3-official-catalog.mjs';
import {createModelListDisplay} from './model-list-display.mjs';

export function normalizeModels(body){
  const rows=body?.data??body?.models;
  if(!Array.isArray(rows))throw new Error('schema');
  const models=[...new Set(rows.map(row=>typeof row==='string'?row:row?.id||row?.model||row?.name)
    .filter(id=>typeof id==='string'&&id.trim()).map(id=>id.trim()))];
  if(!models.length)throw new Error('empty');
  return models;
}

export async function fetchParserCatalog(config,{fetchImpl=globalThis.fetch,timeoutMs=8000,retries=1,delayMs=400}={}){
  let error='network';
  for(let attempt=0;attempt<=retries;attempt++){
    const controller=new AbortController();let timer;
    try{
      const request=(async()=>{
        const anthropic=config.proto==='anthropic';
        const response=await fetchImpl(config.base.replace(/\/+$/,'')+(anthropic?'/v1/models':'/models'),{
          headers:anthropic?{'x-api-key':config.key,'anthropic-version':'2023-06-01','anthropic-dangerous-direct-browser-access':'true'}:{Authorization:'Bearer '+config.key},
          signal:controller.signal,cache:'no-store'
        });
        if(!response.ok)throw new Error('http-'+response.status);
        return normalizeModels(await response.json());
      })();
      const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(new Error('timeout'));},timeoutMs);});
      return {ok:true,list:await Promise.race([request,deadline]),error:null};
    }catch(e){
      error=controller.signal.aborted?'timeout':/^http-\d+$|^schema$|^empty$/.test(e.message)?e.message:'network';
      if(/^http-4\d\d$/.test(error)&&error!=='http-429')break;
      if(error==='schema'||error==='empty')break;
    }finally{clearTimeout(timer);}
    if(attempt<retries)await new Promise(resolve=>setTimeout(resolve,delayMs*(attempt+1)));
  }
  return {ok:false,list:[],error};
}

const messages={
  timeout:['请求超时','Request timed out'],network:['网络或跨域请求失败','Network or CORS request failed'],
  schema:['服务商返回的目录格式异常','Unexpected catalog format'],empty:['服务商返回空目录','Provider returned an empty catalog'],
  'http-401':['Key 无效或已过期（HTTP 401）','Invalid or expired key (HTTP 401)'],
  'http-403':['Key 无权读取目录（HTTP 403）','Key cannot read the catalog (HTTP 403)'],
  'http-429':['服务商限流（HTTP 429）','Provider rate limit (HTTP 429)']
};

export function createParserModelCatalog({select,status,readConfig,readSaved,isParserModel,onLiveModels=()=>{},
  storage=globalThis.localStorage,fetchImpl=globalThis.fetch,transportOptions={},debounceMs=650,
  language=()=>document.documentElement.lang,now=()=>Date.now(),autoRefreshMs=300000,retryMs=2000}){
  let revision=0,scheduled,lastIdentity='',state,lastRefresh=0,officialKinds={},retryTimer,retryAttempt=0,failedOfficial=false,disposed=false;
  const display=createModelListDisplay(select,language);
  const inflight=new Map();
  const text=(zh,en)=>String(language()).startsWith('en')?en:zh;
  const identity=c=>JSON.stringify([c.provider,c.base,c.proto,c.key]); // Memory only; never persisted.
  const current=(id,version)=>!disposed&&version===revision&&identity(readConfig())===id;
  const parserList=list=>[...new Set(list.filter(id=>Object.hasOwn(officialKinds,id)?officialKinds[id]==='chat':isParserModel(id)))];
  const cacheKey=async id=>{
    if(!globalThis.crypto?.subtle)return null;
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(id));
    return 'ff_parser_catalog_v1_'+Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('');
  };
  function draw(config,list,source,message){
    const supported=['nonelinear','infistar'].includes(config.provider);
    const preferred=[lastIdentity===identity(config)?select.value:'',readSaved(config.provider),...(config.defaults||[])];
    lastIdentity=identity(config);
    const selected=preferred.find(id=>id&&(list.includes(id)||(supported&&parserList([id]).length)))||list[0]||'';
    display.render({models:list,selected,source,enabled:supported,scope:JSON.stringify([config.provider,config.base]),
      placeholder:config.placeholder||text('未获取到解析模型，请重试','No parser models; please retry')});
    status.textContent=message;status.dataset.catalogSource=state?.source||'defaults';
  }
  const permissionNote=()=>text('目录不代表当前 Key 的调用权限。','The catalog does not confirm this key’s inference access.');
  function render(config,source,list,message){
    state={config,source,list,message};draw(config,list,source,message);
  }
  function initial(config){
    const bundled=config.snapshotAllowed?parserList(nonelinearCatalog.models):[];
    return {
      list:bundled.length?bundled:parserList(config.defaults||[]),
      source:bundled.length?text(`内置目录（${nonelinearCatalog.updated}，非实时）`,`Bundled catalog (${nonelinearCatalog.updated}, not live)`):text('预设模型','Preset models')
    };
  }
  async function refreshOfficial(config,id,version){
    // Step 1 owns this cache; never change the shared Step 3 catalog cache.
    const fallback=initial(config),publicKey=config.provider==='nonelinear'?'ff_parser_official_v2_nonelinear':'ff_step3_official_v1_'+config.provider;
    let publicResult,keyResult,publicCache,keyCache,fingerprint;
    const valid=cache=>cache&&now()-cache.updated>=0&&now()-cache.updated<24*60*60*1000;
    try{
      const cached=JSON.parse(storage.getItem(publicKey)||'null');
      if(valid(cached))publicCache={list:normalizeModels({data:cached.models}),kinds:cached.kinds||{}};
    }catch{}
    try{
      fingerprint=config.key?await cacheKey(id):null;
      const cached=JSON.parse(fingerprint&&storage.getItem(fingerprint)||'null');
      if(valid(cached))keyCache={list:normalizeModels({data:cached.models})};
    }catch{}
    const overseas=id=>/^(gpt|claude|gemini)(?:-|\d)/i.test(id);
    const retryableKey=result=>result?.ok===false&&(['network','timeout','http-429'].includes(result.error)||/^http-5\d\d$/.test(result.error));
    function keyMessage(){
      if(config.provider!=='nonelinear')return '';
      if(!config.key)return text('公开目录未必包含 GPT / Claude / Gemini；填写有效 Key 后读取该 Key 的目录。','The public catalog may omit GPT / Claude / Gemini; enter a valid key to load its catalog.');
      if(keyResult===undefined)return text('正在读取当前 Key 目录，补充 GPT / Claude / Gemini…','Loading this key’s catalog for GPT / Claude / Gemini…');
      if(!keyResult.ok){
        const error=keyResult.error,reason=messages[error]||[error?.startsWith('http-')?'服务商错误（HTTP '+error.slice(5)+'）':'目录刷新失败',error?.startsWith('http-')?'Provider error (HTTP '+error.slice(5)+')':'Catalog refresh failed'];
        return text('Key 目录读取失败：','Key catalog failed: ')+text(...reason)+'。'+
          (keyCache?text('当前 Key 模型来自缓存，非实时。','Key models shown are cached, not live. '):text('仅显示公开目录或预设模型，尚未取得当前 Key 的完整目录。','Only the public catalog or presets are shown; this key’s full catalog has not been loaded. '))+
          (retryableKey(keyResult)&&retryMs>0?text('将自动重试。','Retrying automatically.'):text('请检查 Key 或服务商权限后重试。','Check the key or provider permissions, then retry.'));
      }
      const count=parserList(keyResult.list).filter(overseas).length;
      return count?text(`当前 Key 目录返回 ${count} 个 GPT / Claude / Gemini 模型。`,`This key’s catalog returned ${count} GPT / Claude / Gemini models.`):
        text('当前 Key 返回的目录不含 GPT / Claude / Gemini；需向服务商核对该 Key 的目录及权限。','This key’s catalog contains no GPT / Claude / Gemini; ask the provider to check its catalog and permissions.');
    }
    function show(){
      if(!current(id,version))return;
      const published=publicResult?.ok?publicResult:publicCache,permitted=keyResult?.ok?keyResult:keyCache;
      officialKinds=published?.kinds||{};
      const list=parserList([...(published?.list||[]),...(permitted?.list||[])]);
      const source=publicResult?.ok?(keyResult?.ok?text('官网实时目录 + Key 目录','Live official catalog + key catalog'):
        keyCache?text('官网实时目录 + Key 缓存','Live official catalog + cached key catalog'):text('官网实时目录','Live official catalog')):
        publicCache?text('官网缓存（非实时）','Official cache (not live)'):
        keyResult?.ok?text('Key 实时目录','Live key catalog'):keyCache?text('Key 缓存（非实时）','Key cache (not live)'):fallback.source;
      const message=publicResult?.ok?text(`已同步官网最新目录：${list.length} 个解析模型。`,`Official catalog synchronized: ${list.length} parser models.`):
        publicResult?(config.provider==='nonelinear'?text('官网目录暂时无法读取，显示缓存或预设模型；将自动重试，网络恢复后自动同步。','Official catalog unavailable; showing cached models or presets. Retrying automatically and when connectivity returns.'):
          text('官网目录暂时无法读取，显示上次目录或预设模型。','Official catalog unavailable; showing the last catalog or presets.')):
        text('正在同步官网最新目录…','Synchronizing the official catalog…');
      render(config,source,list.length?list:fallback.list,[message,keyMessage(),permissionNote()].filter(Boolean).join(' '));
    }
    if(!current(id,version))return;
    show();
    async function publicCatalog(){
      const timeoutMs=transportOptions.officialTimeoutMs||6000;
      if(config.provider!=='nonelinear')return fetchOfficialCatalog(config,{fetchImpl,timeoutMs});
      const relay='https://analysis.topconf-paper-figure-gallery.cn/providers/';
      // The official API currently allows CORS only from its own website. The
      // existing gallery relay forwards these public GETs without credentials.
      const metadata=fetchOfficialCatalog(config,{timeoutMs,fetchImpl:(url,options)=>{
        const target=new URL(url);
        return fetchImpl(target.hostname==='nonelinear.com.cn'?relay+'nonelinear/models'+target.search:url,options);
      }});
      const api=(async()=>{
        for(const url of [relay+'nonelinear-api/v1/models','https://api.nonelinear.com.cn/v1/models']){
          const controller=new AbortController();let timer;
          try{
            const work=(async()=>{
              const response=await fetchImpl(url,{method:'GET',credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',signal:controller.signal});
              if(!response.ok)throw new Error('http-'+response.status);
              return normalizeModels(await response.json());
            })();
            const list=await Promise.race([work,new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(new Error('timeout'));},timeoutMs);})]);
            return {ok:true,list};
          }catch{}finally{clearTimeout(timer);}
        }
        return {ok:false};
      })();
      const [models,details]=await Promise.all([api,metadata]);
      if(!models.ok)return details;
      // API membership is authoritative; use the website's modality and order
      // so image/audio models stay out of this paper parser's selector.
      const available=new Set(models.list);
      return {ok:true,list:[...new Set([...(details.ok?details.list:[]).filter(name=>available.has(name)),...models.list])],
        kinds:details.ok?details.kinds:publicCache?.kinds||{}};
    }
    await Promise.all([
      publicCatalog().then(result=>{
        if(!current(id,version))return;
        publicResult=result;
        if(result.ok)try{storage.setItem(publicKey,JSON.stringify({updated:now(),models:result.list,kinds:result.kinds,visual:result.visual}));}catch{}
        show();
      }),
      (config.key?fetchParserCatalog(config,{fetchImpl,...transportOptions}):Promise.resolve(null)).then(result=>{
        if(!current(id,version))return;
        keyResult=result;
        if(result?.ok){onLiveModels(result.list);try{if(fingerprint)storage.setItem(fingerprint,JSON.stringify({updated:now(),models:result.list}));}catch{}}
        show();
      })
    ]);
    if(current(id,version)&&config.provider==='nonelinear'){
      failedOfficial=!publicResult.ok||keyResult?.ok===false;
      if(!failedOfficial)retryAttempt=0;
      else if(retryMs>0&&(!publicResult.ok||retryableKey(keyResult))){
        retryTimer=setTimeout(()=>{if(current(id,version)&&globalThis.document?.visibilityState!=='hidden')refresh();},Math.min(retryMs*2**Math.min(retryAttempt++,5),60000));
        retryTimer?.unref?.();
      }
    }
  }
  async function refresh(){
    if(disposed)return;
    clearTimeout(scheduled);clearTimeout(retryTimer);
    const version=++revision,config=readConfig(),id=identity(config);lastRefresh=now();officialKinds={};
    onLiveModels(null);
    const initialState=initial(config);
    let fallback=initialState.list,source=initialState.source;
    const loading=config.key?text('正在刷新解析模型…','Refreshing parser models…'):text('填写 Key 后自动刷新实时目录。','Enter a key to refresh the live catalog automatically.');
    render(config,source,fallback,loading+' '+permissionNote());
    if(officialCatalogUrls(config).length)return refreshOfficial(config,id,version);
    if(!config.provider||config.provider==='custom'||!config.key||!config.base)return;
    let fingerprint;
    try{
      fingerprint=await cacheKey(id);
      const cached=JSON.parse(fingerprint&&storage.getItem(fingerprint)||'null');
      if(cached&&now()-cached.updated>=0&&now()-cached.updated<24*60*60*1000){
        const cachedList=parserList(normalizeModels({data:cached.models}));
        if(cachedList.length&&current(id,version)){
          fallback=cachedList;source=text('上次成功目录（非实时）','Last successful catalog (not live)');
          render(config,source,fallback,loading+' '+permissionNote());
        }
      }
    }catch{} // Storage is optional, including private browsing and quota failures.
    if(!current(id,version))return;
    let pending=inflight.get(id);
    if(!pending){pending=fetchParserCatalog(config,{fetchImpl,...transportOptions});inflight.set(id,pending);pending.finally(()=>{if(inflight.get(id)===pending)inflight.delete(id);});}
    const result=await pending;
    if(!current(id,version))return;
    const online=parserList(result.list);
    if(result.ok&&online.length){
      const label=text('服务商实时目录','Live provider catalog');
      render(config,label,online,text(`已刷新 ${online.length} 个解析模型。`,`Refreshed ${online.length} parser models.`)+' '+permissionNote());
      onLiveModels(result.list);
      try{if(fingerprint)storage.setItem(fingerprint,JSON.stringify({updated:now(),models:result.list}));}catch{}
    }else{
      const error=result.ok?'empty':result.error;
      const reason=messages[error]||[error?.startsWith('http-')?'服务商错误（HTTP '+error.slice(5)+'）':'目录刷新失败',error?.startsWith('http-')?'Provider error (HTTP '+error.slice(5)+')':'Catalog refresh failed'];
      render(config,source,fallback,text(...reason)+'。'+text('当前显示'+source+'；可点击“刷新模型列表”重试。',' Showing '+source+'; click “Refresh models” to retry.')+' '+permissionNote());
    }
  }
  const checkFreshness=()=>{if(!disposed&&globalThis.document?.visibilityState!=='hidden'&&officialCatalogUrls(readConfig()).length&&(failedOfficial||now()-lastRefresh>=60000))refresh();};
  const online=()=>{if(!disposed&&readConfig().provider==='nonelinear'&&officialCatalogUrls(readConfig()).length)refresh();};
  const timer=autoRefreshMs>0?setInterval(checkFreshness,autoRefreshMs):null;
  timer?.unref?.();
  globalThis.addEventListener?.('focus',checkFreshness);
  globalThis.addEventListener?.('online',online);
  globalThis.document?.addEventListener('visibilitychange',checkFreshness);
  return {
    refresh,
    dispose(){disposed=true;++revision;display.dispose();clearTimeout(scheduled);clearTimeout(retryTimer);clearInterval(timer);globalThis.removeEventListener?.('focus',checkFreshness);globalThis.removeEventListener?.('online',online);globalThis.document?.removeEventListener('visibilitychange',checkFreshness);},
    schedule(){
      if(disposed)return;
      ++revision;clearTimeout(scheduled);clearTimeout(retryTimer);retryAttempt=0;failedOfficial=false;onLiveModels(null);officialKinds={};
      const config=readConfig(),preview=initial(config);
      render(config,preview.source,preview.list,text('设置已更新，即将刷新解析模型…','Settings updated; refreshing parser models shortly…')+' '+permissionNote());
      scheduled=setTimeout(refresh,debounceMs);
    },
    getState:()=>state
  };
}
