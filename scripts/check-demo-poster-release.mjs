// Overlay only the demo poster on the last successful publication, preserving
// every existing FigureForge, shared, routing, cache and dependency byte.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('..',import.meta.url));
const sourceBase='c56b6207c4bb85d2e2a463a938584aa458a7e9f6';
const sourceChange='b79928c3c51d7abc3439e0fafbcf52ff0153908d';
const baseCommit='656a5fa5109a0173716f5bd910a94ff046535528';
const baseRun=47505143767;
const baseTree='1424db24350a20ba98095a525dd0be7622a51cf6';
const poster='assets/figureforge-demo-poster-gallery-zh.png';
const demo='docs/demo.html';
const translations=['en','fr','ja','ko','ru'].map(lang=>'docs/i18n/README.'+lang+'.md');
const payload=[poster,demo].sort();
const allowed=[demo,...translations,'.github/workflows/deploy-demo-poster.yml','scripts/check-demo-poster-release.mjs'].sort();
const working=process.argv.includes('--working');
const gitBytes=(...args)=>execFileSync('git',args,{cwd:root,maxBuffer:128*1024*1024});
const git=(...args)=>gitBytes(...args).toString().trim();
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const blobId=bytes=>createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
const candidate=path=>working?Buffer.from(readFileSync(join(root,path),'utf8').replace(/\r\n/g,'\n')):gitBytes('show','HEAD:'+path);
const replaceOnce=(text,from,to)=>{assert.equal(text.split(from).length,2,'Expected one old reference');return text.replace(from,to);};

assert.equal(git('rev-parse',working?'HEAD':'HEAD^'),sourceChange);
assert.equal(git('show','-s','--format=%P',sourceChange),sourceBase);
if(!working){
  assert.equal(git('show','-s','--format=%P','HEAD'),sourceChange);
  assert.equal(git('status','--porcelain','--untracked-files=all'),'');
}
const changed=git('diff','--name-only','--no-renames',sourceBase,...(working?[]:['HEAD'])).split('\n').filter(Boolean);
if(working)changed.push(...git('ls-files','--others','--exclude-standard').split('\n').filter(Boolean));
assert.deepEqual(changed.sort(),allowed,'Source changes must be limited to documentation and this isolated publisher');
const originalDemo=gitBytes('show',sourceBase+':'+demo);
const newDemo=candidate(demo);
assert.equal(newDemo.toString(),replaceOnce(originalDemo.toString(),'poster="../assets/figureforge-demo-poster-zh.png"','poster="../'+poster+'"'));
for(const path of translations){
  assert.equal(candidate(path).toString(),replaceOnce(gitBytes('show',sourceBase+':'+path).toString(),'../../assets/figureforge-demo-poster-en.png','../../'+poster));
}
assert.equal(candidate('README.md').toString().split(']('+poster+')](').length,2,'Chinese README must use the same poster');
const posterBytes=working?readFileSync(join(root,poster)):gitBytes('show','HEAD:'+poster);
assert.equal(hash(posterBytes),'9b9b0b64f327fac8ea2b232315444fe777ec93b6a5371469a36d2a9200c7477f');
assert.deepEqual(posterBytes,gitBytes('show',sourceBase+':'+poster));

const proofBytes=readFileSync(process.argv[2]);
assert.equal(hash(proofBytes),'3c9ce42ecbd5658d3d617027a677a788e8d1d4624c8e57cf855ee051e2cbec7b');
const previous=JSON.parse(proofBytes);
assert.equal(previous.artifactTree,baseTree);
assert.equal(previous.entries.length,3753);
assert.equal(previous.allOtherPublishedBytesIdentical,true);
const seen=new Set();
for(const e of previous.entries){
  assert.ok(['100644','100755'].includes(e.mode));assert.match(e.blob,/^[0-9a-f]{40}$/);
  assert.ok(e.path&&!/[\t\r\n\\]/.test(e.path)&&!e.path.startsWith('/')&&!e.path.split('/').some(p=>p==='..'||p==='.git'));
  assert.ok(!seen.has(e.path));seen.add(e.path);
}
assert.ok(!seen.has(poster),'Poster must be a new published asset');
const priorDemo=previous.entries.find(e=>e.path===demo);assert.ok(priorDemo);
assert.equal(blobId(originalDemo),priorDemo.blob,'Published demo must match the reviewed source baseline');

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

const temp=mkdtempSync(join(tmpdir(),'demo-poster-index-'));
try{
  const env={...process.env,GIT_INDEX_FILE:join(temp,'index')};
  const indexGit=(...args)=>execFileSync('git',args,{cwd:root,env,encoding:'utf8',maxBuffer:128*1024*1024}).trim();
  indexGit('read-tree','--empty');
  execFileSync('git',['update-index','--index-info'],{cwd:root,env,input:previous.entries.map(e=>e.mode+' '+e.blob+'\t'+e.path+'\n').join(''),maxBuffer:128*1024*1024});
  assert.equal(indexGit('write-tree'),baseTree);
  const entries=previous.entries.map(e=>({...e}));
  for(const [path,bytes,mode] of [[demo,newDemo,priorDemo.mode],[poster,posterBytes,'100644']]){
    const blob=execFileSync('git',['hash-object','-w','--stdin'],{cwd:root,input:bytes}).toString().trim();assert.equal(blob,blobId(bytes));
    indexGit('update-index','--add','--cacheinfo',mode,blob,path);
    const i=entries.findIndex(e=>e.path===path);const entry={mode,blob,path};if(i<0)entries.push(entry);else entries[i]=entry;
  }
  entries.sort((a,b)=>a.path.localeCompare(b.path));
  const artifactTree=indexGit('write-tree');
  assert.deepEqual(git('diff','--name-only','--no-renames',baseTree,artifactTree).split('\n'),payload);
  for(const e of previous.entries)if(e.path!==demo)assert.deepEqual(entries.find(n=>n.path===e.path),e,'Protected published file changed: '+e.path);
  const result={baseRun,baseCommit,sourceBase,baseTree,artifactTree,changedOnline:payload,unchangedFiles:3752,allOtherPublishedBytesIdentical:true,
    figureForgeUnchanged:true,videoSourceUnchanged:true,sixReadmePostersVerified:true,originalFrozenCheck:'Unchanged; preexisting failures remain failures'};
  const preview=process.env.DEMO_POSTER_PREVIEW_DIR;
  if(process.argv.includes('--prepare-pages')||preview){
    if(!preview){assert.equal(process.env.GITHUB_ACTIONS,'true');assert.equal(process.env.GITHUB_REF,'refs/heads/main');assert.equal(process.env.GITHUB_SHA,git('rev-parse','HEAD'));}
    const output=preview||'/tmp/demo-poster-pages';assert.equal(existsSync(output),false);
    mkdirSync(output);
    indexGit('-c','core.autocrlf=false','checkout-index','--all','--prefix='+output.replace(/\\/g,'/')+'/');
    for(const e of entries)assert.equal(blobId(readFileSync(join(output,e.path))),e.blob,'Published byte mismatch: '+e.path);
    writeFileSync(preview?join(output,'..','demo-poster-proof.json'):'/tmp/demo-poster-proof.json',JSON.stringify({...result,entries},null,2));
    if(!working)assert.equal(git('status','--porcelain','--untracked-files=all'),'');
  }
  console.log(JSON.stringify(result,null,2));
}finally{rmSync(temp,{recursive:true,force:true});}
