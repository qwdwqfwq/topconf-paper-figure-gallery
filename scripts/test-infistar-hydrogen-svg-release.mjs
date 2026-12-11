import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {baseCommit,allowed,payload,assertScope,assertArtifact,verifyPrevious,verifyPatch,patchPublishedEntry} from './check-infistar-hydrogen-svg-release.mjs';
test('publication rejects unrelated, bitmap, export, dependency and freeze changes',()=>{
 assertScope(allowed);assertArtifact(payload);
 assert.deepEqual(payload,['forge/index.html','forge/infistar-hydrogen-svg.mjs']);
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
 const original=execFileSync('git',['show',baseCommit+':forge/index.html']);
 const overlay=Buffer.from(original.toString().replace('<head>','<head>\n<!-- earlier published overlay -->'));
 const patched=patchPublishedEntry(overlay).toString();
 const sourcePatched=patchPublishedEntry(original).toString();
 assert.equal(patched,sourcePatched.replace('<head>','<head>\n<!-- earlier published overlay -->'));
 assert.throws(()=>patchPublishedEntry(Buffer.from(original.toString()+'\n'+original.toString())));
 assert.throws(()=>patchPublishedEntry(Buffer.from('unrecognized entry')));
});
