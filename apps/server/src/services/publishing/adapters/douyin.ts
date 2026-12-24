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
  normalizeCommaTags,
  readWholeFile,
} from './common.js';
import {
  PublishHttpError,
  defaultPublishHttp,
  type PublishHttp,
  type PublishHttpResponse,
} from './http.js';

export interface DouyinPublishAdapterOptions {
  http?: PublishHttp;
  apiBase?: string;
  fragmentThresholdBytes?: number;
  fragmentSizeBytes?: number;
}

function appendQuery(url: string, params: Record<string, unknown>): string {
  const next = new URL(url);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') next.searchParams.set(key, String(value));
  }
  return next.toString();
}

function errorCodeOf(json: Record<string, unknown>): number {
  const extra = asRecord(json.extra);
  const data = asRecord(json.data);
  return Number(extra.error_code ?? data.error_code ?? json.error_code ?? 0) || 0;
}

function ensureDouyinOk(
  response: PublishHttpResponse,
  action: string,
  opts: { outcomeUnknown?: boolean } = {},
): Record<string, unknown> {
  if (response.status < 200 || response.status >= 300) {
    throw new PublishAdapterError(
      `抖音${action}失败（HTTP ${response.status}）：${response.text.slice(0, 300) || '空响应'}`,
      { code: 'DOUYIN_HTTP_ERROR', raw: response.json || {} },
    );
  }
  if (!response.json) {
    throw new PublishAdapterError(`抖音${action}返回非 JSON 响应`, {
      code: 'DOUYIN_BAD_RESPONSE',
      raw: { text: response.text.slice(0, 500) },
    });
  }
  const code = errorCodeOf(response.json);
  if (code !== 0) {
    const extra = asRecord(response.json.extra);
    const data = asRecord(response.json.data);
    throw new PublishAdapterError(
      `抖音${action}失败：${String(
        extra.description
        || data.description
        || response.json.description
        || response.json.message
        || `错误码 ${code}`,
      )}`,
      {
        code: 'DOUYIN_API_ERROR',
        platformCode: extra.sub_error_code != null ? String(extra.sub_error_code) : code,
        outcomeUnknown: opts.outcomeUnknown === true,
        raw: response.json,
      },
    );
  }
  return response.json;
}

function douyinText(context: PublishAdapterContext): string {
  const explicit = String(context.target.variant.text || '').trim();
  if (explicit) return explicit.slice(0, 1000);
  const title = String(context.target.variant.title || context.content.title || '').trim();
  const tags = normalizeCommaTags(String(context.target.variant.tags ?? context.content.tags ?? ''))
    .split(',')
    .filter(Boolean)
    .map((tag) => `#${tag}`)
    .join(' ');
  return [title, tags].filter(Boolean).join(' ').slice(0, 1000);
}

export class DouyinPublishAdapter implements PublishAdapter {
  readonly platform = 'douyin';
  readonly capabilities: ChannelCapabilities = {
    platform: 'douyin',
    label: '抖音',
    formats: ['video'],
    channels: ['official_api', 'browser_recipe'],
    supportsAutoPublish: true,
    supportsQuery: true,
    supportsMetrics: true,
    credentialFields: [
      { key: 'accessToken', label: 'Access Token', secret: true },
      { key: 'openId', label: 'Open ID', placeholder: '用户授权返回的 open_id' },
    ],
    notes: [
      '需要 video.create.bind 能力；查询与数据读取还需要对应的视频查询权限。',
      '单用户单应用每天最多 75 个作品；视频最长 15 分钟、总大小 4GB。',
      '超过 300MB 必须分片；发布后进入审核，只有自己可见。',
    ],
  };

  private readonly http: PublishHttp;
  private readonly apiBase: string;
  private readonly fragmentThresholdBytes: number;
  private readonly fragmentSizeBytes: number;

  constructor(options: DouyinPublishAdapterOptions = {}) {
    this.http = options.http || defaultPublishHttp;
    this.apiBase = options.apiBase || 'https://open.douyin.com';
    this.fragmentThresholdBytes = options.fragmentThresholdBytes ?? 50 * 1024 * 1024;
    this.fragmentSizeBytes = Math.max(5 * 1024 * 1024, options.fragmentSizeBytes ?? 20 * 1024 * 1024);
  }

