import * as dgram from 'node:dgram';
import * as net from 'node:net';
import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import type {
  QaAssertion,
  QaAssertionResult,
  QaFrameField,
  QaMessageEvidence,
  QaPayloadEncoding,
  QaRequestDefinition,
  QaResponseEvidence,
  QaRun,
  QaRunStatus,
} from '@yan-zhi/shared';

const MAX_RESPONSE_BYTES = 1024 * 1024;
const MAX_SOCKET_BYTES = 64 * 1024;
const MAX_TIMEOUT_MS = 60_000;
const MAX_WS_MESSAGES = 20;

export interface QaExecutionResult {
  run: QaRun;
  response: QaResponseEvidence;
  assertions: QaAssertionResult[];
}

function clamp(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(Math.trunc(n), min), max);
}

export function interpolateQaTemplate(value: string, vars: Record<string, string>): string {
  return String(value ?? '').replace(/\{\{\s*([\w.-]+)\s*\}\}|\$\{\s*([\w.-]+)\s*\}/g, (_all, a, b) => {
    const key = String(a || b || '');
    return Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : _all;
  });
}

export function interpolateQaRequest(
  request: QaRequestDefinition,
  vars: Record<string, string>,
): QaRequestDefinition {
  const headers = request.headers
    ? Object.fromEntries(Object.entries(request.headers).map(([key, value]) => [
      interpolateQaTemplate(key, vars),
      interpolateQaTemplate(String(value), vars),
    ]))
    : undefined;
  return {
    ...request,
    name: interpolateQaTemplate(request.name, vars) || request.name,
    url: request.url ? interpolateQaTemplate(request.url, vars) : request.url,
    method: request.method ? interpolateQaTemplate(request.method, vars).toUpperCase() : request.method,
    headers,
    body: request.body !== undefined ? interpolateQaTemplate(request.body, vars) : undefined,
    host: request.host ? interpolateQaTemplate(request.host, vars) : request.host,
    payload: request.payload !== undefined ? interpolateQaTemplate(request.payload, vars) : undefined,
    fields: request.fields?.map((field) => ({
      ...field,
      value: field.value !== undefined ? interpolateQaTemplate(field.value, vars) : undefined,
    })),
    assertions: (request.assertions || []).map((assertion) => ({
      ...assertion,
      value: interpolateQaTemplate(assertion.value, vars),
    })),
  };
}

export function encodeQaPayload(payload: string, encoding: QaPayloadEncoding = 'text'): Buffer {
  if (encoding === 'hex') return Buffer.from(String(payload).replace(/[^0-9a-fA-F]/g, ''), 'hex');
  if (encoding === 'base64') return Buffer.from(String(payload), 'base64');
  const unescaped = String(payload ?? '')
    .replace(/\\r\\n/g, '\r\n')
    .replace(/\\r/g, '\r')
    .replace(/\\n/g, '\n')
    .replace(/\\t/g, '\t')
    .replace(/\\0/g, '\0');
  return Buffer.from(unescaped, 'utf8');
}

function textOf(buf: Buffer): string {
  return buf.toString('utf8');
}

function hexOf(buf: Buffer): string {
  return buf.toString('hex').replace(/(..)/g, '$1 ').trim();
}

function normalizeResponseBuffer(buf: Buffer, limit: number): { buf: Buffer; truncated: boolean } {
  if (buf.length <= limit) return { buf, truncated: false };
  return { buf: buf.subarray(0, limit), truncated: true };
}

async function readFetchBody(
  body: ReadableStream<Uint8Array> | null,
  limit: number,
): Promise<{ buf: Buffer; truncated: boolean }> {
  if (!body) return { buf: Buffer.alloc(0), truncated: false };
  const reader = body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  let truncated = false;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value?.byteLength) continue;
    const chunk = Buffer.from(value);
    const remaining = limit - total;
    if (remaining <= 0) {
      truncated = true;
      await reader.cancel().catch(() => undefined);
      break;
    }
    if (chunk.length > remaining) {
      chunks.push(chunk.subarray(0, remaining));
      total += remaining;
      truncated = true;
      await reader.cancel().catch(() => undefined);
      break;
    }
    chunks.push(chunk);
    total += chunk.length;
  }
  return { buf: Buffer.concat(chunks), truncated };
}

