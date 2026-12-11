import test from 'node:test';
import assert from 'node:assert/strict';
import {step3ImageResolutions as resolutions,step3ImageDimensions as dimensions,step3NativePixelsMatch as native} from './step3-image-capabilities.mjs';
import {supportsStep3ReferenceImage as accepts} from './step3-reference-models.mjs';
const provider='nonelinear',ratios=['16:9','3:2','4:3','1:1'];
const editable=['qwen-image-3.0-pro','qwen-image-3.0','qwen-image-2.0-pro','qwen-image-2.0','qwen-image-edit-max','qwen-image-edit-plus'];
test('Qwen editable models send pixels, never a 4K preset or aspect_ratio',()=>{
 const pixels={ '1K':['1280*720','1152*768','1024*768','1024*1024'], '2K':['2048*1152','2040*1360','2048*1536','2048*2048'] };
 for(const model of editable)for(const [i,ratio] of ratios.entries()){
  assert.deepEqual(resolutions(provider,model,ratio),['1K','2K']);
  for(const resolution of ['1K','2K'])assert.deepEqual(dimensions(provider,model,ratio,resolution),{field:'size',value:pixels[resolution][i]});
  assert.throws(()=>dimensions(provider,model,ratio,'4K'),/不支持/);
 }
});
test('reference-image selection excludes text-only and unadapted Qwen models on all domestic hosts',()=>{
 for(const host of ['api.nonelinear.com.cn','gallery-nonelinear-relay.lixiao-gallery.workers.dev','analysis.topconf-paper-figure-gallery.cn']){
  const config={provider,base:`https://${host}/v1`};
  for(const model of editable)assert.equal(accepts(config,model),true,model);
  for(const model of ['Qwen-Image','Qwen-Image-Max','Qwen-Image-Plus','Qwen-Image-Edit','unknown-image'])assert.equal(accepts(config,model),false,model);
 }
 assert.equal(accepts({provider,base:'https://untrusted.example/v1'},editable[0]),false);
});
test('Seedream uses native canvases and honors model-specific resolution limits',()=>{
 const tables={'1K':['1280x720','1248x832','1152x864','1024x1024'],'2K':['2848x1600','2496x1664','2304x1728','2048x2048'],'4K':['5504x3040','4992x3328','4704x3520','4096x4096']};
 for(const model of ['doubao-seedream-4-0-250828','doubao-seedream-4-5-251128','Doubao-Seedream-5.0-lite'])for(const [i,ratio] of ratios.entries()){
  const allowed=model.includes('4-0')?['1K','2K','4K']:model.includes('4-5')?['2K','4K']:['2K'];
  assert.deepEqual(resolutions(provider,model,ratio),allowed);
  for(const resolution of ['1K','2K','4K']){
   if(!allowed.includes(resolution)){assert.throws(()=>dimensions(provider,model,ratio,resolution));continue;}
   const value=tables[resolution][i];
   assert.deepEqual(dimensions(provider,model,ratio,resolution),{field:'size',value});
   const [w,h]=value.split('x').map(Number);assert.equal(native(model,ratio,w,h),true);assert.equal(native(model,ratio,w+1,h),false);
  }
 }
 const pro='doubao-seedream-5-0-pro-260628';
 assert.deepEqual(resolutions(provider,pro,'16:9'),['1K']);assert.deepEqual(resolutions(provider,pro,'1:1'),['1K','2K']);
 for(const ratio of ['4:3','3:2'])assert.deepEqual(resolutions(provider,pro,ratio),[]);
 assert.deepEqual(dimensions(provider,pro,'1:1','2K'),{field:'size',value:'2048x2048'});
 assert.throws(()=>dimensions(provider,pro,'16:9','4K'));
});
