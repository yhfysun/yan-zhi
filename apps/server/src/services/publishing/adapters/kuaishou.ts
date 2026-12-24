import path from 'node:path';
import type {
  ChannelCapabilities,
  PreflightResult,
  PublishAdapter,
  PublishAdapterContext,
  PublishQueryInput,
  PublishQueryResult,
  PublishSubmitResult,
  RawPublishMetric,
} from '../types.js';
import {
  PublishAdapterError,
  asRecord,
  credentialValue,
  fileStat,
  forEachFileChunk,
  normalizeMime,
  readWholeFile,
} from './common.js';
import {
  PublishHttpError,
  defaultPublishHttp,
  type PublishHttp,
  type PublishHttpResponse,
} from './http.js';

export interface KuaishouPublishAdapterOptions {
  http?: PublishHttp;
  apiBase?: string;
  uploadScheme?: 'http' | 'https';
  fragmentThresholdBytes?: number;
  fragmentSizeBytes?: number;
}

function queryUrl(base: string, pathname: string, params: Record<string, unknown>): string {
  const url = new URL(pathname, base.endsWith('/') ? base : `${base}/`);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
  }
  return url.toString();
}

function responseJson(response: PublishHttpResponse, action: string): Record<string, unknown> {
  if (response.status < 200 || response.status >= 300) {
    throw new PublishAdapterError(
      `快手${action}失败（HTTP ${response.status}）：${response.text.slice(0, 300) || '空响应'}`,
      { code: 'KUAISHOU_HTTP_ERROR', raw: response.json || {} },
    );
  }
  if (!response.json) {
    throw new PublishAdapterError(`快手${action}返回非 JSON 响应`, {
      code: 'KUAISHOU_BAD_RESPONSE',
      raw: { text: response.text.slice(0, 500) },
    });
  }
  return response.json;
}

function ensureResultOne(
  json: Record<string, unknown>,
  action: string,
  opts: { outcomeUnknown?: boolean } = {},
): void {
  if (Number(json.result) === 1) return;
  const code = json.result ?? json.code ?? json.error_code ?? 'UNKNOWN';
  throw new PublishAdapterError(
    `快手${action}失败：${String(json.error_msg || json.message || json.msg || `返回码 ${code}`)}`,
    {
      code: 'KUAISHOU_API_ERROR',
      platformCode: String(code),
      outcomeUnknown: opts.outcomeUnknown === true,
      raw: json,
    },
  );
}

export class KuaishouPublishAdapter implements PublishAdapter {
  readonly platform = 'kuaishou';
  readonly capabilities: ChannelCapabilities = {
    platform: 'kuaishou',
    label: '快手',
    formats: ['video'],
    channels: ['official_api', 'browser_recipe'],
    supportsAutoPublish: true,
    supportsQuery: true,
    supportsMetrics: true,
    credentialFields: [
      { key: 'appId', label: 'App ID', placeholder: '快手开放平台应用 app_id' },
      { key: 'accessToken', label: 'Access Token', secret: true, placeholder: '用户授权后的 access_token' },
    ],
    notes: [
      '发布需要 user_video_publish 权限，查询需要 user_video_info。',
      '发布接口为异步，必须查询 photo_id 后才能确认公开状态。',
      '封面为必填项，大小不超过 10MB。',
    ],
  };

  private readonly http: PublishHttp;
  private readonly apiBase: string;
  private readonly uploadScheme: 'http' | 'https';
  private readonly fragmentThresholdBytes: number;
  private readonly fragmentSizeBytes: number;

  constructor(options: KuaishouPublishAdapterOptions = {}) {
    this.http = options.http || defaultPublishHttp;
    this.apiBase = options.apiBase || 'https://open.kuaishou.com';
    this.uploadScheme = options.uploadScheme || 'http';
    this.fragmentThresholdBytes = options.fragmentThresholdBytes ?? 10 * 1024 * 1024;
    this.fragmentSizeBytes = Math.max(1, options.fragmentSizeBytes ?? 8 * 1024 * 1024);
  }

