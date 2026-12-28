import type { CadDocument } from './cadDocument';
import type { CadMeshPayload } from './cadEvaluator';
import type { FeaResult, FeaStudy } from './feaSolver';

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface WorkerErrorPayload {
  id: number;
  ok: false;
  error: string;
  featureId?: string;
  featureName?: string;
  featureIndex?: number;
}

interface WorkerSuccessPayload {
  id: number;
  ok: true;
  payload?: CadMeshPayload;
  bytes?: ArrayBuffer;
  result?: FeaResult;
}

type WorkerResponse = WorkerErrorPayload | WorkerSuccessPayload;

export class CadWorkerError extends Error {
  readonly featureId?: string;
  readonly featureName?: string;
  readonly featureIndex?: number;

  constructor(payload: WorkerErrorPayload) {
    super(payload.error || 'CAD 内核计算失败');
    this.name = 'CadWorkerError';
    this.featureId = payload.featureId;
    this.featureName = payload.featureName;
    this.featureIndex = payload.featureIndex;
  }
}

export class CadWorkerClient {
  private worker: Worker | null = null;
  private sequence = 0;
  private pending = new Map<number, PendingRequest>();
  private disposed = false;

  private ensureWorker(): Worker {
    if (this.disposed) throw new Error('CAD Worker 已释放');
    if (this.worker) return this.worker;
    if (typeof Worker === 'undefined') throw new Error('当前环境不支持 Web Worker');
    this.worker = new Worker(new URL('./cadWorker.ts', import.meta.url), {
      type: 'module',
      name: 'yanzhi-cad-kernel',
    });
    this.worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const response = event.data;
      const pending = this.pending.get(response.id);
      if (!pending) return;
      this.pending.delete(response.id);
      clearTimeout(pending.timer);
      if (response.ok) {
        pending.resolve(response.result ?? response.payload ?? response.bytes);
      } else {
        pending.reject(new CadWorkerError(response));
      }
    };
    this.worker.onerror = (event) => {
      const error = new Error(event.message || 'CAD Worker 异常退出');
      for (const pending of this.pending.values()) {
        clearTimeout(pending.timer);
        pending.reject(error);
      }
      this.pending.clear();
      this.worker?.terminate();
      this.worker = null;
    };
    this.worker.onmessageerror = () => {
      const error = new Error('CAD Worker 返回了无法解析的数据');
      for (const pending of this.pending.values()) {
        clearTimeout(pending.timer);
        pending.reject(error);
      }
      this.pending.clear();
    };
    return this.worker;
  }

  private request<T>(
    payload: Record<string, unknown>,
    timeoutMs = 45_000,
  ): Promise<T> {
    const worker = this.ensureWorker();
    const id = ++this.sequence;
    // Vue props are reactive proxies. postMessage only accepts structured-cloneable
    // plain values, so cross the worker boundary with a detached JSON snapshot.
    const message = JSON.parse(JSON.stringify({ id, ...payload })) as Record<string, unknown>;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('CAD 内核响应超时'));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
        timer,
      });
      worker.postMessage(message);
    });
  }

  build(
    document: CadDocument,
    rollbackIndex = document.features.length - 1,
  ): Promise<CadMeshPayload> {
    return this.request<CadMeshPayload>({
      type: 'build',
      document,
      rollbackIndex,
    });
  }

  async exportStep(
    document: CadDocument,
    rollbackIndex = document.features.length - 1,
  ): Promise<Uint8Array> {
    const buffer = await this.request<ArrayBuffer>({
      type: 'export-step',
      document,
      rollbackIndex,
    });
    return new Uint8Array(buffer);
  }

  async exportStl(
    document: CadDocument,
    binary = true,
    rollbackIndex = document.features.length - 1,
  ): Promise<Uint8Array> {
    const buffer = await this.request<ArrayBuffer>({
      type: 'export-stl',
      document,
      binary,
      rollbackIndex,
    });
    return new Uint8Array(buffer);
  }

  simulate(
    document: CadDocument,
    study: FeaStudy,
    rollbackIndex = document.features.length - 1,
  ): Promise<FeaResult> {
    return this.request<FeaResult>({
      type: 'simulate',
      document,
      rollbackIndex,
      study,
    }, 120_000);
  }

  dispose(): void {
    this.disposed = true;
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error('CAD Worker 已释放'));
    }
    this.pending.clear();
    this.worker?.terminate();
    this.worker = null;
  }
}
