// 名片照片「大模型优先」识别：复用 app 现成的 vision 候选（启用且 capabilities 含 vision 的模型），
// 用 visionAnalyze 直接抽结构化字段；没有 vision 模型 / 调用失败 → 返回 null，由调用方降级本地 OCR。
import { LlmClient } from '@yan-zhi/core/llm/client';
import { usePlatformStore } from '../stores/platform';

const PROMPT = '你是名片识别助手。看这张名片/联系方式图片，只输出一个 JSON 对象，不要任何解释或代码围栏。字段：name(姓名),company(公司),title(职位),phones(字符串数组),emails(字符串数组),wechat(微信号),qq(QQ号)。识别不到的字段：字符串用空串，数组用空数组。';

export interface VisionContact { name?: string; company?: string; title?: string; phones?: string[]; emails?: string[]; wechat?: string; qq?: string; }

export async function extractContactVision(base64: string, mime: string): Promise<VisionContact | null> {
  try {
    const store = usePlatformStore();
    const vm = (store.models || []).find((m: any) => m.enabled && (m.capabilities || []).includes('vision'));
    if (!vm) return null;
    const p = (store.platforms || []).find((x: any) => x.id === vm.platformId);
    if (!p) return null;
    const client = new LlmClient(p as any, vm as any);
    const text = await client.visionAnalyze(base64, mime, PROMPT, { temperature: 0.1, maxTokens: 700, signal: AbortSignal.timeout(30000) });
    const json = (String(text || '').match(/\{[\s\S]*\}/) || [])[0];
    if (!json) return null;
    const o = JSON.parse(json);
    if (!o || typeof o !== 'object') return null;
    return {
      name: String(o.name || ''), company: String(o.company || ''), title: String(o.title || ''),
      phones: Array.isArray(o.phones) ? o.phones.map(String).filter(Boolean).slice(0, 5) : (o.phone ? [String(o.phone)] : []),
      emails: Array.isArray(o.emails) ? o.emails.map((x: string) => String(x).toLowerCase()).filter(Boolean).slice(0, 5) : (o.email ? [String(o.email)] : []),
      wechat: String(o.wechat || ''), qq: String(o.qq || '').replace(/\D/g, ''),
    };
  } catch { return null; }
}
