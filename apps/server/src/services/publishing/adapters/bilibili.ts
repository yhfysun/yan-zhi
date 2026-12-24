import crypto from 'node:crypto';
import path from 'node:path';
import type {
  ChannelCapabilities,
  PreflightResult,
  PublishAdapter,
  PublishAdapterContext,
  PublishQueryInput,
  PublishQueryResult,
  PublishSubmitResult,
} from '../types.js';
import {
  PublishAdapterError,
  asRecord,
  credentialValue,
  fileStat,
  forEachFileChunk,
  normalizeCommaTags,
  positiveInt,
  readWholeFile,
} from './common.js';
import {
  PublishHttpError,
  defaultPublishHttp,
  type PublishHttp,
  type PublishHttpResponse,
} from './http.js';

export interface BilibiliPublishAdapterOptions {
  http?: PublishHttp;
  memberBase?: string;
  uploadBase?: string;
  nowSeconds?: () => number;
  nonce?: () => string;
  singleUploadLimitBytes?: number;
  fragmentSizeBytes?: number;
}

function md5Hex(data: string | Uint8Array): string {
  return crypto.createHash('md5').update(data).digest('hex');
}

function hmacHex(secret: string, data: string): string {
  return crypto.createHmac('sha256', secret).update(data, 'utf8').digest('hex');
}

function appendQuery(url: string, params: Record<string, unknown>): string {
  const next = new URL(url);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') next.searchParams.set(key, String(value));
  }
  return next.toString();
}

export function buildBilibiliSignedHeaders(input: {
  clientId: string;
  appSecret: string;
  accessToken: string;
  body: string | null;
  contentType?: string | null;
  contentMd5?: string;
  nowSeconds?: number;
  nonce?: string;
}): Record<string, string> {
  const timestamp = String(input.nowSeconds ?? Math.floor(Date.now() / 1000));
  const nonce = input.nonce || crypto.randomUUID();
  const contentMd5 = input.contentMd5 || md5Hex(input.body ?? '');
  const signedHeaders: Record<string, string> = {
    'x-bili-accesskeyid': input.clientId,
    'x-bili-content-md5': contentMd5,
    'x-bili-signature-method': 'HMAC-SHA256',
    'x-bili-signature-nonce': nonce,
    'x-bili-signature-version': '2.0',
    'x-bili-timestamp': timestamp,
  };
  const canonical = Object.keys(signedHeaders)
    .sort()
    .map((key) => `${key}:${signedHeaders[key]}`)
    .join('\n');
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Access-Token': input.accessToken,
    Authorization: hmacHex(input.appSecret, canonical),
    ...signedHeaders,
  };
  if (input.contentType !== null) {
    headers['Content-Type'] = input.contentType || 'application/json';
  }
  return headers;
}

function ensureBiliOk(
  response: PublishHttpResponse,
  action: string,
  opts: { outcomeUnknown?: boolean } = {},
): Record<string, unknown> {
  if (response.status < 200 || response.status >= 300) {
    throw new PublishAdapterError(
      `B 站${action}失败（HTTP ${response.status}）：${response.text.slice(0, 300) || '空响应'}`,
      { code: 'BILIBILI_HTTP_ERROR', raw: response.json || {} },
    );
  }
  if (!response.json) {
    throw new PublishAdapterError(`B 站${action}返回非 JSON 响应`, {
      code: 'BILIBILI_BAD_RESPONSE',
      raw: { text: response.text.slice(0, 500) },
    });
  }
  const code = Number(response.json.code);
  if (code !== 0) {
    throw new PublishAdapterError(
      `B 站${action}失败：${String(response.json.message || `错误码 ${code}`)}`,
      {
        code: 'BILIBILI_API_ERROR',
        platformCode: code,
        outcomeUnknown: opts.outcomeUnknown === true,
        raw: response.json,
      },
    );
  }
  return response.json;
}

export class BilibiliPublishAdapter implements PublishAdapter {
  readonly platform = 'bilibili';
  readonly capabilities: ChannelCapabilities = {
    platform: 'bilibili',
    label: '哔哩哔哩',
    formats: ['video'],
    channels: ['official_api'],
    supportsAutoPublish: true,
    supportsQuery: true,
    supportsMetrics: false,
    credentialFields: [
      { key: 'clientId', label: 'Client ID / AccessKeyId', placeholder: '开放平台应用 client_id' },
      { key: 'appSecret', label: 'App Secret', secret: true, placeholder: '开放平台应用 app_secret' },
      { key: 'accessToken', label: 'Access Token', secret: true, placeholder: '用户授权后的 access_token' },
    ],
    notes: [
      '需要 ARC_BASE 权限和用户授权；非正式会员单日最多投递 5 个稿件。',
      '视频最大 4GB、时长小于 5 小时；超过 100MB 自动分片上传。',
      '提交时分区 ID 必填，标签不能为空；审核期间不对外公开。',
    ],
  };

