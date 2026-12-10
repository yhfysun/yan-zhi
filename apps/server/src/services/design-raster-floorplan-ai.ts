// 智造设计 · 栅格户型图 → 视觉模型 → SVG → 现有确定性解析器。
// 视觉模型只负责矢量化，不做语义几何的静默猜测；结果仍必须过 parseFloorplanSvg 与江西规则。

import { extractJsonObject } from './design-room-graph-ai.js';
import { loadModelRow } from './model-row.js';
import { chatViaRow } from './llm-call.js';

const TIMEOUT_MS = 120_000;
const MAX_IMAGE_CHARS = 12_000_000;

const IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);

export interface RasterFloorplanRequest {
  userId: string;
  imageBase64: string;
  imageMime: string;
  scaleMmPerUnit?: number;
}

const SYSTEM_PROMPT = [
  '你是建筑图纸矢量化助手。只输出一个 JSON 对象，字段名为 svg。',
  'svg 必须是纯 SVG 文本，只包含房间矩形和可选房间名；不要外包框、图框、门窗、文字水印或装饰元素。',
  '每个房间必须是一个 <rect>，带 data-kind、data-name、data-floor。',
  'data-kind 只允许 living、bedroom、elderBedroom、dining、kitchen、bathroom、storage、farmTool、corridor、stair、terrace。',
  'SVG 用户单位使用毫米，矩形必须轴对齐，房间可相邻但不得相互重叠；不要使用 transform，也不要嵌入 image。',
  '按真实尺寸标注毫米：单层住宅面宽一般 9000~14000、进深 6000~12000；单个房间开间不宜超过 6000、进深不宜超过 6000，不要把多间房或整片空间合并成一个大矩形。',
  '多层户型必须给每个 <rect> 标 data-floor（首层为 1，逐层递增），楼梯在每层各画一个 stair 房间。',
  '不要输出解释文字、Markdown 或代码块围栏。',
].join('\n');

function cleanSvg(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export async function rasterFloorplanSvg(
  request: RasterFloorplanRequest,
): Promise<{ svg: string; warnings: string[] }> {
  const imageBase64 = request.imageBase64?.replace(/\s+/g, '') || '';
  if (!imageBase64) throw new Error('栅格户型图内容不能为空');
  if (imageBase64.length > MAX_IMAGE_CHARS) throw new Error('栅格户型图过大，请压缩后重试');
  const imageMime = String(request.imageMime || '').toLowerCase();
  if (!IMAGE_MIMES.has(imageMime)) throw new Error('只支持 PNG / JPEG / WebP 栅格图');

  const model = loadModelRow(request.userId);
  if (!model) throw new Error('没有可用的 LLM（请先在「模型平台」配置并启用一个支持视觉的对话模型）');

  const scale = Number.isFinite(request.scaleMmPerUnit) && request.scaleMmPerUnit! > 0
    ? request.scaleMmPerUnit!
    : 1;
  const user = [
    '请识别这张户型图或示意图，并把每个房间矢量化。',
    `SVG 用户单位对应 ${scale} 毫米。`,
    '按系统约定输出 JSON；不确定语义时也要给出最接近的 data-kind，但不要把家具或墙体画成房间。',
  ].join('\n');

  let content = '';
  try {
    const result = await chatViaRow(
      model,
      [
        { role: 'system', content: SYSTEM_PROMPT },
        {
          role: 'user',
          content: user,
          imageParts: [{ mime: imageMime, base64: imageBase64 }],
        },
      ],
      { maxTokens: 6000, signal: AbortSignal.timeout(TIMEOUT_MS) },
    );
    content = result.content;
  } catch (error) {
    const name = error instanceof Error ? error.name : '';
    const raw = error instanceof Error ? error.message : String(error);
    if (name === 'TimeoutError' || /timeout|aborted|abort/i.test(raw)) {
      throw new Error('视觉模型识别超时（默认 2 分钟），请压缩图片或换用更快的视觉模型后重试');
    }
    // 保留底层网络/鉴权线索，但加一句可操作提示，避免用户只看到裸异常
    throw new Error(`视觉模型调用失败：${raw}。请确认已配置一个支持图片输入的对话模型且网络可达`);
  }

  const parsed = extractJsonObject(content);
  const svg = cleanSvg((parsed as { svg?: unknown } | null)?.svg);
  if (!svg) throw new Error('AI 返回格式异常（结果里没有可解析的 svg 字段），请重试或更换提示词');
  if (!/<rect\b/i.test(svg)) throw new Error('AI 矢量化结果没有房间矩形，请重试');
  if (/<image\b/i.test(svg)) throw new Error('AI 返回的 SVG 仍包含位图，不能入库');
  if (/<g\b[^>]*\stransform\s*=/i.test(svg)) throw new Error('AI 返回的 SVG 包含 transform，不能入库');

  const warnings = [
    '栅格图识别结果是模型推断，入库后请在平面/求解结果中复核房间类型和尺寸',
  ];
  return { svg, warnings };
}
