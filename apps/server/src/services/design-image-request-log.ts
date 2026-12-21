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
  durationMs?: number;
  resultUrl?: string;
}

function text(value: unknown, max = 12_000): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

/**
 * 只写服务端管理日志，不通过用户侧接口返回。
 * 正文限制长度，避免把超长提示词或 base64 图片写进日志库。
 */
export function recordDesignImageRequest(input: DesignImageRequestLogInput): void {
  try {
    db.prepare(
      `INSERT INTO design_image_request_log (
         id, user_id, project_id, project_title, route, task_type, prompt,
         option_id, provider, model, status, http_status, error_code, error_message,
         reference_count, reference_bytes, duration_ms, result_url, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      uuid(),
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
      Math.max(0, Number(input.durationMs) || 0),
      text(input.resultUrl, 2_000) || null,
      Date.now(),
    );
  } catch (error) {
    console.warn('[design-image-log] 写入请求记录失败:', error instanceof Error ? error.message : error);
  }
}
