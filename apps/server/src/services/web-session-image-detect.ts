/**
 * 网页会话图生图只接受“提交后真正新出现”的图片。
 * 参考图上传后可能延迟渲染成预览图；若只比较提交前的大图快照，会把预览图误当生成结果。
 */
export function freshGeneratedImageSources(input: {
  before: Iterable<string>;
  reference: Iterable<string>;
  current: Iterable<string>;
}): string[] {
  const excluded = new Set<string>([...input.before, ...input.reference]);
  return [...new Set(input.current)].filter((source) => !!source && !excluded.has(source));
}

/**
 * 同一张图在网页里常被重新编码、缩放或换一个临时 URL。
 * 只按 URL 排除仍会把参考图预览误判成结果，因此用低分辨率 RGB 指纹比较内容。
 */
export function isFingerprintNearDuplicate(
  reference: readonly number[],
  candidate: readonly number[],
  threshold = 0.04,
): boolean {
  if (!reference.length || reference.length !== candidate.length) return false;
  let absoluteDifference = 0;
  let channels = 0;
  for (let index = 0; index + 3 < reference.length; index += 4) {
    for (let channel = 0; channel < 3; channel += 1) {
      absoluteDifference += Math.abs(reference[index + channel] - candidate[index + channel]);
      channels += 1;
    }
  }
  return channels > 0 && absoluteDifference / (channels * 255) <= threshold;
}