async function executeHttp(request: QaRequestDefinition): Promise<QaResponseEvidence> {
  const started = Date.now();
  const timeoutMs = clamp(request.timeoutMs, 30_000, 200, MAX_TIMEOUT_MS);
  const limit = clamp(request.maxResponseBytes, MAX_RESPONSE_BYTES, 64, MAX_RESPONSE_BYTES);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const url = String(request.url || '').trim();
    if (!/^https?:\/\//i.test(url)) throw new Error('HTTP URL 必须以 http:// 或 https:// 开头');
    const method = String(request.method || 'GET').toUpperCase();
    const body = method !== 'GET' && method !== 'HEAD' && request.body !== undefined && request.body !== ''
      ? String(request.body)
      : undefined;
    const res = await fetch(url, {
      method,
      headers: request.headers,
      body,
      signal: controller.signal,
      redirect: request.followRedirects === false ? 'manual' : 'follow',
    });
    const { buf, truncated } = await readFetchBody(res.body, limit);
    const durationMs = Date.now() - started;
    const responseHeaders = Object.fromEntries(res.headers.entries());
    const bodyText = textOf(buf);
    return {
      protocol: 'http',
      received: true,
      status: res.status,
      statusText: res.statusText,
      headers: responseHeaders,
      text: bodyText,
      hex: hexOf(buf),
      bytes: buf.length,
      truncated,
      durationMs,
      rawText: [
        `HTTP/1.1 ${res.status} ${res.statusText}`.trimEnd(),
        ...Object.entries(responseHeaders).map(([key, value]) => `${key}: ${value}`),
        '',
        bodyText,
      ].join('\r\n'),
    };
  } catch (error) {
    const durationMs = Date.now() - started;
    const message = error instanceof Error ? error.message : String(error);
    return {
      protocol: 'http',
      received: false,
      text: '',
      hex: '',
      bytes: 0,
      truncated: false,
      durationMs,
      error: /abort/i.test(message) ? `请求超时（${timeoutMs}ms）` : message,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function executeSse(
  request: QaRequestDefinition,
  onMessage?: (message: QaMessageEvidence) => void,
): Promise<QaResponseEvidence> {
  const started = Date.now();
  const timeoutMs = clamp(request.timeoutMs, 10_000, 300, 15_000);
  const maxMessages = clamp(request.maxMessages, 10, 1, 50);
  const limit = clamp(request.maxResponseBytes, MAX_RESPONSE_BYTES, 256, MAX_RESPONSE_BYTES);
  const url = String(request.url || '').trim();
  if (!/^https?:\/\//i.test(url)) {
    return {
      protocol: 'sse',
      received: false,
      text: '',
      hex: '',
      bytes: 0,
      truncated: false,
      durationMs: 0,
      error: 'SSE URL 必须以 http:// 或 https:// 开头',
    };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let received = false;
  let status: number | undefined;
  let statusText: string | undefined;
  let headers: Record<string, string> | undefined;
  const messages: QaMessageEvidence[] = [];
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  let truncated = false;

  const appendFrame = (rawFrame: string) => {
    const clean = rawFrame.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
    if (!clean) return;
    const buf = Buffer.from(clean, 'utf8');
    const remaining = limit - totalBytes;
    const slice = remaining > 0 ? buf.subarray(0, remaining) : Buffer.alloc(0);
    if (buf.length > slice.length) truncated = true;
    chunks.push(slice);
    totalBytes += slice.length;
    messages.push({
      index: messages.length,
      binary: false,
      text: clean,
      hex: hexOf(slice),
      bytes: buf.length,
    });
    onMessage?.(messages[messages.length - 1]);
  };

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'text/event-stream', ...(request.headers || {}) },
      signal: controller.signal,
      redirect: request.followRedirects === false ? 'manual' : 'follow',
    });
    received = true;
    status = res.status;
    statusText = res.statusText;
    headers = Object.fromEntries(res.headers.entries());
    if (!res.ok) {
      const body = await readFetchBody(res.body, limit);
      return {
        protocol: 'sse',
        received: true,
        status,
        statusText,
        headers,
        text: textOf(body.buf),
        hex: hexOf(body.buf),
        bytes: body.buf.length,
        truncated: body.truncated,
        durationMs: Date.now() - started,
      };
    }
    if (!res.body) {
      return {
        protocol: 'sse',
        received: true,
        status,
        statusText,
        headers,
        text: '',
        hex: '',
        bytes: 0,
        truncated: false,
        durationMs: Date.now() - started,
        error: 'SSE 响应没有可读取的数据流',
      };
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (messages.length < maxMessages && totalBytes < limit) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value?.byteLength) continue;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
      let boundary = buffer.indexOf('\n\n');
      while (boundary >= 0 && messages.length < maxMessages && totalBytes < limit) {
        appendFrame(buffer.slice(0, boundary));
        buffer = buffer.slice(boundary + 2);
        boundary = buffer.indexOf('\n\n');
      }
    }
    if (buffer.trim() && messages.length < maxMessages && totalBytes < limit) appendFrame(buffer);
    await reader.cancel().catch(() => undefined);
    const aggregate = Buffer.concat(chunks);
    return {
      protocol: 'sse',
      received: true,
      status,
      statusText,
      headers,
      text: messages.map((item) => item.text).join('\n\n'),
      hex: hexOf(aggregate),
      bytes: totalBytes,
      truncated,
      durationMs: Date.now() - started,
      messages,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const aggregate = Buffer.concat(chunks);
    if (received) {
      return {
        protocol: 'sse',
        received: true,
        status,
        statusText,
        headers,
        text: messages.map((item) => item.text).join('\n\n'),
        hex: hexOf(aggregate),
        bytes: totalBytes,
        truncated,
        durationMs: Date.now() - started,
        messages,
      };
    }
    return {
      protocol: 'sse',
      received: false,
      text: '',
      hex: '',
      bytes: 0,
      truncated: false,
      durationMs: Date.now() - started,
      error: /abort/i.test(message) ? `SSE 连接超时（${timeoutMs}ms）` : message,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function executeWebSocket(request: QaRequestDefinition): Promise<QaResponseEvidence> {
  const started = Date.now();
  const timeoutMs = clamp(request.timeoutMs, 8_000, 200, 15_000);
  const maxMessages = clamp(request.maxMessages, 1, 1, MAX_WS_MESSAGES);
  const maxBytes = clamp(request.maxResponseBytes, MAX_SOCKET_BYTES, 64, MAX_SOCKET_BYTES);
  const url = String(request.url || '').trim();
  if (!/^wss?:\/\//i.test(url)) {
    return {
      protocol: 'ws',
      received: false,
      text: '',
      hex: '',
      bytes: 0,
      truncated: false,
      durationMs: 0,
      error: 'WebSocket URL 必须以 ws:// 或 wss:// 开头',
    };
  }

  return await new Promise<QaResponseEvidence>((resolve) => {
    const messages: QaMessageEvidence[] = [];
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let truncated = false;
    let settled = false;
    let opened = false;
    let ws: WebSocket | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const finish = (error?: string) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      try { ws?.close(); } catch { /* ignore */ }
      const aggregate = Buffer.concat(chunks);
      const durationMs = Date.now() - started;
      const socket = (ws as unknown as { _socket?: { remoteAddress?: string; remotePort?: number } } | null)?._socket;
      resolve({
        protocol: 'ws',
        received: opened,
        text: messages.map((item) => item.text).join('\n'),
        hex: hexOf(aggregate),
        bytes: totalBytes,
        truncated,
        durationMs,
        messages,
        remoteAddress: socket?.remoteAddress,
        remotePort: socket?.remotePort,
        ...(error ? { error } : {}),
      });
    };

    try {
      ws = new WebSocket(url, {
        headers: request.headers,
        handshakeTimeout: timeoutMs,
        maxPayload: maxBytes,
      });
    } catch (error) {
      resolve({
        protocol: 'ws',
        received: false,
        text: '',
        hex: '',
        bytes: 0,
        truncated: false,
        durationMs: Date.now() - started,
        error: error instanceof Error ? error.message : String(error),
      });
      return;
    }

    timer = setTimeout(() => {
      finish(opened ? undefined : `WebSocket 握手超时（${timeoutMs}ms）`);
    }, timeoutMs);

    ws.once('open', () => {
      opened = true;
      const payload = String(request.payload ?? '');
      if (payload.length > 0) {
        const encoded = request.encoding === 'hex'
          ? Buffer.from(payload.replace(/[^0-9a-fA-F]/g, ''), 'hex')
          : request.encoding === 'base64'
            ? Buffer.from(payload, 'base64')
            : payload;
        ws?.send(encoded, (error) => {
          if (error) finish(`WebSocket 发送失败：${error.message}`);
        });
      }
    });

    ws.on('message', (data, isBinary) => {
      if (settled) return;
      const raw = Array.isArray(data)
        ? Buffer.concat(data.map((item) => Buffer.from(item)))
        : Buffer.isBuffer(data)
          ? data
          : Buffer.from(data as ArrayBuffer);
      const remaining = maxBytes - totalBytes;
      const slice = remaining > 0 ? raw.subarray(0, remaining) : Buffer.alloc(0);
      if (raw.length > slice.length) truncated = true;
      chunks.push(slice);
      totalBytes += slice.length;
      messages.push({
        index: messages.length,
        binary: isBinary,
        text: textOf(slice),
        hex: hexOf(slice),
        bytes: raw.length,
      });
      if (messages.length >= maxMessages) finish();
    });

    ws.once('error', (error) => {
      finish(opened ? `WebSocket 连接错误：${error.message}` : `WebSocket 连接失败：${error.message}`);
    });

    ws.once('close', (code, reason) => {
      if (settled) return;
      if (opened) finish();
      else finish(`WebSocket 已关闭（${code}${reason.length ? ` ${reason.toString()}` : ''}）`);
    });
  });
}

async function executeTcp(request: QaRequestDefinition): Promise<QaResponseEvidence> {
  const host = String(request.host || '').trim();
  const port = Number(request.port);
  const timeoutMs = clamp(request.timeoutMs, 5_000, 200, 30_000);
  const maxBytes = clamp(request.maxResponseBytes, 8_192, 64, MAX_SOCKET_BYTES);
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
    return {
      protocol: 'tcp',
      received: false,
      text: '',
      hex: '',
      bytes: 0,
      truncated: false,
      durationMs: 0,
      error: 'TCP host 和 port（1-65535）必填',
    };
  }
  return await new Promise<QaResponseEvidence>((resolve) => {
    const started = Date.now();
    const chunks: Buffer[] = [];
    let total = 0;
    let truncated = false;
    let settled = false;
    const socket = new net.Socket();

    const finish = (received: boolean, error?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      const raw = Buffer.concat(chunks);
      const out = normalizeResponseBuffer(raw, maxBytes);
      resolve({
        protocol: 'tcp',
        received,
        text: textOf(out.buf),
        hex: hexOf(out.buf),
        bytes: total,
        truncated: truncated || out.truncated,
        durationMs: Date.now() - started,
        remoteAddress: socket.remoteAddress,
        remotePort: socket.remotePort,
        ...(error ? { error } : {}),
      });
    };

    const timer = setTimeout(() => {
      if (total > 0) finish(true);
      else finish(false, `TCP ${timeoutMs}ms 内未收到响应`);
    }, timeoutMs);

    socket.setTimeout(timeoutMs);
    socket.once('connect', () => {
      socket.setTimeout(0);
      const payload = encodeQaPayload(String(request.payload ?? ''), request.encoding);
      if (payload.length > 0) {
        socket.write(payload, (error) => {
          if (error) finish(false, `TCP 发送失败：${error.message}`);
        });
      }
    });
    socket.on('data', (chunk: Buffer) => {
      const remaining = maxBytes - total;
      if (remaining <= 0) {
        truncated = true;
        finish(true);
        return;
      }
      const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
      if (chunk.length > remaining) truncated = true;
      chunks.push(slice);
      total += chunk.length;
      if (total >= maxBytes) finish(true);
    });
    socket.once('end', () => finish(total > 0, total > 0 ? undefined : 'TCP 对端关闭且未返回数据'));
    socket.once('close', (hadError) => {
      if (!settled && !hadError) finish(total > 0, total > 0 ? undefined : 'TCP 连接已关闭且未返回数据');
    });
    socket.once('error', (error) => finish(false, `TCP 连接失败：${error.message}`));
    socket.once('timeout', () => finish(total > 0, total > 0 ? undefined : `TCP ${timeoutMs}ms 内未收到响应`));
    try {
      socket.connect(port, host);
    } catch (error) {
      finish(false, `TCP 连接失败：${error instanceof Error ? error.message : String(error)}`);
    }
  });
}

async function executeUdp(request: QaRequestDefinition): Promise<QaResponseEvidence> {
  const host = String(request.host || '').trim();
  const port = Number(request.port);
  const timeoutMs = clamp(request.timeoutMs, 3_000, 200, 30_000);
  const maxBytes = clamp(request.maxResponseBytes, MAX_SOCKET_BYTES, 64, MAX_SOCKET_BYTES);
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
    return {
      protocol: 'udp',
      received: false,
      text: '',
      hex: '',
      bytes: 0,
      truncated: false,
      durationMs: 0,
      error: 'UDP host 和 port（1-65535）必填',
    };
  }
  const family = net.isIP(host) === 6 ? 'udp6' : 'udp4';
  return await new Promise<QaResponseEvidence>((resolve) => {
    const started = Date.now();
    const socket = dgram.createSocket(family);
    let settled = false;
    const finish = (response: Omit<QaResponseEvidence, 'protocol' | 'durationMs'>) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { socket.close(); } catch { /* ignore */ }
      resolve({ protocol: 'udp', durationMs: Date.now() - started, ...response });
    };
    const timer = setTimeout(() => {
      finish({
        received: false,
        text: '',
        hex: '',
        bytes: 0,
        truncated: false,
        error: `UDP ${timeoutMs}ms 内未收到响应`,
      });
    }, timeoutMs);
    socket.once('message', (msg: Buffer, rinfo: { address: string; port: number }) => {
      const out = normalizeResponseBuffer(msg, maxBytes);
      finish({
        received: true,
        text: textOf(out.buf),
        hex: hexOf(out.buf),
        bytes: msg.length,
        truncated: out.truncated,
        remoteAddress: rinfo.address,
        remotePort: rinfo.port,
      });
    });
    socket.once('error', (error: Error) => {
      finish({ received: false, text: '', hex: '', bytes: 0, truncated: false, error: `UDP 错误：${error.message}` });
    });
    const payload = encodeQaPayload(String(request.payload ?? ''), request.encoding);
    socket.send(payload, port, host, (error) => {
      if (error) {
        finish({ received: false, text: '', hex: '', bytes: 0, truncated: false, error: `UDP 发送失败：${error.message}` });
      }
    });
  });
}

