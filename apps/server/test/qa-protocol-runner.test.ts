import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as http from 'node:http';
import * as net from 'node:net';
import * as dgram from 'node:dgram';
import type { AddressInfo } from 'node:net';
import { WebSocketServer } from 'ws';
import type { QaRequestDefinition } from '@yan-zhi/shared';
import { buildQaCustomFrame, interpolateQaTemplate, runQaRequest } from '../src/qa/protocol-runner.js';

let httpServer: http.Server;
let httpBase = '';
let tcpServer: net.Server;
let tcpPort = 0;
let udpSocket: dgram.Socket;
let udpPort = 0;
let wsServer: WebSocketServer;
let wsPort = 0;

function makeRequest(patch: Partial<QaRequestDefinition>): QaRequestDefinition {
  return {
    id: 'req-test',
    name: 'test',
    protocol: 'http',
    method: 'GET',
    url: httpBase + '/ok',
    headers: {},
    assertions: [],
    createdAt: 1,
    updatedAt: 1,
    ...patch,
  };
}

beforeAll(async () => {
  httpServer = http.createServer((req, res) => {
    if (req.url === '/ok') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (req.url === '/fail') {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('server error');
      return;
    }
    if (req.url === '/echo') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(String(req.headers.authorization || ''));
      return;
    }
    if (req.url === '/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      res.write('event: ping\ndata: one\n\n');
      res.end('data: two\n\n');
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });
  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  httpBase = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;

  tcpServer = net.createServer((socket) => {
    socket.once('data', (data) => {
      socket.end(`echo:${data.toString('utf8')}`);
    });
  });
  await new Promise<void>((resolve) => tcpServer.listen(0, '127.0.0.1', resolve));
  tcpPort = (tcpServer.address() as AddressInfo).port;

  udpSocket = dgram.createSocket('udp4');
  await new Promise<void>((resolve) => udpSocket.bind(0, '127.0.0.1', resolve));
  udpPort = udpSocket.address().port;
  udpSocket.on('message', (msg, rinfo) => {
    udpSocket.send(`pong:${msg.toString('utf8')}`, rinfo.port, rinfo.address);
  });

  wsServer = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise<void>((resolve) => wsServer.once('listening', resolve));
  wsPort = (wsServer.address() as AddressInfo).port;
  wsServer.on('connection', (socket) => {
    socket.on('message', (data) => socket.send(`ack:${data.toString()}`));
  });
});

afterAll(async () => {
  await new Promise<void>((resolve) => wsServer.close(() => resolve()));
  await new Promise<void>((resolve) => tcpServer.close(() => resolve()));
  try { udpSocket.close(); } catch { /* ignore */ }
  await new Promise<void>((resolve) => httpServer.close(() => resolve()));
});

