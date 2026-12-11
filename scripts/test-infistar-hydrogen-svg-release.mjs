import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync,unlinkSync,rmdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {baseCommit,publishedCommit,allowed,payload,assertScope,assertArtifact,verifyPrevious,verifyPatch,patchPublishedEntry,archivedBlob} from './check-infistar-hydrogen-svg-release.mjs';
test('publication rejects unrelated, bitmap, export, dependency and freeze changes',()=>{
 assertScope(allowed);assertArtifact(payload);
 assert.deepEqual(payload,['forge/index.html','forge/infistar-hydrogen-svg.mjs','forge/step3-svg-stream.mjs']);
 for(const path of ['forge/image-api.mjs','forge/step3-svg-request.mjs','forge/svg-chat-response.mjs','forge/bitmap-scene.mjs','.github/forge-workflow-lock.json','scripts/check-forge-workflow-lock.mjs']){
  assert.throws(()=>assertScope([...allowed,path]));assert.throws(()=>assertArtifact([...payload,path]));
 }
 assert.throws(()=>assertScope(allowed.slice(1)));assert.throws(()=>assertArtifact(payload.slice(1)));
 assert.throws(()=>verifyPrevious(Buffer.from('{}')));
});
test('only reviewed SVG entry patch and new adapter are accepted',()=>{
 const original=execFileSync('git',['show',baseCommit+':forge/index.html']);
 for(const path of payload){
  const bytes=readFileSync(new URL('../'+path,import.meta.url));
  verifyPatch(path,path.endsWith('.html')?original:Buffer.alloc(0),bytes);
  assert.throws(()=>verifyPatch(path,original,Buffer.concat([bytes,Buffer.from('\n// unrelated change')])));
 }
 const index=readFileSync(new URL('../forge/index.html',import.meta.url));
 assert.throws(()=>verifyPatch('forge/index.html',Buffer.from(original.toString().replace('async function genOaiSVG','async function alteredBitmap')),index));
});

test('published entry patch preserves previous overlays and rejects duplicate anchors',()=>{
 const original=execFileSync('git',['show',publishedCommit+':forge/index.html']);
 const overlay=Buffer.from(original.toString().replace('<head>','<head>\n<!-- earlier published overlay -->'));
 const patched=patchPublishedEntry(overlay).toString();
 const sourcePatched=patchPublishedEntry(original).toString();
 assert.equal(patched,sourcePatched.replace('<head>','<head>\n<!-- earlier published overlay -->'));
 assert.throws(()=>patchPublishedEntry(Buffer.from(original.toString()+'\n'+original.toString())));
 assert.throws(()=>patchPublishedEntry(Buffer.from('unrecognized entry')));
});

test('previous artifact recovery requires exact bytes and a unique named entry',()=>{
 const dir=mkdtempSync(join(tmpdir(),'hydrogen-archive-test-'));
 const archive=join(dir,'artifact.tar'),file=join(dir,'fixture.txt');
 const bytes=Buffer.from('previous published bytes\r\n');
 const entry={path:'fixture.txt',blob:createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex')};
 try{
  writeFileSync(file,bytes);execFileSync('tar',['-cf',archive,'-C',dir,'./fixture.txt']);
  assert.deepEqual(archivedBlob(archive,entry,['./fixture.txt']),bytes);
  assert.throws(()=>archivedBlob(archive,{...entry,blob:'0'.repeat(40)},['./fixture.txt']));
  assert.throws(()=>archivedBlob(archive,entry,[]));
  assert.throws(()=>archivedBlob(archive,entry,['fixture.txt','./fixture.txt']));
 }finally{unlinkSync(archive);unlinkSync(file);rmdirSync(dir);}
});
