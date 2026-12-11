// Owner authorized the domestic Step 3 size/reference fix and isolated three-module publication.
// Historical freeze baselines and acceptance programs remain unchanged.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('..',import.meta.url));
export const baseCommit='19f5b44b0c92b4d4ccd33984af9ac6e4b3b23635';
const publishedCommit='19f5b44b0c92b4d4ccd33984af9ac6e4b3b23635';
const baseRun=47982505768;
const baseTree='fce9ec2f8ec35d24ac44e07293ae2cd02f239442';
const baseProofSha256='9daa850878e988358e4b3d8032fed05614a9b908557b26dd073fbf3dfe2fe009';
export const payload=["forge/step3-image-capabilities.mjs", "forge/step3-model-catalog.mjs", "forge/step3-reference-models.mjs"];
export const allowed=[".github/workflows/deploy-step3-reference.yml", "forge/step3-image-capabilities.mjs", "forge/step3-model-catalog.mjs", "forge/step3-reference-models.mjs", "forge/test-step3-domestic-browser.cjs", "forge/test-step3-domestic-sizes.mjs", "scripts/check-step3-reference-release.mjs", "scripts/test-step3-reference-release.mjs"];
const reviewed={
  ".github/workflows/deploy-step3-reference.yml": "1afb7914776087e548aafe9cd02171fa00d0ff76f5cb44ed0e43c792e0c25330",
  "forge/step3-image-capabilities.mjs": "7cfcd53d33198e451410e23e07713a89052bbf0c94de1518fc6aaa896e156edc",
  "forge/step3-model-catalog.mjs": "8fc40ee6df9932ddf2857c242df73dbdfefa3730e740b7e88137205ed416e290",
  "forge/step3-reference-models.mjs": "196b1305204de591bed26d86ecc5155c10200b10d612f29f4e7e18c4de98fc95",
  "forge/test-step3-domestic-browser.cjs": "d769f4bdce447237fe0704b348bf94e18a9b60b15c3d3431ecbb9189f2fda08b",
  "forge/test-step3-domestic-sizes.mjs": "e89ae51a9361bd408d531c810e1e45ecba02f75ba899cf8fd4327a2da65cabfc",
  "scripts/test-step3-reference-release.mjs": "b9f563f4a8eafd2ee9d64fe5a61e6b9027f01fc331f112c2adbbfe20c2251f28"
};
const gitBytes=(...args)=>execFileSync('git',args,{cwd:root,maxBuffer:40*1024*1024});
const git=(...args)=>gitBytes(...args).toString().trim();
const blobId=bytes=>createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
const normalized=bytes=>bytes.toString().replace(/\r\n/g,'\n');
export function assertScope(paths){assert.deepEqual([...paths].sort(),allowed,'Only authorized domestic Step 3 modules, tests and independent publisher may change');}
export function assertArtifact(paths){assert.deepEqual([...paths].sort(),payload,'Every other published file must remain byte-identical');}
export function verifyReviewed(path,bytes){assert.ok(reviewed[path],'Unreviewed path');assert.equal(createHash('sha256').update(normalized(bytes)).digest('hex'),reviewed[path],'Unreviewed content: '+path);}
export function verifyPrevious(bytes){assert.equal(createHash('sha256').update(bytes).digest('hex'),baseProofSha256,'Previous publication proof changed');const p=JSON.parse(bytes);assert.equal(p.artifactTree,baseTree);assert.equal(p.allOtherPublishedBytesIdentical,true);return p;}
export function verifyPatch(path,original,candidate){
 verifyReviewed(path,candidate);
 assert.ok(payload.includes(path),'Only the three reviewed Step 3 modules are publishable');
}

