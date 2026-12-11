// Step 3 SVG initial drafts only. No bitmap, export or shared transport changes.
import {completeStep3Svg} from './step3-svg-request.mjs?v=20261112-svg-recovery';
import {svgChatResponse} from './svg-chat-response.mjs?v=20261112';

export const isInfistarHydrogenSvg = (provider, model) =>
  provider === 'infistar' && model === 'gemini-4-hydrogen';

export function hydrogenSvgBody(body) {
  // This is the total decode budget, not the foreground segment size.
  const adapted = {...body, max_tokens:288000, reasoning_effort:'low'};
  delete adapted.max_completion_tokens;
  return adapted;
}

export function hydrogenNativeBody(body) {
  const parts = content => typeof content === 'string' ? [{text:content}] : content.map(part => {
    if (part.type === 'text') return {text:part.text};
    const image = part.type === 'image_url' && /^data:([^;,]+);base64,([\s\S]+)$/.exec(part.image_url?.url || '');
    if (image) return {inlineData:{mimeType:image[1],data:image[2]}};
    throw new Error('Hydrogen SVG reference must be an inline image; no reference was discarded.');
  });
  const system = body.messages.filter(m => m.role === 'system').flatMap(m => parts(m.content));
  return {
    ...(system.length ? {systemInstruction:{parts:system}} : {}),
    contents:body.messages.filter(m => m.role !== 'system').map(m => ({role:m.role === 'assistant' ? 'model' : 'user',parts:parts(m.content)})),
    generationConfig:{maxOutputTokens:288000,temperature:body.temperature ?? 0.3,thinkingConfig:{thinkingLevel:'LOW'}}
  };
}

// Native streaming avoids the channel's foreground non-streaming timeout.
// The caller retains the response deadline and HTTP handling.
export async function readHydrogenSegment(response) {
  if (!(response.headers.get('content-type') || '').includes('text/event-stream')) return response.json();
  const events = (await response.text()).replace(/\r\n/g,'\n').split(/\n\n/);
  const parts = [];
  let candidate = {}, metadata = {}, found = false;
  for (const block of events) {
    const payload = block.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
    if (!payload || payload.trim() === '[DONE]') continue;
    const data = JSON.parse(payload);
    if (data.error || data.promptFeedback?.blockReason) return data;
    const next = data.candidates?.find(c => c.index == null || c.index === 0);
    if (next) {
      found = true;
      parts.push(...(next.content?.parts || []));
      candidate = {...candidate,...next};
    }
    if (data.usageMetadata) metadata = data.usageMetadata;
  }
  return {candidates:found ? [{...candidate,content:{parts}}] : [],usageMetadata:metadata};
}

// The OpenAI compatibility endpoint does not expose Hydrogen continuation tokens.
// Resend the unchanged native request plus its opaque token; never ask the model
// to rewrite/guess a missing suffix, trim a segment, or repair truncated XML.
export async function requestHydrogenSvg({base,body,request,parseXML,chinese=false,onContinue}) {
  const native = hydrogenNativeBody(body);
  const endpoint = base.replace(/\/+$/,'').replace(/\/v1(?:beta)?$/,'');
  const path = '/v1beta/models/' + encodeURIComponent(body.model) + ':streamGenerateContent?alt=sse';
  const seen = new Set();
  let token, raw = '';
  for (let segment=1; segment<=8; segment++) {
    const data = await readHydrogenSegment(await request(endpoint,path,token ? {...native,continuationToken:token} : native));
    const candidate = data?.candidates?.[0];
    const finish = candidate?.finishReason;
    if (data?.error || data?.promptFeedback?.blockReason || !candidate ||
        (finish !== 'STOP' && finish !== 'MAX_TOKENS' && !(finish == null && candidate.continuationToken))) {
      throw Object.assign(new Error(chinese ? 'Gemini 返回异常完成状态：' + (finish || data?.error?.message || data?.promptFeedback?.blockReason || 'missing candidate')
        : 'Gemini returned an abnormal completion: ' + (finish || data?.error?.message || data?.promptFeedback?.blockReason || 'missing candidate')),
        {code:'hydrogen_svg_upstream',finishReason:finish});
    }
    raw += (candidate.content?.parts || []).filter(p => !p.thought && typeof p.text === 'string').map(p => p.text).join('');
    const next = candidate.continuationToken;
    if (next != null && next !== '') {
      if (typeof next !== 'string' || seen.has(next) || segment === 8) {
        throw Object.assign(new Error(chinese ? 'Gemini 原生续传令牌异常或续传段数超限，已停止。' : 'Invalid/repeated Gemini continuation token or segment limit reached.'),{code:'hydrogen_svg_continuation'});
      }
      seen.add(next);token=next;
      onContinue?.({segment:segment+1,totalBudget:288000});
      continue;
    }
    try {
      return {...completeStep3Svg(raw,parseXML),completed:false,segments:segment};
    } catch (cause) {
      if (finish !== 'MAX_TOKENS') throw cause;
      const usage = data.usageMetadata;
      const counts = [['output_tokens',usage?.candidatesTokenCount],['reasoning_tokens',usage?.thoughtsTokenCount]]
        .filter(([,n]) => Number.isSafeInteger(n) && n >= 0).map(([k,n]) => `${k}=${n}`).join(', ');
      throw Object.assign(new Error((chinese
        ? 'Gemini 输出被截断且渠道未返回原生续传令牌；总预算已设为 288000，请渠道核对长输出续传支持。'
        : 'Gemini output was truncated without a native continuation token; total budget is 288000. The channel must support long-decode continuation.') + (counts ? ' ('+counts+')' : ''),
        {cause}),{code:'hydrogen_svg_incomplete',finishReason:finish});
    }
  }
}

export function hydrogenSvgResponse(data, options = {}) {
  const choice = data?.choices?.[0];
  const finish = choice?.finish_reason;
  // Preserve upstream errors and all abnormal termination checks. Only a
  // length-limited response with a structurally complete SVG may be recovered.
  if (data?.error || !choice || (finish !== 'stop' && finish !== 'length' &&
      (finish != null || Object.hasOwn(choice, 'finish_reason')))) {
    return svgChatResponse(data, options);
  }
  const content = choice.message?.content;
  const raw = Array.isArray(content)
    ? content.filter(p => p?.type === 'text' && typeof p.text === 'string').map(p => p.text).join('')
    : content;
  try {
    return {...completeStep3Svg(raw, options.parseXML), completed:false};
  } catch (cause) {
    if (finish !== 'length') throw cause;
    const usage = data?.usage;
    const counts = [
      ['output_tokens', usage?.completion_tokens],
      ['reasoning_tokens', usage?.completion_tokens_details?.reasoning_tokens]
    ].filter(([, value]) => Number.isSafeInteger(value) && value >= 0)
      .map(([name, value]) => `${name}=${value}`).join(', ');
    const message = options.chinese
      ? 'Gemini 已达到本次输出预算，但未返回完整 SVG，请重试。'
      : 'Gemini reached its output budget without a complete SVG; please retry.';
    throw Object.assign(new Error(message + ' (length' + (counts ? ', ' + counts : '') + ')', {cause}),
      {code:'hydrogen_svg_incomplete', finishReason:'length'});
  }
}
