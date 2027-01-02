import { randomUUID } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { parse as parseYaml } from 'yaml';
import type {
  QaAssertion,
  QaEnvironment,
  QaEnvironmentVariable,
  QaPerformanceCaseFormat,
  QaPerformanceImportResult,
  QaPerformanceResult,
  QaPerformanceTestCase,
  QaPerformanceThresholds,
  QaRequestDefinition,
  QaRun,
  QaSuiteResult,
} from '@yan-zhi/shared';
import type { PluginStorage } from '@yan-zhi/core';
import { runQaRequest } from './protocol-runner.js';
import { runHttpPerformanceTest } from './performance-runner.js';
import {
  detectAppScanStatus, getConfiguredAppScanPath, openAppScanGui,
  runAppScan, setConfiguredAppScanPath,
} from './appscan-runner.js';
import { importPerformanceArtifact, MAX_IMPORT_BYTES } from './performance-cases.js';
import { buildPerformanceReport, PERFORMANCE_REPORT_TEMPLATE } from './performance-report.js';
import { SECURITY_REPORT_TEMPLATE } from '../plugins/sec-lab/report-formal.js';
import { dataDir } from '../host-bridge.js';

const SECRET_MASK = '********';
const MAX_RUNS = 100;
const MAX_PERFORMANCE_RUNS = 50;

function userIdOf(req: Request): string {
  return String((req as Request & { user?: { userId?: string } }).user?.userId || 'guest');
}

function keyOf(kind: 'requests' | 'environments' | 'runs' | 'performance' | 'performance_cases', userId: string): string {
  return `${kind}:${userId}`;
}

async function loadList<T>(storage: PluginStorage, key: string): Promise<T[]> {
  const value = await storage.get<T[]>(key);
  return Array.isArray(value) ? value : [];
}

async function saveList<T>(storage: PluginStorage, key: string, list: T[]): Promise<void> {
  await storage.set(key, list);
}

function fail(res: Response, status: number, message: string): void {
  res.status(status).json({ error: message });
}

function idOf(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
}

function validProtocol(value: unknown): QaRequestDefinition['protocol'] | null {
  return value === 'http' || value === 'sse' || value === 'ws' || value === 'tcp' || value === 'udp' || value === 'custom'
    ? value
    : null;
}

function normalizeHeaders(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const out: Record<string, string> = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    const name = String(key || '').trim();
    if (!name) continue;
    out[name] = String(raw ?? '');
  }
  return Object.keys(out).length ? out : undefined;
}

function normalizeAssertions(value: unknown): QaAssertion[] {
  if (!Array.isArray(value)) return [];
  const allowed = new Set([
    'status-equals', 'body-contains', 'body-not-contains', 'hex-contains', 'latency-under-ms', 'message-count-at-least',
  ]);
  return value.flatMap((raw): QaAssertion[] => {
    if (!raw || typeof raw !== 'object') return [];
    const item = raw as Record<string, unknown>;
    const type = String(item.type || '');
    if (!allowed.has(type)) return [];
    return [{
      id: typeof item.id === 'string' && item.id ? item.id : idOf('assert'),
      type: type as QaAssertion['type'],
      value: String(item.value ?? ''),
    }];
  });
}

