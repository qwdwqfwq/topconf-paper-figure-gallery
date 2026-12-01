// Isolated provider selection UI release: preserve all other published bytes and original freeze guards.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('..',import.meta.url));
const sourceBase='ab839c1b7f9fa2310e6517e364f1c01fb7021aa6';
const baseCommit='ab839c1b7f9fa2310e6517e364f1c01fb7021aa6';
const baseRun=45317559744;
const baseTree='751f7076bcb450e78d726fa3e8d59dec3b37e016';
const payloads=['forge/index.html','forge/i18n_forge.js'];
const allowed=[...payloads,'.github/workflows/deploy-provider-options.yml','scripts/check-provider-options-release.mjs','forge/test-provider-options.cjs'].sort();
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
assert.equal(createHash('sha256').update(proofBytes).digest('hex'),'f96f22cfbc79e40c567ae476f89c56e4156b425e9a68a8ffac131b1f0adeb53d');
const previous=JSON.parse(proofBytes);
assert.equal(previous.artifactTree,baseTree);assert.equal(previous.entries.length,3752);
assert.equal(previous.allOtherPublishedBytesIdentical,true);
async function api(suffix){
 assert.ok(process.env.GH_TOKEN);
 const r=await fetch('https://api.github.com/repos/qwdwqfwq/topconf-paper-figure-gallery'+suffix,{headers:{Authorization:'Bearer '+process.env.GH_TOKEN,Accept:'application/vnd.github+json'},signal:AbortSignal.timeout(30000)});
 assert.ok(r.ok,'GitHub HTTP '+r.status);return r.json();
}
const run=await api('/actions/runs/'+baseRun);assert.equal(run.conclusion,'success');assert.equal(run.head_sha,baseCommit);
const deployments=await api('/deployments?environment=github-pages&per_page=20');
const statuses=await Promise.all(deployments.map(async deployment=>({deployment,status:(await api('/deployments/'+deployment.id+'/statuses'))[0]})));
const current=statuses.find(s=>s.status?.state==='success');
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
// This exact replacement list is the complete authorized UI delta. It is applied
// independently to the source base and actual published bytes, never replacing
// the current online HTML with a possibly different source checkout.
const replacements={
 'forge/index.html': [["非线智能 NoneLinear（推荐）", "非线智能 NoneLinear"], ["const providerIds=['infistar','nonelinear','oai'];", "const providerIds=['infistar','nonelinear'];"], ["if(k==='infistar'){o.dataset.i18n='provider.infistar';o.textContent=tt('provider.infistar');}", "if(k==='infistar' || k==='nonelinear'){o.dataset.i18n='provider.'+k;o.textContent=tt('provider.'+k);}"], ["  const officialOption=s.querySelector('option[value=\"oai\"]');\n", ""], ["    officialOption.textContent=refsText('OpenAI 官网','OpenAI (official)');\n", ""]],
 'forge/i18n_forge.js': [["\"provider.infistar\":\"Infistar (recommended)\",", "\"provider.infistar\":\"Infistar (API access to dozens of models)\",\n \"provider.nonelinear\":\"NoneLinear (API access to dozens of models)\","], ["\"provider.infistar\":\"Infistar 无限星河（推荐）\",", "\"provider.infistar\":\"Infistar 无限星河（api聚合几十家模型）\",\n \"provider.nonelinear\":\"非线智能 NoneLinear（api聚合几十家模型）\","]]
};
const replaceUI=(bytes,path)=>{
 let text=bytes.toString('utf8');
 for(const [before,after] of replacements[path]){
  assert.equal(text.split(before).length-1,1,'Unexpected UI base: '+path);
  text=text.replace(before,after);
 }
 return Buffer.from(text);
};
const candidates=new Map();
for(const path of payloads){
 const prior=previous.entries.find(e=>e.path===path);assert.ok(prior);
 const original=gitBytes('cat-file','blob',prior.blob);
 const candidate=replaceUI(original,path);
 const sourceOriginal=gitBytes('show',sourceBase+':'+path);
 const sourceCandidate=working?Buffer.from(readFileSync(join(root,path),'utf8').replace(/\r\n/g,'\n')):gitBytes('show','HEAD:'+path);
 assert.deepEqual(sourceCandidate,replaceUI(sourceOriginal,path),'Only reviewed UI source edits allowed');
 candidates.set(path,candidate);
 if(path.endsWith('.js'))execFileSync(process.execPath,['--check'],{input:candidate,cwd:root});
}
const temp=mkdtempSync(join(tmpdir(),'provider-options-'));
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
const entries=previous.entries.map(e=>{
 if(!candidates.has(e.path))return e;
 const candidate=candidates.get(e.path);
 const blob=execFileSync('git',['hash-object','-w','--stdin'],{cwd:root,input:candidate}).toString().trim();
 assert.equal(blob,blobId(candidate));indexGit('update-index','--add','--cacheinfo',e.mode,blob,e.path);
 return {...e,blob};
});
const artifactTree=indexGit('write-tree');
assert.deepEqual(git('diff','--name-only','--no-renames',baseTree,artifactTree).split('\n').sort(),[...payloads].sort());
const result={baseRun,baseCommit,sourceBase,baseTree,artifactTree,changedOnline:payloads,unchangedFiles:entries.length-payloads.length,allOtherPublishedBytesIdentical:true,originalFrozenCheck:'Unchanged; preexisting failures remain failures'};
const preview=process.env.PROVIDER_OPTIONS_PREVIEW_DIR;
if(process.argv.includes('--prepare-pages')||preview){
 if(!preview){assert.equal(process.env.GITHUB_ACTIONS,'true');assert.equal(process.env.GITHUB_REF,'refs/heads/main');assert.equal(process.env.GITHUB_SHA,git('rev-parse','HEAD'));}
 const output=preview||'/tmp/provider-options-pages';assert.equal(existsSync(output),false);mkdirSync(output);
 indexGit('-c','core.autocrlf=false','checkout-index','--all','--prefix='+output.replace(/\\/g,'/')+'/');
 for(const e of entries)assert.equal(blobId(readFileSync(join(output,e.path))),e.blob,'Published byte mismatch: '+e.path);
 writeFileSync(preview?join(output,'..','candidate-proof.json'):'/tmp/provider-options-proof.json',JSON.stringify({...result,entries},null,2));
 if(!working)assert.equal(git('status','--porcelain','--untracked-files=all'),'');
}
console.log(JSON.stringify(result,null,2));
