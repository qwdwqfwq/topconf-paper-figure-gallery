// Publish only the explicitly unlocked Step 1 retrieval; preserve all other published bytes.
import {patchRetrieval} from './server-retrieval-patch.mjs';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('..',import.meta.url));
const sourceBase='ed0e2a81ab3c79333fa5fc27c14e58975d38cafc';
const baseCommit=sourceBase;
const baseRun=47339728745;
const baseTree='a40f503c163d12d61984fd5ad3de565239dd23f8';
const payload='forge/index.html';
const clientPath='forge/server-retrieval-client.mjs';
const allowed=[".github/workflows/deploy-server-retrieval.yml", "forge/index.html", "forge/server-retrieval-client.mjs", "forge/test-server-retrieval-browser.cjs", "scripts/check-server-retrieval-release.mjs", "scripts/server-retrieval-patch.mjs", "server-retrieval/README.md", "server-retrieval/api.test.mjs", "server-retrieval/client.mjs", "server-retrieval/clip-worker.py", "server-retrieval/engine.mjs", "server-retrieval/gallery-search.service", "server-retrieval/install-isolated.sh", "server-retrieval/server.mjs", "server-retrieval/snapshot-assets.mjs", "server-retrieval/verify-live.mjs", "server-retrieval/verify-recovery.py"];
const gitBytes=(...args)=>execFileSync('git',args,{cwd:root,maxBuffer:128*1024*1024});
const git=(...args)=>gitBytes(...args).toString().trim();
const blobId=bytes=>createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
const working=process.argv.includes('--working');
assert.equal(git('rev-parse',working?'HEAD':'HEAD^'),sourceBase);
if(!working){assert.equal(git('show','-s','--format=%P','HEAD'),sourceBase);assert.equal(git('status','--porcelain','--untracked-files=all'),'');}
const changed=git('diff','--name-only','--no-renames',sourceBase,...(working?[]:['HEAD'])).split('\n').filter(Boolean);
if(working)changed.push(...git('ls-files','--others','--exclude-standard').split('\n').filter(Boolean));
assert.deepEqual(changed.sort(),allowed);
const proofBytes=readFileSync(process.argv[2]);
assert.equal(createHash('sha256').update(proofBytes).digest('hex'),'5a0b167daafb1426a397705978e541df8aa00b5613af826e465cb1b8cc758e1f');
const previous=JSON.parse(proofBytes);
assert.equal(previous.artifactTree,baseTree);assert.equal(previous.entries.length,3752);
assert.equal(previous.allOtherPublishedBytesIdentical,true);
async function api(suffix){
 assert.ok(process.env.GH_TOKEN);
 for(let attempt=0;attempt<3;attempt++){
  try{
   const r=await fetch('https://api.github.com/repos/qwdwqfwq/topconf-paper-figure-gallery'+suffix,{headers:{Authorization:'Bearer '+process.env.GH_TOKEN,Accept:'application/vnd.github+json'},signal:AbortSignal.timeout(30000)});
   assert.ok(r.ok,'GitHub HTTP '+r.status);return await r.json();
  }catch(error){if(attempt===2)throw error;await new Promise(resolve=>setTimeout(resolve,500*(attempt+1)));}
 }
}
const run=await api('/actions/runs/'+baseRun);assert.equal(run.conclusion,'success');assert.equal(run.head_sha,baseCommit);
const deployments=await api('/deployments?environment=github-pages&per_page=20');
let current;
for(const deployment of deployments){
 const status=(await api('/deployments/'+deployment.id+'/statuses'))[0];
 if(status?.state==='success'){current={deployment,status};break;}
}
assert.ok(current);assert.equal(current.deployment.sha,baseCommit,'Stop if another release has been published');
assert.ok(current.status.log_url.includes('/runs/'+baseRun+'/'));
if(process.argv.includes('--check-published-base')){console.log('Verified unchanged published base.');process.exit(0);}
const checked=execFileSync('git',['cat-file','--batch-check'],{cwd:root,input:previous.entries.map(e=>e.blob+'\n').join(''),encoding:'utf8',maxBuffer:128*1024*1024}).trim().split('\n');
for(let i=0;i<checked.length;i++)if(checked[i].endsWith(' missing')){
 const e=previous.entries[i];
 const r=await fetch('https://qwdwqfwq.github.io/topconf-paper-figure-gallery/'+e.path.split('/').map(encodeURIComponent).join('/')+'?release='+baseCommit,{signal:AbortSignal.timeout(30000)});
 assert.ok(r.ok);const b=Buffer.from(await r.arrayBuffer());assert.equal(blobId(b),e.blob,'Online base blob differs: '+e.path);
 assert.equal(execFileSync('git',['hash-object','-w','--stdin'],{cwd:root,input:b}).toString().trim(),e.blob);
}
const prior=previous.entries.find(e=>e.path===payload);assert.ok(prior);
const original=gitBytes('cat-file','blob',prior.blob);
const candidate=Buffer.from(patchRetrieval(original.toString()));
const readSource=path=>working?Buffer.from(readFileSync(join(root,path),'utf8').replace(/\r\n/g,'\n')):gitBytes('show','HEAD:'+path);
assert.equal(readSource(payload).toString(),patchRetrieval(gitBytes('show',sourceBase+':'+payload).toString()),'Source HTML must contain only the authorized retrieval patch');
const client=readSource(clientPath);
assert.ok(!/transformers|onnxruntime|\.onnx|\.wasm/.test(client.toString().replace(/^\/\/.*$/gm,'')),'Client must not load model runtimes');
execFileSync(process.execPath,['--input-type=module','--check'],{input:client,cwd:root});
const moduleScript=[...candidate.toString().matchAll(/<script\s+type="module"[^>]*>([\s\S]*?)<\/script>/g)].map(m=>m[1]).join('\n');
assert.ok(moduleScript.length>10000);
execFileSync(process.execPath,['--input-type=module','--check'],{input:moduleScript,cwd:root});
const temp=mkdtempSync(join(tmpdir(),'server-retrieval-'));
const env={...process.env,GIT_INDEX_FILE:join(temp,'index')};
const indexGit=(...args)=>execFileSync('git',args,{cwd:root,env,encoding:'utf8',maxBuffer:128*1024*1024}).trim();
const seen=new Set();
for(const e of previous.entries){
 assert.ok(['100644','100755'].includes(e.mode));assert.match(e.blob,/^[0-9a-f]{40}$/);
 assert.ok(!/[\t\r\n\\]/.test(e.path)&&!e.path.startsWith('/')&&!e.path.split('/').some(p=>p==='..'||p==='.git'));
 assert.ok(!seen.has(e.path));seen.add(e.path);
}
indexGit('read-tree','--empty');
execFileSync('git',['update-index','--index-info'],{cwd:root,env,input:previous.entries.map(e=>e.mode+' '+e.blob+'\t'+e.path+'\n').join(''),maxBuffer:128*1024*1024});
assert.equal(indexGit('write-tree'),baseTree);
const blob=execFileSync('git',['hash-object','-w','--stdin'],{cwd:root,input:candidate}).toString().trim();assert.equal(blob,blobId(candidate));
indexGit('update-index','--add','--cacheinfo','100644',blob,payload);
const clientBlob=execFileSync('git',['hash-object','-w','--stdin'],{cwd:root,input:client}).toString().trim();
assert.ok(!seen.has(clientPath));
indexGit('update-index','--add','--cacheinfo','100644',clientBlob,clientPath);
const artifactTree=indexGit('write-tree');
assert.deepEqual(git('diff','--name-only','--no-renames',baseTree,artifactTree).split('\n').sort(),[payload,clientPath].sort());
const entries=[...previous.entries.map(e=>e.path===payload?{...e,blob}:e),{mode:'100644',blob:clientBlob,path:clientPath}].sort((a,b)=>a.path.localeCompare(b.path));
const result={baseRun,baseCommit,sourceBase,baseTree,artifactTree,changedOnline:[payload,clientPath],unchangedFiles:3751,allOtherPublishedBytesIdentical:true,steps3And4ByteIdentical:true,authorizedHtmlScope:'Step 1 retrieval imports, boot, search and similar-image request lifecycle only',originalFrozenCheck:'Unchanged; preexisting failures remain failures'};
const preview=process.env.RETRIEVAL_PREVIEW_DIR;
if(process.argv.includes('--prepare-pages')||preview){
 if(!preview){assert.equal(process.env.GITHUB_ACTIONS,'true');assert.equal(process.env.GITHUB_REF,'refs/heads/main');assert.equal(process.env.GITHUB_SHA,git('rev-parse','HEAD'));}
 const output=preview||'/tmp/server-retrieval-pages';assert.equal(existsSync(output),false);mkdirSync(output);
 indexGit('-c','core.autocrlf=false','checkout-index','--all','--prefix='+output.replace(/\\/g,'/')+'/');
 for(const e of entries)assert.equal(blobId(readFileSync(join(output,e.path))),e.blob,'Published byte mismatch: '+e.path);
 writeFileSync(preview?join(output,'..','candidate-proof.json'):'/tmp/server-retrieval-proof.json',JSON.stringify({...result,entries},null,2));
 if(!working)assert.equal(git('status','--porcelain','--untracked-files=all'),'');
}
console.log(JSON.stringify(result,null,2));
