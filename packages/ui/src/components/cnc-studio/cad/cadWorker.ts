/// <reference lib="webworker" />

import type { CadDocument } from './cadDocument';
import {
  CadEvaluationError,
  buildCadMesh,
  cadMeshTransferables,
  exportCadStepBytes,
  exportCadStlBytes,
} from './cadEvaluator';
import {
  feaResultTransferables,
  solveLinearStaticFea,
  type FeaStudy,
} from './feaSolver';
import { initCadRuntime } from './cadRuntime';

type WorkerRequest =
  | {
      id: number;
      type: 'build';
      document: CadDocument;
      rollbackIndex?: number;
    }
  | {
      id: number;
      type: 'export-step';
      document: CadDocument;
      rollbackIndex?: number;
    }
  | {
      id: number;
      type: 'export-stl';
      document: CadDocument;
      binary?: boolean;
      rollbackIndex?: number;
    }
  | {
      id: number;
      type: 'simulate';
      document: CadDocument;
      rollbackIndex?: number;
      study: FeaStudy;
    };

type WorkerScope = {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
};

const scope = self as unknown as WorkerScope;
function errorPayload(id: number, error: unknown): Record<string, unknown> {
  if (error instanceof CadEvaluationError) {
    return {
      id,
      ok: false,
      error: error.message,
      featureId: error.featureId,
      featureName: error.featureName,
      featureIndex: error.featureIndex,
    };
  }
  return {
    id,
    ok: false,
    error: error instanceof Error ? error.message : String(error),
  };
}

async function handleRequest(event: MessageEvent<WorkerRequest>): Promise<void> {
  const request = event.data;
  if (!request || typeof request !== 'object') return;
  try {
    await initCadRuntime();
    if (request.type === 'build') {
      const payload = await buildCadMesh(request.document, request.rollbackIndex);
      scope.postMessage(
        { id: request.id, ok: true, payload },
        cadMeshTransferables(payload),
      );
      return;
    }
    if (request.type === 'export-step') {
      const bytes = await exportCadStepBytes(request.document, request.rollbackIndex);
      const buffer = bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
      ) as ArrayBuffer;
      scope.postMessage({ id: request.id, ok: true, bytes: buffer }, [buffer]);
      return;
    }
    if (request.type === 'simulate') {
      const cad = await buildCadMesh(request.document, request.rollbackIndex);
      const result = solveLinearStaticFea(cad, request.study);
      if (request.study.quality !== 'coarse') {
        const baseline = solveLinearStaticFea(cad, {
          ...request.study,
          quality: 'coarse',
        });
        const deflectionDeltaPercent = result.maxDisplacementMm > 1e-9
          ? Math.abs(result.maxDisplacementMm - baseline.maxDisplacementMm)
            / result.maxDisplacementMm * 100
          : 0;
        const stressDeltaPercent = result.maxVonMisesMpa > 1e-9
          ? Math.abs(result.maxVonMisesMpa - baseline.maxVonMisesMpa)
            / result.maxVonMisesMpa * 100
          : 0;
        result.meshComparison = {
          baselineQuality: 'coarse',
          deflectionDeltaPercent,
          stressDeltaPercent,
        };
        if (Math.max(deflectionDeltaPercent, stressDeltaPercent) > 30) {
          result.warnings.push(
            `与粗网格相比位移差 ${deflectionDeltaPercent.toFixed(0)}%、应力差 ${stressDeltaPercent.toFixed(0)}%，结果尚未充分收敛`,
          );
        }
      }
      scope.postMessage(
        { id: request.id, ok: true, result },
        feaResultTransferables(result),
      );
      return;
    }
    const bytes = await exportCadStlBytes(
      request.document,
      request.binary !== false,
      request.rollbackIndex,
    );
    const buffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer;
    scope.postMessage({ id: request.id, ok: true, bytes: buffer }, [buffer]);
  } catch (error) {
    scope.postMessage(errorPayload(request.id, error));
  }
}

let requestQueue: Promise<void> = Promise.resolve();
scope.onmessage = (event) => {
  // OpenCascade WebAssembly is not safe for concurrent synchronous work.
  // Queue all build, export and simulation requests in arrival order.
  requestQueue = requestQueue
    .then(() => handleRequest(event))
    .catch(() => {});
};