  async validate(context: PublishAdapterContext): Promise<PreflightResult> {
    const errors: PreflightResult['errors'] = [];
    const warnings: PreflightResult['warnings'] = [];
    if (context.target.format !== 'video') {
      errors.push({ code: 'FORMAT_UNSUPPORTED', message: '快手官方接口当前只支持视频发布', field: 'format' });
    }
    if (!String(context.content.title || '').trim()) {
      errors.push({ code: 'TITLE_REQUIRED', message: '快手作品标题不能为空', field: 'title' });
    }
    if (!String(context.account.credentials.appId || '').trim()) {
      errors.push({ code: 'ACCOUNT_APP_ID_REQUIRED', message: '账号缺少 App ID', field: 'appId' });
    }
    if (!String(context.account.credentials.accessToken || '').trim()) {
      errors.push({ code: 'ACCOUNT_TOKEN_REQUIRED', message: '账号缺少 Access Token', field: 'accessToken' });
    }
    if (!context.videoPath) {
      errors.push({ code: 'VIDEO_REQUIRED', message: '快手视频发布必须提供视频文件', field: 'mediaPaths' });
    } else if (!await fileStat(context.videoPath)) {
      errors.push({ code: 'VIDEO_NOT_FOUND', message: `视频文件不存在：${context.videoPath}`, field: 'mediaPaths' });
    }
    if (!context.coverPath) {
      errors.push({ code: 'COVER_REQUIRED', message: '快手官方接口要求提供封面图（第二个媒体文件或 variant.coverPath）', field: 'coverPath' });
    } else {
      const cover = await fileStat(context.coverPath);
      if (!cover) {
        errors.push({ code: 'COVER_NOT_FOUND', message: `封面文件不存在：${context.coverPath}`, field: 'coverPath' });
      } else if (cover.size > 10 * 1024 * 1024) {
        errors.push({ code: 'COVER_TOO_LARGE', message: '快手封面图不能超过 10MB', field: 'coverPath' });
      }
    }
    return { ok: errors.length === 0, errors, warnings };
  }

  async publish(context: PublishAdapterContext): Promise<PublishSubmitResult> {
    if (!context.videoPath) throw new PublishAdapterError('缺少视频文件', { code: 'VIDEO_REQUIRED' });
    if (!context.coverPath) throw new PublishAdapterError('缺少封面文件', { code: 'COVER_REQUIRED' });
    const appId = credentialValue(context.account.credentials, 'appId', 'App ID');
    const accessToken = credentialValue(context.account.credentials, 'accessToken', 'Access Token');
    const video = await fileStat(context.videoPath);
    if (!video) throw new PublishAdapterError(`视频文件不存在：${context.videoPath}`, { code: 'VIDEO_NOT_FOUND' });

    let start: Record<string, unknown>;
    try {
      start = responseJson(await this.http({
        url: queryUrl(this.apiBase, '/openapi/photo/start_upload', {
          access_token: accessToken,
          app_id: appId,
        }),
        method: 'POST',
      }), '发起上传');
    } catch (error) {
      if (error instanceof PublishHttpError) {
        throw new PublishAdapterError(error.message, { code: 'KUAISHOU_NETWORK', raw: {} });
      }
      throw error;
    }
    ensureResultOne(start, '发起上传');
    const uploadToken = String(start.upload_token || '');
    const endpoint = String(start.endpoint || '');
    if (!uploadToken || !endpoint) {
      throw new PublishAdapterError('快手发起上传成功但未返回 upload_token 或 endpoint', {
        code: 'KUAISHOU_BAD_UPLOAD_RESPONSE',
        raw: start,
      });
    }
    const uploadBase = /^https?:\/\//i.test(endpoint)
      ? endpoint.replace(/\/+$/, '')
      : `${this.uploadScheme}://${endpoint.replace(/^\/+/, '').replace(/\/+$/, '')}`;
    const videoMime = normalizeMime(context.videoPath, 'video/mp4');

    try {
      if (video.size <= this.fragmentThresholdBytes) {
        const bytes = await readWholeFile(context.videoPath);
        const uploaded = responseJson(await this.http({
          url: queryUrl(uploadBase, '/api/upload', { upload_token: uploadToken }),
          method: 'POST',
          headers: { 'Content-Type': videoMime },
          body: new Uint8Array(bytes),
        }), '上传视频');
        ensureResultOne(uploaded, '上传视频');
      } else {
        let chunks = 0;
        await forEachFileChunk(context.videoPath, this.fragmentSizeBytes, async (chunk, partNumber) => {
          const uploaded = responseJson(await this.http({
            url: queryUrl(uploadBase, '/api/upload/fragment', {
              upload_token: uploadToken,
              fragment_id: partNumber - 1,
            }),
            method: 'POST',
            headers: { 'Content-Type': videoMime },
            body: new Uint8Array(chunk),
          }), '上传视频分片');
          ensureResultOne(uploaded, `上传视频分片 ${partNumber}`);
          chunks = partNumber;
        });
        if (!chunks) throw new PublishAdapterError('视频文件为空，无法上传', { code: 'EMPTY_VIDEO' });
        const completed = responseJson(await this.http({
          url: queryUrl(uploadBase, '/api/upload/complete', {
            upload_token: uploadToken,
            fragment_count: chunks,
          }),
          method: 'POST',
        }), '完成分片上传');
        ensureResultOne(completed, '完成分片上传');
      }
    } catch (error) {
      if (error instanceof PublishHttpError) {
        throw new PublishAdapterError(error.message, { code: 'KUAISHOU_UPLOAD_NETWORK' });
      }
      throw error;
    }

    const coverBytes = await readWholeFile(context.coverPath);
    const form = new FormData();
    form.append(
      'cover',
      new Blob([new Uint8Array(coverBytes)], { type: normalizeMime(context.coverPath, 'image/jpeg') }),
      path.basename(context.coverPath),
    );
    form.append('caption', String(context.target.variant.title || context.content.title || '').trim());
    const stereoType = String(context.target.variant.stereoType || '').trim();
    if (stereoType) form.append('stereo_type', stereoType);

    let published: Record<string, unknown>;
    try {
      published = responseJson(await this.http({
        url: queryUrl(this.apiBase, '/openapi/photo/publish', {
          access_token: accessToken,
          app_id: appId,
          upload_token: uploadToken,
        }),
        method: 'POST',
        body: form,
        timeoutMs: 120_000,
      }), '发布视频');
    } catch (error) {
      if (error instanceof PublishHttpError) {
        throw new PublishAdapterError(error.message, {
          code: 'KUAISHOU_PUBLISH_NETWORK',
          outcomeUnknown: true,
        });
      }
      if (error instanceof PublishAdapterError) {
        throw new PublishAdapterError(error.message, {
          code: error.code,
          platformCode: error.platformCode,
          outcomeUnknown: true,
          raw: error.raw,
        });
      }
      throw error;
    }
    ensureResultOne(published, '发布视频', { outcomeUnknown: true });
    const info = asRecord(published.video_info);
    const photoId = String(info.photo_id || '').trim();
    if (!photoId) {
      throw new PublishAdapterError('快手发布返回成功但没有 photo_id，需先查询作品列表对账', {
        code: 'KUAISHOU_MISSING_PHOTO_ID',
        outcomeUnknown: true,
        raw: published,
      });
    }
    return {
      platformContentId: photoId,
      platformUrl: info.play_url ? String(info.play_url) : null,
      status: 'under_review',
      raw: published,
    };
  }

