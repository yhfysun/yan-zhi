import { randomUUID } from 'node:crypto';
import type { PluginContext } from '@yan-zhi/core';
import type {
  QaAssertion,
  QaPayloadEncoding,
  QaProtocol,
  QaRequestDefinition,
} from '@yan-zhi/shared';
import { runQaRequest } from './protocol-runner.js';

type ToolResult = { content: Array<{ type: 'text'; text: string }>; isError?: boolean };

function textResult(data: unknown, isError = false): ToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }], ...(isError ? { isError: true } : {}) };
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function num(value: unknown): number | undefined {
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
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
      id: str(item.id) || `assert_${randomUUID().slice(0, 8)}`,
      type: type as QaAssertion['type'],
      value: String(item.value ?? ''),
    }];
  });
}

function normalizeFields(value: unknown): NonNullable<QaRequestDefinition['fields']> {
  if (!Array.isArray(value)) return [];
  const types = new Set(['text', 'hex', 'variable', 'payload', 'length', 'checksum', 'delimiter']);
  const checksums = new Set(['sum8', 'xor8', 'crc16-modbus']);
  return value.flatMap((raw): NonNullable<QaRequestDefinition['fields']>[number][] => {
    if (!raw || typeof raw !== 'object') return [];
    const item = raw as Record<string, unknown>;
    const type = String(item.type || '');
    if (!types.has(type)) return [];
    const length = Number(item.lengthBytes);
    const lengthBytes = length === 1 || length === 2 || length === 4 ? length : undefined;
    const checksum = checksums.has(String(item.checksum || ''))
      ? item.checksum as NonNullable<QaRequestDefinition['fields']>[number]['checksum']
      : undefined;
    return [{
      id: str(item.id) || `field_${randomUUID().slice(0, 8)}`,
      type: type as NonNullable<QaRequestDefinition['fields']>[number]['type'],
      ...(item.value !== undefined ? { value: String(item.value ?? '') } : {}),
      ...(lengthBytes ? { lengthBytes } : {}),
      ...(item.endian === 'be' || item.endian === 'le' ? { endian: item.endian } : {}),
      ...(checksum ? { checksum } : {}),
    }];
  });
}

function toRequest(args: Record<string, unknown>, protocol: QaProtocol): QaRequestDefinition {
  const now = Date.now();
  const headers = args.headers && typeof args.headers === 'object' && !Array.isArray(args.headers)
    ? Object.fromEntries(Object.entries(args.headers as Record<string, unknown>).map(([k, v]) => [k, String(v)]))
    : undefined;
  const encoding: QaPayloadEncoding = args.encoding === 'hex' || args.encoding === 'base64' ? args.encoding : 'text';
  return {
    id: str(args.id) || `qa_tool_${randomUUID().slice(0, 8)}`,
    name: str(args.name) || `${protocol.toUpperCase()} AI 请求`,
    protocol,
    transport: args.transport === 'udp' || args.transport === 'tcp' ? args.transport : undefined,
    framing: typeof args.framing === 'string' ? args.framing as QaRequestDefinition['framing'] : undefined,
    delimiter: typeof args.delimiter === 'string' ? args.delimiter : undefined,
    prefixHex: typeof args.prefixHex === 'string' ? args.prefixHex : undefined,
    suffixHex: typeof args.suffixHex === 'string' ? args.suffixHex : undefined,
    fields: normalizeFields(args.fields),
    url: str(args.url),
    method: str(args.method)?.toUpperCase() || 'GET',
    headers,
    body: typeof args.body === 'string' ? args.body : undefined,
    followRedirects: args.followRedirects !== false,
    host: str(args.host),
    port: num(args.port),
    payload: typeof args.payload === 'string' ? args.payload : undefined,
    encoding,
    timeoutMs: num(args.timeoutMs),
    maxResponseBytes: num(args.maxResponseBytes),
    maxMessages: num(args.maxMessages),
    assertions: normalizeAssertions(args.assertions),
    createdAt: now,
    updatedAt: now,
  };
}

