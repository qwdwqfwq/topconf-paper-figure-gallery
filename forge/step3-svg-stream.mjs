// Step 3 initial generation only. Shared transports and Step 4 are untouched.
import {completeStep3Svg} from './step3-svg-request.mjs?v=20261112-svg-recovery';

export const STEP3_OUTPUT_BUDGET = 288000;
export function step3ImageBudget(body, nativeGemini) {
  // The Images REST API has no token-budget field. Do not send chat parameters.
  return nativeGemini ? {...body,generationConfig:{...body.generationConfig,maxOutputTokens:STEP3_OUTPUT_BUDGET}} : body;
}
const textOf = value => typeof value === 'string' ? value : Array.isArray(value)
  ? value.filter(p=>p?.type==='text'||p?.type==='output_text').map(p=>p.text||'').join('') : '';
const fail = (message,code='unfinished') => Object.assign(new Error(message),{code});
function upstream(data) {
  if(data?.error || data?.type==='error') {
    const error=data.error||data;
    throw fail(typeof error==='string'?error:error.message||'模型服务返回错误','upstream_error');
  }
}

// Parse UTF-8 incrementally, including heartbeats, CRLF split between packets,
// usage-only frames and Anthropic's explicit message_stop event.
export async function readStep3SvgStream(response, {anthropic=false,parseXML}={}) {
  let content='',finish=null,ended=false;
  function accept(data) {
    upstream(data);
    if(anthropic) {
      if(data.type==='content_block_start' && data.content_block?.type==='text') content+=data.content_block.text||'';
      if(data.type==='content_block_delta' && data.delta?.type==='text_delta') content+=data.delta.text||'';
      if(data.type==='message_delta' && data.delta?.stop_reason) finish=data.delta.stop_reason;
      if(data.type==='message_stop') ended=true;
    } else {
      const choice=data.choices?.find(c=>c&&(c.index==null||c.index===0));
      if(choice) {
        content+=textOf(choice.delta?.content??choice.message?.content);
        if(choice.finish_reason!=null) finish=choice.finish_reason;
      }
    }
  }
  const streaming=(response.headers.get('content-type')||'').includes('text/event-stream');
  if(!streaming) {
    const data=await response.json();upstream(data);
    if(anthropic) {content=textOf(data.content);finish=data.stop_reason;ended=true;}
    else {
      const choice=data.choices?.find(c=>c&&(c.index==null||c.index===0));
      content=textOf(choice?.message?.content);finish=choice?.finish_reason;
    }
  } else {
    if(!response.body) throw fail('模型服务返回空响应流');
    const reader=response.body.getReader(),decoder=new TextDecoder();let buffer='',done=false;
    function event(block) {
      const payload=block.split('\n').filter(l=>l.startsWith('data:')).map(l=>l.slice(5).trimStart()).join('\n');
      if(!payload) return;
      if(payload.trim()==='[DONE]') {done=true;return;}
      accept(JSON.parse(payload));
    }
    try {
      while(!done) {
        const part=await reader.read();buffer+=decoder.decode(part.value,{stream:!part.done});
        buffer=buffer.replace(/\r\n/g,'\n');let boundary;
        while(!done&&(boundary=buffer.indexOf('\n\n'))>=0) {event(buffer.slice(0,boundary));buffer=buffer.slice(boundary+2);}
        if(part.done) {if(!done&&buffer.trim())event(buffer);break;}
      }
    } finally {await reader.cancel().catch(()=>{});reader.releaseLock();}
  }
  const normal=anthropic ? ['end_turn','stop_sequence'].includes(finish)&&ended : finish==='stop';
  if(!normal) throw fail(`SVG 输出未完整结束（${finish||'missing finish status'}）。流式不会提高模型单次输出上限；画廊总预算为 ${STEP3_OUTPUT_BUDGET}，请核对服务商通道是否支持长输出。`);
  return completeStep3Svg(content,parseXML);
}

// Retry only an explicit, pre-generation HTTP budget validation rejection.
// No regeneration on timeout/length and no reference-dropping fallback.
export function supportedBudget(status, text, requested) {
  if(![400,422].includes(status) || !/max[_ -]?(?:completion[_ -]?tokens|output[_ -]?tokens|tokens)|output token/i.test(text)) return null;
  const patterns=[
    /(?:maximum|max(?:imum)?\s+(?:allowed\s+)?(?:value|output(?:\s+tokens)?|tokens)|at most|up to|less than or equal to|must be\s*<=|supports?[^\n.]{0,35}?at most)[^\d]{0,20}([\d,]+)/ig,
    /(?:range|between)[^\d]{0,12}\d+\s*(?:,|and|to|\.\.|-)\s*([\d,]+)/ig,
    /(?:max[_ -]?(?:completion[_ -]?tokens|output[_ -]?tokens|tokens))[^\n.]{0,30}?(?:<=|≤|>)\s*([\d,]+)/ig
  ];
  const limits=patterns.flatMap(p=>[...text.matchAll(p)].map(m=>Number(m[1].replaceAll(',','')))).filter(n=>Number.isSafeInteger(n)&&n>=1024&&n<requested);
  return limits.length?Math.min(...limits):null;
}
export async function requestStep3SvgStream({body,request,parseXML,anthropic=false,httpError}) {
  const field=Object.hasOwn(body,'max_completion_tokens')?'max_completion_tokens':'max_tokens';
  let adapted={...body,[field]:STEP3_OUTPUT_BUDGET,stream:true};
  for(let attempt=0;attempt<2;attempt++) {
    const response=await request(adapted);
    if(response.ok) return readStep3SvgStream(response,{anthropic,parseXML});
    const text=await response.text(),limit=supportedBudget(response.status,text,adapted[field]);
    if(attempt===0&&limit) {adapted={...adapted,[field]:limit};continue;}
    throw fail(httpError?httpError(response.status,text):`模型服务 HTTP ${response.status}`,'upstream_error');
  }
}
