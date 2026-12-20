/**
 * Token estimation. Deliberately rough and slightly pessimistic: the only
 * decisions that depend on it are *when to compact*, and compacting a little
 * early is harmless. Exact numbers arrive with each response (`usage`) and are
 * used to calibrate the ratio on the client.
 */

const CJK =
  /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7af\uf900-\ufaff\u3040-\u30ff\u3400-\u4dbf\uff00-\uffef]/g;

/** ≈ 1 token per CJK character, ≈ 1 token per 3 other characters. */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  const cjk = (text.match(CJK) || []).length;
  const rest = text.length - cjk;
  return Math.ceil(cjk + rest / 3);
}

/** Per-message framing overhead, scaled by the calibration ratio. */
export function estimateMessages(
  messages: { content: string }[],
  system = "",
  ratio = 1,
): number {
  let total = estimateTokens(system) + 16;
  for (const m of messages) total += estimateTokens(m.content) + 6;
  return Math.ceil(total * ratio);
}

/** True when an upstream error says the prompt did not fit the window. */
export function isContextOverflow(message: string): boolean {
  return /context (length|window)|maximum context|prompt is too long|exceeds? the max|range of input length|input length|too many tokens|exceeds? (the )?model'?s? maximum/i.test(
    message,
  );
}
