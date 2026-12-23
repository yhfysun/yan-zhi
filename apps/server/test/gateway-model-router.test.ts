import { describe, expect, it } from 'vitest';
import {
  runGatewayCandidate,
  shouldFailoverGateway,
  streamGatewayCandidates,
} from '../src/services/gateway-model-router.js';
import type { ResolvedGatewayModel } from '../src/services/gateway-model-resolver.js';

function statusError(status: number): Error & { status: number } {
  return Object.assign(new Error(`HTTP ${status}`), { status });
}

function candidate(id: string): ResolvedGatewayModel {
  return {
    platform: { id: `p-${id}`, protocol: 'openai' } as any,
    model: { id: `m-${id}`, modelId: id } as any,
    requestedModel: 'auto',
  };
}

const fakeDb = {} as any;

describe('gateway model router', () => {
  it('只对额度、鉴权、限流、超时、网络和 5xx 类错误换模', () => {
    for (const status of [401, 402, 403, 408, 425, 429, 500, 503]) {
      expect(shouldFailoverGateway(statusError(status))).toBe(true);
    }
    for (const status of [400, 404, 409, 422]) {
      expect(shouldFailoverGateway(statusError(status))).toBe(false);
    }
    expect(shouldFailoverGateway(new TypeError('fetch failed'))).toBe(true);
    const controller = new AbortController();
    controller.abort();
    expect(shouldFailoverGateway(statusError(429), controller.signal)).toBe(false);
  });

  it('非流式请求在可重试错误后继续，非重试 4xx 立即停止', async () => {
    const first = candidate('first');
    const second = candidate('second');
    const attempts: string[] = [];
    const recovered = await runGatewayCandidate({
      db: fakeDb,
      userId: 'guest',
      candidates: [first, second],
      run: async (item) => {
        attempts.push(item.model.id);
        if (item === first) throw statusError(429);
        return 'ok';
      },
    });
    expect(recovered).toMatchObject({ value: 'ok', candidate: second, failovers: 1 });
    expect(attempts).toEqual([first.model.id, second.model.id]);

    const stopped: string[] = [];
    await expect(runGatewayCandidate({
      db: fakeDb,
      userId: 'guest',
      candidates: [first, second],
      run: async (item) => {
        stopped.push(item.model.id);
        throw statusError(400);
      },
    })).rejects.toMatchObject({ status: 400 });
    expect(stopped).toEqual([first.model.id]);
  });

  it('流式首包前可接力；已经产出内容后保持原错误，不拼接第二模型', async () => {
    const first = candidate('first');
    const second = candidate('second');
    const calls: string[] = [];
    const selected: string[] = [];
    async function* beforeFirst(item: ResolvedGatewayModel) {
      calls.push(item.model.id);
      if (item === first) {
        yield { delta: { content: '' } } as any;
        throw statusError(429);
      }
      yield { delta: { content: 'ok' } } as any;
    }
    const chunks: any[] = [];
    for await (const chunk of streamGatewayCandidates({
      db: fakeDb,
      userId: 'guest',
      candidates: [first, second],
      run: beforeFirst,
      onSelected: (item, failovers) => selected.push(`${item.model.id}:${failovers}`),
    })) chunks.push(chunk);
    expect(calls).toEqual([first.model.id, second.model.id]);
    expect(selected).toEqual([`${second.model.id}:1`]);
    expect(chunks[0].delta.content).toBe('ok');

    const afterFirstCalls: string[] = [];
    async function* afterFirst(item: ResolvedGatewayModel) {
      afterFirstCalls.push(item.model.id);
      yield { delta: { content: 'partial' } } as any;
      throw statusError(429);
    }
    await expect(async () => {
      for await (const _chunk of streamGatewayCandidates({
        db: fakeDb,
        userId: 'guest',
        candidates: [first, second],
        run: afterFirst,
      })) {
        // 消费到中段错误。
      }
    }).rejects.toMatchObject({ status: 429 });
    expect(afterFirstCalls).toEqual([first.model.id]);
  });
});