function normalizeRequest(raw: Record<string, unknown>, existing?: QaRequestDefinition): QaRequestDefinition | null {
  const protocol = validProtocol(raw.protocol ?? existing?.protocol);
  if (!protocol) return null;
  const now = Date.now();
  const method = String(raw.method ?? existing?.method ?? 'GET').trim().toUpperCase() || 'GET';
  const encoding = raw.encoding === 'hex' || raw.encoding === 'base64' || raw.encoding === 'text'
    ? raw.encoding
    : existing?.encoding || 'text';
  const transport = raw.transport === 'udp' || raw.transport === 'tcp'
    ? raw.transport
    : existing?.transport;
  const framingValues = new Set(['raw', 'line', 'delimiter', 'u8', 'u16be', 'u16le', 'u32be', 'u32le']);
  const framing = typeof raw.framing === 'string' && framingValues.has(raw.framing)
    ? raw.framing as QaRequestDefinition['framing']
    : existing?.framing;
  const fieldTypes = new Set(['text', 'hex', 'variable', 'payload', 'length', 'checksum', 'delimiter']);
  const checksumTypes = new Set(['sum8', 'xor8', 'crc16-modbus']);
  const fields = Array.isArray(raw.fields)
    ? raw.fields.flatMap((item): NonNullable<QaRequestDefinition['fields']>[number][] => {
      if (!item || typeof item !== 'object') return [];
      const source = item as Record<string, unknown>;
      const type = String(source.type || '');
      if (!fieldTypes.has(type)) return [];
      const rawLength = Number(source.lengthBytes);
      const lengthBytes = rawLength === 1 || rawLength === 2 || rawLength === 4 ? rawLength : undefined;
      const checksum = checksumTypes.has(String(source.checksum || ''))
        ? source.checksum as NonNullable<QaRequestDefinition['fields']>[number]['checksum']
        : undefined;
      return [{
        id: typeof source.id === 'string' && source.id ? source.id : idOf('field'),
        type: type as NonNullable<QaRequestDefinition['fields']>[number]['type'],
        ...(source.value !== undefined ? { value: String(source.value ?? '') } : {}),
        ...(lengthBytes ? { lengthBytes } : {}),
        ...(source.endian === 'be' || source.endian === 'le' ? { endian: source.endian } : {}),
        ...(checksum ? { checksum } : {}),
      }];
    })
    : existing?.fields;
  return {
    id: existing?.id || (typeof raw.id === 'string' && raw.id ? raw.id : idOf('qa_req')),
    name: String(raw.name ?? existing?.name ?? '').trim() || `${protocol.toUpperCase()} 请求`,
    protocol,
    transport,
    framing,
    delimiter: raw.delimiter === undefined ? existing?.delimiter : String(raw.delimiter ?? ''),
    prefixHex: raw.prefixHex === undefined ? existing?.prefixHex : String(raw.prefixHex ?? ''),
    suffixHex: raw.suffixHex === undefined ? existing?.suffixHex : String(raw.suffixHex ?? ''),
    fields,
    description: raw.description === undefined ? existing?.description : String(raw.description || ''),
    url: raw.url === undefined ? existing?.url : String(raw.url || ''),
    method,
    headers: raw.headers === undefined ? existing?.headers : normalizeHeaders(raw.headers),
    body: raw.body === undefined ? existing?.body : String(raw.body ?? ''),
    followRedirects: raw.followRedirects === undefined ? existing?.followRedirects !== false : raw.followRedirects !== false,
    host: raw.host === undefined ? existing?.host : String(raw.host || ''),
    port: raw.port === undefined ? existing?.port : Number(raw.port) || undefined,
    payload: raw.payload === undefined ? existing?.payload : String(raw.payload ?? ''),
    encoding,
    timeoutMs: raw.timeoutMs === undefined ? existing?.timeoutMs : Number(raw.timeoutMs) || undefined,
    maxResponseBytes: raw.maxResponseBytes === undefined ? existing?.maxResponseBytes : Number(raw.maxResponseBytes) || undefined,
    maxMessages: raw.maxMessages === undefined ? existing?.maxMessages : Number(raw.maxMessages) || undefined,
    assertions: raw.assertions === undefined ? existing?.assertions || [] : normalizeAssertions(raw.assertions),
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
}

function maskedEnvironments(list: QaEnvironment[]): QaEnvironment[] {
  return list.map((env) => ({
    ...env,
    variables: env.variables.map((v) => ({ ...v, value: v.secret ? SECRET_MASK : v.value })),
  }));
}

function rawVariables(env: QaEnvironment | undefined): {
  vars: Record<string, string>;
  secretValues: string[];
} {
  const vars: Record<string, string> = {};
  const secretValues: string[] = [];
  for (const variable of env?.variables || []) {
    const key = String(variable.key || '').trim();
    if (!key) continue;
    const value = String(variable.value ?? '');
    vars[key] = value;
    if (variable.secret && value) secretValues.push(value);
  }
  return { vars, secretValues };
}

function normalizeEnvironment(
  raw: Record<string, unknown>,
  existing?: QaEnvironment,
): QaEnvironment | null {
  const name = String(raw.name ?? existing?.name ?? '').trim();
  if (!name) return null;
  const previous = new Map((existing?.variables || []).map((v) => [v.key, v.value]));
  const variables: QaEnvironmentVariable[] = [];
  if (Array.isArray(raw.variables)) {
    for (const item of raw.variables) {
      if (!item || typeof item !== 'object') continue;
      const v = item as Record<string, unknown>;
      const key = String(v.key || '').trim();
      if (!key) continue;
      const secret = v.secret === true;
      let value = String(v.value ?? '');
      if (secret && value === SECRET_MASK) value = previous.get(key) || '';
      variables.push({ key, value, ...(secret ? { secret: true } : {}) });
    }
  }
  const now = Date.now();
  return {
    id: existing?.id || (typeof raw.id === 'string' && raw.id ? raw.id : idOf('qa_env')),
    name,
    variables,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
}

function tokenizeCurl(command: string): string[] {
  const normalized = String(command || '')
    .replace(/\^\r?\n/g, ' ')
    .replace(/\\\r?\n/g, ' ')
    .replace(/`\r?\n/g, ' ');
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  const push = () => {
    if (current) tokens.push(current);
    current = '';
  };
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else if (ch === '\\' && quote === '"' && i + 1 < normalized.length) {
        current += normalized[++i];
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      push();
      continue;
    }
    if (ch === '\\' && i + 1 < normalized.length) {
      current += normalized[++i];
      continue;
    }
    current += ch;
  }
  push();
  return tokens;
}

function parseCurlRequest(command: string): QaRequestDefinition | string {
  const tokens = tokenizeCurl(command);
  if (!tokens.length || !/^curl(?:\.exe)?$/i.test(tokens[0])) return '请输入以 curl 开头的命令';
  let url = '';
  let method = '';
  let followRedirects = true;
  const headers: Record<string, string> = {};
  const bodies: string[] = [];
  for (let i = 1; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token === '-X' || token === '--request') {
      method = String(tokens[++i] || '').toUpperCase();
    } else if (token === '-H' || token === '--header') {
      const raw = String(tokens[++i] || '');
      const index = raw.indexOf(':');
      if (index > 0) headers[raw.slice(0, index).trim()] = raw.slice(index + 1).trim();
    } else if (['-d', '--data', '--data-raw', '--data-binary', '--data-urlencode'].includes(token)) {
      bodies.push(String(tokens[++i] ?? ''));
    } else if (token === '--url') {
      url = String(tokens[++i] || '');
    } else if (token === '--location' || token === '-L') {
      followRedirects = true;
    } else if (!token.startsWith('-') && /^https?:\/\//i.test(token)) {
      url = token;
    }
  }
  if (!url) return 'curl 命令缺少 http:// 或 https:// URL';
  const now = Date.now();
  return {
    id: idOf('qa_req'),
    name: '导入的 curl 请求',
    protocol: 'http',
    method: method || (bodies.length ? 'POST' : 'GET'),
    url,
    headers: Object.keys(headers).length ? headers : undefined,
    body: bodies.length ? bodies.join('&') : undefined,
    followRedirects,
    assertions: [],
    createdAt: now,
    updatedAt: now,
  };
}

function importOpenApiRequests(raw: unknown): QaRequestDefinition[] {
  let doc: Record<string, unknown>;
  if (typeof raw === 'string') {
    try {
      doc = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      doc = parseYaml(raw) as Record<string, unknown>;
    }
  } else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    doc = raw as Record<string, unknown>;
  } else {
    return [];
  }
  const paths = doc.paths;
  if (!paths || typeof paths !== 'object' || Array.isArray(paths)) return [];
  const servers = Array.isArray(doc.servers) ? doc.servers : [];
  const firstServer = servers[0] && typeof servers[0] === 'object'
    ? String((servers[0] as Record<string, unknown>).url || '').trim()
    : '';
  const baseUrl = (firstServer || '{{baseUrl}}').replace(/\/+$/, '');
  const methods = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options']);
  const out: QaRequestDefinition[] = [];
  for (const [path, rawItem] of Object.entries(paths as Record<string, unknown>)) {
    if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) continue;
    const pathItem = rawItem as Record<string, unknown>;
    for (const [method, operationRaw] of Object.entries(pathItem)) {
      if (!methods.has(method.toLowerCase())) continue;
      const operation = operationRaw && typeof operationRaw === 'object' && !Array.isArray(operationRaw)
        ? operationRaw as Record<string, unknown>
        : {};
      const now = Date.now();
      const templatedPath = path.replace(/\{([^}]+)\}/g, '{{$1}}');
      const requestBody = operation.requestBody && typeof operation.requestBody === 'object'
        ? operation.requestBody as Record<string, unknown>
        : null;
      const content = requestBody?.content && typeof requestBody.content === 'object'
        ? requestBody.content as Record<string, unknown>
        : null;
      const jsonMedia = content?.['application/json'] && typeof content['application/json'] === 'object'
        ? content['application/json'] as Record<string, unknown>
        : null;
      const examples = jsonMedia?.examples && typeof jsonMedia.examples === 'object'
        ? Object.values(jsonMedia.examples as Record<string, unknown>)
        : [];
      const firstExample = examples[0] && typeof examples[0] === 'object'
        ? (examples[0] as Record<string, unknown>).value
        : undefined;
      out.push({
        id: idOf('qa_req'),
        name: String(operation.summary || operation.operationId || `${method.toUpperCase()} ${path}`).trim(),
        protocol: 'http',
        method: method.toUpperCase(),
        url: `${baseUrl}${templatedPath.startsWith('/') ? templatedPath : `/${templatedPath}`}`,
        headers: jsonMedia ? { 'Content-Type': 'application/json' } : undefined,
        body: firstExample !== undefined ? JSON.stringify(firstExample, null, 2) : undefined,
        followRedirects: true,
        assertions: [],
        createdAt: now,
        updatedAt: now,
      });
      if (out.length >= 250) return out;
    }
  }
  return out;
}

export function createQaRouter(storage: PluginStorage): Router {
  const router = Router();

  router.get('/bootstrap', async (req: Request, res: Response) => {
    try {
      const userId = userIdOf(req);
      const [requests, environments, runs] = await Promise.all([
        loadList<QaRequestDefinition>(storage, keyOf('requests', userId)),
        loadList<QaEnvironment>(storage, keyOf('environments', userId)),
        loadList<QaRun>(storage, keyOf('runs', userId)),
      ]);
      res.json({
        data: {
          requests,
          environments: maskedEnvironments(environments),
          runs: runs.slice().reverse(),
        },
      });
    } catch (error) {
      fail(res, 500, `读取测试工作台失败：${error instanceof Error ? error.message : String(error)}`);
    }
  });

  router.post('/requests', async (req: Request, res: Response) => {
    try {
      const userId = userIdOf(req);
      const key = keyOf('requests', userId);
      const list = await loadList<QaRequestDefinition>(storage, key);
      const body = (req.body || {}) as Record<string, unknown>;
      const index = typeof body.id === 'string' ? list.findIndex((item) => item.id === body.id) : -1;
      const normalized = normalizeRequest(body, index >= 0 ? list[index] : undefined);
      if (!normalized) {
        fail(res, 400, 'protocol 必须是 http / sse / ws / tcp / udp / custom');
        return;
      }
      if (index >= 0) list[index] = normalized;
      else list.push(normalized);
      await saveList(storage, key, list);
      res.json({ data: normalized });
    } catch (error) {
      fail(res, 500, `保存请求失败：${error instanceof Error ? error.message : String(error)}`);
    }
  });

  router.delete('/requests/:id', async (req: Request, res: Response) => {
    try {
      const userId = userIdOf(req);
      const key = keyOf('requests', userId);
      const list = await loadList<QaRequestDefinition>(storage, key);
      const next = list.filter((item) => item.id !== req.params.id);
      if (next.length === list.length) {
        fail(res, 404, '请求不存在');
        return;
      }
      await saveList(storage, key, next);
      res.json({ data: { ok: true } });
    } catch (error) {
      fail(res, 500, `删除请求失败：${error instanceof Error ? error.message : String(error)}`);
    }
  });

  router.post('/environments', async (req: Request, res: Response) => {
    try {
      const userId = userIdOf(req);
      const key = keyOf('environments', userId);
      const list = await loadList<QaEnvironment>(storage, key);
      const body = (req.body || {}) as Record<string, unknown>;
      const index = typeof body.id === 'string' ? list.findIndex((item) => item.id === body.id) : -1;
      const normalized = normalizeEnvironment(body, index >= 0 ? list[index] : undefined);
      if (!normalized) {
        fail(res, 400, '环境名称不能为空');
        return;
      }
      if (index >= 0) list[index] = normalized;
      else list.push(normalized);
      await saveList(storage, key, list);
      const masked = maskedEnvironments([normalized])[0];
      res.json({ data: masked });
    } catch (error) {
      fail(res, 500, `保存环境失败：${error instanceof Error ? error.message : String(error)}`);
    }
  });

  router.delete('/environments/:id', async (req: Request, res: Response) => {
    try {
      const userId = userIdOf(req);
      const key = keyOf('environments', userId);
      const list = await loadList<QaEnvironment>(storage, key);
      const next = list.filter((item) => item.id !== req.params.id);
      if (next.length === list.length) {
        fail(res, 404, '环境不存在');
        return;
      }
      await saveList(storage, key, next);
      res.json({ data: { ok: true } });
    } catch (error) {
      fail(res, 500, `删除环境失败：${error instanceof Error ? error.message : String(error)}`);
    }
  });

  router.post('/import/curl', async (req: Request, res: Response) => {
    const parsed = parseCurlRequest(String((req.body || {}).command || ''));
    if (typeof parsed === 'string') {
      fail(res, 400, parsed);
      return;
    }
    res.json({ data: parsed });
  });

  router.post('/import/openapi', async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const requests = importOpenApiRequests(body.document ?? body);
      if (!requests.length) {
        fail(res, 400, 'OpenAPI 文档中没有可导入的路径操作');
        return;
      }
      let added = 0;
      if (body.save !== false) {
        const userId = userIdOf(req);
        const key = keyOf('requests', userId);
        const existing = await loadList<QaRequestDefinition>(storage, key);
        const signatures = new Set(existing.map((item) => `${item.protocol}:${item.method || ''}:${item.url || ''}`));
        for (const request of requests) {
          const signature = `${request.protocol}:${request.method || ''}:${request.url || ''}`;
          if (signatures.has(signature)) continue;
          signatures.add(signature);
          existing.push(request);
          added += 1;
        }
        await saveList(storage, key, existing);
      }
      res.json({ data: { requests, added } });
    } catch (error) {
      fail(res, 400, `解析 OpenAPI 失败：${error instanceof Error ? error.message : String(error)}`);
    }
  });

  router.post('/execute', async (req: Request, res: Response) => {
    try {
      const userId = userIdOf(req);
      const body = (req.body || {}) as Record<string, unknown>;
      const rawRequest = body.request && typeof body.request === 'object'
        ? body.request as Record<string, unknown>
        : body as Record<string, unknown>;
      const request = normalizeRequest(rawRequest);
      if (!request) {
        fail(res, 400, 'protocol 必须是 http / sse / ws / tcp / udp / custom');
        return;
      }
      const environments = await loadList<QaEnvironment>(storage, keyOf('environments', userId));
      const env = typeof body.environmentId === 'string'
        ? environments.find((item) => item.id === body.environmentId)
        : environments[0];
      const { vars, secretValues } = rawVariables(env);
      const result = await runQaRequest(request, {
        environmentName: env?.name,
        vars,
        secretValues,
      });
      const runKey = keyOf('runs', userId);
      const runs = await loadList<QaRun>(storage, runKey);
      runs.push(result.run);
      await saveList(storage, runKey, runs.slice(-MAX_RUNS));
      res.json({ data: result.run });
    } catch (error) {
      fail(res, 500, `执行请求失败：${error instanceof Error ? error.message : String(error)}`);
    }
  });

  router.post('/execute-stream', async (req: Request, res: Response) => {
    const out = res as Response & {
      setHeader: (key: string, value: string) => void;
      write: (chunk: string) => void;
      end: () => void;
      writableEnded?: boolean;
    };
    try {
      const userId = userIdOf(req);
      const body = (req.body || {}) as Record<string, unknown>;
      const rawRequest = body.request && typeof body.request === 'object'
        ? body.request as Record<string, unknown>
        : body as Record<string, unknown>;
      const request = normalizeRequest(rawRequest);
      if (!request) {
        fail(res, 400, 'protocol 必须是 http / sse / ws / tcp / udp / custom');
        return;
      }
      const environments = await loadList<QaEnvironment>(storage, keyOf('environments', userId));
      const env = typeof body.environmentId === 'string'
        ? environments.find((item) => item.id === body.environmentId)
        : environments[0];
      const { vars, secretValues } = rawVariables(env);
      const send = (payload: unknown) => {
        if (!out.writableEnded) out.write(`data: ${JSON.stringify(payload)}\n\n`);
      };
      out.setHeader('Content-Type', 'text/event-stream');
      out.setHeader('Cache-Control', 'no-cache');
      out.setHeader('Connection', 'keep-alive');
      const secrets = secretValues.filter((value) => value && value.length > 0);
      const redact = (value: string) => {
        let outText = value;
        for (const secret of secrets) outText = outText.split(secret).join('***');
        return outText;
      };
      const result = await runQaRequest(request, {
        environmentName: env?.name,
        vars,
        secretValues,
        onMessage: (message) => {
          send({
            type: 'message',
            message: {
              ...message,
              text: redact(message.text),
              hex: secrets.length ? '' : message.hex,
            },
          });
        },
      });
      const runKey = keyOf('runs', userId);
      const runs = await loadList<QaRun>(storage, runKey);
      runs.push(result.run);
      await saveList(storage, runKey, runs.slice(-MAX_RUNS));
      send({ type: 'complete', run: result.run });
    } catch (error) {
      if (!out.writableEnded) {
        out.write(`data: ${JSON.stringify({ type: 'error', message: error instanceof Error ? error.message : String(error) })}\n\n`);
      }
    } finally {
      out.end();
    }
  });

  router.post('/execute-suite', async (req: Request, res: Response) => {
    try {
      const userId = userIdOf(req);
      const body = (req.body || {}) as Record<string, unknown>;
      const requestKey = keyOf('requests', userId);
      const saved = await loadList<QaRequestDefinition>(storage, requestKey);
      const ids = Array.isArray(body.requestIds)
        ? new Set(body.requestIds.map((item) => String(item)))
        : null;
      const selected = ids && ids.size ? saved.filter((item) => ids.has(item.id)) : saved;
      if (!selected.length) {
        fail(res, 400, '没有可运行的已保存请求');
        return;
      }
      const environments = await loadList<QaEnvironment>(storage, keyOf('environments', userId));
      const env = typeof body.environmentId === 'string'
        ? environments.find((item) => item.id === body.environmentId)
        : environments[0];
      const { vars, secretValues } = rawVariables(env);
      const results: QaRun[] = [];
      for (const request of selected) {
        const result = await runQaRequest(request, {
          environmentName: env?.name,
          vars,
          secretValues,
        });
        results.push(result.run);
      }
      const runKey = keyOf('runs', userId);
      const runs = await loadList<QaRun>(storage, runKey);
      runs.push(...results);
      await saveList(storage, runKey, runs.slice(-MAX_RUNS));
      const count = (status: QaRun['status']) => results.filter((item) => item.status === status).length;
      const suite: QaSuiteResult = {
        total: results.length,
        passed: count('passed'),
        failed: count('failed'),
        error: count('error'),
        completed: count('completed'),
        allPassed: results.every((item) => item.status === 'passed'),
        results,
      };
      res.json({ data: suite });
    } catch (error) {
      fail(res, 500, `运行请求集合失败：${error instanceof Error ? error.message : String(error)}`);
    }
  });

  router.post('/performance/run', async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      if (body.confirmed !== true) {
        fail(res, 400, '性能测试会向目标持续施压，必须先确认已获得授权并对目标负责。');
        return;
      }
      const headers = body.headers && typeof body.headers === 'object' && !Array.isArray(body.headers)
        ? Object.fromEntries(Object.entries(body.headers as Record<string, unknown>).map(([key, value]) => [key, String(value)]))
        : undefined;
      const result = await runHttpPerformanceTest({
        url: String(body.url || ''),
        method: typeof body.method === 'string' ? body.method : 'GET',
        headers,
        body: typeof body.body === 'string' ? body.body : undefined,
        concurrency: Number(body.concurrency),
        durationMs: Number(body.durationMs),
        rampUpMs: Number(body.rampUpMs || 0),
        timeoutMs: Number(body.timeoutMs || 10000),
      });
      const userId = userIdOf(req);
      const key = keyOf('performance', userId);
      const history = await loadList<typeof result>(storage, key);
      history.push(result);
      await saveList(storage, key, history.slice(-MAX_PERFORMANCE_RUNS));
      res.json({ data: result });
    } catch (error) {
      fail(res, 400, `性能测试失败：${error instanceof Error ? error.message : String(error)}`);
    }
  });

  router.get('/performance/runs', async (req: Request, res: Response) => {
    try {
      const list = await loadList<Awaited<ReturnType<typeof runHttpPerformanceTest>>>(
        storage,
        keyOf('performance', userIdOf(req)),
      );
      res.json({ data: list.slice().reverse() });
    } catch (error) {
      fail(res, 500, `读取性能测试历史失败：${error instanceof Error ? error.message : String(error)}`);
    }
  });

  router.get('/report/templates', (_req: Request, res: Response) => {
    res.json({
      data: {
        performance: PERFORMANCE_REPORT_TEMPLATE,
        security: SECURITY_REPORT_TEMPLATE,
      },
    });
  });

  router.get('/performance/cases', async (req: Request, res: Response) => {
    try {
      const list = await loadList<QaPerformanceTestCase>(storage, keyOf('performance_cases', userIdOf(req)));
      res.json({ data: list.slice().reverse() });
    } catch (error) {
      fail(res, 500, `读取性能用例失败：${error instanceof Error ? error.message : String(error)}`);
    }
  });

  router.post('/performance/cases', async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const userId = userIdOf(req);
      const key = keyOf('performance_cases', userId);
      const list = await loadList<QaPerformanceTestCase>(storage, key);
      const index = typeof body.id === 'string' ? list.findIndex((item) => item.id === body.id) : -1;
      const raw = body.case && typeof body.case === 'object' ? body.case as Record<string, unknown> : body;
      const steps = Array.isArray(raw.steps)
        ? raw.steps.flatMap((item): QaPerformanceTestCase['steps'] => {
          if (!item || typeof item !== 'object') return [];
          const s = item as Record<string, unknown>;
          const url = String(s.url || '').trim();
          if (!/^https?:\/\//i.test(url)) return [];
          return [{
            name: String(s.name || `${String(s.method || 'GET').toUpperCase()} ${url}`).slice(0, 120),
            method: String(s.method || 'GET').toUpperCase(),
            url,
            ...(s.headers && typeof s.headers === 'object' && !Array.isArray(s.headers)
              ? { headers: Object.fromEntries(Object.entries(s.headers as Record<string, unknown>).map(([k, v]) => [k, String(v)])) }
              : {}),
            ...(typeof s.body === 'string' && s.body ? { body: s.body.slice(0, 8000) } : {}),
          }];
        })
        : [];
      if (!steps.length) {
        fail(res, 400, '用例至少需要一个 http:// 或 https:// 步骤');
        return;
      }
      const clamp = (value: unknown, fallback: number, min: number, max: number) => {
        const n = Number(value);
        return Number.isFinite(n) ? Math.min(Math.max(Math.trunc(n), min), max) : fallback;
      };
      const thresholdsRaw = raw.thresholds && typeof raw.thresholds === 'object'
        ? raw.thresholds as Record<string, unknown>
        : undefined;
      const thresholds: QaPerformanceThresholds | undefined = thresholdsRaw ? {
        ...(Number(thresholdsRaw.p95Ms) > 0 ? { p95Ms: Number(thresholdsRaw.p95Ms) } : {}),
        ...(Number(thresholdsRaw.errorRatePct) >= 0 ? { errorRatePct: Number(thresholdsRaw.errorRatePct) } : {}),
        ...(Number(thresholdsRaw.minRps) > 0 ? { minRps: Number(thresholdsRaw.minRps) } : {}),
      } : undefined;
      const next: QaPerformanceTestCase = {
        id: index >= 0 ? list[index].id : idOf('qa_case'),
        name: String(raw.name || '未命名性能用例').trim().slice(0, 120),
        source: raw.source === 'imported' ? 'imported' : 'manual',
        format: typeof raw.format === 'string' ? raw.format as QaPerformanceCaseFormat : undefined,
        description: typeof raw.description === 'string' ? raw.description.slice(0, 500) : undefined,
        concurrency: clamp(raw.concurrency, 10, 1, 200),
        rampUpSec: clamp(raw.rampUpSec, 0, 0, 60),
        durationSec: clamp(raw.durationSec, 10, 1, 300),
        ...(raw.timeoutMs !== undefined ? { timeoutMs: clamp(raw.timeoutMs, 10000, 100, 60000) } : {}),
        steps,
        ...(thresholds && Object.keys(thresholds).length ? { thresholds } : {}),
        warnings: Array.isArray(raw.warnings) ? raw.warnings.map((w) => String(w)).slice(0, 20) : [],
        createdAt: index >= 0 ? list[index].createdAt : Date.now(),
        updatedAt: Date.now(),
      };
      if (index >= 0) list[index] = next;
      else list.push(next);
      await saveList(storage, key, list.slice(-50));
      res.json({ data: next });
    } catch (error) {
      fail(res, 500, `保存性能用例失败：${error instanceof Error ? error.message : String(error)}`);
    }
  });

  router.delete('/performance/cases/:id', async (req: Request, res: Response) => {
    try {
      const userId = userIdOf(req);
      const key = keyOf('performance_cases', userId);
      const list = await loadList<QaPerformanceTestCase>(storage, key);
      const next = list.filter((item) => item.id !== req.params.id);
      if (next.length === list.length) {
        fail(res, 404, '性能用例不存在');
        return;
      }
      await saveList(storage, key, next);
      res.json({ data: { ok: true } });
    } catch (error) {
      fail(res, 500, `删除性能用例失败：${error instanceof Error ? error.message : String(error)}`);
    }
  });

  router.post('/performance/cases/import', async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const text = String(body.text || '');
      if (Buffer.byteLength(text, 'utf8') > MAX_IMPORT_BYTES) {
        fail(res, 413, '导入文件超过 2MB 上限');
        return;
      }
      const parsed = importPerformanceArtifact(text, typeof body.filename === 'string' ? body.filename : undefined,
        typeof body.format === 'string' ? body.format : undefined);
      const warnings = [...parsed.warnings, ...(parsed.case?.warnings || [])];
      const userId = userIdOf(req);
      if (parsed.case && body.save !== false) {
        const key = keyOf('performance_cases', userId);
        const list = await loadList<QaPerformanceTestCase>(storage, key);
        list.push(parsed.case);
        await saveList(storage, key, list.slice(-50));
      }
      if (parsed.kind === 'result' && body.save !== false) {
        const incoming = parsed.results?.length ? parsed.results : parsed.result ? [parsed.result] : [];
        const key = keyOf('performance', userId);
        const history = await loadList<QaPerformanceResult>(storage, key);
        history.push(...incoming);
        await saveList(storage, key, history.slice(-MAX_PERFORMANCE_RUNS));
      }
      res.json({ data: { ...parsed, warnings } satisfies QaPerformanceImportResult });
    } catch (error) {
      fail(res, 400, `导入性能用例失败：${error instanceof Error ? error.message : String(error)}`);
    }
  });

  router.post('/performance/runs/import', async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const text = String(body.text || '');
      if (Buffer.byteLength(text, 'utf8') > MAX_IMPORT_BYTES) {
        fail(res, 413, '导入结果超过 2MB 上限');
        return;
      }
      const parsed = importPerformanceArtifact(text, typeof body.filename === 'string' ? body.filename : undefined,
        typeof body.format === 'string' ? body.format : undefined);
      if (parsed.kind !== 'result') {
        fail(res, 400, '导入内容是用例而非结果，请使用 /performance/cases/import');
        return;
      }
      const incoming = parsed.results?.length ? parsed.results : parsed.result ? [parsed.result] : [];
      const userId = userIdOf(req);
      const key = keyOf('performance', userId);
      const history = await loadList<QaPerformanceResult>(storage, key);
      history.push(...incoming);
      await saveList(storage, key, history.slice(-MAX_PERFORMANCE_RUNS));
      res.json({ data: { imported: incoming, warnings: parsed.warnings } });
    } catch (error) {
      fail(res, 400, `导入性能结果失败：${error instanceof Error ? error.message : String(error)}`);
    }
  });

  router.post('/performance/report', async (req: Request, res: Response) => {
    try {
      const userId = userIdOf(req);
      const body = (req.body || {}) as Record<string, unknown>;
      const [history, cases] = await Promise.all([
        loadList<QaPerformanceResult>(storage, keyOf('performance', userId)),
        loadList<QaPerformanceTestCase>(storage, keyOf('performance_cases', userId)),
      ]);
      const ids = Array.isArray(body.runIds) ? new Set(body.runIds.map((item) => String(item))) : null;
      const selected = ids && ids.size ? history.filter((item) => ids.has(item.id)) : history.slice(0, 10);
      const selectedCase = typeof body.caseId === 'string'
        ? cases.find((item) => item.id === body.caseId)
        : undefined;
      const thresholds = body.thresholds && typeof body.thresholds === 'object'
        ? body.thresholds as QaPerformanceThresholds
        : undefined;
      const built = buildPerformanceReport({
        runs: selected,
        case: selectedCase,
        thresholds,
        environmentNote: typeof body.environmentNote === 'string' ? body.environmentNote : undefined,
      });
      res.json({ data: { ...built, template: PERFORMANCE_REPORT_TEMPLATE } });
    } catch (error) {
      fail(res, 400, `生成性能测试报告失败：${error instanceof Error ? error.message : String(error)}`);
    }
  });

  router.get('/appscan/status', async (_req: Request, res: Response) => {
    res.json({ data: detectAppScanStatus(await getConfiguredAppScanPath(storage)) });
  });

  router.post('/appscan/config', async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const status = await setConfiguredAppScanPath(storage, String(body.commandPath || ''));
      res.json({ data: status });
    } catch (error) {
      fail(res, 400, error instanceof Error ? error.message : String(error));
    }
  });

  router.post('/appscan/open', async (_req: Request, res: Response) => {
    const result = openAppScanGui(await getConfiguredAppScanPath(storage));
    if (!result.ok) fail(res, 400, result.message);
    else res.json({ data: result });
  });

  router.post('/appscan/run', async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      if (body.confirmed !== true) {
        fail(res, 400, '启动 AppScan 前必须确认目标已获得书面授权。');
        return;
      }
      const result = await runAppScan({
        targetUrl: String(body.targetUrl || ''),
        template: body.template === 'regular' ? 'regular' : 'quick',
        baseScanPath: typeof body.baseScanPath === 'string' ? body.baseScanPath : undefined,
        reportType: ['Html', 'Xml', 'Pdf', 'Txt'].includes(String(body.reportType || ''))
          ? body.reportType as 'Html' | 'Xml' | 'Pdf' | 'Txt'
          : 'Html',
        confirmed: true,
      }, dataDir, await getConfiguredAppScanPath(storage));
      res.json({ data: result });
    } catch (error) {
      fail(res, 400, `AppScan 执行失败：${error instanceof Error ? error.message : String(error)}`);
    }
  });

  return router;
}
