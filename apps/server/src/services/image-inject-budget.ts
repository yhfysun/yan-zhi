/**
 * 历史图片注入预算（B1-2，2026-12-30）。
 *
 * 背景：实测发微信任务若干步出现 15k~25k 未缓存输入尖峰，主因之一是
 * `attachImagesToMessages` 对任意图片路径直接 `readFileBase64` 原样塞进历史消息
 * （`computer-use` 的截图虽有 `max_side=1568` 缩放，但用户附件/生成图没有）。
 * 这些图片随历史在后续每一步重复出现，是未缓存输入的重要来源。
 *
 * 策略：单张 + 总量双重 base64 字节预算；超限不塞 base64，仅保留消息里的路径文本
 * （模型可按需 `file_read` / `image_analyze` 重新读取），避免 native 图像库依赖
 * （sharp 未在 server 依赖中声明，不可假设打包可用）。
 */

export interface ImagePartCandidate {
  path: string;
  mime: string;
  base64: string;
}

/** 单张 base64 上限（字符≈字节）：≈1.1MB 原始图片 */
export const IMAGE_INJECT_MAX_SINGLE_BYTES = 1.5 * 1024 * 1024;
/** 一次请求注入所有历史图片的总 base64 上限：≈2.2MB 原始图片 */
export const IMAGE_INJECT_TOTAL_BYTES = 3 * 1024 * 1024;

export interface ImageBudgetResult<T extends ImagePartCandidate = ImagePartCandidate> {
  kept: T[];
  skipped: Array<{ path: string; reason: 'single' | 'total'; bytes: number }>;
}

/**
 * 按确定性顺序（输入顺序）筛选可内联的图片，纯函数、零 IO。
 * 跳过单张超限后继续尝试后续小图；遇总量超限则停止（后续都更大或已达预算）。
 * 泛型保留调用方附加在候选项上的字段（如所属消息引用）。
 */
export function selectImagesWithinBudget<T extends ImagePartCandidate>(
  items: readonly T[],
  opts?: { maxSingleBytes?: number; maxTotalBytes?: number },
): ImageBudgetResult<T> {
  const maxSingle = opts?.maxSingleBytes ?? IMAGE_INJECT_MAX_SINGLE_BYTES;
  const maxTotal = opts?.maxTotalBytes ?? IMAGE_INJECT_TOTAL_BYTES;
  const kept: T[] = [];
  const skipped: ImageBudgetResult<T>['skipped'] = [];
  let used = 0;
  for (const it of items) {
    const bytes = it.base64.length;
    if (bytes > maxSingle) {
      skipped.push({ path: it.path, reason: 'single', bytes });
      continue;
    }
    if (used + bytes > maxTotal) {
      skipped.push({ path: it.path, reason: 'total', bytes });
      continue;
    }
    kept.push(it);
    used += bytes;
  }
  return { kept, skipped };
}
