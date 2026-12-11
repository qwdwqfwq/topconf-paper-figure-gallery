// Owner explicitly unlocked Step 3 SVG generation streaming/budget, Step 3 image budget and scoped publication.
// Historical freeze baselines and acceptance programs remain unchanged.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('..',import.meta.url));
export const baseCommit='287a14cdc818506cd4177f511a33774fe7c8ac6f';
export const publishedCommit='8fbd44a5f727578fe29649c52ed6c5037df72354';
const baseRun=48772254167;
const baseTree='5606fa303ff5d39c4d909fc234511a7c236b65f8';
const baseProofSha256='05e2acdb13db6e3a7cdd3f11a5bd7021957eb4ff0077f32f293160ae74ef4ee9';
export const payload=["forge/index.html", "forge/infistar-hydrogen-svg.mjs", "forge/step3-svg-stream.mjs"];
export const allowed=[".github/workflows/deploy-infistar-hydrogen-svg.yml", "forge/index.html", "forge/infistar-hydrogen-svg.mjs", "forge/step3-svg-stream.mjs", "forge/test-infistar-hydrogen-svg.cjs", "scripts/check-infistar-hydrogen-svg-release.mjs", "scripts/test-infistar-hydrogen-svg-release.mjs"];
const reviewed={
  ".github/workflows/deploy-infistar-hydrogen-svg.yml": "18f0c5278201b9797f8f4611a1f2880a2650659ebd9c6258ac1287ef62ac131a",
  "forge/index.html": "d8e29bb2a650d2252309ba8d1ae164aa1cf264e2935f7b710f0c3770a987c09c",
  "forge/infistar-hydrogen-svg.mjs": "eaf2aca6309ead5b2eeaae640ff279c0bccb650b7c2805c1342c869a178946dd",
  "forge/test-infistar-hydrogen-svg.cjs": "341466de2b33ef7c8e78c74dcf5fed1aeb78c9cca386c000a938114137eac6f2",
  "scripts/test-infistar-hydrogen-svg-release.mjs": "f114d1c8e70ad4868d29fe0431bbe6d6540e3aaf423b4023cd53d93e30d4297d",
  "forge/step3-svg-stream.mjs": "6f89d2c273c8ca1355be3d9b902405a38c0ad1d45e98f775c0f66db20b2226fa"
};
const gitBytes=(...args)=>execFileSync('git',args,{cwd:root,maxBuffer:40*1024*1024});
const git=(...args)=>gitBytes(...args).toString().trim();
const blobId=bytes=>createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
const normalized=bytes=>bytes.toString().replace(/\r\n/g,'\n');
export function assertScope(paths){assert.deepEqual([...paths].sort(),allowed,'Only explicitly unlocked SVG entry, independent adapter, tests and publisher may change');}
export function assertArtifact(paths){assert.deepEqual([...paths].sort(),payload,'Every other published file must remain byte-identical');}
export function verifyReviewed(path,bytes){assert.ok(reviewed[path],'Unreviewed path');assert.equal(createHash('sha256').update(normalized(bytes)).digest('hex'),reviewed[path],'Unreviewed content: '+path);}
export function verifyPrevious(bytes){assert.equal(createHash('sha256').update(bytes).digest('hex'),baseProofSha256,'Previous publication proof changed');const p=JSON.parse(bytes);assert.equal(p.artifactTree,baseTree);assert.equal(p.allOtherPublishedBytesIdentical,true);return p;}
function patchInitialEntry(original){
  let expected=normalized(original);
  const edits=[
   ["import {svgChatResponse} from './svg-chat-response.mjs?v=20261112';", "import {svgChatResponse} from './svg-chat-response.mjs?v=20261112';\nimport {hydrogenSvgBody,hydrogenSvgResponse} from './infistar-hydrogen-svg.mjs?v=20261211';"],
   ["  let body = normalizeChatTokenLimit({model,temperature:0.3,max_tokens:96000}), usedVision=false;", "  let body = normalizeChatTokenLimit({model,temperature:0.3,max_tokens:96000}), usedVision=false;\n  const hydrogen = p==='infistar' && model==='gemini-4-hydrogen';\n  if(hydrogen) body = hydrogenSvgBody(body);"],
   ["    parsed = svgChatResponse(d, {parseXML:code=>new DOMParser().parseFromString(code,'image/svg+xml'),", "    parsed = (hydrogen ? hydrogenSvgResponse : svgChatResponse)(d, {parseXML:code=>new DOMParser().parseFromString(code,'image/svg+xml'),"]
  ];
  for(const [before,after] of edits){assert.equal(expected.split(before).length,2,'Entry anchor must be unique');expected=expected.replace(before,after);}
  return Buffer.from(expected);
}
export function patchPublishedEntry(original){
 let expected=normalized(original);
 const edits=[
  [
    "import {hydrogenSvgBody,hydrogenSvgResponse} from './infistar-hydrogen-svg.mjs?v=20261211';",
    "import {hydrogenSvgBody,hydrogenSvgResponse,requestHydrogenSvg} from './infistar-hydrogen-svg.mjs?v=20261211-long-output';"
  ],
  [
    "  }else{\n    let r;\n    try{ r = await postJSON(base,'/chat/completions',body,key); }",
    "  }else if(hydrogen){\n    parsed=await requestHydrogenSvg({base,body,\n      parseXML:code=>new DOMParser().parseFromString(code,'image/svg+xml'),\n      chinese:(window.GAL_I18N?.lang||'en').startsWith('zh'),\n      onContinue:({segment})=>setGenNote((window.GAL_I18N?.lang||'en').startsWith('zh')\n        ? `正在接收 Gemini SVG 第 ${segment} 段（总预算 288000）...`\n        : `Receiving Gemini SVG segment ${segment} (total budget 288000)...`),\n      request:async(requestBase,path,payload)=>{\n        let response;\n        try{response=await postJSON(requestBase,path,payload,key);}\n        catch(e){\n          if(e.name==='TimeoutError') throw new Error(tt('svg.timeout'));\n          const diag=await diagnoseConnection(base,key,model);\n          throw new Error(diag || tt('svg.blocked'));\n        }\n        const text=await response.text();\n        if(!response.ok) throw new Error(friendlyHttp(response.status,text));\n        return new Response(text,{headers:response.headers});\n      }});\n  }else{\n    let r;\n    try{ r = await postJSON(base,'/chat/completions',body,key); }"
  ]
,
  ["import {hydrogenSvgBody,hydrogenSvgResponse,requestHydrogenSvg} from './infistar-hydrogen-svg.mjs?v=20261211-long-output';","import {hydrogenSvgBody,hydrogenSvgResponse,requestHydrogenSvg} from './infistar-hydrogen-svg.mjs?v=20261211-long-output';\nimport {STEP3_OUTPUT_BUDGET,requestStep3SvgStream,step3ImageBudget} from './step3-svg-stream.mjs?v=20261211-all-models';"],
  ["  let body = normalizeChatTokenLimit({model,temperature:0.3,max_tokens:96000}), usedVision=false;","  let body = normalizeChatTokenLimit({model,temperature:0.3,max_tokens:STEP3_OUTPUT_BUDGET}), usedVision=false;"],
  ["  }else{\n    let r;\n    try{ r = await postJSON(base,'/chat/completions',body,key); }\n    catch(e){\n      if(e.name==='TimeoutError') throw new Error(tt('svg.timeout'));\n      const diag=await diagnoseConnection(base,key,model);\n      throw new Error(diag || tt('svg.blocked'));\n    }\n    let txt = await r.text();\n    // Preserve references on provider failures; never silently switch to text-only.\n    if(!r.ok) throw new Error(friendlyHttp(r.status,txt));\n    const d = JSON.parse(txt);\n    parsed = (hydrogen ? hydrogenSvgResponse : svgChatResponse)(d, {parseXML:code=>new DOMParser().parseFromString(code,'image/svg+xml'),\n      chinese:(window.GAL_I18N?.lang||'en').startsWith('zh')});\n  }","  }else{\n    parsed=await requestStep3SvgStream({body,\n      parseXML:code=>new DOMParser().parseFromString(code,'image/svg+xml'),\n      httpError:friendlyHttp,\n      request:async payload=>{\n        try{return await postJSON(base,'/chat/completions',payload,key);}\n        catch(e){\n          if(e.name==='TimeoutError') throw new Error(tt('svg.timeout'));\n          const diag=await diagnoseConnection(base,key,model);\n          throw new Error(diag || tt('svg.blocked'));\n        }\n      }});\n  }"],
  ["  let body = {model,max_tokens:96000,temperature:0.3,system:SVG_SYS,messages:[{role:'user',content:blocks}]};\n  let r;\n  try{\n    r = await fetchWithTimeout(base.replace(/\\/+$/,'')+'/v1/messages',{method:'POST',\n      headers:anthropicHeaders(key),\n      body:JSON.stringify(body)});\n  }catch(e){ throw new Error(tt(e.name==='TimeoutError'?'svg.timeout':'svg.claudeConn')); }\n  let txt = await r.text();\n  if(!r.ok && usedVision){\n    body.messages=[{role:'user',content:prompt}]; usedVision=false;\n    try{\n      r = await fetchWithTimeout(base.replace(/\\/+$/,'')+'/v1/messages',{method:'POST',\n        headers:anthropicHeaders(key),\n        body:JSON.stringify(body)});\n      txt=await r.text();\n    }catch(e){}\n  }\n  if(!r.ok) throw new Error(friendlyHttp(r.status,txt));\n  const d = JSON.parse(txt);\n  const out = (d.content||[]).filter(b=>b.type==='text').map(b=>b.text).join('');\n  const parsed = extractSvgCode(out, true);","  const body = {model,max_tokens:STEP3_OUTPUT_BUDGET,temperature:0.3,system:SVG_SYS,messages:[{role:'user',content:blocks}]};\n  const parsed=await requestStep3SvgStream({body,anthropic:true,\n    parseXML:code=>new DOMParser().parseFromString(code,'image/svg+xml'),\n    httpError:friendlyHttp,\n    request:async payload=>{\n      try{return await fetchWithTimeout(base.replace(/\\/+$/,'')+'/v1/messages',{method:'POST',\n        headers:anthropicHeaders(key),body:JSON.stringify(payload)});}\n      catch(e){throw new Error(tt(e.name==='TimeoutError'?'svg.timeout':'svg.claudeConn'));}\n    }});"],
  ["    body=prepareStep3ImageBody(body,model,nativeGemini);","    body=step3ImageBudget(prepareStep3ImageBody(body,model,nativeGemini),nativeGemini);"]
];
 for(const [before,after] of edits){assert.equal(expected.split(before).length,2,'Entry anchor must be unique');expected=expected.replace(before,after);}
 return Buffer.from(expected);
}
export function verifyPatch(path,original,candidate){
 verifyReviewed(path,candidate);
 assert.ok(payload.includes(path),'Only SVG entry and independent adapter are publishable');
 if(path==='forge/index.html') assert.equal(normalized(candidate),patchPublishedEntry(patchInitialEntry(original)).toString(),'Changes outside narrowly approved SVG entry');
 else assert.equal(original.length,0,'Adapter must be new and independent');
}