  async validate(context: PublishAdapterContext): Promise<PreflightResult> {
    const errors: PreflightResult['errors'] = [];
    if (context.target.format !== 'video') {
      errors.push({ code: 'FORMAT_UNSUPPORTED', message: '抖音官方接口当前只支持视频发布', field: 'format' });
    }
    if (!String(context.account.credentials.accessToken || '').trim()) {
      errors.push({ code: 'ACCOUNT_TOKEN_REQUIRED', message: '账号缺少 Access Token', field: 'accessToken' });
    }
    if (!String(context.account.credentials.openId || '').trim()) {
      errors.push({ code: 'ACCOUNT_OPEN_ID_REQUIRED', message: '账号缺少 Open ID', field: 'openId' });
    }
    if (!douyinText(context)) {
      errors.push({ code: 'TEXT_REQUIRED', message: '抖音作品标题不能为空', field: 'title' });
    }
    if (douyinText(context).length > 1000) {
      errors.push({ code: 'TEXT_TOO_LONG', message: '抖音作品文字不能超过 1000 字', field: 'text' });
    }
    if (!context.videoPath) {
      errors.push({ code: 'VIDEO_REQUIRED', message: '抖音官方接口必须提供视频文件', field: 'mediaPaths' });
    } else {
      const video = await fileStat(context.videoPath);
      if (!video) {
        errors.push({ code: 'VIDEO_NOT_FOUND', message: `视频文件不存在：${context.videoPath}`, field: 'mediaPaths' });
      } else if (video.size > 4 * 1024 * 1024 * 1024) {
        errors.push({ code: 'VIDEO_TOO_LARGE', message: '抖音视频文件不能超过 4GB', field: 'mediaPaths' });
      } else if (!/\.(mp4|webm)$/i.test(video.name)) {
        errors.push({ code: 'VIDEO_FORMAT_UNSUPPORTED', message: '抖音开放接口推荐使用 MP4 / WebM', field: 'mediaPaths' });
      }
    }
    return { ok: errors.length === 0, errors, warnings: [] };
  }

  private async uploadVideo(context: PublishAdapterContext, accessToken: string, openId: string): Promise<string> {
    if (!context.videoPath) throw new PublishAdapterError('缺少视频文件', { code: 'VIDEO_REQUIRED' });
    const video = await fileStat(context.videoPath);
    if (!video) throw new PublishAdapterError(`视频文件不存在：${context.videoPath}`, { code: 'VIDEO_NOT_FOUND' });
    const uploadTo = async (url: string, bytes: Uint8Array): Promise<Record<string, unknown>> => {
      const form = new FormData();
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      form.append('video', new Blob([copy.buffer], { type: path.extname(context.videoPath!).toLowerCase() === '.webm' ? 'video/webm' : 'video/mp4' }), video.name);
      try {
        return ensureDouyinOk(await this.http({
          url,
          method: 'POST',
          headers: { 'access-token': accessToken },
          body: form,
          timeoutMs: 180_000,
        }), '上传视频');
      } catch (error) {
        if (error instanceof PublishHttpError) {
          throw new PublishAdapterError(error.message, { code: 'DOUYIN_UPLOAD_NETWORK' });
        }
        throw error;
      }
    };

    if (video.size <= this.fragmentThresholdBytes) {
      const uploaded = await uploadTo(
        appendQuery(`${this.apiBase}/api/douyin/v1/video/upload_video/`, { open_id: openId }),
        new Uint8Array(await readWholeFile(context.videoPath)),
      );
      const videoId = String(asRecord(asRecord(uploaded.data).video).video_id || '').trim();
      if (!videoId) throw new PublishAdapterError('抖音上传成功但缺少 video_id', { code: 'DOUYIN_MISSING_VIDEO_ID', raw: uploaded });
      return videoId;
    }

    let init: Record<string, unknown>;
    try {
      init = ensureDouyinOk(await this.http({
        url: appendQuery(`${this.apiBase}/api/douyin/v1/video/init_video_part_upload/`, { open_id: openId }),
        method: 'POST',
        headers: { 'access-token': accessToken, 'Content-Type': 'application/json' },
      }), '初始化分片上传');
    } catch (error) {
      if (error instanceof PublishHttpError) {
        throw new PublishAdapterError(error.message, { code: 'DOUYIN_UPLOAD_NETWORK' });
      }
      throw error;
    }
    const uploadId = String(asRecord(init.data).upload_id || '').trim();
    if (!uploadId) throw new PublishAdapterError('抖音初始化分片上传缺少 upload_id', { code: 'DOUYIN_MISSING_UPLOAD_ID', raw: init });
    await forEachFileChunk(context.videoPath, this.fragmentSizeBytes, async (chunk, partNumber) => {
      await uploadTo(
        appendQuery(`${this.apiBase}/api/douyin/v1/video/upload_video_part/`, {
          open_id: openId,
          upload_id: uploadId,
          part_number: partNumber,
        }),
        new Uint8Array(chunk),
      );
    });
    let completed: Record<string, unknown>;
    try {
      completed = ensureDouyinOk(await this.http({
        url: appendQuery(`${this.apiBase}/api/douyin/v1/video/complete_video_part_upload/`, {
          open_id: openId,
          upload_id: uploadId,
        }),
        method: 'POST',
        headers: { 'access-token': accessToken, 'Content-Type': 'application/json' },
      }), '完成分片上传');
    } catch (error) {
      if (error instanceof PublishHttpError) {
        throw new PublishAdapterError(error.message, { code: 'DOUYIN_UPLOAD_NETWORK' });
      }
      throw error;
    }
    const videoId = String(asRecord(asRecord(completed.data).video).video_id || '').trim();
    if (!videoId) throw new PublishAdapterError('抖音分片上传完成但缺少 video_id', { code: 'DOUYIN_MISSING_VIDEO_ID', raw: completed });
    return videoId;
  }

