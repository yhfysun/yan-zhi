import { createHash } from 'node:crypto';
import { v4 as uuid } from 'uuid';
import { db } from '../db.js';

export interface DesignImageRequestLogInput {
  userId: string;
  projectId?: string;
  projectTitle?: string;
  route: string;
  taskType: 'text-to-image' | 'image-to-image';
  prompt?: string;
  optionId?: string;
  provider?: string;
  model?: string;
  status: 'success' | 'failed';
  httpStatus?: number;
  errorCode?: string;
  errorMessage?: string;
  referenceCount?: number;
  referenceBytes?: number;
  /** 实际发给模型的参考图 data URL；原图字节会单独存入附件表供管理员详情查看。 */
  referenceImages?: string[];
  /** 本次请求的非敏感参数快照（尺寸、表达类型等），不记录 Token / Header。 */
  requestParams?: Record<string, unknown>;
  durationMs?: number;
  resultUrl?: string;
}

function text(value: unknown, max = 12_000): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

interface ParsedReferenceImage {
  mediaType: string;
  bytes: Buffer;
  sha256: string;
}

function parseReferenceImage(value: unknown): ParsedReferenceImage | null {
  if (typeof value !== 'string') return null;
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([\s\S]+)$/i.exec(value.trim());
  if (!match) return null;
  const bytes = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  if (!bytes.length) return null;
  return {
    mediaType: match[1].toLowerCase(),
    bytes,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}

function requestParamsJson(value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const entries = Object.entries(value as Record<string, unknown>).filter(([, item]) => (
    item !== undefined && item !== null && item !== ''
  ));
  if (!entries.length) return null;
  return text(JSON.stringify(Object.fromEntries(entries)), 8_000) || null;
}

/**
 * 只写服务端管理日志，不通过用户侧接口返回。
 * 正文限制长度；图片从 base64 还原为 BLOB，避免列表接口和数据库行里反复携带 base64。
 */
export function recordDesignImageRequest(input: DesignImageRequestLogInput): void {
  try {
    const requestId = uuid();
    const images = (input.referenceImages || [])
      .map(parseReferenceImage)
      .filter((item): item is ParsedReferenceImage => !!item);
    const insertLog = db.prepare(
      `INSERT INTO design_image_request_log (
         id, user_id, project_id, project_title, route, task_type, prompt,
         option_id, provider, model, status, http_status, error_code, error_message,
         reference_count, reference_bytes, request_params_json, duration_ms, result_url, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertAsset = db.prepare(
      `INSERT INTO design_image_request_asset (
         request_id, position, media_type, byte_size, sha256, content
       ) VALUES (?, ?, ?, ?, ?, ?)`,
    );
    db.transaction(() => {
      insertLog.run(
        requestId,
        input.userId,
        text(input.projectId, 120) || null,
        text(input.projectTitle, 160) || null,
        text(input.route, 160),
        input.taskType,
        text(input.prompt, 12_000) || null,
        text(input.optionId, 240) || null,
        text(input.provider, 160) || null,
        text(input.model, 240) || null,
        input.status,
        Number.isFinite(Number(input.httpStatus)) ? Number(input.httpStatus) : null,
        text(input.errorCode, 120) || null,
        text(input.errorMessage, 2_000) || null,
        Math.max(0, Number(input.referenceCount) || 0),
        Math.max(0, Number(input.referenceBytes) || 0),
        requestParamsJson(input.requestParams),
        Math.max(0, Number(input.durationMs) || 0),
        text(input.resultUrl, 2_000) || null,
        Date.now(),
      );
      images.forEach((image, position) => {
        insertAsset.run(
          requestId,
          position,
          image.mediaType,
          image.bytes.length,
          image.sha256,
          image.bytes,
        );
      });
    })();
  } catch (error) {
    console.warn('[design-image-log] 写入请求记录失败:', error instanceof Error ? error.message : error);
  }
}
