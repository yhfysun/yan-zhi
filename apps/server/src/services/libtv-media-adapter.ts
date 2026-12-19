/**
 * LibTV Remote MCP 媒体执行适配器。
 *
 * 工具名与语义以官方 `libtv-use` Skill / 实时 MCP schema 为准：
 * - 模型：search_models / get_model
 * - 项目：create_project / target_project
 * - 媒体：upload_ticket → 直传 → upload_complete → upload_media
 * - 生成：generation_submit（纯文本）或 generate_video（画布参考）
 * - 恢复：task_status / read_node
 *
 * 本适配器不猜模型名，不把本地路径直接传给远端；遇到当前 schema 无法映射的
 * 必填字段时立即报错，避免错误提交或重复付费。
 */
import { createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  LIBTV_CONNECTOR_TEMPLATE,
  type DramaMediaReference,
  type DramaReferenceRole,
  type DramaVideoModelContract,
  type LibtvVideoGenerateRequest,
  type McpTool,
} from '@yan-zhi/shared';
import { db } from '../db.js';
import { resolveArtifactDirFor } from '../host-bridge.js';
import {
  callMcpToolResult,
  listLiveMcpTools,
} from '../mcp/client-manager.js';
import { getPersonalMcpOAuthStatus } from '../mcp/personal-oauth.js';
import { asRecord, extractLastJsonObject, isRecord } from './json-payload.js';

const LIBTV_URL = LIBTV_CONNECTOR_TEMPLATE.url;
const MAX_REMOTE_BYTES = 500 * 1024 * 1024;

export type LibtvProbeStatus = 'not_connected' | 'needs_auth' | 'ready' | 'error';

export interface LibtvProbeResult {
  engine: 'libtv';
  status: LibtvProbeStatus;
  detail: string;
  guidance: string[];
  serverId?: string;
}

export interface LibtvProviderResult {
  ok: boolean;
  taskId?: string;
  nodeId?: string;
  projectId?: string;
  status?: 'queued' | 'running' | 'review' | 'completed' | 'failed' | 'cancelled';
  outputUrls?: string[];
  outputFile?: string;
  traceId?: string;
  outcomeUnknown?: boolean;
  error?: string;
  actualCostCny?: number;
  raw?: unknown;
}

export interface LibtvSubmitContext {
  projectId?: string;
  projectTitle?: string;
  externalProjectId?: string;
  userId?: string | null;
}

export interface LibtvAdapterDeps {
  findServerId?: (userKey: string) => string | null;
  tools?: (serverId: string, userKey: string) => Promise<McpTool[]>;
  callTool?: (
    serverId: string,
    toolName: string,
    args: Record<string, unknown>,
    userKey: string,
  ) => Promise<unknown>;
  download?: (url: string, outputDir: string, hint: string) => Promise<string>;
}

function userKeyOf(userId?: string | null): string {
  return String(userId || 'guest');
}

function defaultFindServerId(userKey: string): string | null {
  try {
    const row = db.prepare(
      'SELECT id FROM mcp_server WHERE user_id = ? AND url = ? ORDER BY created_at ASC LIMIT 1',
    ).get(userKey, LIBTV_URL) as { id?: string } | undefined;
    return row?.id || null;
  } catch {
    return null;
  }
}

function safeSegment(value: string): string {
  return String(value || 'unknown').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 100) || 'unknown';
}

function mediaOutputDir(userId: string | null | undefined, taskKey: string): string {
  const root = resolveArtifactDirFor({ category: 'intermediate' }).dir;
  return path.join(root, 'drama-external-media', 'libtv', safeSegment(userIdOf(userId)), safeSegment(taskKey));
}

function userIdOf(userId?: string | null): string {
  return String(userId || 'guest');
}

function extensionFromUrl(url: string, fallback = '.mp4'): string {
  try {
    const ext = path.extname(new URL(url).pathname).toLowerCase();
    return /^\.[a-z0-9]{2,5}$/.test(ext) ? ext : fallback;
  } catch {
    return fallback;
  }
}

async function downloadRemoteFile(url: string, outputDir: string, hint: string): Promise<string> {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('LibTV 产物地址必须是 HTTP/HTTPS');
  }
  await mkdir(outputDir, { recursive: true });
  const file = path.join(outputDir, `${safeSegment(hint)}${extensionFromUrl(url)}`);
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`LibTV 产物下载失败：HTTP ${res.status}`);
  const length = Number(res.headers.get('content-length') || 0);
  if (length > MAX_REMOTE_BYTES) throw new Error('LibTV 产物超过 500MB 安全上限');
  await pipeline(Readable.fromWeb(res.body as never), createWriteStream(file));
  const info = await stat(file);
  if (info.size > MAX_REMOTE_BYTES) {
    await rm(file, { force: true });
    throw new Error('LibTV 产物超过 500MB 安全上限');
  }
  return file;
}

type JsonSchema = Record<string, unknown>;

interface SchemaField {
  names: string[];
  value: unknown;
  includeWhenEmpty?: boolean;
}

