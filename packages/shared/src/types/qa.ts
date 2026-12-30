// 接口与协议测试模式共享契约。

export type QaProtocol = 'http' | 'sse' | 'ws' | 'tcp' | 'udp' | 'custom';
export type QaPayloadEncoding = 'text' | 'hex' | 'base64';
export type QaFraming = 'raw' | 'line' | 'delimiter' | 'u8' | 'u16be' | 'u16le' | 'u32be' | 'u32le';
export type QaFrameFieldType = 'text' | 'hex' | 'variable' | 'payload' | 'length' | 'checksum' | 'delimiter';
export type QaChecksumType = 'sum8' | 'xor8' | 'crc16-modbus';

export interface QaFrameField {
  id: string;
  type: QaFrameFieldType;
  value?: string;
  lengthBytes?: 1 | 2 | 4;
  endian?: 'be' | 'le';
  checksum?: QaChecksumType;
}
export type QaAssertionType =
  | 'status-equals'
  | 'body-contains'
  | 'body-not-contains'
  | 'hex-contains'
  | 'latency-under-ms'
  | 'message-count-at-least';
export type QaRunStatus = 'running' | 'passed' | 'failed' | 'error' | 'completed';

export interface QaAssertion {
  id: string;
  type: QaAssertionType;
  value: string;
}

export interface QaRequestDefinition {
  id: string;
  name: string;
  protocol: QaProtocol;
  /** custom 协议承载层：tcp 或 udp。 */
  transport?: 'tcp' | 'udp';
  /** custom 协议分帧方式。 */
  framing?: QaFraming;
  delimiter?: string;
  prefixHex?: string;
  suffixHex?: string;
  /** 自定义协议的有序字段；非空时优先于 framing/prefixHex/suffixHex 组帧。 */
  fields?: QaFrameField[];
  description?: string;
  url?: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  followRedirects?: boolean;
  host?: string;
  port?: number;
  payload?: string;
  encoding?: QaPayloadEncoding;
  timeoutMs?: number;
  maxResponseBytes?: number;
  maxMessages?: number;
  assertions: QaAssertion[];
  createdAt: number;
  updatedAt: number;
}

export interface QaEnvironmentVariable {
  key: string;
  value: string;
  secret?: boolean;
}

export interface QaEnvironment {
  id: string;
  name: string;
  variables: QaEnvironmentVariable[];
  createdAt: number;
  updatedAt: number;
}

export interface QaMessageEvidence {
  index: number;
  binary: boolean;
  text: string;
  hex: string;
  bytes: number;
}

export interface QaResponseEvidence {
  protocol: QaProtocol;
  received: boolean;
  status?: number;
  statusText?: string;
  headers?: Record<string, string>;
  text: string;
  hex: string;
  bytes: number;
  truncated: boolean;
  durationMs: number;
  messages?: QaMessageEvidence[];
  remoteAddress?: string;
  remotePort?: number;
  error?: string;
  /** 包含状态行/响应头/正文的原始响应文本。 */
  rawText?: string;
}

export interface QaAssertionResult {
  assertionId?: string;
  type: QaAssertionType;
  expected: string;
  actual: string;
  passed: boolean;
  message: string;
}

export interface QaRun {
  id: string;
  requestId?: string;
  requestName: string;
  protocol: QaProtocol;
  status: QaRunStatus;
  startedAt: number;
  finishedAt: number;
  durationMs: number;
  environmentName?: string;
  executionNode: 'local-runtime';
  request: QaRequestDefinition;
  requestRaw?: {
    text: string;
    hex: string;
    bytes: number;
  };
  response?: QaResponseEvidence;
  assertions: QaAssertionResult[];
  summary: string;
}

export interface QaBootstrap {
  requests: QaRequestDefinition[];
  environments: QaEnvironment[];
  runs: QaRun[];
}

export interface QaSuiteResult {
  total: number;
  passed: number;
  failed: number;
  error: number;
  completed: number;
  allPassed: boolean;
  results: QaRun[];
}

export interface QaPerformanceConfig {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  concurrency: number;
  durationMs: number;
  rampUpMs?: number;
  timeoutMs?: number;
}

export interface QaPerformanceResult {
  id: string;
  url: string;
  method: string;
  concurrency: number;
  durationMs: number;
  rampUpMs: number;
  startedAt: number;
  finishedAt: number;
  totalRequests: number;
  successRequests: number;
  errorRequests: number;
  bytesReceived: number;
  requestsPerSecond: number;
  minMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  /** 平均响应时间（ms）；旧历史记录可能缺失，缺失时不做 Little's Law 校验 */
  avgMs?: number;
  errors: Array<{ message: string; count: number }>;
}

