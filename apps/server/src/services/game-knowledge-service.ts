import type {
  GameKnowledgeBoundary,
  GameKnowledgeMap,
  GameKnowledgeRule,
  GameKnowledgeRuleKind,
} from '@yan-zhi/shared';
import { GameStoreError } from './game-project-store.js';
import { readProjectTextFile } from './game-workspace-store.js';

export interface GameKnowledgeDiagnostic {
  code: string;
  message: string;
  ruleId?: string;
}

export interface GameKnowledgeParseResult {
  ok: boolean;
  map: GameKnowledgeMap | null;
  diagnostics: GameKnowledgeDiagnostic[];
}

const RULE_ID = /^K[1-9][0-9]*$/;
const RULE_KINDS = new Set<GameKnowledgeRuleKind>(['skill', 'fact']);
const BOUNDARIES = new Set<GameKnowledgeBoundary>(['exact', 'simplified', 'fictionalised']);

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function parseGameKnowledgeMap(content: string): GameKnowledgeParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(content);
  } catch (error) {
    return {
      ok: false,
      map: null,
      diagnostics: [{
        code: 'KNOWLEDGE_INVALID_JSON',
        message: `design/knowledge.json 不是合法 JSON：${(error as Error).message}`,
      }],
    };
  }

  if (!isRecord(raw)) {
    return {
      ok: false,
      map: null,
      diagnostics: [{ code: 'KNOWLEDGE_OBJECT_REQUIRED', message: '知识规则表必须是 JSON 对象' }],
    };
  }

  const diagnostics: GameKnowledgeDiagnostic[] = [];
  if (raw.version !== 1) {
    diagnostics.push({ code: 'KNOWLEDGE_VERSION_UNSUPPORTED', message: '知识规则表 version 必须为 1' });
  }
  const goal = text(raw.goal);
  if (!goal) {
    diagnostics.push({ code: 'KNOWLEDGE_GOAL_REQUIRED', message: '知识规则表必须声明可观察的 goal' });
  }
  if (!Array.isArray(raw.rules) || raw.rules.length === 0) {
    diagnostics.push({ code: 'KNOWLEDGE_RULES_REQUIRED', message: '知识规则表必须包含至少一条规则' });
  }

  const rules: GameKnowledgeRule[] = [];
  const seen = new Set<string>();
  for (const [index, candidate] of (Array.isArray(raw.rules) ? raw.rules : []).entries()) {
    const rule = isRecord(candidate) ? candidate : {};
    const id = text(rule.id);
    if (!RULE_ID.test(id)) {
      diagnostics.push({
        code: 'RULE_ID_INVALID',
        message: `第 ${index + 1} 条规则 id 必须匹配 K1、K2…`,
      });
    } else if (seen.has(id)) {
      diagnostics.push({
        code: 'RULE_ID_DUPLICATE',
        message: `规则 ID 重复：${id}`,
        ruleId: id,
      });
    } else {
      seen.add(id);
    }

    const kind = text(rule.kind) as GameKnowledgeRuleKind;
    if (!RULE_KINDS.has(kind)) {
      diagnostics.push({
        code: 'RULE_KIND_INVALID',
        message: `${id || `第 ${index + 1} 条规则`} 的 kind 必须是 skill 或 fact`,
        ruleId: id || undefined,
      });
    }

    const statement = text(rule.statement);
    if (!statement) {
      diagnostics.push({
        code: 'RULE_STATEMENT_REQUIRED',
        message: `${id || `第 ${index + 1} 条规则`} 缺少 statement`,
        ruleId: id || undefined,
      });
    }

    const source = text(rule.source);
    if (!source) {
      diagnostics.push({
        code: 'RULE_SOURCE_REQUIRED',
        message: `${id || `第 ${index + 1} 条规则`} 缺少可检索来源`,
        ruleId: id || undefined,
      });
    }

    const boundary = text(rule.boundary) as GameKnowledgeBoundary;
    if (!BOUNDARIES.has(boundary)) {
      diagnostics.push({
        code: 'RULE_BOUNDARY_INVALID',
        message: `${id || `第 ${index + 1} 条规则`} 的 boundary 必须是 exact / simplified / fictionalised`,
        ruleId: id || undefined,
      });
    }
    const boundaryNote = text(rule.boundaryNote);
    if (boundary !== 'exact' && !boundaryNote) {
      diagnostics.push({
        code: 'RULE_BOUNDARY_NOTE_REQUIRED',
        message: `${id || `第 ${index + 1} 条规则`} 不是 exact 边界，必须说明简化或虚构范围`,
        ruleId: id || undefined,
      });
    }

    const misconception = text(rule.misconception);
    if (kind === 'skill' && !misconception) {
      diagnostics.push({
        code: 'RULE_MISCONCEPTION_REQUIRED',
        message: `${id || `第 ${index + 1} 条规则`} 是 skill 规则，必须声明可执行的 misconception`,
        ruleId: id || undefined,
      });
    }

    const dependsOn = Array.isArray(rule.dependsOn)
      ? rule.dependsOn.filter((item): item is string => typeof item === 'string' && RULE_ID.test(item))
      : [];
    rules.push({
      id,
      kind: RULE_KINDS.has(kind) ? kind : 'fact',
      statement,
      misconception: misconception || undefined,
      source,
      boundary: BOUNDARIES.has(boundary) ? boundary : 'simplified',
      boundaryNote: boundaryNote || undefined,
      mechanic: text(rule.mechanic) || undefined,
      verification: text(rule.verification) || undefined,
      dependsOn,
    });
  }

  return {
    ok: diagnostics.length === 0,
    map: diagnostics.length === 0
      ? {
          version: 1,
          goal,
          rules,
        }
      : null,
    diagnostics,
  };
}

export function readGameKnowledgeMap(projectId: string): GameKnowledgeMap {
  let content: string;
  try {
    content = readProjectTextFile(projectId, 'design/knowledge.json');
  } catch {
    throw new GameStoreError(
      'GROUND_TRUTH_KNOWLEDGE_MISSING',
      '工程缺少 design/knowledge.json，无法验证知识规则是否影响游戏结果',
    );
  }
  const result = parseGameKnowledgeMap(content);
  if (!result.map || !result.ok) {
    throw new GameStoreError(
      'GROUND_TRUTH_KNOWLEDGE_INVALID',
      result.diagnostics.map((item) => item.message).join('；'),
      { details: { diagnostics: result.diagnostics } },
    );
  }
  return result.map;
}
