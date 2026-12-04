// The user authorised only Step 1 retrieval and its lightbox request lifecycle.
// All text outside these exact ranges is copied verbatim, including Steps 3/4.
import assert from 'node:assert/strict';
const boot=`const retrievalClient=new RetrievalClient({base:'https://topconf-paper-figure-gallery.cn/api/retrieval/v1'});
let bootError=null;
let bootStatus={phase:'core-loading'};
let bootClock=null;
let bootStarted=Date.now();
let bootPromise=null;
const bootWords=(zh,en)=>GAL_I18N.lang==='en'?en:zh;
function renderBootStatus(){
  const busy=bootStatus.phase==='core-loading';
  $('#bootBanner').hidden=bootStatus.phase==='ready';
  $('#bootSpin').hidden=!busy;
  $('#bootRetry').hidden=busy||bootStatus.phase==='ready';
  $('#bootRetry').textContent=bootWords('重试检索初始化','Retry retrieval');
  let text=busy?bootWords('正在连接检索服务，无需下载模型','Connecting to search; no model download needed'):bootWords('检索服务连接失败，请检查网络后重试','Search connection failed. Check your connection and retry');
  if(busy)text+=' · '+Math.floor((Date.now()-bootStarted)/1000)+'s';
  if(bootStatus.error)text+=' · '+bootStatus.error.message;
  $('#bootText').textContent=text;
}
function onBootState(s){
  if(s.phase!==bootStatus.phase)bootStarted=Date.now();
  bootStatus=s;bootError=s.phase==='core-error'?s.error:null;
  clearInterval(bootClock);bootClock=null;
  if(s.phase==='core-loading')bootClock=setInterval(renderBootStatus,1000);
  renderBootStatus();
}
async function boot(){
  if(bootStatus.phase==='ready')return;
  if(bootPromise)return bootPromise;
  onBootState({phase:'core-loading'});
  bootPromise=(async()=>{
    try{
      const catalog=await retrievalClient.load();
      data={figs:catalog.figs,ids:catalog.ids,N:catalog.N};
      onBootState({phase:'ready'});
    }catch(error){onBootState({phase:'core-error',error});}
    finally{bootPromise=null;}
  })();
  return bootPromise;
}
$('#bootRetry').onclick=()=>boot();
window.addEventListener('langchange',renderBootStatus);

/* ---------------- search (Tencent CPU CLIP, no browser model) ---------------- */
let searchRequest=null;
async function search(){
  await boot();
  if(bootError)throw bootError;
  searchRequest?.abort();
  const request=new AbortController();searchRequest=request;
  const q=$('#paper').value.trim();
  const filters={venue:$('#venue').value,year:$('#year').value,tier:$('#tier').value,pattern:$('#pattern').value};
  try{
    const response=await retrievalClient.search({query:q,filters,signal:request.signal});
    if(request.signal.aborted||searchRequest!==request)return;
    if(response.version!==retrievalClient.catalog.version)throw new Error(bootWords('画廊索引已更新，请刷新页面。','Gallery index changed. Please refresh.'));
    const next=response.items.map(x=>{
      const f=data.figs[x.i];
      if(!f||f.id!==x.id)throw new Error(bootWords('检索结果版本不匹配，请刷新页面。','Search result version mismatch. Please refresh.'));
      return {...f,matchScore:q?x.score:null,matchReason:x.reason||''};
    });
    similarRequest?.abort();
    renderGrid(next);
  }catch(error){if(!request.signal.aborted)throw error;}
  finally{if(searchRequest===request)searchRequest=null;}
}


`;
const similar=`/* Similar figures are computed on Tencent, restricted to this search. */
const SIMILAR_COUNT = 6;
let similarRequest=null;
async function renderSimilarFigures(f){
  similarRequest?.abort();
  const request=new AbortController();similarRequest=request;
  const box=$('#forgeLbSimilar');
  if(!box)return;
  box.hidden=true;box.innerHTML='';
  try{
    const response=await retrievalClient.similar({id:f.id,allowedIds:results.map(r=>r.id),limit:SIMILAR_COUNT,signal:request.signal});
    if(request.signal.aborted||similarRequest!==request||forgeLb.hidden||results[forgeLbIndex]?.id!==f.id)return;
    const allowed=new Set(results.map(r=>r.id));
    const list=response.items.map(x=>data.figs[x.i]).filter(g=>g&&allowed.has(g.id)&&g.id!==f.id);
    if(!list.length)return;
    box.hidden=false;
    box.innerHTML='<span class="sim-label">'+tt('lb.similar')+'</span>'+list.map(function(g){
      return '<button type="button" class="sim-item" data-id="'+esc(g.id)+'" title="'+esc(g.title)+'">'+
             '<img src="../'+esc(g.image)+'" alt="" loading="lazy"><span class="sim-meta">'+esc(g.venue.toUpperCase())+' '+g.year+'</span></button>';
    }).join('');
  }catch(error){if(similarRequest===request){box.hidden=true;box.innerHTML='';}}
  finally{if(similarRequest===request)similarRequest=null;}
}
`;
function once(text,from,to){assert.equal(text.split(from).length,2,'Expected exactly one authorised anchor: '+from.slice(0,80));return text.replace(from,to);}
export function patchRetrieval(original){
 let text=original;
 text=once(text,"import {createRetrievalBoot,createSemanticWorker} from './retrieval-boot.mjs';","import {RetrievalClient} from './server-retrieval-client.mjs';");
 const domestic="import {loadKeywordIndex, loadEmbedding} from './retrieval-domestic.mjs';\n";
 if(text.includes(domestic))text=once(text,domestic,'');
 text=once(text,"import {prepareQuery,buildIndex,rank} from './retrieval.mjs';\n",'');
 text=once(text,'let semanticWorker = null;\n','');
 const start=text.indexOf('const BOOT_TIMEOUT = 300000;');
 const end=text.indexOf('/* ---------------- render cards (incremental: browse the whole gallery) ---------------- */');
 assert.ok(start>0&&end>start);text=text.slice(0,start)+boot+text.slice(end);
 const simStart=text.indexOf('/* Similar figures use the image embedding that already ships with the gallery');
 const simEnd=text.indexOf('function openForgeLightbox(id){',simStart);
 assert.ok(simStart>0&&simEnd>simStart);text=text.slice(0,simStart)+similar+text.slice(simEnd);
 text=once(text,"function closeForgeLightbox(){ forgeLb.hidden=true; document.body.style.overflow=''; }","function closeForgeLightbox(){ similarRequest?.abort(); forgeLb.hidden=true; document.body.style.overflow=''; }");
 assert.ok(!/retrieval-boot|retrieval-domestic|retrieval-worker|queryVec|data\.(?:IE|TE|bm)/.test(text),'No browser retrieval dependency may remain');
 return text;
}
