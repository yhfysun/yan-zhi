import { furnitureFootprint, furnitureOverlapsWall, presetRooms, type DesignPreset, type PlanFurniture } from './designStudioGeometry';
import { addFurniture, clearFurniture, FURNITURE_TEMPLATES, removeFurniture, rotateFurniture } from './designStudioFurnitureStore';
import { activePresetName, planWalls as storeWalls } from './designStudioPlanStore';

// ★ 楼层 id 由楼层注册表派生（designStudioFloors.ts），不再限定三层
type PlanFloor = string;

/**
 * AI 实时布局（LLM 驱动）：
 * 自然语言指令 + 户型/家具目录 → LLM 输出结构化 JSON → 校验（越界/重叠/穿墙）→ 落位。
 * LLM 不可用时由工作台回退到规则布局（applyAiLayout）。
 */

export interface LayoutItem {
  templateId: string;
  /** 家具中心坐标（mm，房间坐标系） */
  x: number;
  y: number;
  /** 0/90/180/270 */
  rotation?: number;
}

export interface LayoutApplyResult {
  placed: string[];
  rejected: Array<{ template: string; reason: string }>;
}

const MAX_ITEMS = 40;
const EDGE_MARGIN = 60;
const FURNITURE_GAP = 30;
const SNAP = 50;

function wallExtents(floor: PlanFloor): { minX: number; maxX: number; minY: number; maxY: number } {
  const walls = storeWalls(floor);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const wall of walls) {
    minX = Math.min(minX, wall.x1, wall.x2);
    maxX = Math.max(maxX, wall.x1, wall.x2);
    minY = Math.min(minY, wall.y1, wall.y2);
    maxY = Math.max(maxY, wall.y1, wall.y2);
  }
  if (!Number.isFinite(minX)) return { minX: 0, maxX: 13600, minY: 0, maxY: 8400 };
  return { minX, maxX, minY, maxY };
}

function buildLayoutPrompt(floor: PlanFloor, preset: DesignPreset, instruction: string): string {
  const ext = wallExtents(floor);
  const rooms = presetRooms(preset, floor)
    .map((room) => {
      const xs = room.polygon.map((p) => p[0]);
      const ys = room.polygon.map((p) => p[1]);
      return `${room.name}：x ${Math.min(...xs)}~${Math.max(...xs)}，y ${Math.min(...ys)}~${Math.max(...ys)}`;
    })
    .join('；');
  const catalog = FURNITURE_TEMPLATES.map((t) => `${t.key}（${t.name}，${t.w}×${t.h}×高${t.height}）`).join('；');
  return [
    `户型：${preset === 'courtyard' ? '中式宅院' : '118㎡ 两层三居'}，当前楼层 ${floor === 'floor2' ? 'F2' : 'F1'}。`,
    `楼层墙网范围：x ${ext.minX}~${ext.maxX}，y ${ext.minY}~${ext.maxY}（mm）。`,
    `房间与范围：${rooms}`,
    `可用家具目录（templateId 必须从中选择）：${catalog}`,
    `用户需求：${instruction || '常规舒适布局'}`,
  ].join('\n');
}

/** 调用后端 LLM 代理，返回解析后的布局 JSON（网络/解析失败抛错，由调用方回退规则布局） */
export async function generateLayoutPlan(
  platformId: string,
  model: string,
  instruction: string,
  floor: PlanFloor,
  preset: DesignPreset = activePresetName(),
): Promise<LayoutItem[]> {
  const { apiFetch } = await import('../../api/client');
  const content = await callChatCompletion(platformId, model, LAYOUT_SYSTEM_PROMPT, buildLayoutPrompt(floor, preset, instruction));
  return parseLayoutJson(content);
}

export const LAYOUT_SYSTEM_PROMPT = [
  '你是室内家具布局引擎。只输出一个 JSON 对象，不要 markdown、不要解释。',
  '格式：{"items":[{"templateId":"sofa","x":3400,"y":4200,"rotation":90}]}。',
  '规则：x/y 是家具中心坐标（mm）；templateId 必须来自目录；rotation 只能 0/90/180/270；',
  '家具不得穿墙（贴墙留 ≥50mm）、不得与已放置家具重叠、床/衣柜沿墙摆放；总件数 ≤25。',
].join('\n');

async function callChatCompletion(platformId: string, model: string, system: string, user: string): Promise<string> {
  const { apiFetch } = await import('../../api/client');
  const result = await apiFetch<any>('/api/llm/chat/completions', {
    method: 'POST',
    body: JSON.stringify({
      platformId,
      payload: {
        model,
        stream: false,
        temperature: 0.3,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      },
    }),
  });
  if (!('data' in result)) {
    throw new Error((result as { error?: string }).error || 'LLM 请求失败');
  }
  const content = result.data?.choices?.[0]?.message?.content;
  if (!content) throw new Error('LLM 返回为空');
  return String(content);
}

