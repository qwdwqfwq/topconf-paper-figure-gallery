// Step 3 only: keep model capability checks out of the frozen Step 4 modules.
import {imageRequestDimensions} from './aspect-ratio.mjs';
import {nonelinearImageDimensions} from './nonelinear-image.mjs';

const resolutions=['1K','2K','4K'];
// NoneLinear Qwen uses pixel sizes, not the Gemini 1K/2K/4K presets.
// Keep this correction private to Step 3; the shared Step 4 serializer is frozen.
// https://docs.nonelinear.com/models/images/qwen
const qwenPixels={
  '1K':{'16:9':'1280*720','3:2':'1152*768','4:3':'1024*768','1:1':'1024*1024'},
  '2K':{'16:9':'2048*1152','3:2':'2040*1360','4:3':'2048*1536','1:1':'2048*2048'},
};
const qwenNative={'16:9':'1664x928','3:2':'1584x1056','4:3':'1472x1140','1:1':'1328x1328'};
const qwenMaxNative={'16:9':'1664*928','4:3':'1472*1104','1:1':'1328*1328'};
const qwenEditable=/^qwen-image-(?:[23]\.0(?:-pro)?|edit-(?:max|plus))$/i;
// NoneLinear publishes discrete Seedream canvases. Do not substitute generic
// 2K/4K pixel pairs that the upstream may reject.
// https://docs.nonelinear.com/models/images/seedream
const seedreamPixels={
  '1K':{'16:9':'1280x720','3:2':'1248x832','4:3':'1152x864','1:1':'1024x1024'},
  '2K':{'16:9':'2848x1600','3:2':'2496x1664','4:3':'2304x1728','1:1':'2048x2048'},
  '4K':{'16:9':'5504x3040','3:2':'4992x3328','4:3':'4704x3520','1:1':'4096x4096'},
};
const seedreamDiscrete=/^(?:doubao-)?seedream-(?:4[.-][05]|5[.-]0-lite)(?:$|-)/i;
const seedreamPro=/^doubao-seedream-5-0-pro(?:$|-)/i;
export function step3ImageResolutions(provider,model,ratio,nativeGemini=false){
  if(!model||!['16:9','3:2','4:3','1:1'].includes(ratio))return [];
  if(provider==='nonelinear'){
    if(/^qwen-image$/i.test(model))return ['1K'];
    if(/^qwen-image-(?:max|plus)$/i.test(model))return qwenMaxNative[ratio]?['1K']:[];
    if(qwenEditable.test(model))return ['1K','2K'];
    // Legacy Edit has no documented size control; do not send it a preset.
    if(/^qwen-image-edit$/i.test(model))return [];
    if(/^doubao-seedream-5[.-]0-lite(?:$|-)/i.test(model))return ['2K'];
    if(seedreamPro.test(model))return ratio==='1:1'?['1K','2K']:ratio==='16:9'?['1K']:[];
  }
  // Selection follows published model specifications, never audit results or
  // whether the existing request serializer recognizes a newly listed model.
  // https://ai.google.dev/gemini-api/docs/models/gemini-3.1-flash-lite-image
  // https://ai.google.dev/gemini-api/docs/image-generation
  if(/^gemini-(?:2\.5-flash|3\.1-flash-lite)-image(?:$|-)/i.test(model))return ['1K'];
  // https://developers.openai.com/api/docs/guides/image-generation
  if(/^gpt-image-(?:1(?:\.5)?|1-mini)(?:$|-)/i.test(model))return ['1:1','3:2'].includes(ratio)?['1K']:[];
  // https://docs.byteplus.com/en/docs/modelark/image-generation-api
  if(/^(?:doubao-)?seedream-(?:4[.-]5|5[.-]0-lite)(?:$|-)/i.test(model))return ['2K','4K'];
  // NoneLinear explicitly limits Imagen 4 tiers and excludes 3:2.
  // https://docs.nonelinear.com/models/images/gemini
  if(provider==='nonelinear'&&/^imagen-4\.0-(?:ultra-generate|generate|fast-generate)-001$/i.test(model)){
    if(ratio==='3:2')return [];
    return /fast-generate/i.test(model)?['1K']:['1K','2K'];
  }
  // No documented restriction: expose all three presets, including future IDs.
  return [...resolutions];
}

