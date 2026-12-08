// Update only the static Step 1 connection notice in the published script.
// Preserve all other published bytes and the existing freeze checks.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('..',import.meta.url));
const sourceBase='c23b2cc845a64b87cf982f4aa308c42080da5d57';
const baseCommit=sourceBase;
const baseRun=47516831722;
const baseTree='4dc2a5ab2116d1dd85c8fb11979938a8dca7cd96';
const script='assets/analytics.js';
const originalBlob='dc498f23fa68867e1937b99a0fdf762e4c63c983';
const payload=[script];
const allowed=[script,'.github/workflows/deploy-no-vpn-notice.yml','scripts/check-no-vpn-notice-release.mjs'].sort();
const working=process.argv.includes('--working');
const gitBytes=(...args)=>execFileSync('git',args,{cwd:root,maxBuffer:128*1024*1024});
const git=(...args)=>gitBytes(...args).toString().trim();
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const blobId=bytes=>createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
const candidate=path=>working?Buffer.from(readFileSync(join(root,path),'utf8').replace(/\r\n/g,'\n')):gitBytes('show','HEAD:'+path);
const replaceOnce=(text,from,to)=>{assert.equal(text.split(from).length,2,'Expected one old reference');return text.replace(from,to);};

assert.equal(git('rev-parse',working?'HEAD':'HEAD^'),sourceBase);
if(!working)assert.equal(git('status','--porcelain','--untracked-files=all'),'');
const changed=git('diff','--name-only','--no-renames',sourceBase,...(working?[]:['HEAD'])).split('\n').filter(Boolean);
if(working)changed.push(...git('ls-files','--others','--exclude-standard').split('\n').filter(Boolean));
assert.deepEqual(changed.sort(),allowed,'Only the static notice and isolated publisher may change');
const originalScript=gitBytes('cat-file','blob',originalBlob);
const newScript=candidate(script);
let expected=replaceOnce(originalScript.toString(),"if(path!=='/topconf-paper-figure-gallery/forge/')return;","if(!['/forge/','/topconf-paper-figure-gallery/forge/'].includes(path))return;");
expected=replaceOnce(expected,"notice.textContent='建议不要挂梯子';","notice.textContent='不要开梯子';");
expected=replaceOnce(expected,'flex:1 0 160px;text-align:center;color:#b45309;font-size:16px;font-weight:700;line-height:1.5;','flex:1 0 160px;text-align:center;color:#dc2626;font-size:24px;font-weight:900;line-height:1.5;');
assert.equal(newScript.toString(),expected,'No other script logic or style may change');

const proofBytes=readFileSync(process.argv[2]);
assert.equal(hash(proofBytes),'88862d113f8651cceb82ae2d440294046395096cb76f47e688d4a34d6ab1c963');
const previous=JSON.parse(proofBytes);
assert.equal(previous.artifactTree,baseTree);
assert.equal(previous.entries.length,3754);
assert.equal(previous.allOtherPublishedBytesIdentical,true);
const seen=new Set();
for(const e of previous.entries){
  assert.ok(['100644','100755'].includes(e.mode));assert.match(e.blob,/^[0-9a-f]{40}$/);
  assert.ok(e.path&&!/[\t\r\n\\]/.test(e.path)&&!e.path.startsWith('/')&&!e.path.split('/').some(p=>p==='..'||p==='.git'));
  assert.ok(!seen.has(e.path));seen.add(e.path);
}
const priorScript=previous.entries.find(e=>e.path===script);assert.ok(priorScript);
assert.equal(priorScript.blob,originalBlob);

async function api(suffix){
  assert.ok(process.env.GH_TOKEN);
  for(let attempt=0;attempt<3;attempt++){
    try{
      const r=await fetch('https://api.github.com/repos/qwdwqfwq/topconf-paper-figure-gallery'+suffix,{headers:{Authorization:'Bearer '+process.env.GH_TOKEN,Accept:'application/vnd.github+json'},signal:AbortSignal.timeout(30000)});
      assert.ok(r.ok,'GitHub HTTP '+r.status);return await r.json();
    }catch(error){if(attempt===2)throw error;await new Promise(resolve=>setTimeout(resolve,500*(attempt+1)));}
  }
}
async function checkPublishedBase(){
  const run=await api('/actions/runs/'+baseRun);assert.equal(run.conclusion,'success');assert.equal(run.head_sha,baseCommit);
  const deployments=await api('/deployments?environment=github-pages&per_page=20');
  for(const deployment of deployments){
    const status=(await api('/deployments/'+deployment.id+'/statuses'))[0];
    if(status?.state==='success'){
      assert.equal(deployment.sha,baseCommit,'Stop if another release has been published');
      assert.ok(status.log_url.includes('/runs/'+baseRun+'/'));return;
    }
  }
  assert.fail('No successful published base');
}
await checkPublishedBase();
if(process.argv.includes('--check-published-base')){console.log('Verified unchanged published base.');process.exit(0);}