/** 宽容解析：剥 markdown 围栏、截取首个完整 JSON 对象 */
export function parseLayoutJson(content: string): LayoutItem[] {
  const cleaned = content.replace(/```(?:json)?/g, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('LLM 未返回 JSON');
  const parsed = JSON.parse(cleaned.slice(start, end + 1)) as { items?: LayoutItem[] };
  if (!Array.isArray(parsed.items)) throw new Error('布局 JSON 缺少 items');
  return parsed.items.filter((item) => item && typeof item.templateId === 'string');
}

/** 校验并落位：越界/重叠/穿墙的项拒绝并给原因；先清空当前家具（整体重排语义） */
export function applyLayoutPlan(items: LayoutItem[], floor: PlanFloor): LayoutApplyResult {
  clearFurniture();
  const walls = storeWalls(floor);
  const ext = wallExtents(floor);
  const placed: string[] = [];
  const rejected: Array<{ template: string; reason: string }> = [];
  const placedFps: Array<{ minX: number; maxX: number; minY: number; maxY: number }> = [];

  for (const item of items.slice(0, MAX_ITEMS)) {
    const template = FURNITURE_TEMPLATES.find((t) => t.key === item.templateId || t.name === item.templateId);
    if (!template) {
      rejected.push({ template: item.templateId, reason: '家具库没有该品类' });
      continue;
    }
    const rotation = (item.rotation === 90 || item.rotation === 180 || item.rotation === 270 ? item.rotation : 0) as 0 | 90 | 180 | 270;
    const fpW = rotation % 180 === 90 ? template.h : template.w;
    const fpH = rotation % 180 === 90 ? template.w : template.h;
    const centerX = Math.round((item.x || 0) / SNAP) * SNAP;
    const centerY = Math.round((item.y || 0) / SNAP) * SNAP;
    const minX = centerX - fpW / 2;
    const maxX = centerX + fpW / 2;
    const minY = centerY - fpH / 2;
    const maxY = centerY + fpH / 2;
    if (minX < ext.minX + EDGE_MARGIN || maxX > ext.maxX - EDGE_MARGIN || minY < ext.minY + EDGE_MARGIN || maxY > ext.maxY - EDGE_MARGIN) {
      rejected.push({ template: template.name, reason: '超出户型范围' });
      continue;
    }
    if (placedFps.some((fp) => minX < fp.maxX + FURNITURE_GAP && maxX > fp.minX - FURNITURE_GAP && minY < fp.maxY + FURNITURE_GAP && maxY > fp.minY - FURNITURE_GAP)) {
      rejected.push({ template: template.name, reason: '与其他家具重叠' });
      continue;
    }
    const candidate: PlanFurniture = {
      id: 'ai-preview',
      name: template.name,
      floor,
      kind: template.kind,
      shape: template.shape,
      x: template.shape === 'circle'
        ? centerX
        : centerX - (rotation % 180 === 90 ? template.h : template.w) / 2,
      y: template.shape === 'circle'
        ? centerY
        : centerY - (rotation % 180 === 90 ? template.w : template.h) / 2,
      w: template.w,
      h: template.h,
      height: template.height,
      rotation,
    };
    // 预检穿墙（用编辑后墙网）
    if (furnitureOverlapsWall(candidate, floor, walls)) {
      rejected.push({ template: template.name, reason: '穿墙' });
      continue;
    }
    const added = addFurniture(template, floor, [centerX, centerY]);
    for (let times = 0; times < rotation / 90; times += 1) rotateFurniture(added.id);
    // addFurniture 的避让偏移可能挪位：落位后若穿墙或与已放置项重叠 → 拒绝移除
    const finalFp = furnitureFootprint(added);
    if (added.invalid || furnitureOverlapsWall(added, floor, walls)) {
      rejected.push({ template: template.name, reason: '穿墙' });
      removeFurniture(added.id);
      continue;
    }
    if (placedFps.some((p) => finalFp.x < p.maxX && finalFp.x + finalFp.w > p.minX && finalFp.y < p.maxY && finalFp.y + finalFp.h > p.minY)) {
      rejected.push({ template: template.name, reason: '与其他家具重叠' });
      removeFurniture(added.id);
      continue;
    }
    placed.push(added.id);
    placedFps.push({ minX: finalFp.x, maxX: finalFp.x + finalFp.w, minY: finalFp.y, maxY: finalFp.y + finalFp.h });
  }
  return { placed, rejected };
}