export function step3ImageDimensions(provider,model,ratio,resolution,nativeGemini=false){
  assertStep3ImageResolution(provider,model,ratio,resolution,nativeGemini);
  if(provider==='nonelinear'){
    if(/^qwen-image$/i.test(model))return {field:'size',value:qwenNative[ratio]};
    if(/^qwen-image-(?:max|plus)$/i.test(model))return {field:'size',value:qwenMaxNative[ratio]};
    if(qwenEditable.test(model))return {field:'size',value:qwenPixels[resolution][ratio]};
    if(seedreamDiscrete.test(model))return {field:'size',value:seedreamPixels[resolution][ratio]};
    if(seedreamPro.test(model))return {field:'size',value:ratio==='16:9'?'1280x720':resolution==='2K'?'2048x2048':'1024x1024'};
  }
  if(/^gemini-2\.5-flash-image(?:$|-)/i.test(model)){
    if(resolution!=='1K')throw Error('1K only');
    return nativeGemini?{field:'gemini',aspectRatio:ratio}: {field:'aspect_ratio',value:ratio};
  }
  if(/^gemini-(?:3-pro|3\.1-flash(?:-lite)?)-image(?:$|-)/i.test(model)){
    if(/flash-lite/i.test(model)&&resolution!=='1K')throw Error('1K only');
    return nativeGemini?{field:'gemini',aspectRatio:ratio,imageSize:resolution}:{field:'size',value:resolution,aspectRatio:ratio};
  }
  if(/^gpt-image-(?:1(?:\.5)?|1-mini)(?:$|-)/i.test(model)){
    if(resolution!=='1K'||!['1:1','3:2'].includes(ratio))throw Error('Unsupported GPT Image 1 size');
    return {field:'size',value:ratio==='1:1'?'1024x1024':'1536x1024'};
  }
  if(provider==='nonelinear'&&!/^gpt-image-2(?:$|[.-])/i.test(model)){
    // Preserve documented serializers; a missing local entry is not a size restriction.
    return nonelinearImageDimensions(model,ratio,resolution) || {field:'size',value:resolution,aspectRatio:ratio};
  }
  if(/seedream-4[.-]5/i.test(model)&&resolution==='1K')throw Error('2K minimum');
  if(/seedream-5/i.test(model)&&resolution!=='2K'&&!(provider==='ark'&&/lite/i.test(model)&&resolution==='4K'))throw Error('Unsupported Seedream size');
  const value=imageRequestDimensions(provider,model,ratio,resolution,nativeGemini);
  if(provider!=='infistar'&&/^gpt-image-2\.5-/i.test(model)&&resolution==='1K')return {field:'size',value:({'4:3':'1024x768','1:1':'1024x1024'})[ratio]||value.value};
  return value;
}

// Some models use discrete native canvases rather than exact aspect ratios.
// Accept only the documented pixel pairs without relaxing other dimensions.
export function step3NativePixelsMatch(model,ratio,width,height){
  if(seedreamDiscrete.test(model))return Object.values(seedreamPixels).some(t=>t[ratio]===`${width}x${height}`);
  if(/^qwen-image$/i.test(model)){
    const pixels=qwenNative[ratio]?.split('x').map(Number);
    return !!pixels&&pixels[0]===width&&pixels[1]===height;
  }
  if(!/^gemini-2\.5-flash-image(?:$|-)/i.test(model))return false;
  const pixels={'1:1':[1024,1024],'3:2':[1248,832],'4:3':[1184,864],'16:9':[1344,768]}[ratio];
  return !!pixels&&pixels[0]===width&&pixels[1]===height;
}

export function assertStep3ImageResolution(provider,model,ratio,resolution,nativeGemini=false,english=false){
  const supported=step3ImageResolutions(provider,model,ratio,nativeGemini);
  if(supported.includes(resolution))return;
  throw new Error(english
    ?`${model} does not support ${ratio} / ${resolution}. Available resolutions: ${supported.join(', ')||'none'}. Please choose an available configuration.`
    :`${model} 不支持 ${ratio} / ${resolution}。可用分辨率：${supported.join('、')||'无'}。请选择可用配置。`);
}
