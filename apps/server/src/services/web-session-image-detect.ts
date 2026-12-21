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
