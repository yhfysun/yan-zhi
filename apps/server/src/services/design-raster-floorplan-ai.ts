// 智造设计 · 栅格户型图 → 视觉模型 → SVG → 现有确定性解析器。
// 视觉模型只负责矢量化，不做语义几何的静默猜测；结果仍必须过 parseFloorplanSvg 与江西规则。

import { extractJsonObject } from './design-room-graph-ai.js';
import {
  guardRasterSvg,
  rasterJsonToSvg,
  unwrapModelSvg,
} from './design-raster-svg.js';
import { chatViaRow } from './llm-call.js';
import { resolveDesignVisionCandidates } from './design-model-config.js';

const TIMEOUT_MS = 180_000;
const MAX_IMAGE_CHARS = 16_000_000;

const IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);

export interface RasterFloorplanRequest {
  userId: string;
  imageBase64: string;
  imageMime: string;
  scaleMmPerUnit?: number;
}

const SYSTEM_PROMPT = [
  '你是住宅平面图识别助手。只看图片，把每个房间还原成轴对齐矩形。',
  '只输出一个 JSON 对象，不要 SVG、不要 Markdown、不要代码块、不要解释。固定格式：',
  '{"floors":[{"floor":1,"width":1000,"depth":800,"rooms":[{"name":"客厅","kind":"living","x":0,"y":0,"w":550,"h":420}]}]}',
  '规则：',
  '1. 坐标按整张平面图的外接矩形归一化到 0~1000，x 向右、y 向下，width/depth 是整层外接框。',
  '2. 每个房间写 name、kind、x、y、w、h；相邻房间共享边、互不重叠，保持原图相对位置和外轮廓，不要重新排版。',
  '3. kind 只能是 living、bedroom、elderBedroom、dining、kitchen、bathroom、storage、farmTool、corridor、stair、terrace。',
  '4. 多层分别写在 floors 数组，floor 从 1 递增；每层都画一个 stair 房间。',
  '5. 不要把家具、尺寸线、墙体厚度、门窗符号当成房间；看不准名称时按最接近的 kind 判断。',
  '6. 完整图片可能包含整栋房屋，不要截掉边缘房间。',
].join('\n');

export async function rasterFloorplanSvg(
  request: RasterFloorplanRequest,
): Promise<{ svg: string; warnings: string[] }> {
  const imageBase64 = request.imageBase64?.replace(/\s+/g, '') || '';
  if (!imageBase64) throw new Error('栅格户型图内容不能为空');
  if (imageBase64.length > MAX_IMAGE_CHARS) throw new Error('栅格户型图过大，请压缩后重试');
  const imageMime = String(request.imageMime || '').toLowerCase();
  if (!IMAGE_MIMES.has(imageMime)) throw new Error('只支持 PNG / JPEG / WebP 栅格图');

  // 候选来自后台「识图模型」配置；未配置时自动取 vision 能力模型（含讯飞等）。
  // 讯飞文本兼容 /v2 端点可能较慢，给更短超时并继续尝试下一个候选。
  const candidates = resolveDesignVisionCandidates(request.userId).slice(0, 4);
  if (!candidates.length) {
    throw new Error('没有可用的视觉模型（请先在「模型平台」配置并启用一个支持图片输入的对话模型）');
  }
  const isXunfeiTextCompat = (row: { api_url?: string }): boolean =>
    /xf-yun\.com\/v2/i.test(String(row.api_url || ''));

  const scale = Number.isFinite(request.scaleMmPerUnit) && request.scaleMmPerUnit! > 0
    ? request.scaleMmPerUnit!
    : 1;
  const user = [
    '请识别这张整栋房屋的平面图或户型示意图，严格按系统 JSON 格式返回房间矩形。',
    '沿用原图布局和方向，不重新求解排版；只输出 JSON。',
  ].join('\n');

  let lastError = '视觉模型没有返回可用结果';
  for (const model of candidates) {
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
        {
          maxTokens: 24_000,
          temperature: 0.1,
          signal: AbortSignal.timeout(isXunfeiTextCompat(model) ? 45_000 : TIMEOUT_MS),
        },
      );
      content = result.content;
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      const raw = error instanceof Error ? error.message : String(error);
      lastError = name === 'TimeoutError' || /timeout|aborted|abort/i.test(raw)
        ? `${model.label} 识别超时`
        : `${model.label} 调用失败：${raw}`;
      continue;
    }

    if (/无法查看(?:该)?图|没有可读的图片|无法识别[^。\n]{0,20}图片|text-only model|视觉分析被跳过|不支持.*图|image.*not supported/i.test(content)) {
      lastError = `${model.label} 未读取图片内容`;
      continue;
    }
    if (!content.trim()) {
      lastError = `${model.label} 没有返回内容`;
      continue;
    }

    const parsed = extractJsonObject(content);
    let svg = unwrapModelSvg((parsed as { svg?: unknown } | null)?.svg);
    let jsonWarnings: string[] = [];
    if (!svg && parsed) {
      const converted = rasterJsonToSvg(parsed, scale);
      if (converted) {
        svg = converted.svg;
        jsonWarnings = converted.warnings;
      }
    }
    if (!svg) {
      // 小视觉模型经常忽略 JSON 外壳，直接返回纯 SVG 或 Markdown 围栏里的 SVG。
      const direct = /<svg\b[\s\S]*?<\/svg>/i.exec(content)?.[0] || '';
      svg = unwrapModelSvg(direct);
    }
    if (!svg) {
      if (process.env.YZ_DEBUG_RASTER_SVG === '1') {
        console.warn('[design-raster] 模型未返回可解析 SVG：', content.slice(0, 600));
      }
      lastError = `${model.label} 返回格式异常`;
      continue;
    }
    const guard = guardRasterSvg(svg);
    if (!guard.ok) {
      lastError = `${model.label}：${guard.message}`;
      continue;
    }

    const warnings = [
      '栅格图识别结果是模型推断，入库后请在平面/求解结果中复核房间类型和尺寸',
      ...jsonWarnings,
    ];
    return { svg, warnings };
  }
  throw new Error(`视觉模型识别失败（已尝试 ${candidates.map((item) => item.label).join('、')}）：${lastError}。可在后台「智造设计模型」切换识图模型，或使用本地描线`);
}
