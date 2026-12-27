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
  readWholeFile,
} from './common.js';
import {
  PublishHttpError,
  defaultPublishHttp,
  type PublishHttp,
  type PublishHttpResponse,
} from './http.js';

export interface WechatOfficialPublishAdapterOptions {
  http?: PublishHttp;
  apiBase?: string;
  now?: () => number;
}

function appendQuery(url: string, params: Record<string, unknown>): string {
  const next = new URL(url);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') next.searchParams.set(key, String(value));
  }
  return next.toString();
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function articleTitle(context: PublishAdapterContext): string {
  return String(context.target.variant.title || context.content.title || '').trim();
}

function articleHtml(context: PublishAdapterContext): string {
  const raw = String(context.target.variant.html || context.content.content || '').trim();
  if (/<(?:p|section|h[1-6]|ul|ol|blockquote|strong|em|a)\b/i.test(raw)) return raw.slice(0, 19_000);
  const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const blocks: string[] = [];
  let inList = false;
  for (const line of lines) {
    const heading = /^#{1,3}\s+(.+)$/.exec(line);
    const bullet = /^[-*]\s+(.+)$/.exec(line);
    if (bullet) {
      if (!inList) {
        blocks.push('<ul>');
        inList = true;
      }
      blocks.push(`<li>${escapeHtml(bullet[1])}</li>`);
      continue;
    }
    if (inList) {
      blocks.push('</ul>');
      inList = false;
    }
    if (heading) {
      blocks.push(`<h2>${escapeHtml(heading[1])}</h2>`);
    } else {
      blocks.push(`<p>${escapeHtml(line)}</p>`);
    }
  }
  if (inList) blocks.push('</ul>');
  return (blocks.join('') || '<p></p>').slice(0, 19_000);
}

function wechatError(json: Record<string, unknown>): { code: number; message: string } {
  const code = Number(json.errcode ?? 0) || 0;
  const message = String(json.errmsg || '');
  return { code, message };
}

function ensureWechatOk(
  response: PublishHttpResponse,
  action: string,
  opts: { outcomeUnknown?: boolean } = {},
): Record<string, unknown> {
  if (response.status < 200 || response.status >= 300) {
    throw new PublishAdapterError(
      `公众号${action}失败（HTTP ${response.status}）：${response.text.slice(0, 300) || '空响应'}`,
      { code: 'WECHAT_HTTP_ERROR', raw: response.json || {} },
    );
  }
  if (!response.json) {
    throw new PublishAdapterError(`公众号${action}返回非 JSON 响应`, {
      code: 'WECHAT_BAD_RESPONSE',
      raw: { text: response.text.slice(0, 500) },
    });
  }
  const error = wechatError(response.json);
  if (error.code !== 0) {
    throw new PublishAdapterError(
      `公众号${action}失败：${error.message || `错误码 ${error.code}`}`,
      {
        code: error.code === 48001 ? 'WECHAT_API_UNAUTHORIZED' : 'WECHAT_API_ERROR',
        platformCode: error.code,
        outcomeUnknown: opts.outcomeUnknown === true,
        raw: response.json,
      },
    );
  }
  return response.json;
}

export class WechatOfficialPublishAdapter implements PublishAdapter {
  readonly platform = 'wechat';
  readonly capabilities: ChannelCapabilities = {
    platform: 'wechat',
    label: '微信公众号',
    formats: ['article'],
    channels: ['official_api', 'browser_recipe'],
    supportsAutoPublish: true,
    supportsQuery: true,
    supportsMetrics: false,
    credentialFields: [
      { key: 'appId', label: 'AppID' },
      { key: 'appSecret', label: 'AppSecret', secret: true },
    ],
    notes: [
      '发布草稿接口要求企业主体已认证公众号/服务号，并配置服务器 IP 白名单。',
      '标题不超过 32 个字符；图文封面必须是永久图片素材。',
      '个人主体或未认证账号可能只能保存草稿，发布接口会返回真实权限错误。',
    ],
  };

  private readonly http: PublishHttp;
  private readonly apiBase: string;
  private readonly now: () => number;
  private readonly tokenCache = new Map<string, { token: string; expiresAt: number }>();