function parseHexBytes(value: string, label: string): Buffer {
  const cleaned = String(value || '').replace(/[^0-9a-fA-F]/g, '');
  if (cleaned.length % 2 !== 0) throw new Error(`${label} 必须是偶数位十六进制`);
  return Buffer.from(cleaned, 'hex');
}

export function buildQaCustomFrame(request: QaRequestDefinition): Buffer {
  const payload = encodeQaPayload(String(request.payload ?? ''), request.encoding);
  if (request.fields?.length) return buildQaFieldFrame(request.fields, payload);
  const framing = request.framing || 'raw';
  let framed: Buffer;
  if (framing === 'line') {
    framed = Buffer.concat([payload, Buffer.from('\r\n')]);
  } else if (framing === 'delimiter') {
    const delimiter = encodeQaPayload(request.delimiter ?? '\\r\\n', 'text');
    framed = Buffer.concat([payload, delimiter]);
  } else if (framing === 'u8') {
    if (payload.length > 255) throw new Error('U8 长度前缀最多容纳 255 字节');
    framed = Buffer.concat([Buffer.from([payload.length]), payload]);
  } else if (framing === 'u16be' || framing === 'u16le') {
    if (payload.length > 65535) throw new Error('U16 长度前缀最多容纳 65535 字节');
    const length = Buffer.alloc(2);
    if (framing === 'u16be') length.writeUInt16BE(payload.length, 0);
    else length.writeUInt16LE(payload.length, 0);
    framed = Buffer.concat([length, payload]);
  } else if (framing === 'u32be' || framing === 'u32le') {
    const length = Buffer.alloc(4);
    if (framing === 'u32be') length.writeUInt32BE(payload.length, 0);
    else length.writeUInt32LE(payload.length, 0);
    framed = Buffer.concat([length, payload]);
  } else {
    framed = payload;
  }
  const prefix = parseHexBytes(String(request.prefixHex || ''), '协议前缀');
  const suffix = parseHexBytes(String(request.suffixHex || ''), '协议后缀');
  return Buffer.concat([prefix, framed, suffix]);
}