  private readonly http: PublishHttp;
  private readonly memberBase: string;
  private readonly uploadBase: string;
  private readonly nowSeconds: () => number;
  private readonly nonce: () => string;
  private readonly singleUploadLimitBytes: number;
  private readonly fragmentSizeBytes: number;

  constructor(options: BilibiliPublishAdapterOptions = {}) {
    this.http = options.http || defaultPublishHttp;
    this.memberBase = options.memberBase || 'https://member.bilibili.com';
    this.uploadBase = options.uploadBase || 'https://openupos.bilivideo.com';
    this.nowSeconds = options.nowSeconds || (() => Math.floor(Date.now() / 1000));
    this.nonce = options.nonce || (() => crypto.randomUUID());
    this.singleUploadLimitBytes = options.singleUploadLimitBytes ?? 100 * 1024 * 1024;
    this.fragmentSizeBytes = Math.max(1, options.fragmentSizeBytes ?? 10 * 1024 * 1024);
  }

  private signedHeaders(
    account: PublishAdapterContext['account'],
    body: string | null,
    contentType: string | null = 'application/json',
    contentMd5?: string,
  ): Record<string, string> {
    return buildBilibiliSignedHeaders({
      clientId: credentialValue(account.credentials, 'clientId', 'Client ID'),
      appSecret: credentialValue(account.credentials, 'appSecret', 'App Secret'),
      accessToken: credentialValue(account.credentials, 'accessToken', 'Access Token'),
      body,
      contentType,
      contentMd5,
      nowSeconds: this.nowSeconds(),
      nonce: this.nonce(),
    });
  }

  private async signedRequest(
    account: PublishAdapterContext['account'],
    method: 'GET' | 'POST',
    pathname: string,
    query: Record<string, unknown> = {},
    payload: Record<string, unknown> | undefined,
    opts: { action: string; outcomeUnknown?: boolean; timeoutMs?: number },
  ): Promise<Record<string, unknown>> {
    const raw = payload === undefined ? null : JSON.stringify(payload);
    let response: PublishHttpResponse;
    try {
      response = await this.http({
        url: appendQuery(new URL(pathname, this.memberBase).toString(), query),
        method,
        headers: this.signedHeaders(account, raw),
        body: raw,
        timeoutMs: opts.timeoutMs,
      });
    } catch (error) {
      if (error instanceof PublishHttpError) {
        throw new PublishAdapterError(error.message, {
          code: 'BILIBILI_NETWORK',
          outcomeUnknown: opts.outcomeUnknown === true,
        });
      }
      throw error;
    }
    return ensureBiliOk(response, opts.action, { outcomeUnknown: opts.outcomeUnknown });
  }

  async validate(context: PublishAdapterContext): Promise<PreflightResult> {
    const errors: PreflightResult['errors'] = [];
    const warnings: PreflightResult['warnings'] = [];
    if (context.target.format !== 'video') {
      errors.push({ code: 'FORMAT_UNSUPPORTED', message: 'B 站官方接口当前只支持视频投稿', field: 'format' });
    }
    for (const [key, label] of [
      ['clientId', 'Client ID'],
      ['appSecret', 'App Secret'],
      ['accessToken', 'Access Token'],
    ]) {
      if (!String(context.account.credentials[key] || '').trim()) {
        errors.push({ code: 'ACCOUNT_FIELD_REQUIRED', message: `账号缺少 ${label}`, field: key });
      }
    }
    const title = String(context.target.variant.title || context.content.title || '').trim();
    if (!title) errors.push({ code: 'TITLE_REQUIRED', message: 'B 站稿件标题不能为空', field: 'title' });
    if (title.length > 80) errors.push({ code: 'TITLE_TOO_LONG', message: 'B 站稿件标题必须小于 80 个字符', field: 'title' });
    const desc = String(context.target.variant.desc ?? context.content.content ?? '');
    if (desc.length > 250) errors.push({ code: 'DESC_TOO_LONG', message: 'B 站稿件描述不能超过 250 个字符', field: 'desc' });
    const tags = normalizeCommaTags(String(
      context.target.variant.tags ?? context.content.tags ?? '',
    ));
    if (!tags) errors.push({ code: 'TAGS_REQUIRED', message: 'B 站投稿至少需要一个标签', field: 'tags' });
    if (tags.length > 200) errors.push({ code: 'TAGS_TOO_LONG', message: 'B 站标签总长度必须小于 200', field: 'tags' });
    const partitionId = positiveInt(context.target.variant.partitionId ?? context.target.variant.tid);
    if (!partitionId) {
      errors.push({ code: 'PARTITION_REQUIRED', message: 'B 站投稿必须填写有效的分区 ID', field: 'partitionId' });
    }
    const copyright = Number(context.target.variant.copyright) === 2 ? 2 : 1;
    if (copyright === 2 && !String(context.target.variant.source || '').trim()) {
      errors.push({ code: 'REPOST_SOURCE_REQUIRED', message: '转载稿件必须填写来源 source', field: 'source' });
    }
    if (!context.videoPath) {
      errors.push({ code: 'VIDEO_REQUIRED', message: 'B 站投稿必须提供视频文件', field: 'mediaPaths' });
    } else {
      const video = await fileStat(context.videoPath);
      if (!video) {
        errors.push({ code: 'VIDEO_NOT_FOUND', message: `视频文件不存在：${context.videoPath}`, field: 'mediaPaths' });
      } else if (video.size > 4 * 1024 * 1024 * 1024) {
        errors.push({ code: 'VIDEO_TOO_LARGE', message: 'B 站视频文件不能超过 4GB', field: 'mediaPaths' });
      }
    }
    if (context.coverPath) {
      const cover = await fileStat(context.coverPath);
      if (!cover) {
        errors.push({ code: 'COVER_NOT_FOUND', message: `封面文件不存在：${context.coverPath}`, field: 'coverPath' });
      } else if (cover.size > 5 * 1024 * 1024) {
        errors.push({ code: 'COVER_TOO_LARGE', message: 'B 站封面不能超过 5MB', field: 'coverPath' });
      } else if (!/\.(jpe?g|png)$/i.test(cover.name)) {
        errors.push({ code: 'COVER_FORMAT_UNSUPPORTED', message: 'B 站封面只支持 JPEG / PNG', field: 'coverPath' });
      }
    }
    return { ok: errors.length === 0, errors, warnings };
  }

