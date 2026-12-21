import sharp from 'sharp';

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

const FINGERPRINT_SIDE = 32;

/**
 * 同一张图在网页里常被重新编码、缩放或换一个临时 URL。
 * 只按 URL 排除仍会把参考图预览误判成结果，因此用低分辨率 RGB 指纹比较内容。
 */
async function imageFingerprint(buffer: Buffer): Promise<Buffer> {
  return sharp(buffer, { failOn: 'none', limitInputPixels: 40_000_000 })
    .rotate()
    .flatten({ background: '#ffffff' })
    .resize(FINGERPRINT_SIDE, FINGERPRINT_SIDE, { fit: 'fill' })
    .removeAlpha()
    .raw()
    .toBuffer();
}

export async function isNearDuplicateImage(
  reference: Buffer,
  candidate: Buffer,
  threshold = 0.04,
): Promise<boolean> {
  try {
    const [left, right] = await Promise.all([imageFingerprint(reference), imageFingerprint(candidate)]);
    if (!left.length || left.length !== right.length) return false;
    let absoluteDifference = 0;
    for (let index = 0; index < left.length; index += 1) {
      absoluteDifference += Math.abs(left[index] - right[index]);
    }
    const normalizedMae = absoluteDifference / (left.length * 255);
    return normalizedMae <= threshold;
  } catch {
    return false;
  }
}