function checksumBuffer(type: QaFrameField['checksum'], data: Buffer, endian: 'be' | 'le'): Buffer {
  if (type === 'xor8') {
    let value = 0;
    for (const byte of data) value ^= byte;
    return Buffer.from([value & 0xff]);
  }
  if (type === 'crc16-modbus') {
    let crc = 0xffff;
    for (const byte of data) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit += 1) {
        crc = (crc & 1) ? ((crc >>> 1) ^ 0xa001) : (crc >>> 1);
      }
    }
    const out = Buffer.alloc(2);
    // Modbus 线上字节序默认低字节在前；endian=be 时可切换。
    if (endian === 'be') out.writeUInt16BE(crc & 0xffff, 0);
    else out.writeUInt16LE(crc & 0xffff, 0);
    return out;
  }
  let sum = 0;
  for (const byte of data) sum = (sum + byte) & 0xff;
  return Buffer.from([sum]);
}

function encodedLength(length: number, bytes: 1 | 2 | 4, endian: 'be' | 'le'): Buffer {
  const out = Buffer.alloc(bytes);
  if (bytes === 1) {
    if (length > 0xff) throw new Error('U8 长度字段最多容纳 255');
    out[0] = length;
  } else if (bytes === 2) {
    if (length > 0xffff) throw new Error('U16 长度字段最多容纳 65535');
    if (endian === 'be') out.writeUInt16BE(length, 0);
    else out.writeUInt16LE(length, 0);
  } else if (endian === 'be') {
    out.writeUInt32BE(length >>> 0, 0);
  } else {
    out.writeUInt32LE(length >>> 0, 0);
  }
  return out;
}