  async publish(context: PublishAdapterContext): Promise<PublishSubmitResult> {
    if (!context.videoPath) throw new PublishAdapterError('缺少视频文件', { code: 'VIDEO_REQUIRED' });
    const video = await fileStat(context.videoPath);
    if (!video) throw new PublishAdapterError(`视频文件不存在：${context.videoPath}`, { code: 'VIDEO_NOT_FOUND' });
    if (video.size > 4 * 1024 * 1024 * 1024) {
      throw new PublishAdapterError('B 站视频文件不能超过 4GB', { code: 'VIDEO_TOO_LARGE' });
    }
    const partitionId = positiveInt(context.target.variant.partitionId ?? context.target.variant.tid);
    if (!partitionId) throw new PublishAdapterError('缺少 B 站分区 ID', { code: 'PARTITION_REQUIRED' });
    const title = String(context.target.variant.title || context.content.title || '').trim();
    const tags = normalizeCommaTags(String(context.target.variant.tags ?? context.content.tags ?? ''));
    if (!title) throw new PublishAdapterError('缺少稿件标题', { code: 'TITLE_REQUIRED' });
    if (!tags) throw new PublishAdapterError('缺少稿件标签', { code: 'TAGS_REQUIRED' });

    const utype = video.size <= this.singleUploadLimitBytes ? '1' : '0';
    const init = await this.signedRequest(
      context.account,
      'POST',
      '/arcopen/fn/archive/video/init',
      {},
      { name: path.basename(context.videoPath), utype },
      { action: '初始化上传' },
    );
    const uploadToken = String(asRecord(init.data).upload_token || '').trim();
    if (!uploadToken) {
      throw new PublishAdapterError('B 站初始化上传成功但未返回 upload_token', {
        code: 'BILIBILI_BAD_UPLOAD_RESPONSE',
        raw: init,
      });
    }

    if (utype === '1') {
      const bytes = await readWholeFile(context.videoPath);
      let response: PublishHttpResponse;
      try {
        response = await this.http({
          url: appendQuery(`${this.uploadBase.replace(/\/+$/, '')}/video/v2/upload`, { upload_token: uploadToken }),
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: new Uint8Array(bytes),
          timeoutMs: 180_000,
        });
      } catch (error) {
        if (error instanceof PublishHttpError) {
          throw new PublishAdapterError(error.message, { code: 'BILIBILI_UPLOAD_NETWORK' });
        }
        throw error;
      }
      ensureBiliOk(response, '上传视频');
    } else {
      try {
        await forEachFileChunk(context.videoPath, this.fragmentSizeBytes, async (chunk, partNumber) => {
          const response = await this.http({
            url: appendQuery(`${this.uploadBase.replace(/\/+$/, '')}/video/v2/part/upload`, {
              upload_token: uploadToken,
              part_number: partNumber,
            }),
            method: 'POST',
            headers: { 'Content-Type': 'application/octet-stream' },
            body: new Uint8Array(chunk),
            timeoutMs: 120_000,
          });
          ensureBiliOk(response, `上传视频分片 ${partNumber}`);
        });
      } catch (error) {
        if (error instanceof PublishHttpError) {
          throw new PublishAdapterError(error.message, { code: 'BILIBILI_UPLOAD_NETWORK' });
        }
        throw error;
      }
      await this.signedRequest(
        context.account,
        'POST',
        '/arcopen/fn/archive/video/complete',
        { upload_token: uploadToken },
        undefined,
        { action: '合并视频分片', timeoutMs: 120_000 },
      );
    }

    let coverUrl: string | null = null;
    if (context.coverPath) {
      const cover = await fileStat(context.coverPath);
      if (!cover) throw new PublishAdapterError(`封面文件不存在：${context.coverPath}`, { code: 'COVER_NOT_FOUND' });
      if (cover.size > 5 * 1024 * 1024) {
        throw new PublishAdapterError('B 站封面不能超过 5MB', { code: 'COVER_TOO_LARGE' });
      }
      const coverBytes = await readWholeFile(context.coverPath);
      const form = new FormData();
      form.append(
        'file',
        new Blob([new Uint8Array(coverBytes)], { type: cover.name.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg' }),
        cover.name,
      );
      let response: PublishHttpResponse;
      try {
        response = await this.http({
          url: new URL('/arcopen/fn/archive/cover/upload', this.memberBase).toString(),
          method: 'POST',
          headers: this.signedHeaders(context.account, null, null, md5Hex(coverBytes)),
          body: form,
          timeoutMs: 60_000,
        });
      } catch (error) {
        if (error instanceof PublishHttpError) {
          throw new PublishAdapterError(error.message, { code: 'BILIBILI_COVER_UPLOAD_NETWORK' });
        }
        throw error;
      }
      const uploaded = ensureBiliOk(response, '上传封面');
      coverUrl = String(asRecord(uploaded.data).url || '').trim() || null;
      if (!coverUrl) {
        throw new PublishAdapterError('B 站封面上传成功但没有返回封面 URL', {
          code: 'BILIBILI_BAD_COVER_RESPONSE',
          raw: uploaded,
        });
      }
    }

    const copyright = Number(context.target.variant.copyright) === 2 ? 2 : 1;
    const payload: Record<string, unknown> = {
      title,
      tid: partitionId,
      no_reprint: context.target.variant.noReprint ? 1 : 0,
      desc: String(context.target.variant.desc ?? context.content.content ?? '').slice(0, 250),
      tag: tags,
      copyright,
    };
    if (coverUrl) payload.cover = coverUrl;
    if (copyright === 2) payload.source = String(context.target.variant.source || '').trim();
    const submitted = await this.signedRequest(
      context.account,
      'POST',
      '/arcopen/fn/archive/add-by-utoken',
      { upload_token: uploadToken },
      payload,
      { action: '提交稿件', outcomeUnknown: true },
    );
    const resourceId = String(asRecord(submitted.data).resource_id || '').trim();
    if (!resourceId) {
      throw new PublishAdapterError('B 站提交成功但没有 resource_id，需查询稿件列表对账', {
        code: 'BILIBILI_MISSING_RESOURCE_ID',
        outcomeUnknown: true,
        raw: submitted,
      });
    }
    return {
      platformContentId: resourceId,
      platformUrl: `https://www.bilibili.com/video/${resourceId}`,
      status: 'under_review',
      raw: submitted,
    };
  }

  async query(input: PublishQueryInput): Promise<PublishQueryResult> {
    const resourceId = String(input.target.platformContentId || '').trim();
    if (!resourceId) throw new PublishAdapterError('发布目标缺少 B 站稿件 ID', { code: 'MISSING_PLATFORM_ID' });
    const response = await this.signedRequest(
      input.account,
      'GET',
      '/arcopen/fn/archive/view',
      { resource_id: resourceId },
      undefined,
      { action: '查询稿件' },
    );
    const data = asRecord(response.data);
    const audit = asRecord(data.addit_info);
    const rejectReason = String(audit.reject_reason || '').trim();
    const publishedAt = Number(data.ptime) || 0;
    const shareUrl = asRecord(data.video_info).share_url
      ? String(asRecord(data.video_info).share_url)
      : `https://www.bilibili.com/video/${resourceId}`;
    if (rejectReason) {
      return {
        status: 'failed',
        errorCode: String(audit.state ?? 'AUDIT_REJECTED'),
        errorMessage: rejectReason,
        raw: response,
      };
    }
    if (publishedAt > 0) {
      return {
        status: 'published',
        platformUrl: shareUrl,
        raw: response,
      };
    }
    return {
      status: 'under_review',
      platformUrl: shareUrl,
      raw: response,
    };
  }
}
