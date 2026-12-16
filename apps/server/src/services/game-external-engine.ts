// 兼容旧调用方：外部引擎检测与构建适配已拆分，入口保持不变。
export { detectExternalEngines } from './game-engine-detection.js';
export type {
  DetectedEngine,
  ExternalEngineDetection,
} from './game-engine-detection.js';
export { buildExternalGame } from './game-build-adapter.js';
export type {
  BuildRunner,
  ExternalBuildInput,
  ExternalBuildResult,
} from './game-build-adapter.js';