async function api(suffix){
 assert.ok(process.env.GH_TOKEN,'GitHub read token required');
 try{
  const r=await fetch('https://api.github.com/repos/qwdwqfwq/topconf-paper-figure-gallery'+suffix,{headers:{Authorization:'Bearer '+process.env.GH_TOKEN,Accept:'application/vnd.github+json'},signal:AbortSignal.timeout(30000)});
  assert.ok(r.ok,'GitHub HTTP '+r.status);return await r.json();
 }catch(cause){throw new Error('Published-base API check failed: '+suffix,{cause});}
}
export function archivedBlob(archive,entry,names){
 const matches=names.filter(name=>name===entry.path||name==='./'+entry.path);
 assert.equal(matches.length,1,'Missing or duplicate archive entry: '+entry.path);
 // Read to stdout; never extract archive paths, links or metadata onto disk.
 const bytes=execFileSync('tar',['-xOf',archive,'--',matches[0]],{maxBuffer:128*1024*1024});
 assert.equal(blobId(bytes),entry.blob,'Pinned artifact blob differs: '+entry.path);
 return bytes;
}
async function main(){
 const working=process.argv.includes('--working');
 git('merge-base','--is-ancestor',baseCommit,'HEAD');
 if(!working)assert.equal(git('status','--porcelain','--untracked-files=all'),'','Dirty checkout');
 const paths=working?[...new Set([...git('diff','--name-only','--no-renames',baseCommit,'--').split('\n').filter(Boolean),...git('ls-files','--others','--exclude-standard').split('\n').filter(Boolean)])]:git('diff','--name-only','--no-renames',baseCommit,'HEAD').split('\n').filter(Boolean);
 assertScope(paths);
 for(const p of Object.keys(reviewed))verifyReviewed(p,readFileSync(join(root,p)));
 const previous=verifyPrevious(readFileSync(process.argv[2]));
 if(process.argv.includes('--prepare-pages')||process.argv.includes('--check-published-base')){
  assert.equal(working,false);assert.equal(process.env.GITHUB_ACTIONS,'true');assert.equal(process.env.GITHUB_REF,'refs/heads/main');assert.equal(process.env.GITHUB_SHA,git('rev-parse','HEAD'));
  const run=await api('/actions/runs/'+baseRun);assert.equal(run.conclusion,'success');assert.equal(run.head_sha,publishedCommit);
  const deployments=await api('/deployments?environment=github-pages&per_page=20');
  const statuses=await Promise.all(deployments.map(async d=>({deployment:d,status:(await api('/deployments/'+d.id+'/statuses'))[0]})));
  const current=statuses.find(s=>s.status?.state==='success');assert.ok(current);assert.equal(current.deployment.sha,publishedCommit,'Another release has been published');assert.ok(current.status.log_url.includes('/runs/'+baseRun+'/'));
 }
 if(process.argv.includes('--check-published-base')){console.log('Verified unchanged published base.');return;}
 // Review the repository patch independently of prior publication overlays.
 const sourceCandidates=new Map();
 for(const p of payload){
  const original=p.endsWith('.html')?gitBytes('show',baseCommit+':'+p):Buffer.alloc(0);
  const bytes=working?Buffer.from(normalized(readFileSync(join(root,p)))):gitBytes('show','HEAD:'+p);
  verifyPatch(p,original,bytes);sourceCandidates.set(p,bytes);
 }
 const temp=mkdtempSync(join(tmpdir(),'infistar-hydrogen-svg-'));let priorAdded=false;
 try{
  const env={...process.env,GIT_INDEX_FILE:join(temp,'index')};
  const indexGit=(...args)=>execFileSync('git',args,{cwd:root,env,encoding:'utf8',maxBuffer:40*1024*1024}).trim();
  const seen=new Set();
  for(const e of previous.entries){assert.ok(['100644','100755'].includes(e.mode));assert.match(e.blob,/^[0-9a-f]{40}$/);assert.ok(!/[\t\r\n\\]/.test(e.path)&&!e.path.startsWith('/')&&!e.path.split('/').some(p=>p==='..'||p==='.git'));assert.ok(!seen.has(e.path));seen.add(e.path);}
  // Reconstruct exact published blobs, including earlier isolated artifact overlays.
  // The pinned GitHub Pages artifact supplies overlays not present in source Git.
  // Every restored byte must still match the independent pinned proof's blob ID.
  const checked=execFileSync('git',['cat-file','--batch-check'],{cwd:root,input:previous.entries.map(e=>e.blob+'\n').join(''),encoding:'utf8',maxBuffer:128*1024*1024}).trim().split('\n');
  const missing=previous.entries.filter((e,i)=>checked[i].endsWith(' missing'));
  if(missing.length){
   const archive=process.env.PUBLISHED_PAGES_ARCHIVE;assert.ok(archive&&existsSync(archive),'Pinned previous Pages artifact required');
   const names=execFileSync('tar',['-tf',archive],{encoding:'utf8',maxBuffer:40*1024*1024}).trim().split('\n').map(n=>n.replace(/\r$/,''));
   console.log('Restoring '+missing.length+' independently hash-verified published blobs from pinned Pages artifact.');
   for(const e of missing){
    const bytes=archivedBlob(archive,e,names);
    assert.equal(execFileSync('git',['hash-object','-w','--stdin'],{cwd:root,input:bytes}).toString().trim(),e.blob);
   }
  }
  // Apply exactly the approved entry edits to the published file, preserving
  // every earlier isolated overlay rather than replacing it with source HEAD.
  const candidates=new Map();
  for(const p of payload){
   const priorEntry=previous.entries.find(e=>e.path===p);
   const original=priorEntry?gitBytes('cat-file','blob',priorEntry.blob):Buffer.alloc(0);
   const bytes=p.endsWith('.html')?patchPublishedEntry(original):sourceCandidates.get(p);
   if(priorEntry) assert.equal(blobId(original),priorEntry.blob);
   else assert.ok(['forge/infistar-hydrogen-svg.mjs','forge/step3-svg-stream.mjs'].includes(p));
   const script=p.endsWith('.html')?Buffer.from(bytes.toString().match(/<script type="module">([\s\S]*?)<\/script>/)[1]):bytes;
   execFileSync(process.execPath,['--check','--input-type=module'],{input:script,cwd:root});
   candidates.set(p,bytes);
  }
  indexGit('read-tree','--empty');
  execFileSync('git',['update-index','--index-info'],{cwd:root,env,input:previous.entries.map(e=>e.mode+' '+e.blob+'\t'+e.path+'\n').join(''),maxBuffer:40*1024*1024});
  assert.equal(indexGit('write-tree'),baseTree,'Previous artifact entries changed');
  for(const [p,bytes] of candidates){const blob=execFileSync('git',['hash-object','-w','--stdin'],{cwd:root,input:bytes}).toString().trim();assert.equal(blob,blobId(bytes));indexGit('update-index','--add','--cacheinfo','100644',blob,p);}
  const artifactTree=indexGit('write-tree');assertArtifact(git('diff','--name-only','--no-renames',baseTree,artifactTree).split('\n'));
  const actualEntries=new Map(git('ls-tree','-r',artifactTree).split('\n').map(line=>{const tab=line.indexOf('\t');return [line.slice(tab+1),line.slice(0,tab)];}));
  for(const e of previous.entries)if(!payload.includes(e.path))assert.equal(actualEntries.get(e.path),`${e.mode} blob ${e.blob}`,'Protected published file changed: '+e.path);
  const entries=previous.entries.map(e=>candidates.has(e.path)?{...e,blob:blobId(candidates.get(e.path))}:e);for(const [p,bytes] of candidates)if(!entries.some(e=>e.path===p))entries.push({mode:'100644',blob:blobId(bytes),path:p});entries.sort((a,b)=>a.path.localeCompare(b.path));
  const result={baseRun,baseCommit,baseTree,artifactTree,changedOnline:payload,unchangedFiles:entries.length-payload.length,allOtherPublishedBytesIdentical:true,onlyAuthorizedStep3GenerationRequestChanges:true,step3ImageChangeLimitedToNativeOutputBudget:true,step4PromptsSizesParametersAndExportsUnchanged:true,reconstructionAndExportFunctionsUnchanged:true,historicalAcceptanceAndTestsUnchanged:true,originalFrozenCheck:'Unchanged; existing failures remain failures',entries};
  if(process.argv.includes('--prepare-pages')){
   const output='/tmp/infistar-hydrogen-svg-pages';assert.equal(existsSync(output),false,'Refuse overwrite');mkdirSync(output);
   indexGit('-c','core.autocrlf=false','checkout-index','--all','--prefix='+output+'/');
   for(const e of entries)assert.equal(blobId(readFileSync(join(output,e.path))),e.blob,'Export mismatch: '+e.path);
   writeFileSync('/tmp/infistar-hydrogen-svg-proof.json',JSON.stringify(result,null,2));assert.equal(git('status','--porcelain','--untracked-files=all'),'');
  }
  console.log(JSON.stringify({...result,entries:undefined},null,2));
 }finally{
  if(priorAdded)git('worktree','remove','--force',join(temp,'historical'));
  assert.ok(resolve(temp).startsWith(resolve(tmpdir())+sep));rmSync(temp,{recursive:true,force:true});
 }
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await main();