// The published artifact includes reviewed blobs that never existed in the source
// history. Restore and verify those exact bytes before constructing its Git tree.
const checked=execFileSync('git',['cat-file','--batch-check'],{cwd:root,input:previous.entries.map(e=>e.blob+'\n').join(''),encoding:'utf8',maxBuffer:128*1024*1024}).trim().split('\n');
const missing=previous.entries.filter((e,i)=>checked[i].endsWith(' missing'));
let next=0;
await Promise.all(Array.from({length:Math.min(8,missing.length)},async()=>{
  while(next<missing.length){
    const e=missing[next++];const r=await fetch('https://qwdwqfwq.github.io/topconf-paper-figure-gallery/'+e.path.split('/').map(encodeURIComponent).join('/')+'?release='+baseCommit,{signal:AbortSignal.timeout(30000)});
    assert.ok(r.ok,'Missing published blob: '+e.path);const bytes=Buffer.from(await r.arrayBuffer());assert.equal(blobId(bytes),e.blob,'Online base differs: '+e.path);
    assert.equal(execFileSync('git',['hash-object','-w','--stdin'],{cwd:root,input:bytes}).toString().trim(),e.blob);
  }
}));

const temp=mkdtempSync(join(tmpdir(),'no-vpn-notice-index-'));
try{
  const env={...process.env,GIT_INDEX_FILE:join(temp,'index')};
  const indexGit=(...args)=>execFileSync('git',args,{cwd:root,env,encoding:'utf8',maxBuffer:128*1024*1024}).trim();
  indexGit('read-tree','--empty');
  execFileSync('git',['update-index','--index-info'],{cwd:root,env,input:previous.entries.map(e=>e.mode+' '+e.blob+'\t'+e.path+'\n').join(''),maxBuffer:128*1024*1024});
  assert.equal(indexGit('write-tree'),baseTree);
  const entries=previous.entries.map(e=>({...e}));
  for(const [path,bytes,mode] of [[script,newScript,priorScript.mode]]){
    const blob=execFileSync('git',['hash-object','-w','--stdin'],{cwd:root,input:bytes}).toString().trim();assert.equal(blob,blobId(bytes));
    indexGit('update-index','--add','--cacheinfo',mode,blob,path);
    const i=entries.findIndex(e=>e.path===path);const entry={mode,blob,path};if(i<0)entries.push(entry);else entries[i]=entry;
  }
  entries.sort((a,b)=>a.path.localeCompare(b.path));
  const artifactTree=indexGit('write-tree');
  assert.deepEqual(git('diff','--name-only','--no-renames',baseTree,artifactTree).split('\n'),payload);
  for(const e of previous.entries)if(e.path!==script)assert.deepEqual(entries.find(n=>n.path===e.path),e,'Protected published file changed: '+e.path);
  const result={baseRun,baseCommit,sourceBase,baseTree,artifactTree,changedOnline:payload,unchangedFiles:3753,allOtherPublishedBytesIdentical:true,
    figureForgeFilesUnchanged:true,noticeOnly:true,originalFrozenCheck:'Unchanged; preexisting failures remain failures'};
  const preview=process.env.NO_VPN_NOTICE_PREVIEW_DIR;
  if(process.argv.includes('--prepare-pages')||preview){
    if(!preview){assert.equal(process.env.GITHUB_ACTIONS,'true');assert.equal(process.env.GITHUB_REF,'refs/heads/main');assert.equal(process.env.GITHUB_SHA,git('rev-parse','HEAD'));}
    const output=preview||'/tmp/no-vpn-notice-pages';assert.equal(existsSync(output),false);
    mkdirSync(output);
    indexGit('-c','core.autocrlf=false','checkout-index','--all','--prefix='+output.replace(/\\/g,'/')+'/');
    for(const e of entries)assert.equal(blobId(readFileSync(join(output,e.path))),e.blob,'Published byte mismatch: '+e.path);
    writeFileSync(preview?join(output,'..','no-vpn-notice-proof.json'):'/tmp/no-vpn-notice-proof.json',JSON.stringify({...result,entries},null,2));
    if(!working)assert.equal(git('status','--porcelain','--untracked-files=all'),'');
  }
  console.log(JSON.stringify(result,null,2));
}finally{rmSync(temp,{recursive:true,force:true});}