describe('qa protocol runner', () => {
  it('替换 {{var}} 与 ${var} 模板变量', () => {
    expect(interpolateQaTemplate('{{baseUrl}}/users/${id}', {
      baseUrl: 'http://127.0.0.1:8080',
      id: '42',
    })).toBe('http://127.0.0.1:8080/users/42');
  });

  it('HTTP 断言通过、失败与无断言状态互相区分', async () => {
    const passed = await runQaRequest(makeRequest({
      assertions: [
        { id: 's', type: 'status-equals', value: '200' },
        { id: 'b', type: 'body-contains', value: '"ok":true' },
        { id: 't', type: 'latency-under-ms', value: '5000' },
      ],
    }));
    expect(passed.run.status).toBe('passed');
    expect(passed.run.assertions.every((item) => item.passed)).toBe(true);

    const failed = await runQaRequest(makeRequest({
      url: httpBase + '/fail',
      assertions: [{ id: 's', type: 'status-equals', value: '200' }],
    }));
    expect(failed.run.status).toBe('failed');
    expect(failed.run.response?.status).toBe(500);

    const completed = await runQaRequest(makeRequest({}));
    expect(completed.run.status).toBe('completed');
    expect(completed.run.summary).toContain('不能判定通过');
  });

  it('WebSocket 收集消息并按数量和内容断言', async () => {
    const result = await runQaRequest(makeRequest({
      protocol: 'ws',
      url: `ws://127.0.0.1:${wsPort}`,
      payload: 'hello',
      timeoutMs: 2000,
      maxMessages: 1,
      assertions: [
        { id: 'm', type: 'message-count-at-least', value: '1' },
        { id: 'b', type: 'body-contains', value: 'ack:hello' },
      ],
    }));
    expect(result.run.status).toBe('passed');
    expect(result.run.response?.messages?.[0].text).toBe('ack:hello');
  });

  it('SSE 按事件流解析消息并支持事件数量断言', async () => {
    const result = await runQaRequest(makeRequest({
      protocol: 'sse',
      url: httpBase + '/events',
      maxMessages: 2,
      timeoutMs: 3000,
      assertions: [
        { id: 'm', type: 'message-count-at-least', value: '2' },
        { id: 'b', type: 'body-contains', value: 'data: two' },
      ],
    }));
    expect(result.run.status).toBe('passed');
    expect(result.run.response?.messages).toHaveLength(2);
    expect(result.run.response?.messages?.[0].text).toContain('event: ping');
  });

  it('自定义协议按长度前缀与 Hex 前后缀组帧', () => {
    const frame = buildQaCustomFrame(makeRequest({
      protocol: 'custom',
      transport: 'tcp',
      payload: '0102',
      encoding: 'hex',
      framing: 'u16be',
      prefixHex: 'AA 55',
      suffixHex: '0D 0A',
    }));
    expect(frame.toString('hex')).toBe('aa55000201020d0a');
  });

  it('自定义协议字段拼接器自动计算长度与校验', () => {
    const frame = buildQaCustomFrame(makeRequest({
      protocol: 'custom',
      transport: 'tcp',
      payload: '0102',
      encoding: 'hex',
      fields: [
        { id: 'h', type: 'hex', value: 'AA 55' },
        { id: 'l', type: 'length', lengthBytes: 2, endian: 'be' },
        { id: 'p', type: 'payload' },
        { id: 'c', type: 'checksum', checksum: 'xor8' },
        { id: 's', type: 'hex', value: '0D 0A' },
      ],
    }));
    expect(frame.toString('hex')).toBe('aa5500020102fe0d0a');
  });

  it('原始 TCP 与 UDP 可以发送并接收响应', async () => {
    const tcp = await runQaRequest(makeRequest({
      protocol: 'tcp',
      host: '127.0.0.1',
      port: tcpPort,
      payload: 'ping',
      timeoutMs: 1500,
      assertions: [{ id: 'b', type: 'body-contains', value: 'echo:ping' }],
    }));
    expect(tcp.run.status).toBe('passed');

    const udp = await runQaRequest(makeRequest({
      protocol: 'udp',
      host: '127.0.0.1',
      port: udpPort,
      payload: 'ping',
      timeoutMs: 1500,
      assertions: [{ id: 'b', type: 'body-contains', value: 'pong:ping' }],
    }));
    expect(udp.run.status).toBe('passed');
  });

  it('secret 变量从请求与响应证据中脱敏', async () => {
    const secret = 'secret-token-12345';
    const result = await runQaRequest(makeRequest({
      url: '{{baseUrl}}/echo',
      headers: { Authorization: 'Bearer {{token}}' },
      assertions: [{ id: 'b', type: 'body-contains', value: 'Bearer' }],
    }), {
      vars: { baseUrl: httpBase, token: secret },
      secretValues: [secret],
    });
    expect(result.run.status).toBe('passed');
    expect(result.run.request.headers?.Authorization).toBe('Bearer ***');
    expect(result.run.response?.text).not.toContain(secret);
    expect(result.run.response?.text).toContain('Bearer ***');
    expect(JSON.stringify(result.run)).not.toContain(secret);
  });

  it('连接失败返回 error，而不是伪造成断言失败', async () => {
    const result = await runQaRequest(makeRequest({
      url: 'http://127.0.0.1:1/unreachable',
      timeoutMs: 500,
      assertions: [{ id: 's', type: 'status-equals', value: '200' }],
    }));
    expect(result.run.status).toBe('error');
    expect(result.run.response?.received).toBe(false);
    expect(result.run.response?.error).toBeTruthy();
  });
});