  async publish(context: PublishAdapterContext): Promise<PublishSubmitResult> {
    const accessToken = credentialValue(context.account.credentials, 'accessToken', 'Access Token');
    const openId = credentialValue(context.account.credentials, 'openId', 'Open ID');
    const videoId = await this.uploadVideo(context, accessToken, openId);
    const payload: Record<string, unknown> = {
      video_id: videoId,
      text: douyinText(context),
    };
    const coverTsp = Number(context.target.variant.coverTsp);
    if (Number.isFinite(coverTsp) && coverTsp >= 0) payload.cover_tsp = coverTsp;
    const privateStatus = Number(context.target.variant.privateStatus);
    if ([0, 1, 2].includes(privateStatus)) payload.private_status = privateStatus;
    const downloadType = Number(context.target.variant.downloadType);
    if ([0, 1].includes(downloadType)) payload.download_type = downloadType;

    let created: Record<string, unknown>;
    try {
      created = ensureDouyinOk(await this.http({
        url: appendQuery(`${this.apiBase}/api/douyin/v1/video/create_video/`, { open_id: openId }),
        method: 'POST',
        headers: {
          'access-token': accessToken,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        timeoutMs: 120_000,
      }), '创建视频', { outcomeUnknown: true });
    } catch (error) {
      if (error instanceof PublishHttpError) {
        throw new PublishAdapterError(error.message, {
          code: 'DOUYIN_CREATE_NETWORK',
          outcomeUnknown: true,
        });
      }
      throw error;
    }
    const itemId = String(asRecord(created.data).item_id || '').trim();
    if (!itemId) {
      throw new PublishAdapterError('抖音创建视频成功但缺少 item_id，需查询作品列表对账', {
        code: 'DOUYIN_MISSING_ITEM_ID',
        outcomeUnknown: true,
        raw: created,
      });
    }
    return {
      platformContentId: itemId,
      platformUrl: `https://www.douyin.com/video/${itemId}`,
      status: 'under_review',
      raw: created,
    };
  }

  async query(input: PublishQueryInput): Promise<PublishQueryResult> {
    const accessToken = credentialValue(input.account.credentials, 'accessToken', 'Access Token');
    const openId = credentialValue(input.account.credentials, 'openId', 'Open ID');
    const itemId = String(input.target.platformContentId || '').trim();
    if (!itemId) throw new PublishAdapterError('发布目标缺少抖音 item_id', { code: 'MISSING_PLATFORM_ID' });
    const basic = ensureDouyinOk(await this.http({
      url: appendQuery(`${this.apiBase}/api/douyin/v1/video/video_basic_info/`, { open_id: openId }),
      method: 'POST',
      headers: { 'access-token': accessToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ item_ids: [itemId] }),
    }), '查询视频');
    const list = Array.isArray(asRecord(basic.data).list) ? asRecord(basic.data).list as unknown[] : [];
    const found = list.map(asRecord).find((item) => String(item.item_id || '') === itemId);
    return found
      ? { status: 'published', platformUrl: `https://www.douyin.com/video/${itemId}`, raw: basic }
      : { status: 'under_review', raw: basic };
  }

  async collectMetrics(input: PublishQueryInput): Promise<RawPublishMetric | null> {
    const accessToken = credentialValue(input.account.credentials, 'accessToken', 'Access Token');
    const openId = credentialValue(input.account.credentials, 'openId', 'Open ID');
    const itemId = String(input.target.platformContentId || '').trim();
    if (!itemId) return null;
    const data = ensureDouyinOk(await this.http({
      url: appendQuery(`${this.apiBase}/api/douyin/v1/video/video_data/`, { open_id: openId }),
      method: 'POST',
      headers: { 'access-token': accessToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ item_ids: [itemId] }),
    }), '查询视频数据');
    const list = Array.isArray(asRecord(data.data).list) ? asRecord(data.data).list as unknown[] : [];
    const item = list.map(asRecord).find((entry) => String(entry.item_id || '') === itemId);
    if (!item) return null;
    const statistics = asRecord(item.statistics);
    return {
      views: Number(statistics.play_count) || 0,
      likes: Number(statistics.digg_count) || 0,
      comments: Number(statistics.comment_count) || 0,
      shares: Number(statistics.share_count) || 0,
      favorites: Number(statistics.forward_count) || 0,
      raw: item,
    };
  }
}