const ASSERTIONS_SCHEMA = {
  type: 'array',
  description: '确定性断言。没有断言时只能记为 completed，不能判定通过。',
  items: {
    type: 'object',
    properties: {
      type: {
        type: 'string',
        enum: ['status-equals', 'body-contains', 'body-not-contains', 'hex-contains', 'latency-under-ms', 'message-count-at-least'],
      },
      value: { type: 'string', description: '期望值；耗时类为毫秒数字字符串' },
    },
    required: ['type', 'value'],
  },
};

const FRAME_FIELDS_SCHEMA = {
  type: 'array',
  description: '自定义协议字段拼接；按顺序组装。length 计算动态载荷长度，checksum 计算其之前已组装字节的校验。',
  items: {
    type: 'object',
    properties: {
      type: { type: 'string', enum: ['text', 'hex', 'variable', 'payload', 'length', 'checksum', 'delimiter'] },
      value: { type: 'string', description: 'text/hex/variable/delimiter 的值' },
      lengthBytes: { type: 'number', enum: [1, 2, 4] },
      endian: { type: 'string', enum: ['be', 'le'] },
      checksum: { type: 'string', enum: ['sum8', 'xor8', 'crc16-modbus'] },
    },
    required: ['type'],
  },
};

function evidenceOf(result: Awaited<ReturnType<typeof runQaRequest>>): Record<string, unknown> {
  const response = result.run.response;
  return {
    status: result.run.status,
    summary: result.run.summary,
    durationMs: result.run.durationMs,
    response: response ? {
      received: response.received,
      statusCode: response.status,
      headers: response.headers,
      bytes: response.bytes,
      truncated: response.truncated,
      textPreview: response.text.slice(0, 4000),
      hexPreview: response.hex.slice(0, 768),
      messages: response.messages?.map((message) => ({
        index: message.index,
        binary: message.binary,
        bytes: message.bytes,
        textPreview: message.text.slice(0, 1000),
        hexPreview: message.hex.slice(0, 768),
      })),
      error: response.error,
    } : undefined,
    assertions: result.run.assertions,
  };
}