export type QaSecurityScanKind = 'source' | 'url' | 'package' | 'self';
export type QaSecurityScanStatus = 'queued' | 'running' | 'done' | 'failed' | 'canceled';
export type QaSecuritySeverity = 'critical' | 'high' | 'medium' | 'low' | 'info';
export type QaSecurityStageStatus = 'pending' | 'running' | 'done' | 'failed';

export interface QaSecuritySeverityCounts {
  critical: number;
  high: number;
  medium: number;
  low: number;
  info: number;
  total: number;
}

export interface QaSecurityStage {
  name: string;
  status: QaSecurityStageStatus;
  startedAt?: number;
  durationMs?: number;
  note?: string;
}

export interface QaSecurityFinding {
  title: string;
  severity: QaSecuritySeverity;
  detail: string;
  remediation?: string;
  evidence?: string;
  ruleId: string;
  location: string;
  fingerprint: string;
  suppressed: boolean;
}

export interface QaSecurityScanComparison {
  available: boolean;
  previousJobId?: string;
  addedCount: number;
  persistingCount: number;
  resolvedCount: number;
}

export interface QaSecurityJobSummary {
  id: string;
  kind: QaSecurityScanKind;
  target: string;
  profile: string;
  status: QaSecurityScanStatus;
  summary?: string;
  error?: string;
  baselineId?: string;
  createdAt: number;
  finishedAt?: number;
  durationMs?: number;
  createdBy: 'human' | 'agent';
  activeCount: number;
  suppressedCount: number;
  severityCounts: QaSecuritySeverityCounts;
  comparison: QaSecurityScanComparison;
}

export interface QaSecurityJobDetail extends QaSecurityJobSummary {
  stages: QaSecurityStage[];
  findings: QaSecurityFinding[];
  artifacts: Array<{ kind: 'report' | 'unpack' | 'raw'; path: string; note?: string }>;
  baselineUsed: boolean;
}

export interface QaSecurityProfileOption {
  kind: QaSecurityScanKind;
  key: string;
  label: string;
  desc: string;
}

export interface QaAppScanStatus {
  available: boolean;
  platform: string;
  commandPath?: string;
  version?: string;
  templates: {
    quick?: string;
    regular?: string;
  };
  message: string;
}

export interface QaAppScanResult {
  ok: boolean;
  exitCode: number | null;
  durationMs: number;
  stdout: string;
  stderr: string;
  scanPath?: string;
  reportPath?: string;
  reportType: string;
  message: string;
}

// ── 性能测试用例导入 / 正式报告（2026-12-30） ────────────────────────────

export type QaPerformanceCaseFormat = 'jmx' | 'k6' | 'locust' | 'har' | 'json' | 'yaml';
export type QaPerformanceResultFormat = 'jtl' | 'k6-json' | 'json' | 'csv';

export interface QaPerformanceThresholds {
  /** P95 响应时间上限（ms） */
  p95Ms?: number;
  /** 错误率上限（%） */
  errorRatePct?: number;
  /** 最低吞吐（RPS） */
  minRps?: number;
}

export interface QaPerformanceStep {
  name: string;
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: string;
}

export interface QaPerformanceTestCase {
  id: string;
  name: string;
  source: 'manual' | 'imported';
  format?: QaPerformanceCaseFormat;
  description?: string;
  concurrency: number;
  rampUpSec: number;
  durationSec: number;
  timeoutMs?: number;
  steps: QaPerformanceStep[];
  thresholds?: QaPerformanceThresholds;
  warnings: string[];
  createdAt: number;
  updatedAt?: number;
}

export interface QaPerformanceImportResult {
  kind: 'case' | 'result';
  format: QaPerformanceCaseFormat | QaPerformanceResultFormat;
  case?: QaPerformanceTestCase;
  result?: QaPerformanceResult;
  results?: QaPerformanceResult[];
  warnings: string[];
}

export interface QaReportThresholdCheck {
  metric: string;
  label: string;
  expected: string;
  actual: string;
  passed: boolean;
}

export interface QaPerformanceReport {
  id: string;
  generatedAt: number;
  conclusion: 'pass' | 'fail' | 'inconclusive';
  conclusionText: string;
  standard: string[];
  caseName: string;
  caseSource: string;
  environmentNote: string;
  thresholds: QaPerformanceThresholds;
  checks: QaReportThresholdCheck[];
  runs: QaPerformanceResult[];
  littleLaw: { expectedMs: number; actualMs: number; deviationPct: number } | null;
  limitations: string[];
}

