/** 聊天/状态栏等只读展示：优先别名，其次平台模型 ID，最后回退到会话原值。 */
export function resolveModelDisplayName(
  models: Array<{ id?: string; modelId?: string; alias?: string | null }>,
  modelRef: string | null | undefined,
): string {
  const ref = String(modelRef || '').trim();
  if (!ref) return '';
  const model = models.find((m) => String(m.id || '') === ref)
    || models.find((m) => String(m.modelId || '') === ref);
  return String(model?.alias || model?.modelId || ref).trim();
}

export interface ModelHoverInfo {
  name: string;
  modelId: string;
  platformName: string;
  apiUrl: string;
  protocol: string;
  tooltip: string;
}

/**
 * 消息/轨迹里展示真实模型名与所属平台明细（hover 提示）。
 *
 * 模型名取 model 表主键或 API model_id；平台名、接口地址、协议取 platform 表。
 * 查不到时只显示原引用，不编造平台信息。
 */
export function resolveModelHoverInfo(
  models: Array<{ id?: string; modelId?: string; alias?: string | null; platformId?: string }>,
  platforms: Array<{ id?: string; name?: string; apiUrl?: string; protocol?: string }>,
  modelRef: string | null | undefined,
): ModelHoverInfo | null {
  const ref = String(modelRef || '').trim();
  if (!ref) return null;
  const model = models.find((m) => String(m.id || '') === ref)
    || models.find((m) => String(m.modelId || '') === ref);
  const platform = model?.platformId
    ? platforms.find((p) => String(p.id || '') === String(model.platformId))
    : undefined;
  const name = String(model?.alias || model?.modelId || ref).trim();
  const apiModelId = String(model?.modelId || ref).trim();
  const platformName = String(platform?.name || '').trim();
  const apiUrl = String(platform?.apiUrl || '').trim();
  const protocol = String(platform?.protocol || '').trim();
  const lines = [`模型：${name}`];
  if (apiModelId && apiModelId !== name) lines.push(`模型 ID：${apiModelId}`);
  if (platformName) lines.push(`平台：${platformName}`);
  if (protocol) lines.push(`协议：${protocol}`);
  if (apiUrl) lines.push(`接口：${apiUrl}`);
  return { name, modelId: apiModelId, platformName, apiUrl, protocol, tooltip: lines.join('\n') };
}

/** 统一的模型展示标签（展示名 + hover 明细）；无 modelId 返回 null，程序消息不贴模型标签 */
export function resolveModelTag(
  models: Array<{ id?: string; modelId?: string; alias?: string | null; platformId?: string }>,
  platforms: Array<{ id?: string; name?: string; apiUrl?: string; protocol?: string }>,
  modelRef: string | null | undefined,
): { modelId: string; name: string; hover: string } | null {
  const ref = String(modelRef || '').trim();
  if (!ref) return null;
  const name = resolveModelDisplayName(models, ref);
  if (!name) return null;
  const hover = resolveModelHoverInfo(models, platforms, ref)?.tooltip || `模型：${name}`;
  return { modelId: ref, name, hover };
}