function buildQaFieldFrame(fields: QaFrameField[], payload: Buffer): Buffer {
  const parts: Buffer[] = [];
  let assembled = Buffer.alloc(0);
  const append = (buf: Buffer) => {
    parts.push(buf);
    assembled = Buffer.concat([assembled, buf]);
  };
  for (const field of fields) {
    if (field.type === 'text') {
      append(encodeQaPayload(String(field.value ?? ''), 'text'));
    } else if (field.type === 'hex') {
      append(parseHexBytes(String(field.value ?? ''), '字段 Hex'));
    } else if (field.type === 'variable') {
      append(encodeQaPayload(String(field.value ?? ''), 'text'));
    } else if (field.type === 'delimiter') {
      append(encodeQaPayload(String(field.value ?? '\\r\\n'), 'text'));
    } else if (field.type === 'payload') {
      append(payload);
    } else if (field.type === 'length') {
      append(encodedLength(payload.length, field.lengthBytes || 1, field.endian || 'be'));
    } else if (field.type === 'checksum') {
      append(checksumBuffer(field.checksum || 'sum8', assembled, field.endian || 'le'));
    }
  }
  return Buffer.concat(parts);
}

async function executeCustom(request: QaRequestDefinition): Promise<QaResponseEvidence> {
  try {
    const frame = buildQaCustomFrame(request);
    const transport = request.transport === 'udp' ? 'udp' : 'tcp';
    const response = transport === 'udp'
      ? await executeUdp({ ...request, protocol: 'udp', payload: frame.toString('hex'), encoding: 'hex' })
      : await executeTcp({ ...request, protocol: 'tcp', payload: frame.toString('hex'), encoding: 'hex' });
    return { ...response, protocol: 'custom' };
  } catch (error) {
    return {
      protocol: 'custom',
      received: false,
      text: '',
      hex: '',
      bytes: 0,
      truncated: false,
      durationMs: 0,
      error: `自定义协议组帧失败：${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

export async function executeQaProtocol(
  request: QaRequestDefinition,
  onMessage?: (message: QaMessageEvidence) => void,
): Promise<QaResponseEvidence> {
  if (request.protocol === 'http') return executeHttp(request);
  if (request.protocol === 'sse') return executeSse(request, onMessage);
  if (request.protocol === 'ws') return executeWebSocket(request);
  if (request.protocol === 'tcp') return executeTcp(request);
  if (request.protocol === 'udp') return executeUdp(request);
  return executeCustom(request);
}

export function evaluateQaAssertions(
  request: QaRequestDefinition,
  response: QaResponseEvidence,
): QaAssertionResult[] {
  return (request.assertions || []).map((assertion: QaAssertion): QaAssertionResult => {
    const expected = String(assertion.value ?? '');
    if (response.error && !response.received) {
      return {
        assertionId: assertion.id,
        type: assertion.type,
        expected,
        actual: response.error,
        passed: false,
        message: `请求未完成：${response.error}`,
      };
    }
    if (assertion.type === 'status-equals') {
      const ok = request.protocol === 'http' && Number.isFinite(Number(expected))
        && response.status === Number(expected);
      return {
        assertionId: assertion.id,
        type: assertion.type,
        expected,
        actual: response.status === undefined ? '(无状态码)' : String(response.status),
        passed: ok,
        message: ok ? `状态码为 ${expected}` : `期望状态码 ${expected}，实际 ${response.status ?? '无'}`,
      };
    }
    if (assertion.type === 'body-contains' || assertion.type === 'body-not-contains') {
      const contains = response.text.includes(expected);
      const ok = assertion.type === 'body-contains' ? contains : !contains;
      return {
        assertionId: assertion.id,
        type: assertion.type,
        expected,
        actual: contains ? '包含期望文本' : '未包含期望文本',
        passed: ok,
        message: ok
          ? assertion.type === 'body-contains' ? '响应包含期望文本' : '响应未包含禁止文本'
          : assertion.type === 'body-contains' ? '响应缺少期望文本' : '响应包含了禁止文本',
      };
    }
    if (assertion.type === 'hex-contains') {
      const actualHex = response.hex.replace(/\s+/g, '').toLowerCase();
      const expectedHex = expected.replace(/[^0-9a-fA-F]/g, '').toLowerCase();
      const ok = expectedHex.length > 0 && actualHex.includes(expectedHex);
      return {
        assertionId: assertion.id,
        type: assertion.type,
        expected,
        actual: response.hex.slice(0, 240),
        passed: ok,
        message: ok ? '响应字节包含期望 Hex' : `响应字节未包含 ${expected}`,
      };
    }
    if (assertion.type === 'latency-under-ms') {
      const limit = Number(expected);
      const ok = Number.isFinite(limit) && response.durationMs <= limit;
      return {
        assertionId: assertion.id,
        type: assertion.type,
        expected,
        actual: String(response.durationMs),
        passed: ok,
        message: ok ? `耗时 ${response.durationMs}ms，未超过 ${limit}ms` : `耗时 ${response.durationMs}ms，超过 ${expected}ms`,
      };
    }
    const count = response.messages?.length ?? 0;
    const minimum = Number(expected);
    const supportsMessages = request.protocol === 'ws' || request.protocol === 'sse';
    const ok = supportsMessages && Number.isFinite(minimum) && count >= minimum;
    return {
      assertionId: assertion.id,
      type: assertion.type,
      expected,
      actual: String(count),
      passed: ok,
      message: ok ? `收到 ${count} 条消息` : `期望至少 ${expected} 条消息，实际 ${count}`,
    };
  });
}

export function redactQaRun(run: QaRun, secretValues: string[]): QaRun {
  const secrets = secretValues.filter((value) => value && value.length > 0);
  if (!secrets.length) return run;
  const redact = (value: string): string => {
    let out = value;
    for (const secret of secrets) out = out.split(secret).join('***');
    return out;
  };
  const redactRequest = (request: QaRequestDefinition): QaRequestDefinition => ({
    ...request,
    url: request.url ? redact(request.url) : request.url,
    headers: request.headers
      ? Object.fromEntries(Object.entries(request.headers).map(([k, v]) => [redact(k), redact(v)]))
      : undefined,
    body: request.body !== undefined ? redact(request.body) : undefined,
    host: request.host ? redact(request.host) : request.host,
    payload: request.payload !== undefined ? redact(request.payload) : undefined,
    assertions: request.assertions.map((item) => ({ ...item, value: redact(item.value) })),
  });
  const response = run.response ? {
    ...run.response,
    text: redact(run.response.text),
    hex: secrets.length ? '' : run.response.hex,
    rawText: run.response.rawText ? redact(run.response.rawText) : undefined,
    error: run.response.error ? redact(run.response.error) : undefined,
    headers: run.response.headers
      ? Object.fromEntries(Object.entries(run.response.headers).map(([k, v]) => [k, redact(v)]))
      : undefined,
    messages: run.response.messages?.map((item) => ({
      ...item,
      text: redact(item.text),
      hex: secrets.length ? '' : item.hex,
    })),
  } : undefined;
  return {
    ...run,
    requestName: redact(run.requestName),
    request: redactRequest(run.request),
    requestRaw: run.requestRaw ? {
      text: redact(run.requestRaw.text),
      hex: secrets.length ? '' : run.requestRaw.hex,
      bytes: run.requestRaw.bytes,
    } : undefined,
    response,
    assertions: run.assertions.map((item) => ({
      ...item,
      expected: redact(item.expected),
      actual: redact(item.actual),
      message: redact(item.message),
    })),
    summary: redact(run.summary),
  };
}

function buildRequestRaw(request: QaRequestDefinition): { text: string; hex: string; bytes: number } | undefined {
  try {
    if (request.protocol === 'http' || request.protocol === 'sse') {
      const url = new URL(String(request.url || ''));
      const headers: Record<string, string> = {
        Host: url.host,
        ...(request.headers || {}),
      };
      if (request.protocol === 'sse' && !Object.keys(headers).some((key) => key.toLowerCase() === 'accept')) {
        headers.Accept = 'text/event-stream';
      }
      const method = request.protocol === 'sse' ? 'GET' : String(request.method || 'GET').toUpperCase();
      const body = request.protocol === 'http' && method !== 'GET' && method !== 'HEAD'
        ? String(request.body ?? '')
        : '';
      if (body && !Object.keys(headers).some((key) => key.toLowerCase() === 'content-length')) {
        headers['Content-Length'] = String(Buffer.byteLength(body));
      }
      const text = [
        `${method} ${url.pathname}${url.search} HTTP/1.1`,
        ...Object.entries(headers).map(([key, value]) => `${key}: ${value}`),
        '',
        body,
      ].join('\r\n');
      const buf = Buffer.from(text, 'utf8');
      return { text, hex: hexOf(buf), bytes: buf.length };
    }
    if (request.protocol === 'ws') {
      const url = new URL(String(request.url || ''));
      const headers: Record<string, string> = {
        Host: url.host,
        Upgrade: 'websocket',
        Connection: 'Upgrade',
        ...(request.headers || {}),
      };
      const text = [
        `GET ${url.pathname}${url.search} HTTP/1.1`,
        ...Object.entries(headers).map(([key, value]) => `${key}: ${value}`),
        '',
        '',
      ].join('\r\n');
      const buf = Buffer.from(text, 'utf8');
      return { text, hex: hexOf(buf), bytes: buf.length };
    }
    const buf = request.protocol === 'custom'
      ? buildQaCustomFrame(request)
      : encodeQaPayload(String(request.payload ?? ''), request.encoding);
    return { text: textOf(buf), hex: hexOf(buf), bytes: buf.length };
  } catch {
    return undefined;
  }
}

export async function runQaRequest(
  rawRequest: QaRequestDefinition,
  options: {
    environmentName?: string;
    vars?: Record<string, string>;
    secretValues?: string[];
    onMessage?: (message: QaMessageEvidence) => void;
  } = {},
): Promise<QaExecutionResult> {
  const startedAt = Date.now();
  const request = interpolateQaRequest(rawRequest, options.vars || {});
  const requestRaw = buildRequestRaw(request);
  const response = await executeQaProtocol(request, options.onMessage);
  const assertions = evaluateQaAssertions(request, response);
  let status: QaRunStatus;
  if (!response.received && response.error) {
    status = 'error';
  } else if (!assertions.length) {
    status = response.error ? 'error' : 'completed';
  } else {
    status = assertions.every((item) => item.passed) ? 'passed' : 'failed';
  }
  const failed = assertions.filter((item) => !item.passed).length;
  const summary = status === 'passed'
    ? `通过：${assertions.length} 项断言全部满足`
    : status === 'failed'
      ? `失败：${failed}/${assertions.length} 项断言未满足`
      : status === 'error'
        ? `执行错误：${response.error || '未收到有效响应'}`
        : '已完成：已收到响应，但未配置断言，不能判定通过';
  const finishedAt = Date.now();
  const run: QaRun = {
    id: `qa_run_${randomUUID().replace(/-/g, '').slice(0, 20)}`,
    requestId: request.id || undefined,
    requestName: request.name || `${request.protocol.toUpperCase()} 请求`,
    protocol: request.protocol,
    status,
    startedAt,
    finishedAt,
    durationMs: finishedAt - startedAt,
    environmentName: options.environmentName,
    executionNode: 'local-runtime',
    request,
    ...(requestRaw ? { requestRaw } : {}),
    response,
    assertions,
    summary,
  };
  return {
    run: redactQaRun(run, options.secretValues || []),
    response,
    assertions: run.assertions,
  };
}