  constructor(options: WechatOfficialPublishAdapterOptions = {}) {
    this.http = options.http || defaultPublishHttp;
    this.apiBase = options.apiBase || 'https://api.weixin.qq.com';
    this.now = options.now || (() => Date.now());
  }

  async validate(context: PublishAdapterContext): Promise<PreflightResult> {
    const errors: PreflightResult['errors'] = [];
    const warnings: PreflightResult['warnings'] = [];
    if (context.target.format !== 'article') {
      errors.push({ code: 'FORMAT_UNSUPPORTED', message: '公众号官方接口当前只支持图文文章', field: 'format' });
    }
    if (!String(context.account.credentials.appId || '').trim()) {
      errors.push({ code: 'ACCOUNT_APP_ID_REQUIRED', message: '账号缺少 AppID', field: 'appId' });
    }
    if (!String(context.account.credentials.appSecret || '').trim()) {
      errors.push({ code: 'ACCOUNT_APP_SECRET_REQUIRED', message: '账号缺少 AppSecret', field: 'appSecret' });
    }
    const title = articleTitle(context);
    if (!title) errors.push({ code: 'TITLE_REQUIRED', message: '公众号文章标题不能为空', field: 'title' });
    if (title.length > 32) {
      errors.push({ code: 'TITLE_TOO_LONG', message: '公众号文章标题不能超过 32 个字符', field: 'title' });
    }
    if (!String(context.content.content || context.target.variant.html || '').trim()) {
      errors.push({ code: 'CONTENT_REQUIRED', message: '公众号文章正文不能为空', field: 'content' });
    }
    if (!context.coverPath) {
      errors.push({ code: 'COVER_REQUIRED', message: '公众号图文必须提供封面图（第二个媒体文件或 variant.coverPath）', field: 'coverPath' });
    } else {
      const cover = await fileStat(context.coverPath);
      if (!cover) {
        errors.push({ code: 'COVER_NOT_FOUND', message: `封面文件不存在：${context.coverPath}`, field: 'coverPath' });
      } else if (cover.size > 10 * 1024 * 1024) {
        errors.push({ code: 'COVER_TOO_LARGE', message: '公众号永久图片素材不能超过 10MB', field: 'coverPath' });
      } else if (!/\.(jpe?g|png)$/i.test(cover.name)) {
        errors.push({ code: 'COVER_FORMAT_UNSUPPORTED', message: '公众号封面只支持 JPEG / PNG', field: 'coverPath' });
      }
    }
    if (/!\[[^\]]*\]\([^)]+\)/.test(String(context.content.content || ''))) {
      warnings.push({
        code: 'BODY_IMAGES_NOT_IMPORTED',
        message: '正文中的 Markdown 图片不会自动抓取外链，公众号只接受本账号上传后的图片 URL',
        field: 'content',
      });
    }
    return { ok: errors.length === 0, errors, warnings };
  }

  private async getAccessToken(appId: string, appSecret: string, force = false): Promise<string> {
    const key = `${appId}:${appSecret}`;
    const cached = this.tokenCache.get(key);
    if (!force && cached && cached.expiresAt - this.now() > 5 * 60 * 1000) return cached.token;
    let response: PublishHttpResponse;
    try {
      response = await this.http({
        url: appendQuery(`${this.apiBase}/cgi-bin/token`, {
          grant_type: 'client_credential',
          appid: appId,
          secret: appSecret,
        }),
        method: 'GET',
      });
    } catch (error) {
      if (error instanceof PublishHttpError) {
        throw new PublishAdapterError(error.message, { code: 'WECHAT_TOKEN_NETWORK' });
      }
      throw error;
    }
    const json = ensureWechatOk(response, '获取 access_token');
    const token = String(json.access_token || '').trim();
    if (!token) throw new PublishAdapterError('公众号获取 access_token 成功但响应为空', { code: 'WECHAT_TOKEN_EMPTY' });
    const expiresIn = Math.max(60, Number(json.expires_in) || 7200);
    this.tokenCache.set(key, { token, expiresAt: this.now() + expiresIn * 1000 });
    return token;
  }

  private async withToken<T>(
    account: PublishAdapterContext['account'],
    action: string,
    call: (accessToken: string) => Promise<T>,
  ): Promise<T> {
    const appId = credentialValue(account.credentials, 'appId', 'AppID');
    const appSecret = credentialValue(account.credentials, 'appSecret', 'AppSecret');
    try {
      return await call(await this.getAccessToken(appId, appSecret));
    } catch (error) {
      const code = error instanceof PublishAdapterError ? error.platformCode : null;
      if (code !== '40001' && code !== '42001' && code !== '40014') throw error;
      return await call(await this.getAccessToken(appId, appSecret, true));
    }
  }

  private async uploadCover(context: PublishAdapterContext): Promise<string> {
    if (!context.coverPath) throw new PublishAdapterError('缺少公众号封面图', { code: 'COVER_REQUIRED' });
    const cover = await fileStat(context.coverPath);
    if (!cover) throw new PublishAdapterError(`封面文件不存在：${context.coverPath}`, { code: 'COVER_NOT_FOUND' });
    const coverBytes = await readWholeFile(context.coverPath);
    return await this.withToken(context.account, '上传封面素材', async (accessToken) => {
      const coverForm = new FormData();
      coverForm.append(
        'media',
        new Blob([new Uint8Array(coverBytes)], { type: cover.name.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg' }),
        path.basename(context.coverPath!),
      );
      let response: PublishHttpResponse;
      try {
        response = await this.http({
          url: appendQuery(`${this.apiBase}/cgi-bin/material/add_material`, {
            access_token: accessToken,
            type: 'image',
          }),
          method: 'POST',
          body: coverForm,
          timeoutMs: 120_000,
        });
      } catch (error) {
        if (error instanceof PublishHttpError) {
          throw new PublishAdapterError(error.message, { code: 'WECHAT_UPLOAD_NETWORK' });
        }
        throw error;
      }
      const json = ensureWechatOk(response, '上传封面素材');
      const id = String(json.media_id || '').trim();
      if (!id) throw new PublishAdapterError('公众号封面上传成功但没有 media_id', { code: 'WECHAT_MISSING_MEDIA_ID', raw: json });
      return id;
    });
  }

  /** media_relay：正文图片上传到公众号图床，返回可内嵌的 url（media/uploadimg） */
  async uploadMedia(
    context: PublishAdapterContext,
    media: { src: string; buffer: Buffer; mime: string; filename: string },
  ): Promise<string> {
    return await this.withToken(context.account, '上传正文图片', async (accessToken) => {
      const form = new FormData();
      form.append(
        'media',
        new Blob([new Uint8Array(media.buffer)], { type: media.mime || 'image/png' }),
        media.filename || 'image.png',
      );
      let response: PublishHttpResponse;
      try {
        response = await this.http({
          url: appendQuery(`${this.apiBase}/cgi-bin/media/uploadimg`, { access_token: accessToken }),
          method: 'POST',
          body: form,
          timeoutMs: 120_000,
        });
      } catch (error) {
        if (error instanceof PublishHttpError) {
          throw new PublishAdapterError(error.message, { code: 'WECHAT_UPLOAD_NETWORK' });
        }
        throw error;
      }
      const json = ensureWechatOk(response, '上传正文图片');
      const url = String(json.url || '').trim();
      if (!url) throw new PublishAdapterError('公众号正文图片上传成功但没有 url', { code: 'WECHAT_MISSING_MEDIA_URL', raw: json });
      return url;
    });
  }

  private buildArticle(context: PublishAdapterContext, mediaId: string): Record<string, unknown> {
    const title = articleTitle(context);
    const digest = String(context.target.variant.digest || context.content.content || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120);
    return {
      article_type: 'news',
      title,
      author: String(context.target.variant.author || '').trim(),
      digest,
      content: articleHtml(context),
      content_source_url: String(context.target.variant.sourceUrl || '').trim(),
      thumb_media_id: mediaId,
      need_open_comment: Number(context.target.variant.needOpenComment) === 1 ? 1 : 0,
      only_fans_can_comment: Number(context.target.variant.onlyFansCanComment) === 1 ? 1 : 0,
    };
  }

  private async submitDraftPublish(context: PublishAdapterContext, mediaDraftId: string): Promise<PublishSubmitResult> {
    let submitted: Record<string, unknown>;
    try {
      submitted = await this.withToken(context.account, '提交发布', async (accessToken) => {
        const response = await this.http({
          url: appendQuery(`${this.apiBase}/cgi-bin/freepublish/submit`, { access_token: accessToken }),
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ media_id: mediaDraftId }),
        });
        return ensureWechatOk(response, '提交发布', { outcomeUnknown: true });
      });
    } catch (error) {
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
    const publishId = String(submitted.publish_id || '').trim();
    if (!publishId) {
      throw new PublishAdapterError('公众号提交发布成功但缺少 publish_id，需查询发布列表对账', {
        code: 'WECHAT_MISSING_PUBLISH_ID',
        outcomeUnknown: true,
        raw: submitted,
      });
    }
    return {
      platformContentId: publishId,
      status: 'under_review',
      remoteRef: mediaDraftId,
      raw: submitted,
    };
  }

  async publish(context: PublishAdapterContext): Promise<PublishSubmitResult> {
    const mediaId = await this.uploadCover(context);
    const article = this.buildArticle(context, mediaId);
    const draft = await this.withToken(context.account, '新增草稿', async (accessToken) => {
      const response = await this.http({
        url: appendQuery(`${this.apiBase}/cgi-bin/draft/add`, { access_token: accessToken }),
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ articles: [article] }),
      });
      return ensureWechatOk(response, '新增草稿');
    });
    const mediaDraftId = String(draft.media_id || '').trim();
    if (!mediaDraftId) throw new PublishAdapterError('公众号新增草稿缺少 media_id', { code: 'WECHAT_MISSING_DRAFT_ID', raw: draft });
    return await this.submitDraftPublish(context, mediaDraftId);
  }

  /** 更新已有公众号草稿（内容修订后重推，不新建重复草稿），再提交发布。 */
  async updateRemote(context: PublishAdapterContext, remoteRef: string): Promise<PublishSubmitResult> {
    const mediaDraftId = String(remoteRef || '').trim();
    if (!mediaDraftId) throw new PublishAdapterError('缺少公众号草稿 media_id', { code: 'WECHAT_MISSING_DRAFT_ID' });
    const mediaId = await this.uploadCover(context);
    const article = this.buildArticle(context, mediaId);
    await this.withToken(context.account, '更新草稿', async (accessToken) => {
      const response = await this.http({
        url: appendQuery(`${this.apiBase}/cgi-bin/draft/update`, { access_token: accessToken }),
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ media_id: mediaDraftId, index: 0, articles: article }),
      });
      return ensureWechatOk(response, '更新草稿');
    });
    return await this.submitDraftPublish(context, mediaDraftId);
  }

  async query(input: PublishQueryInput): Promise<PublishQueryResult> {
    const publishId = String(input.target.platformContentId || '').trim();
    if (!publishId) throw new PublishAdapterError('发布目标缺少公众号 publish_id', { code: 'MISSING_PLATFORM_ID' });
    const response = await this.withToken(input.account, '查询发布状态', async (accessToken) => {
      const res = await this.http({
        url: appendQuery(`${this.apiBase}/cgi-bin/freepublish/get`, { access_token: accessToken }),
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ publish_id: publishId }),
      });
      return ensureWechatOk(res, '查询发布状态');
    });
    const status = Number(response.publish_status);
    if (status === 0) {
      const detail = asRecord(response.article_detail);
      const items = Array.isArray(detail.item) ? detail.item.map(asRecord) : [];
      return {
        status: 'published',
        platformUrl: items[0]?.article_url ? String(items[0].article_url) : null,
        raw: response,
      };
    }
    if (status === 1) return { status: 'under_review', raw: response };
    const messages: Record<number, string> = {
      2: '原创校验失败',
      3: '常规发布失败',
      4: '平台审核不通过',
      5: '发布后文章已被删除',
      6: '发布后文章被平台封禁',
    };
    return {
      status: 'failed',
      errorCode: String(status),
      errorMessage: messages[status] || `公众号发布状态异常：${status}`,
      raw: response,
    };
  }
}