  private async fetchInfo(input: PublishQueryInput): Promise<{ response: Record<string, unknown>; info: Record<string, unknown> }> {
    const appId = credentialValue(input.account.credentials, 'appId', 'App ID');
    const accessToken = credentialValue(input.account.credentials, 'accessToken', 'Access Token');
    const photoId = String(input.target.platformContentId || '').trim();
    if (!photoId) throw new PublishAdapterError('发布目标缺少快手 photo_id', { code: 'MISSING_PLATFORM_ID' });
    const response = responseJson(await this.http({
      url: queryUrl(this.apiBase, '/openapi/photo/info', {
        access_token: accessToken,
        app_id: appId,
        photo_id: photoId,
      }),
      method: 'GET',
    }), '查询视频');
    if (Number(response.result) !== 1) {
      return { response, info: {} };
    }
    return { response, info: asRecord(response.video_info) };
  }

  async query(input: PublishQueryInput): Promise<PublishQueryResult> {
    const { response, info } = await this.fetchInfo(input);
    if (Number(response.result) !== 1) {
      const code = String(response.result ?? response.code ?? 'UNKNOWN');
      const knownVideoErrors = new Set(['120001', '120002', '120003']);
      if (knownVideoErrors.has(code)) {
        return {
          status: 'failed',
          errorCode: code,
          errorMessage: String(response.error_msg || response.message || `快手视频状态异常：${code}`),
          raw: response,
        };
      }
      throw new PublishAdapterError(
        `快手查询失败：${String(response.error_msg || response.message || `返回码 ${code}`)}`,
        { code: 'KUAISHOU_QUERY_ERROR', platformCode: code, raw: response },
      );
    }
    const pending = info.pending === true;
    return {
      status: pending ? 'under_review' : 'published',
      platformUrl: info.play_url ? String(info.play_url) : null,
      raw: response,
    };
  }

  async collectMetrics(input: PublishQueryInput): Promise<RawPublishMetric | null> {
    const { response, info } = await this.fetchInfo(input);
    if (Number(response.result) !== 1) return null;
    return {
      views: Number(info.view_count) || 0,
      likes: Number(info.like_count) || 0,
      comments: Number(info.comment_count) || 0,
      raw: info,
    };
  }
}
