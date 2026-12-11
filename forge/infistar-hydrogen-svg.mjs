// Step 3 SVG initial drafts only. No bitmap, export or shared transport changes.
import {completeStep3Svg} from './step3-svg-request.mjs?v=20261112-svg-recovery';
import {svgChatResponse} from './svg-chat-response.mjs?v=20261112';

export const isInfistarHydrogenSvg = (provider, model) =>
  provider === 'infistar' && model === 'gemini-4-hydrogen';

export function hydrogenSvgBody(body) {
  // A foreground Hydrogen segment includes thinking and visible output in its
  // 65,536-token budget. Reserve more of that budget for the actual SVG.
  const adapted = {...body, max_tokens:65536, reasoning_effort:'low'};
  delete adapted.max_completion_tokens;
  return adapted;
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