async function api(suffix){
 assert.ok(process.env.GH_TOKEN,'GitHub read token required');
 const r=await fetch('https://api.github.com/repos/qwdwqfwq/topconf-paper-figure-gallery'+suffix,{headers:{Authorization:'Bearer '+process.env.GH_TOKEN,Accept:'application/vnd.github+json'},signal:AbortSignal.timeout(30000)});
 assert.ok(r.ok,'GitHub HTTP '+r.status);return r.json();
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
 const candidates=new Map();
 for(const p of payload){
  const original=gitBytes('show',baseCommit+':'+p);assert.equal(previous.entries.find(e=>e.path===p)?.blob,blobId(original),'Source must equal published bytes: '+p);
  const bytes=working?Buffer.from(normalized(readFileSync(join(root,p)))):gitBytes('show','HEAD:'+p);
  verifyPatch(p,original,bytes);
  const script=p.endsWith('.html')?Buffer.from(bytes.toString().match(/<script type="module">([\s\S]*?)<\/script>/)[1]):bytes;
  execFileSync(process.execPath,['--check','--input-type=module'],{input:script,cwd:root});
  candidates.set(p,bytes);
 }
 const temp=mkdtempSync(join(tmpdir(),'step3-reference-'));let priorAdded=false;
 try{
  const env={...process.env,GIT_INDEX_FILE:join(temp,'index')};
  const indexGit=(...args)=>execFileSync('git',args,{cwd:root,env,encoding:'utf8',maxBuffer:40*1024*1024}).trim();
  const seen=new Set();
  for(const e of previous.entries){assert.ok(['100644','100755'].includes(e.mode));assert.match(e.blob,/^[0-9a-f]{40}$/);assert.ok(!/[\t\r\n\\]/.test(e.path)&&!e.path.startsWith('/')&&!e.path.split('/').some(p=>p==='..'||p==='.git'));assert.ok(!seen.has(e.path));seen.add(e.path);}
  // Reconstruct exact published blobs, including earlier isolated artifact overlays.
  // Fetching cannot change the base: every byte must match its pinned Git blob ID.
  const checked=execFileSync('git',['cat-file','--batch-check'],{cwd:root,input:previous.entries.map(e=>e.blob+'\n').join(''),encoding:'utf8',maxBuffer:128*1024*1024}).trim().split('\n');
  const missing=previous.entries.filter((e,i)=>checked[i].endsWith(' missing'));let next=0;
  await Promise.all(Array.from({length:Math.min(8,missing.length)},async()=>{
   while(next<missing.length){
    const e=missing[next++];const response=await fetch('https://topconf-paper-figure-gallery.cn/'+e.path.split('/').map(encodeURIComponent).join('/')+'?release='+baseCommit,{signal:AbortSignal.timeout(30000)});
    assert.ok(response.ok,'Missing published blob: '+e.path);const bytes=Buffer.from(await response.arrayBuffer());assert.equal(blobId(bytes),e.blob,'Online base differs: '+e.path);
    assert.equal(execFileSync('git',['hash-object','-w','--stdin'],{cwd:root,input:bytes}).toString().trim(),e.blob);
   }
  }));
  indexGit('read-tree','--empty');
  execFileSync('git',['update-index','--index-info'],{cwd:root,env,input:previous.entries.map(e=>e.mode+' '+e.blob+'\t'+e.path+'\n').join(''),maxBuffer:40*1024*1024});
  assert.equal(indexGit('write-tree'),baseTree,'Previous artifact entries changed');
  for(const [p,bytes] of candidates){const blob=execFileSync('git',['hash-object','-w','--stdin'],{cwd:root,input:bytes}).toString().trim();assert.equal(blob,blobId(bytes));indexGit('update-index','--add','--cacheinfo','100644',blob,p);}
  const artifactTree=indexGit('write-tree');assertArtifact(git('diff','--name-only','--no-renames',baseTree,artifactTree).split('\n'));
  const actualEntries=new Map(git('ls-tree','-r',artifactTree).split('\n').map(line=>{const tab=line.indexOf('\t');return [line.slice(tab+1),line.slice(0,tab)];}));
  for(const e of previous.entries)if(!payload.includes(e.path))assert.equal(actualEntries.get(e.path),`${e.mode} blob ${e.blob}`,'Protected published file changed: '+e.path);
  const entries=previous.entries.map(e=>candidates.has(e.path)?{...e,blob:blobId(candidates.get(e.path))}:e);for(const [p,bytes] of candidates)if(!entries.some(e=>e.path===p))entries.push({mode:'100644',blob:blobId(bytes),path:p});entries.sort((a,b)=>a.path.localeCompare(b.path));
  const result={baseRun,baseCommit,baseTree,artifactTree,changedOnline:payload,unchangedFiles:entries.length-payload.length,allOtherPublishedBytesIdentical:true,onlyAuthorizedStep3DomesticImageChanges:true,forgeIndexUnchanged:true,step4PromptsSizesParametersAndExportsUnchanged:true,reconstructionAndExportFunctionsUnchanged:true,historicalAcceptanceAndTestsUnchanged:true,originalFrozenCheck:'Unchanged; existing failures remain failures',entries};
  if(process.argv.includes('--prepare-pages')){
   const output='/tmp/step3-reference-pages';assert.equal(existsSync(output),false,'Refuse overwrite');mkdirSync(output);
   indexGit('-c','core.autocrlf=false','checkout-index','--all','--prefix='+output+'/');
   for(const e of entries)assert.equal(blobId(readFileSync(join(output,e.path))),e.blob,'Export mismatch: '+e.path);
   writeFileSync('/tmp/step3-reference-proof.json',JSON.stringify(result,null,2));assert.equal(git('status','--porcelain','--untracked-files=all'),'');
  }
  console.log(JSON.stringify({...result,entries:undefined},null,2));
 }finally{
  if(priorAdded)git('worktree','remove','--force',join(temp,'historical'));
  assert.ok(resolve(temp).startsWith(resolve(tmpdir())+sep));rmSync(temp,{recursive:true,force:true});
 }
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await main();