function normalizeKey(value: string): string {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function objectSchemaOf(schema: unknown): JsonSchema {
  const raw = asRecord(schema) as JsonSchema;
  if (isRecord(raw.properties)) return raw;
  for (const branch of [...(Array.isArray(raw.anyOf) ? raw.anyOf : []), ...(Array.isArray(raw.oneOf) ? raw.oneOf : [])]) {
    const nested = objectSchemaOf(branch);
    if (isRecord(nested.properties)) return nested;
  }
  return raw;
}

function propertySchemasOf(schema: unknown): Record<string, JsonSchema> {
  const root = objectSchemaOf(schema);
  if (!isRecord(root.properties)) return {};
  const out: Record<string, JsonSchema> = {};
  for (const [key, value] of Object.entries(root.properties)) out[key] = asRecord(value) as JsonSchema;
  return out;
}

export function pickSchemaProperty(schema: unknown, names: string[]): { key: string; schema: JsonSchema } | null {
  const properties = propertySchemasOf(schema);
  const normalized = new Map(Object.keys(properties).map((key) => [normalizeKey(key), key]));
  for (const name of names) {
    const hit = normalized.get(normalizeKey(name));
    if (hit) return { key: hit, schema: properties[hit] };
  }
  return null;
}

function coerceValueForSchema(value: unknown, schema: unknown): unknown {
  const rawSchema = asRecord(schema) as JsonSchema;
  const enumValues = Array.isArray(rawSchema.enum) ? rawSchema.enum : [];
  if (enumValues.length && typeof value === 'string') {
    const exact = enumValues.find((item) => String(item) === value);
    if (exact !== undefined) return exact;
    const normalized = normalizeKey(value);
    const fuzzy = enumValues.find((item) => normalizeKey(String(item)) === normalized);
    return fuzzy !== undefined ? fuzzy : value;
  }
  if (Array.isArray(value) && rawSchema.items) {
    return value.map((item) => coerceValueForSchema(item, rawSchema.items));
  }
  if (isRecord(value) && Object.keys(propertySchemasOf(rawSchema)).length) {
    const nestedFields: SchemaField[] = Object.entries(value).map(([key, item]) => ({ names: [key], value: item }));
    return buildSchemaArgs(rawSchema, nestedFields);
  }
  return value;
}

/**
 * 按真实工具 schema 映射逻辑字段，只发送 schema 声明的键；
 * additionalProperties=true 时才透传首个候选键。
 */
export function buildSchemaArgs(schema: unknown, fields: SchemaField[]): Record<string, unknown> {
  const root = objectSchemaOf(schema);
  const properties = propertySchemasOf(root);
  const additional = root.additionalProperties === true;
  const args: Record<string, unknown> = {};
  for (const field of fields) {
    if (field.value === undefined || field.value === null) continue;
    const picked = pickSchemaProperty(root, field.names);
    if (picked) {
      args[picked.key] = coerceValueForSchema(field.value, picked.schema);
    } else if (additional) {
      args[field.names[0]] = coerceValueForSchema(field.value, {});
    } else if (!Object.keys(properties).length) {
      args[field.names[0]] = field.value;
    } else if (field.includeWhenEmpty) {
      args[field.names[0]] = field.value;
    }
  }
  return args;
}

function realTool(tools: McpTool[], name: string): McpTool | null {
  return tools.find((tool) => tool.name === name) || null;
}

function toolInputSchema(tools: McpTool[], name: string): JsonSchema {
  return asRecord(realTool(tools, name)?.inputSchema) as JsonSchema;
}

function parseToolPayload(result: unknown, text?: string): unknown {
  if (result !== undefined && result !== null && result !== '') return result;
  return extractLastJsonObject(String(text || ''));
}

function firstStringByKeys(input: unknown, keys: string[], depth = 0): { key: string; value: string } | null {
  if (!isRecord(input) || depth > 10) return null;
  const wanted = new Set(keys.map(normalizeKey));
  for (const [key, value] of Object.entries(input)) {
    if (!wanted.has(normalizeKey(key))) continue;
    if (typeof value === 'string' && value.trim()) return { key, value: value.trim() };
    if (typeof value === 'number' && Number.isFinite(value)) return { key, value: String(value) };
  }
  for (const value of Object.values(input)) {
    if (isRecord(value)) {
      const hit = firstStringByKeys(value, keys, depth + 1);
      if (hit) return hit;
    } else if (Array.isArray(value)) {
      for (const item of value) {
        const hit = firstStringByKeys(item, keys, depth + 1);
        if (hit) return hit;
      }
    }
  }
  return null;
}

function firstNumberByKeys(input: unknown, keys: string[], depth = 0): number | undefined {
  if (!isRecord(input) || depth > 10) return undefined;
  const wanted = new Set(keys.map(normalizeKey));
  for (const [key, value] of Object.entries(input)) {
    if (!wanted.has(normalizeKey(key))) continue;
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  for (const value of Object.values(input)) {
    if (isRecord(value)) {
      const hit = firstNumberByKeys(value, keys, depth + 1);
      if (hit !== undefined) return hit;
    } else if (Array.isArray(value)) {
      for (const item of value) {
        const hit = firstNumberByKeys(item, keys, depth + 1);
        if (hit !== undefined) return hit;
      }
    }
  }
  return undefined;
}

function firstBoolByKeys(input: unknown, keys: string[], depth = 0): boolean | undefined {
  if (!isRecord(input) || depth > 10) return undefined;
  const wanted = new Set(keys.map(normalizeKey));
  for (const [key, value] of Object.entries(input)) {
    if (!wanted.has(normalizeKey(key))) continue;
    if (typeof value === 'boolean') return value;
    if (value === 'true' || value === 'false') return value === 'true';
  }
  for (const value of Object.values(input)) {
    if (isRecord(value)) {
      const hit = firstBoolByKeys(value, keys, depth + 1);
      if (hit !== undefined) return hit;
    }
  }
  return undefined;
}

function stringArrayByKeys(input: unknown, keys: string[], depth = 0): string[] {
  if (!isRecord(input) || depth > 10) return [];
  const wanted = new Set(keys.map(normalizeKey));
  for (const [key, value] of Object.entries(input)) {
    if (!wanted.has(normalizeKey(key))) continue;
    if (Array.isArray(value)) {
      return value.map((item) => (
        typeof item === 'string'
          ? item
          : isRecord(item)
            ? String(item.id || item.name || item.type || item.value || '')
            : String(item || '')
      )).filter(Boolean);
    }
    if (typeof value === 'string' && value.trim()) return [value.trim()];
  }
  for (const value of Object.values(input)) {
    if (isRecord(value)) {
      const hit = stringArrayByKeys(value, keys, depth + 1);
      if (hit.length) return hit;
    }
  }
  return [];
}

function collectMediaUrls(input: unknown, depth = 0, out: string[] = []): string[] {
  if (depth > 10) return out;
  if (isRecord(input)) {
    for (const [key, value] of Object.entries(input)) {
      if (typeof value === 'string' && /^https?:\/\//i.test(value.trim())) {
        if (
          /(video|output|result|media|download|file|url|src|play)/i.test(key)
          && !/(project|canvas|browser|handoff|open|page|web)/i.test(key)
        ) {
          out.push(value.trim());
        }
      } else {
        collectMediaUrls(value, depth + 1, out);
      }
    }
  } else if (Array.isArray(input)) {
    for (const item of input) collectMediaUrls(item, depth + 1, out);
  }
  return [...new Set(out)];
}

function collectModelRecords(input: unknown, out: Record<string, unknown>[] = [], depth = 0): Record<string, unknown>[] {
  if (depth > 9) return out;
  if (Array.isArray(input)) {
    for (const item of input) collectModelRecords(item, out, depth + 1);
    return out;
  }
  if (!isRecord(input)) return out;
  const id = firstStringByKeys(input, ['model', 'modelKey', 'modelId', 'id']);
  const looksLikeModel = !!id && (
    'name' in input || 'description' in input || 'inputContract' in input
    || 'type' in input || 'modalities' in input || 'modes' in input || 'capabilities' in input
  );
  if (looksLikeModel) out.push(input);
  for (const value of Object.values(input)) {
    if (isRecord(value) || Array.isArray(value)) collectModelRecords(value, out, depth + 1);
  }
  return out;
}

const ALL_VIDEO_ROLES: DramaReferenceRole[] = [
  'character-identity', 'character-outfit', 'character-action', 'scene', 'prop',
  'style', 'first-frame', 'last-frame', 'audio', 'video-motion',
];

function inputKindsFromModel(raw: Record<string, unknown>): DramaVideoModelContract['inputKinds'] {
  const kinds = new Set<DramaVideoModelContract['inputKinds'][number]>();
  const add = (kind: DramaVideoModelContract['inputKinds'][number]) => kinds.add(kind);
  const explicit = stringArrayByKeys(raw, ['inputKinds', 'inputTypes']);
  if (explicit.length) {
    for (const item of explicit) {
      const value = item.toLowerCase();
      if (/text|prompt/.test(value)) add('text');
      if (/image/.test(value)) add('image');
      if (/video/.test(value)) add('video');
      if (/audio|sound/.test(value)) add('audio');
    }
    return [...kinds];
  }
  const modes = stringArrayByKeys(raw, ['modalities', 'modes', 'capabilities', 'referenceTypes']);
  for (const item of modes) {
    const value = item.toLowerCase();
    if (/(^|-)text($|-)|text-to-video|t2v|prompt/.test(value)) add('text');
    if (/image|i2v|frame|image-to-video|reference-to-video|reference|omni/.test(value)) add('image');
    if (/videoedit|video-edit|video-to-video|v2v|reference-video|reference-to-video|reference|omni/.test(value)) add('video');
    if (/audio|music|sound|voice/.test(value)) add('audio');
  }
  return [...kinds];
}

function looksLikeVideoModel(raw: Record<string, unknown>): boolean {
  const markers = [
    firstStringByKeys(raw, ['type', 'category', 'mediaType', 'modality', 'modelType'])?.value || '',
    ...stringArrayByKeys(raw, ['capabilities', 'modalities', 'modes', 'outputKinds']),
  ].join(' ').toLowerCase();
  if (/(image|audio|llm|chat|embedding)/.test(markers) && !/(video|i2v|t2v|r2v|v2v)/.test(markers)) return false;
  return true;
}

export function normalizeLibtvModelContract(
  input: unknown,
  fallbackKey?: string,
): DramaVideoModelContract | null {
  const raw = isRecord(input) ? input : {};
  const inputContract = asRecord(raw.inputContract);
  const modelKey = firstStringByKeys(inputContract, ['model', 'modelKey', 'modelId', 'id'])?.value
    || firstStringByKeys(raw, ['model', 'modelKey', 'modelId', 'id'])?.value
    || fallbackKey
    || '';
  if (!modelKey) return null;
  const maxDurationSec = firstNumberByKeys(inputContract, [
    'maxDurationSec', 'maxDuration', 'durationMax', 'maxDurationSeconds', 'maxSeconds',
  ]) ?? firstNumberByKeys(raw, [
    'maxDurationSec', 'maxDuration', 'durationMax', 'maxDurationSeconds', 'maxSeconds',
  ]) ?? 0;
  const maxReferences = firstNumberByKeys(inputContract, [
    'maxReferences', 'maxReferenceCount', 'referenceLimit', 'maxRefs',
  ]) ?? firstNumberByKeys(raw, [
    'maxReferences', 'maxReferenceCount', 'referenceLimit', 'maxRefs',
  ]) ?? 0;
  const nativeAudio = firstBoolByKeys(inputContract, [
    'nativeAudio', 'supportsAudio', 'audio', 'supportsNativeAudio',
  ]) ?? firstBoolByKeys(raw, [
    'nativeAudio', 'supportsAudio', 'audio', 'supportsNativeAudio',
  ]) ?? false;
  const inputKinds = inputKindsFromModel(inputContract);
  const fallbackKinds = inputKindsFromModel(raw);
  const kinds = [...new Set([...inputKinds, ...fallbackKinds])];
  const supportsFirstFrame = firstBoolByKeys(inputContract, [
    'supportsFirstFrame', 'firstFrame', 'supportsImageToVideo',
  ]) ?? firstBoolByKeys(raw, [
    'supportsFirstFrame', 'firstFrame', 'supportsImageToVideo',
  ]);
  const supportedLanguages = stringArrayByKeys(inputContract, ['supportedLanguages', 'languages']);
  const pricingRaw = asRecord(inputContract.pricing || raw.pricing);
  const perSecond = Number(asRecord(pricingRaw).perSecond);
  const pricing = Number.isFinite(perSecond) && perSecond >= 0
    ? {
        currency: 'CNY' as const,
        perSecond,
        source: 'provider-live' as const,
      }
    : undefined;
  const supportedReferenceRoles = ALL_VIDEO_ROLES.filter((role) => {
    if ((role === 'audio') && !nativeAudio) return false;
    if ((role === 'first-frame' || role === 'last-frame') && supportsFirstFrame === false) return false;
    return true;
  });
  return {
    modelKey,
    platformId: 'libtv',
    maxDurationSec: maxDurationSec > 0 ? maxDurationSec : 0,
    maxReferences: maxReferences > 0 ? maxReferences : 0,
    supportedReferenceRoles,
    nativeAudio,
    supportedLanguages,
    inputKinds: kinds.length ? kinds : ['text', 'image', 'video', 'audio'],
    ...(supportsFirstFrame !== undefined ? { supportsFirstFrame } : {}),
    ...(pricing ? { pricing } : {}),
    contractSource: 'provider-live',
  };
}

export function parseLibtvSearchModels(input: unknown): DramaVideoModelContract[] {
  const records = collectModelRecords(input).filter(looksLikeVideoModel);
  const out: DramaVideoModelContract[] = [];
  const seen = new Set<string>();
  for (const raw of records) {
    const contract = normalizeLibtvModelContract(raw);
    if (!contract || seen.has(contract.modelKey)) continue;
    seen.add(contract.modelKey);
    out.push(contract);
  }
  return out;
}

function pickIntent(schema: unknown, hasFrame: boolean, hasReferences: boolean): string | undefined {
  const intentProperty = pickSchemaProperty(schema, ['intent', 'generationIntent']);
  if (!intentProperty) return undefined;
  const enumValues = Array.isArray(asRecord(intentProperty.schema).enum)
    ? asRecord(intentProperty.schema).enum as unknown[]
    : [];
  const values = enumValues.map(String);
  const matchers = hasFrame && hasReferences
    ? [/reference|omni|r2v|multi/i, /frame|i2v|first/i]
    : hasFrame
      ? [/frame|i2v|first/i, /reference|r2v/i]
      : hasReferences
        ? [/reference|omni|r2v|multi/i, /frame|i2v/i]
        : [/text|t2v/i, /reference|r2v/i];
  for (const matcher of matchers) {
    const hit = values.find((value) => matcher.test(value));
    if (hit) return hit;
  }
  if (values.length) return values[0];
  return hasReferences ? 'reference' : hasFrame ? 'i2v' : 't2v';
}

function parameterSchemas(raw: unknown): Array<{ name: string; schema: JsonSchema }> {
  if (Array.isArray(raw)) {
    return raw.map((item) => {
      const obj = asRecord(item) as JsonSchema;
      const name = firstStringByKeys(obj, ['name', 'key', 'field', 'id'])?.value || '';
      return name ? { name, schema: asRecord(obj.schema || obj) as JsonSchema } : null;
    }).filter((item): item is { name: string; schema: JsonSchema } => !!item);
  }
  const obj = asRecord(raw);
  return Object.entries(obj).map(([name, schema]) => ({ name, schema: asRecord(schema) as JsonSchema }));
}

function buildModelParams(request: LibtvVideoGenerateRequest, modelInput: unknown): Record<string, unknown> {
  const sandbox = asRecord(modelInput);
  const contract = asRecord(sandbox.inputContract);
  const params = parameterSchemas(contract.parameterSchemas || contractParamSchemas(contract));
  if (!params.length) return {};
  const out: Record<string, unknown> = {};
  const assign = (names: string[], value: unknown) => {
    if (value === undefined || value === null || value === '') return;
    for (const param of params) {
      const normalized = normalizeKey(param.name);
      if (!names.some((name) => normalizeKey(name) === normalized)) continue;
      out[param.name] = coerceValueForSchema(value, param.schema);
      return;
    }
  };
  assign(['duration', 'durationSec', 'durationSeconds', 'seconds', 'durationS'], request.durationSec);
  const size = request.size || '';
  const ratio = /^\d+(?:\.\d+)?:\d+(?:\.\d+)?$/.test(size)
    ? size
    : /^(\d+)x(\d+)$/.exec(size)?.[1] && /^(\d+)x(\d+)$/.exec(size)?.[2]
      ? (() => {
          const m = /^(\d+)x(\d+)$/.exec(size)!;
          return `${m[1]}:${m[2]}`;
        })()
      : undefined;
  assign(['aspectRatio', 'ratio', 'aspect_ratio', 'size'], ratio || size || undefined);
  if (/^(480p|720p|1080p|2k|4k)$/i.test(size)) assign(['resolution'], size.toLowerCase());
  return out;
}

function contractParamSchemas(contract: Record<string, unknown>): unknown {
  return contract.parameterSchemas || contract.params || contract.parameters || {};
}

function mergeUploadTicketPayload(input: unknown): Record<string, unknown> {
  const root = asRecord(input);
  if (isRecord(root.ticket)) return { ...root, ...root.ticket };
  if (isRecord(root.result)) return { ...root, ...root.result };
  return root;
}

async function readFileBuffer(file: string): Promise<Buffer> {
  const info = await stat(file);
  if (!info.isFile()) throw new Error(`LibTV 参考素材不是文件：${file}`);
  if (info.size > MAX_REMOTE_BYTES) throw new Error(`LibTV 参考素材超过 500MB：${path.basename(file)}`);
  return await readFile(file);
}

function contentTypeForFile(file: string): string {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.mp4') return 'video/mp4';
  if (ext === '.mov') return 'video/quicktime';
  if (ext === '.mp3') return 'audio/mpeg';
  if (ext === '.wav') return 'audio/wav';
  if (ext === '.m4a') return 'audio/mp4';
  return 'application/octet-stream';
}

export function createLibtvMediaAdapter(deps: LibtvAdapterDeps = {}) {
  const findServerId = deps.findServerId || defaultFindServerId;
  const listTools = deps.tools || (async (serverId, userKey) => await listLiveMcpTools(serverId, userKey));
  const callTool = deps.callTool || (async (serverId, toolName, args, userKey) => {
    const r = await callMcpToolResult(serverId, toolName, args, userKey);
    if (r.isError) throw new Error(r.text || `LibTV 工具 ${toolName} 返回错误`);
    return parseToolPayload(r.structuredContent, r.text);
  });
  const download = deps.download || downloadRemoteFile;

  async function resolveServer(userId?: string | null): Promise<{ serverId: string; userKey: string }> {
    const userKey = userKeyOf(userId);
    const serverId = findServerId(userKey);
    if (!serverId) throw new Error('LibTV 未连接：请先在导演提案阶段完成 OAuth 授权');
    return { serverId, userKey };
  }

  async function callJson(
    serverId: string,
    userKey: string,
    toolName: string,
    fields: SchemaField[],
  ): Promise<unknown> {
    const tools = await listTools(serverId, userKey);
    const schema = toolInputSchema(tools, toolName);
    const args = buildSchemaArgs(schema, fields);
    return await callTool(serverId, toolName, args, userKey);
  }

  async function probe(userId?: string | null): Promise<LibtvProbeResult> {
    const userKey = userKeyOf(userId);
    const serverId = findServerId(userKey);
    if (!serverId) {
      return {
        engine: 'libtv',
        status: 'not_connected',
        detail: '尚未创建 LibTV 连接器。',
        guidance: ['在导演提案阶段点击“连接 LibTV”完成 OAuth 授权。'],
      };
    }
    try {
      const oauth = getPersonalMcpOAuthStatus(serverId, userKey);
      if (!oauth.hasToken || ['not_authorized', 'expired', 'revoked', 'reauthorization_required'].includes(oauth.status)) {
        return {
          engine: 'libtv',
          status: 'needs_auth',
          serverId,
          detail: oauth.message || 'LibTV 授权不可用，需要重新授权。',
          guidance: ['重新点击“连接 LibTV”完成授权。'],
        };
      }
      await callJson(serverId, userKey, 'doctor', []);
      return {
        engine: 'libtv',
        status: 'ready',
        serverId,
        detail: 'LibTV 已授权，模型能力运行时动态发现。',
        guidance: [],
      };
    } catch (error) {
      return {
        engine: 'libtv',
        status: 'error',
        serverId,
        detail: error instanceof Error ? error.message : String(error),
        guidance: ['检查 LibTV 授权是否过期，或稍后重试。'],
      };
    }
  }

  async function discoverModels(userId?: string | null): Promise<DramaVideoModelContract[]> {
    const { serverId, userKey } = await resolveServer(userId);
    const tools = await listTools(serverId, userKey);
    const searchSchema = toolInputSchema(tools, 'search_models');
    const args = buildSchemaArgs(searchSchema, [
      { names: ['query', 'keyword', 'q'], value: 'video' },
      { names: ['type', 'mediaType', 'modality', 'category'], value: 'video' },
      { names: ['limit', 'pageSize'], value: 50 },
    ]);
    const payload = await callTool(serverId, 'search_models', args, userKey);
    return parseLibtvSearchModels(payload);
  }

  async function resolveContract(
    userId: string | null | undefined,
    modelKey: string,
  ): Promise<{ contract: DramaVideoModelContract; rawModel: Record<string, unknown> } | null> {
    const { serverId, userKey } = await resolveServer(userId);
    try {
      const raw = await callJson(serverId, userKey, 'get_model', [
        { names: ['model', 'modelKey', 'modelId', 'id', 'name'], value: modelKey },
      ]);
      const rawObject = isRecord(raw) ? raw : {};
      const candidate = normalizeLibtvModelContract(rawObject, modelKey);
      if (candidate) return { contract: candidate, rawModel: rawObject };
      const nested = collectModelRecords(rawObject).find((item) => (
        firstStringByKeys(item, ['model', 'modelKey', 'modelId', 'id'])?.value === modelKey
      )) || collectModelRecords(rawObject)[0];
      const normalized = nested ? normalizeLibtvModelContract(nested, modelKey) : null;
      return normalized ? { contract: normalized, rawModel: rawObject } : null;
    } catch {
      const models = await discoverModels(userId);
      const found = models.find((item) => item.modelKey === modelKey);
      return found ? { contract: found, rawModel: {} } : null;
    }
  }

  async function ensureProject(serverId: string, userKey: string, ctx: LibtvSubmitContext): Promise<string> {
    if (ctx.externalProjectId) {
      await callJson(serverId, userKey, 'target_project', [
        { names: ['projectId', 'project_id', 'id'], value: ctx.externalProjectId },
      ]);
      return ctx.externalProjectId;
    }
    const tools = await listTools(serverId, userKey);
    if (!realTool(tools, 'create_project')) {
      throw new Error('LibTV 当前未提供 create_project，且项目未绑定远端项目 ID，已停止提交');
    }
    const created = await callJson(serverId, userKey, 'create_project', [
      { names: ['name', 'title'], value: ctx.projectTitle || '言智导演项目' },
      { names: ['description', 'summary'], value: '由言智多媒体工作室创建' },
    ]);
    const projectId = firstStringByKeys(created, ['projectId', 'project_id', 'id'])?.value;
    if (!projectId) throw new Error('LibTV create_project 未返回项目 ID，已停止提交');
    return projectId;
  }

  async function materializeReferenceFile(
    reference: Pick<DramaMediaReference, 'file' | 'url' | 'label'>,
    tempFiles: { dir?: string; files: string[] },
    downloadImpl: (url: string, outputDir: string, hint: string) => Promise<string>,
  ): Promise<string> {
    if (reference.file) return reference.file;
    if (!reference.url) throw new Error(`参考「${reference.label}」缺少文件或地址`);
    if (!tempFiles.dir) tempFiles.dir = await mkdtemp(path.join(tmpdir(), 'yz-libtv-upload-'));
    const file = await downloadImpl(reference.url, tempFiles.dir, reference.label || 'reference');
    tempFiles.files.push(file);
    return file;
  }

  async function uploadReference(
    serverId: string,
    userKey: string,
    projectId: string,
    reference: DramaMediaReference,
    tempFiles: { dir?: string; files: string[] },
  ): Promise<string> {
    if (reference.nodeId) return reference.nodeId;
    const tools = await listTools(serverId, userKey);
    for (const required of ['upload_ticket', 'upload_complete', 'upload_media']) {
      if (!realTool(tools, required)) {
        throw new Error(`LibTV 缺少 ${required}，无法安全上传参考素材「${reference.label}」`);
      }
    }
    const file = await materializeReferenceFile(reference, tempFiles, download);
    const buffer = await readFileBuffer(file);
    const bytes = new Uint8Array(buffer.length);
    bytes.set(buffer);
    const fileName = path.basename(file);
    const contentType = contentTypeForFile(file);
    const ticket = await callJson(serverId, userKey, 'upload_ticket', [
      { names: ['projectId', 'project_id'], value: projectId },
      { names: ['fileName', 'filename', 'name'], value: fileName },
      { names: ['fileSize', 'size', 'contentLength'], value: buffer.length },
      { names: ['contentType', 'mimeType', 'type'], value: contentType },
    ]);
    const ticketInfo = mergeUploadTicketPayload(ticket);
    const uploadUrl = firstStringByKeys(ticketInfo, ['uploadUrl', 'signedUrl', 'url', 'putUrl'])?.value;
    if (!uploadUrl) throw new Error(`LibTV upload_ticket 未返回上传地址：${reference.label}`);
    const method = (firstStringByKeys(ticketInfo, ['method', 'httpMethod'])?.value || 'PUT').toUpperCase();
    const headers = isRecord(ticketInfo.headers)
      ? Object.fromEntries(Object.entries(ticketInfo.headers).map(([key, value]) => [key, String(value)]))
      : {};
    const formFields = isRecord(ticketInfo.fields) ? ticketInfo.fields : null;
    if (formFields) {
      for (const key of Object.keys(headers)) {
        if (key.toLowerCase() === 'content-type') delete headers[key];
      }
    } else if (!Object.keys(headers).some((key) => key.toLowerCase() === 'content-type')) {
      headers['Content-Type'] = contentType;
    }
    let uploadMeta: Record<string, unknown> = {};
    if (formFields) {
      const form = new FormData();
      for (const [key, value] of Object.entries(formFields)) form.append(key, String(value));
      form.append('file', new Blob([bytes], { type: contentType }), fileName);
      const res = await fetch(uploadUrl, { method: method === 'GET' ? 'POST' : method, headers, body: form });
      if (!res.ok) throw new Error(`LibTV 参考素材直传失败：HTTP ${res.status}`);
      uploadMeta = { etag: res.headers.get('etag') || undefined };
    } else {
      const res = await fetch(uploadUrl, { method, headers, body: bytes });
      if (!res.ok) throw new Error(`LibTV 参考素材直传失败：HTTP ${res.status}`);
      uploadMeta = { etag: res.headers.get('etag') || undefined, status: res.status };
    }
    const complete = await callJson(serverId, userKey, 'upload_complete', [
      { names: ['projectId', 'project_id'], value: projectId },
      { names: ['uploadId', 'ticketId'], value: firstStringByKeys(ticketInfo, ['uploadId', 'ticketId'])?.value },
      { names: ['key', 'objectKey', 'path'], value: firstStringByKeys(ticketInfo, ['key', 'objectKey', 'path'])?.value },
      { names: ['fileName', 'filename', 'name'], value: fileName },
      { names: ['fileSize', 'size'], value: buffer.length },
      { names: ['contentType', 'mimeType'], value: contentType },
      { names: ['etag'], value: uploadMeta.etag },
    ]);
    const completeInfo = mergeUploadTicketPayload(complete);
    const media = await callJson(serverId, userKey, 'upload_media', [
      { names: ['projectId', 'project_id'], value: projectId },
      { names: ['uploadId', 'mediaId', 'assetId'], value: firstStringByKeys(completeInfo, ['uploadId', 'mediaId', 'assetId'])?.value },
      { names: ['key', 'objectKey', 'path'], value: firstStringByKeys(completeInfo, ['key', 'objectKey', 'path'])?.value },
      { names: ['media', 'upload', 'asset'], value: completeInfo },
      { names: ['nodeId', 'id'], value: firstStringByKeys(completeInfo, ['nodeId', 'id'])?.value },
    ]);
    const nodeId = firstStringByKeys(media, ['nodeId', 'node_id', 'id'])?.value
      || firstStringByKeys(completeInfo, ['nodeId', 'node_id'])?.value;
    if (!nodeId) throw new Error(`LibTV upload_media 未返回节点 ID：${reference.label}`);
    return nodeId;
  }

  function buildNodeLists(
    references: DramaMediaReference[],
    request: LibtvVideoGenerateRequest,
  ): {
    first?: DramaMediaReference;
    last?: DramaMediaReference;
    images: DramaMediaReference[];
    videos: DramaMediaReference[];
    audios: DramaMediaReference[];
  } {
    const firstRef = references.find((item) => item.role === 'first-frame');
    const last = references.find((item) => item.role === 'last-frame');
    const first = firstRef || (request.firstFrameFile
      ? {
          id: 'request-first-frame',
          role: 'first-frame' as const,
          file: request.firstFrameFile,
          label: '首帧',
          required: true,
          source: 'project' as const,
        }
      : undefined);
    return {
      ...(first ? { first } : {}),
      ...(last ? { last } : {}),
      images: references.filter((item) => item.role !== 'first-frame' && item.role !== 'last-frame' && item.role !== 'audio' && item.role !== 'video-motion'),
      videos: references.filter((item) => item.role === 'video-motion'),
      audios: references.filter((item) => item.role === 'audio'),
    };
  }

  async function submit(
    userId: string | null | undefined,
    request: LibtvVideoGenerateRequest,
    references: DramaMediaReference[],
    ctx: LibtvSubmitContext = {},
  ): Promise<LibtvProviderResult> {
    const { serverId, userKey } = await resolveServer(userId);
    const tools = await listTools(serverId, userKey);
    const modelKey = request.modelKey || 'default';
    const modelInfo = await resolveContract(userId, modelKey);
    const rawModel = modelInfo?.rawModel || {};
    const projectId = await ensureProject(serverId, userKey, ctx);
    const tempFiles: { dir?: string; files: string[] } = { files: [] };
    try {
      const lists = buildNodeLists(references, request);
      const firstNode = lists.first ? await uploadReference(serverId, userKey, projectId, lists.first, tempFiles) : undefined;
      const lastNode = lists.last ? await uploadReference(serverId, userKey, projectId, lists.last, tempFiles) : undefined;
      const imageNodes = await Promise.all(lists.images.map((ref) => uploadReference(serverId, userKey, projectId, ref, tempFiles)));
      const videoNodes = await Promise.all(lists.videos.map((ref) => uploadReference(serverId, userKey, projectId, ref, tempFiles)));
      const audioNodes = await Promise.all(lists.audios.map((ref) => uploadReference(serverId, userKey, projectId, ref, tempFiles)));

      const inputContract = asRecord(rawModel.inputContract);
      const actualModel = firstStringByKeys(inputContract, ['model', 'modelKey', 'modelId', 'id'])?.value || modelKey;
      const hasCanvasRefs = !!firstNode || !!lastNode || imageNodes.length > 0 || videoNodes.length > 0 || audioNodes.length > 0;
      const hasOtherCanvasRefs = imageNodes.length > 0 || videoNodes.length > 0 || audioNodes.length > 0;

      if (!hasCanvasRefs && realTool(tools, 'generation_submit')) {
        const submitSchema = toolInputSchema(tools, 'generation_submit');
        const requestProp = pickSchemaProperty(submitSchema, ['request']);
        const params = buildModelParams(request, rawModel);
        const requestPayload = requestProp
          ? buildSchemaArgs(requestProp.schema, [
              { names: ['model', 'modelKey'], value: actualModel },
              { names: ['prompt', 'text'], value: request.prompt },
              { names: ['params', 'parameters'], value: params },
            ])
          : { model: actualModel, prompt: request.prompt, params };
        const args = buildSchemaArgs(submitSchema, [
          { names: ['request'], value: requestPayload },
          { names: ['idempotencyKey', 'idempotency_key'], value: request.idempotencyKey },
        ]);
        const raw = await callTool(serverId, 'generation_submit', args, userKey);
        return await normalizeProviderResult(raw, userId, projectId, `submit-${request.shotId}`);
      }

      if (!realTool(tools, 'generate_video')) {
        throw new Error('LibTV 当前未提供 generate_video，无法提交带画布参考的视频生成');
      }
      const generateSchema = toolInputSchema(tools, 'generate_video');
      const params = buildModelParams(request, rawModel);
      const intent = pickIntent(generateSchema, !!firstNode, hasOtherCanvasRefs);
      const fields: SchemaField[] = [
        { names: ['prompt', 'text'], value: request.prompt },
        { names: ['model', 'modelKey', 'modelId'], value: actualModel },
        { names: ['intent', 'generationIntent'], value: intent },
        { names: ['startFrameNode', 'firstFrameNode', 'startFrameNodeId'], value: firstNode },
        { names: ['endFrameNode', 'lastFrameNode', 'endFrameNodeId'], value: lastNode },
        { names: ['referenceImageNodes', 'referenceImageNodeIds', 'imageNodes'], value: imageNodes },
        { names: ['referenceVideoNodes', 'referenceVideoNodeIds', 'videoNodes'], value: videoNodes },
        { names: ['referenceAudioNodes', 'referenceAudioNodeIds', 'audioNodes'], value: audioNodes },
        { names: ['idempotencyKey', 'idempotency_key'], value: request.idempotencyKey },
        { names: ['durationSec', 'durationSeconds', 'duration', 'seconds'], value: request.durationSec },
        { names: ['aspectRatio', 'ratio'], value: request.size },
        { names: ['size'], value: request.size },
        { names: ['params', 'parameters'], value: params },
        { names: ['run'], value: true },
        { names: ['wait'], value: false },
      ];
      const args = buildSchemaArgs(generateSchema, fields);
      if (Object.keys(args).length === 0) {
        throw new Error('LibTV generate_video schema 没有可映射字段，已停止提交');
      }
      const raw = await callTool(serverId, 'generate_video', args, userKey);
      return await normalizeProviderResult(raw, userId, projectId, request.shotId);
    } finally {
      if (tempFiles.dir) {
        try { await rm(tempFiles.dir, { recursive: true, force: true }); } catch {}
      }
    }
  }

  async function poll(
    userId: string | null | undefined,
    taskRef: { taskId?: string; nodeId?: string; projectId?: string },
  ): Promise<LibtvProviderResult> {
    const { serverId, userKey } = await resolveServer(userId);
    const tools = await listTools(serverId, userKey);
    let raw: unknown = null;
    if (taskRef.taskId && realTool(tools, 'task_status')) {
      raw = await callJson(serverId, userKey, 'task_status', [
        { names: ['taskId', 'task_id', 'id'], value: taskRef.taskId },
      ]);
    } else if (taskRef.nodeId && realTool(tools, 'read_node')) {
      raw = await callJson(serverId, userKey, 'read_node', [
        { names: ['nodeId', 'node_id', 'id'], value: taskRef.nodeId },
        { names: ['projectId', 'project_id'], value: taskRef.projectId },
      ]);
    } else {
      throw new Error('LibTV 当前任务缺少可查询的 taskId / nodeId，或工具不支持回读');
    }
    return await normalizeProviderResult(raw, userId, taskRef.projectId, taskRef.taskId || taskRef.nodeId || 'task');
  }

  async function normalizeProviderResult(
    raw: unknown,
    userId: string | null | undefined,
    projectId: string | undefined,
    hint: string,
  ): Promise<LibtvProviderResult> {
    const payload = isRecord(raw) ? raw : {};
    const taskId = firstStringByKeys(payload, ['taskId', 'task_id', 'jobId', 'runId'])?.value;
    const nodeId = firstStringByKeys(payload, ['nodeId', 'node_id'])?.value;
    const statusText = firstStringByKeys(payload, ['status', 'state', 'taskStatus', 'stage'])?.value || '';
    const outputUrls = collectMediaUrls(payload);
    const lower = statusText.toLowerCase();
    const status: LibtvProviderResult['status'] = /(fail|error|reject)/.test(lower)
      ? 'failed'
      : /(cancel|abort)/.test(lower)
        ? 'cancelled'
        : outputUrls.length || /(succ|complet|finish|done|ready|review)/.test(lower)
          ? 'completed'
          : /(run|process|generat|execut)/.test(lower)
            ? 'running'
            : 'queued';
    let outputFile: string | undefined;
    if (outputUrls.length && status === 'completed') {
      const dir = mediaOutputDir(userId, taskId || nodeId || hint);
      outputFile = await download(outputUrls[0], dir, `${safeSegment(taskId || nodeId || hint)}-0`);
    }
    const cost = firstNumberByKeys(payload, ['actualCostCny', 'actualCost', 'costCny']);
    const error = firstStringByKeys(payload, ['errorMessage', 'error'])?.value;
    return {
      ok: status !== 'failed',
      ...(taskId ? { taskId } : {}),
      ...(nodeId ? { nodeId } : {}),
      ...(projectId ? { projectId } : {}),
      status,
      ...(outputUrls.length ? { outputUrls } : {}),
      ...(outputFile ? { outputFile } : {}),
      ...(error ? { error } : {}),
      ...(cost !== undefined ? { actualCostCny: cost } : {}),
      raw,
    };
  }

  return {
    id: 'libtv' as const,
    probe,
    discoverModels,
    resolveContract,
    submit,
    poll,
  };
}

export type LibtvMediaAdapter = ReturnType<typeof createLibtvMediaAdapter>;
