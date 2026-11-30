import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export const MAX_SHARED_TEXT_CHARS = 200_000;
export const MAX_SHARED_ATTACHMENTS = 3;
export const MAX_SHARED_ATTACHMENT_BYTES = 6 * 1024 * 1024;
export const DEFAULT_SHARED_IMAGE_PROMPT = '请分析我分享的内容。';

const ALLOWED_IMAGE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/bmp',
]);

export interface SharedInboxAttachment {
  name: string;
  size: number;
  type: string;
  dataUrl: string;
}

export interface SharedInboxPayload {
  id: string;
  text: string;
  subject: string;
  receivedAt: number;
  ignoredCount: number;
  attachments: SharedInboxAttachment[];
  truncatedText: boolean;
}

interface RawSharedInboxPayload {
  id?: unknown;
  text?: unknown;
  subject?: unknown;
  receivedAt?: unknown;
  ignoredCount?: unknown;
  attachments?: unknown;
  truncatedText?: unknown;
}

interface ShareInboxNativeApi {
  consume(): Promise<{ share: RawSharedInboxPayload | null }>;
  addListener(
    eventName: 'shareReceived',
    listener: (payload: RawSharedInboxPayload) => void,
  ): Promise<PluginListenerHandle>;
}

interface ShareInboxNativeAdapter {
  consume(): Promise<RawSharedInboxPayload | null>;
  addListener(
    eventName: 'shareReceived',
    listener: (payload: RawSharedInboxPayload) => void,
  ): Promise<PluginListenerHandle>;
}

const ShareInbox = registerPlugin<ShareInboxNativeApi>('ShareInbox');

function cleanText(value: unknown): string {
  return String(value ?? '')
    .replace(/\u0000/g, '')
    .replace(/[\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\r\n?/g, '\n')
    .trim();
}

function cleanFileName(value: unknown, fallback: string): string {
  const leaf = String(value ?? '').split(/[/\\]/).pop() || '';
  const cleaned = leaf
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 120);
  return cleaned || fallback;
}

function base64Bytes(value: string): number {
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((value.length * 3) / 4) - padding);
}

function normalizeAttachment(raw: unknown, index: number): SharedInboxAttachment | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const type = String(item.type || '').toLowerCase();
  if (!ALLOWED_IMAGE_TYPES.has(type)) return null;

  const size = Number(item.size);
  if (!Number.isFinite(size) || size <= 0 || size > MAX_SHARED_ATTACHMENT_BYTES) return null;

  const dataUrl = String(item.dataUrl || '');
  const expectedPrefix = `data:${type};base64,`;
  if (!dataUrl.startsWith(expectedPrefix)) return null;
  const base64 = dataUrl.slice(expectedPrefix.length);
  if (!base64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return null;
  const actualBytes = base64Bytes(base64);
  if (actualBytes > MAX_SHARED_ATTACHMENT_BYTES) return null;

  const ext = type === 'image/jpeg' ? 'jpg' : type.slice('image/'.length);
  return {
    name: cleanFileName(item.name, `shared-${index + 1}.${ext}`),
    size: actualBytes,
    type,
    dataUrl,
  };
}

export function normalizeSharedInboxPayload(raw: unknown): SharedInboxPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const source = raw as RawSharedInboxPayload;
  const id = cleanText(source.id).slice(0, 100);
  if (!id) return null;

  let ignoredCount = Math.max(0, Math.min(99, Math.floor(Number(source.ignoredCount) || 0)));
  const originalText = cleanText(source.text);
  const text = originalText.slice(0, MAX_SHARED_TEXT_CHARS);
  const subject = cleanText(source.subject).slice(0, 500);
  const attachments: SharedInboxAttachment[] = [];
  const rawAttachments = Array.isArray(source.attachments) ? source.attachments : [];

  for (let i = 0; i < rawAttachments.length; i++) {
    if (attachments.length >= MAX_SHARED_ATTACHMENTS) {
      ignoredCount += rawAttachments.length - i;
      break;
    }
    const attachment = normalizeAttachment(rawAttachments[i], i);
    if (attachment) attachments.push(attachment);
    else ignoredCount += 1;
  }

  if (!text && !subject && attachments.length === 0) return null;
  return {
    id,
    text,
    subject,
    receivedAt: Number.isFinite(Number(source.receivedAt)) ? Number(source.receivedAt) : Date.now(),
    ignoredCount: Math.min(99, ignoredCount),
    attachments,
    truncatedText: Boolean(source.truncatedText) || originalText.length > MAX_SHARED_TEXT_CHARS,
  };
}

export function buildSharedDraftText(payload: SharedInboxPayload): string {
  if (payload.text) {
    if (payload.subject && !payload.text.startsWith(payload.subject)) {
      return `${payload.subject}\n\n${payload.text}`;
    }
    return payload.text;
  }
  if (payload.subject) return payload.subject;
  return DEFAULT_SHARED_IMAGE_PROMPT;
}

export function isShareInboxSupported(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export class ShareInboxController {
  private listener: PluginListenerHandle | null = null;
  private started = false;
  private readonly seen = new Set<string>();

  constructor(
    private readonly native: ShareInboxNativeAdapter,
    private readonly onShare: (payload: SharedInboxPayload) => void | Promise<void>,
  ) {}

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    try {
      this.listener = await this.native.addListener('shareReceived', (payload) => {
        void this.deliver(payload);
      });
      const pending = await this.native.consume();
      if (pending) await this.deliver(pending);
    } catch (error) {
      this.started = false;
      throw error;
    }
  }

  async stop(): Promise<void> {
    this.started = false;
    if (!this.listener) return;
    try {
      await this.listener.remove();
    } finally {
      this.listener = null;
    }
  }

  private async deliver(raw: unknown): Promise<void> {
    const payload = normalizeSharedInboxPayload(raw);
    if (!payload || this.seen.has(payload.id)) return;
    this.seen.add(payload.id);
    if (this.seen.size > 30) {
      this.seen.delete(this.seen.values().next().value as string);
    }
    await this.onShare(payload);
  }
}

let appController: ShareInboxController | null = null;

export async function startShareInbox(
  onShare: (payload: SharedInboxPayload) => void | Promise<void>,
): Promise<void> {
  if (!isShareInboxSupported()) return;
  if (appController) await appController.stop();
  appController = new ShareInboxController({
    consume: async () => (await ShareInbox.consume()).share,
    addListener: (eventName, listener) => ShareInbox.addListener(eventName, listener),
  }, onShare);
  await appController.start();
}

export async function stopShareInbox(): Promise<void> {
  if (!appController) return;
  await appController.stop();
  appController = null;
}
