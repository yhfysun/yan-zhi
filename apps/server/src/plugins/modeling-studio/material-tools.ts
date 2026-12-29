import type { BuiltInTool, McpCallResult } from '@yan-zhi/core';
import {
  createModelingProjectProposal,
  getCurrentModelingProject,
} from '../../services/modeling-project-store.js';
import { diffModelingProjectDocuments } from '../../services/modeling-project-diff.js';
import { applyMaterialOperations, summarizeFreeModelMaterials } from './material-core.js';

const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;

function ok(payload: unknown): McpCallResult {
  return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }], isError: false };
}

function fail(message: string): McpCallResult {
  return { content: [{ type: 'text', text: `建模材质操作失败：${message}` }], isError: true };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function readProject(args: Record<string, unknown>, userId: string) {
  const projectId = String(args.projectId || '').trim();
  if (!projectId) throw new Error('projectId 必填（建模工作室项目 id）');
  const row = getCurrentModelingProject(userId, projectId);
  if (!row) {
    throw new Error(`项目 ${projectId} 还没有服务端 revision；请先在建模工作室保存一次，AI 才能基于它提案`);
  }
  const document = JSON.parse(row.documentJson) as Record<string, unknown>;
  if (document.format !== 'yanzhi.modeling.project' || Number(document.version) !== 2) {
    throw new Error('当前 revision 不是 yanzhi.modeling.project v2 文档');
  }
  return { projectId, row, document };
}

const projectArg = { type: 'string', description: '建模项目 id（与工作台地址栏/版本面板一致）' };

export const modelingMaterialInspectTool: BuiltInTool = {
  name: 'modeling_material_inspect',
  description:
    '只读检查一个建模项目里自由建模各对象的材质/纹理现状：投射方式、平铺、粗糙/金属/不透明、程序纹理类型、是否已有展 UV、笔迹层与 Seam 数量。'
    + '给 AI 材质操作前必须先调用本工具了解对象名与 hasUvs，不要凭记忆猜对象名。不写任何数据。',
  inputSchema: {
    type: 'object',
    properties: { projectId: projectArg },
    required: ['projectId'],
    additionalProperties: false,
  },
  async execute(args, ctx) {
    try {
      const userId = ctx?.userId || 'guest';
      const { projectId, row, document } = readProject(args, userId);
      return ok({
        projectId,
        revision: row.revision,
        objects: summarizeFreeModelMaterials(document),
      });
    } catch (error) {
      return fail(errorMessage(error));
    }
  },
};

export const modelingMaterialApplyTool: BuiltInTool = {
  name: 'modeling_material_apply',
  description:
    '为建模项目的自由建模对象生成「材质/纹理变更提案」：可设投射（box/cylindrical/spherical/planar/uvw，uvw 需对象已展 UV）、平铺/偏移/旋转、粗糙度、金属度、漫反射、自发光、不透明度，以及程序化基础色纹理（noise/gradient/checker/brick）或 image 纹理（dataURL）。'
    + '这是提案：只写提案表并返回 proposalId 与 diff，不直接改动 revision；必须等用户在建模工作室确认（accept 且 confirmed=true）才生效。'
    + '几何、UV 展开、Seam 标记与笔迹绘制不在本工具范围，需要时引导用户在工作台手工完成。单次最多 20 条操作。',
  inputSchema: {
    type: 'object',
    properties: {
      projectId: projectArg,
      note: { type: 'string', description: '给人看的变更说明，展示在提案列表' },
      operations: {
        type: 'array',
        minItems: 1,
        maxItems: 20,
        description: '按序应用的材质操作列表',
        items: {
          type: 'object',
          properties: {
            object: { type: 'string', description: '对象名或对象 id（先用 modeling_material_inspect 获取）' },
            action: { type: 'string', enum: ['set', 'remove'], description: 'set 应用材质补丁；remove 移除材质' },
            material: {
              type: 'object',
              description: '材质补丁，仅 set 时必填；未给字段保持原值，未启用材质时按默认值补齐',
              properties: {
                projection: { type: 'string', enum: ['box', 'cylindrical', 'spherical', 'planar', 'uvw'] },
                tile: { type: 'array', items: { type: 'number' }, description: '[u,v]，0.05–32' },
                offset: { type: 'array', items: { type: 'number' }, description: '[u,v]，-8–8' },
                rotationDeg: { type: 'number', description: '-360–360' },
                diffuse: { type: 'number', description: '0–1.5' },
                roughness: { type: 'number', description: '0.02–1' },
                metalness: { type: 'number', description: '0–1' },
                emissive: { type: 'string', description: '#rrggbb' },
                emissiveIntensity: { type: 'number', description: '0–4' },
                opacity: { type: 'number', description: '0.04–1' },
                texture: {
                  type: 'object',
                  description: '基础色纹理；null 表示清除纹理回到纯色',
                  properties: {
                    kind: { type: 'string', enum: ['noise', 'gradient', 'checker', 'brick', 'image'] },
                    image: { type: 'string', description: 'kind=image 时的 dataURL（≤4MB）' },
                    colorA: { type: 'string' },
                    colorB: { type: 'string' },
                    scale: { type: 'number', description: '1–16' },
                    softness: { type: 'number', description: '0–1' },
                    seed: { type: 'number', description: '0–999999' },
                    direction: { type: 'string', enum: ['u', 'v', 'radial'] },
                  },
                },
              },
            },
          },
          required: ['object'],
          additionalProperties: false,
        },
      },
    },
    required: ['projectId', 'operations'],
    additionalProperties: false,
  },
  async execute(args, ctx) {
    try {
      const userId = ctx?.userId || 'guest';
      const { projectId, row, document } = readProject(args, userId);
      const result = applyMaterialOperations(document, args.operations);
      const bytes = Buffer.byteLength(JSON.stringify(result.document), 'utf8');
      if (bytes > MAX_DOCUMENT_BYTES) throw new Error(`提案文档超过 ${Math.round(MAX_DOCUMENT_BYTES / 1024 / 1024)}MB 限制`);
      const diff = diffModelingProjectDocuments(document, result.document);
      const proposal = createModelingProjectProposal({
        userId,
        projectId,
        baseRevision: row.revision,
        documentJson: JSON.stringify(result.document),
        diffJson: JSON.stringify(diff),
        note: String(args.note || 'AI 材质/纹理提案'),
      });
      return ok({
        proposalId: proposal.id,
        projectId,
        baseRevision: proposal.baseRevision,
        status: proposal.status,
        applied: result.applied,
        diffSummary: diff.summary,
        nextStep: '向用户复述本提案影响的对象与效果，请其在建模工作室「版本提案」中确认；确认后才写入新 revision。不要声称材质已生效。',
      });
    } catch (error) {
      return fail(errorMessage(error));
    }
  },
};

export const MODELING_MATERIAL_TOOLS: readonly BuiltInTool[] = [
  modelingMaterialInspectTool,
  modelingMaterialApplyTool,
];