export function registerQaTools(ctx: PluginContext): void {
  ctx.registerTool({
    name: 'qa_http_request',
    description: '使用测试模式同一执行器发送 HTTP/HTTPS 或 SSE 流式请求并按确定性断言判定。SSE 会按事件数和时间窗读取流。',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        protocol: { type: 'string', enum: ['http', 'sse'] },
        url: { type: 'string' },
        method: { type: 'string' },
        headers: { type: 'object' },
        body: { type: 'string' },
        followRedirects: { type: 'boolean' },
        timeoutMs: { type: 'number' },
        maxResponseBytes: { type: 'number' },
        assertions: ASSERTIONS_SCHEMA,
      },
      required: ['url'],
    },
    execute: async (args) => {
      const protocol = args.protocol === 'sse' ? 'sse' : 'http';
      const result = await runQaRequest(toRequest(args, protocol));
      return textResult(evidenceOf(result), result.run.status === 'error');
    },
  });

  ctx.registerTool({
    name: 'qa_socket_request',
    description: '使用测试模式同一执行器发送 WebSocket、原始 TCP、UDP 或自定义分帧协议报文，并按确定性断言判定。',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        protocol: { type: 'string', enum: ['ws', 'tcp', 'udp', 'custom'] },
        transport: { type: 'string', enum: ['tcp', 'udp'], description: 'custom 协议的承载层' },
        framing: { type: 'string', enum: ['raw', 'line', 'delimiter', 'u8', 'u16be', 'u16le', 'u32be', 'u32le'] },
        delimiter: { type: 'string', description: 'delimiter 分帧的结束符，支持 \\r\\n 字面转义' },
        prefixHex: { type: 'string', description: '整帧前置 Hex 字节' },
        suffixHex: { type: 'string', description: '整帧后置 Hex 字节' },
        fields: FRAME_FIELDS_SCHEMA,
        url: { type: 'string', description: 'WebSocket ws:// 或 wss:// 地址' },
        host: { type: 'string' },
        port: { type: 'number' },
        headers: { type: 'object' },
        payload: { type: 'string' },
        encoding: { type: 'string', enum: ['text', 'hex', 'base64'] },
        timeoutMs: { type: 'number' },
        maxResponseBytes: { type: 'number' },
        maxMessages: { type: 'number' },
        assertions: ASSERTIONS_SCHEMA,
      },
      required: ['protocol'],
    },
    execute: async (args) => {
      const protocol = args.protocol === 'ws' || args.protocol === 'udp' || args.protocol === 'custom' ? args.protocol : 'tcp';
      const result = await runQaRequest(toRequest(args, protocol));
      return textResult(evidenceOf(result), result.run.status === 'error');
    },
  });

  ctx.registerTool({
    name: 'qa_run_checks',
    description: '顺序执行多项接口/协议检查并返回逐项证据。只有每项至少配置一条断言且全部满足时 allPassed 才为 true。',
    inputSchema: {
      type: 'object',
      properties: {
        checks: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              request: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  protocol: { type: 'string', enum: ['http', 'sse', 'ws', 'tcp', 'udp', 'custom'] },
                  transport: { type: 'string', enum: ['tcp', 'udp'] },
                  framing: { type: 'string', enum: ['raw', 'line', 'delimiter', 'u8', 'u16be', 'u16le', 'u32be', 'u32le'] },
                  delimiter: { type: 'string' },
                  prefixHex: { type: 'string' },
                  suffixHex: { type: 'string' },
                  fields: FRAME_FIELDS_SCHEMA,
                  url: { type: 'string' },
                  method: { type: 'string' },
                  headers: { type: 'object' },
                  body: { type: 'string' },
                  host: { type: 'string' },
                  port: { type: 'number' },
                  payload: { type: 'string' },
                  encoding: { type: 'string', enum: ['text', 'hex', 'base64'] },
                  timeoutMs: { type: 'number' },
                  maxResponseBytes: { type: 'number' },
                  maxMessages: { type: 'number' },
                  assertions: ASSERTIONS_SCHEMA,
                },
                required: ['protocol'],
              },
            },
            required: ['request'],
          },
        },
        vars: { type: 'object', description: '模板变量；请求里的 {{name}} 会在执行时替换' },
      },
      required: ['checks'],
    },
    execute: async (args) => {
      const rawChecks = Array.isArray(args.checks) ? args.checks : [];
      if (!rawChecks.length) return textResult({ error: 'checks 至少包含一项' }, true);
      const vars = args.vars && typeof args.vars === 'object' && !Array.isArray(args.vars)
        ? Object.fromEntries(Object.entries(args.vars as Record<string, unknown>).map(([k, v]) => [k, String(v)]))
        : {};
      const results: Array<Record<string, unknown>> = [];
      for (const raw of rawChecks) {
        const check = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
        const rawRequest = check.request && typeof check.request === 'object'
          ? check.request as Record<string, unknown>
          : {};
        const protocol = rawRequest.protocol;
        if (protocol !== 'http' && protocol !== 'sse' && protocol !== 'ws' && protocol !== 'tcp' && protocol !== 'udp' && protocol !== 'custom') {
          results.push({
            name: str(check.name) || '未命名检查',
            passed: false,
            status: 'error',
            summary: 'protocol 必须是 http / sse / ws / tcp / udp / custom',
          });
          continue;
        }
        const request = toRequest({ ...rawRequest, name: str(check.name) || str(rawRequest.name) }, protocol);
        const result = await runQaRequest(request, { vars });
        results.push({
          name: str(check.name) || request.name,
          passed: request.assertions.length > 0 && result.run.status === 'passed',
          ...evidenceOf(result),
        });
      }
      const passed = results.filter((item) => item.passed === true).length;
      const failed = results.length - passed;
      return textResult({
        allPassed: passed === results.length,
        total: results.length,
        passed,
        failed,
        summary: passed === results.length
          ? `通过：${passed}/${results.length} 项检查均有断言且全部满足`
          : `未通过：${failed}/${results.length} 项失败、错误或缺少断言`,
        results,
      });
    },
  });
}
