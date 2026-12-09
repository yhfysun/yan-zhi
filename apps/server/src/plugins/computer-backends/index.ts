export * from './types.js';
export { NativeWindowsBackend } from './native.js';
export { CuaDriverBackend } from './cua-driver.js';
export { ComputerBackendRouter, createRouterFromConfig, type RouterSnapshot } from './router.js';
export { ComputerActionTrace, type TraceEntry } from './trace.js';
export {
  combineVerifyStatuses,
  evaluateElementPredicate,
  evaluateFilePredicate,
  evaluateProcessPredicate,
  evaluateWindowPredicate,
  verifyLocalPredicates,
} from './verify.js';
