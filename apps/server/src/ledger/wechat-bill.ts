// 微信支付 · 官方商户账单接口（APIv3）
//
// 面向有「微信支付商户号」的用户。两个接口：
//   - 资金账单 fundflowbill：记账日期/收支/金额…（有方向列，最适合记账）
//   - 交易账单 tradebill：收单流水（卖家收入）
// 签名：WECHATPAY2-SHA256-RSA2048，用商户 API 私钥对 `METHOD\nURL\nTIMESTAMP\nNONCE\nBODY\n` 签 SHA256。
// 下载：带同一套 Authorization 头 GET download_url；tar_type=GZIP 返回 gzip，解压后是 UTF-8 CSV。
// 依赖：Node 自带 crypto + zlib（gunzip）。
import crypto from 'node:crypto';

export interface WechatConfig {
  mchId: string;          // 商户号
  serialNo: string;       // 商户 API 证书序列号
  apiPrivateKey: string;  // 商户 API 私钥（apiclient_key.pem 内容）
  apiV3Key?: string;      // APIv3 密钥（下载账单不需要解密，可留空）
}

const HOST = 'https://api.mch.weixin.qq.com';

function toPem(raw: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  // 兼容三种粘贴形态：① 纯 base64（无头）② 规范多行 PEM ③ 浏览器单行 input 把 PEM 换行压扁后的畸形串。
  // 统一提取 BEGIN/END 之间的 base64，重新按 64 字符折行，避免 Node crypto 解析失败。
  const m = s.match(/-----BEGIN ([A-Z0-9 ]+?)-----(.+?)-----END /s);
  const label = m ? m[1].trim() : 'PRIVATE KEY';
  const b64 = (m ? m[2] : s).replace(/\s+/g, '');
  const body = b64.replace(/(.{64})/g, '$1\n').trim();
  return `-----BEGIN ${label}-----\n${body}\n-----END ${label}-----`;
}

/** 生成 APIv3 Authorization 头。canonicalUrl = 路径+查询（不含域名）。 */
function authHeader(cfg: WechatConfig, method: string, canonicalUrl: string, body: string): string {
  const nonce = crypto.randomUUID().replace(/-/g, '').toUpperCase();
  const ts = Math.floor(Date.now() / 1000).toString();
  const msg = `${method}\n${canonicalUrl}\n${ts}\n${nonce}\n${body || ''}\n`;
  const signature = crypto.createSign('RSA-SHA256').update(msg, 'utf8').sign(toPem(cfg.apiPrivateKey), 'base64');
  return `WECHATPAY2-SHA256-RSA2048 mchid="${cfg.mchId}",nonce_str="${nonce}",signature="${signature}",timestamp="${ts}",serial_no="${cfg.serialNo}"`;
}

/** 申请账单下载地址。kind: fund=资金账单 | trade=交易账单。 */
export async function queryWechatBillUrl(
  cfg: WechatConfig,
  kind: 'fund' | 'trade',
  billDate: string,
): Promise<{ ok: boolean; downloadUrl?: string; hashValue?: string; error?: string }> {
  if (!cfg.mchId || !cfg.serialNo || !cfg.apiPrivateKey) return { ok: false, error: '未配置商户号/证书序列号/API私钥' };
  const path = kind === 'fund' ? '/v3/bill/fundflowbill' : '/v3/bill/tradebill';
  const qs = `bill_date=${encodeURIComponent(billDate)}&tar_type=GZIP`;
  const canonicalUrl = `${path}?${qs}`;
  let res: Response;
  try {
    res = await fetch(HOST + canonicalUrl, {
      method: 'GET',
      headers: { Authorization: authHeader(cfg, 'GET', canonicalUrl, ''), Accept: 'application/json', 'User-Agent': 'yan-zhi-ledger' },
    });
  } catch (e) { return { ok: false, error: '请求微信失败：' + (e instanceof Error ? e.message : String(e)) }; }
  const text = await res.text();
  if (!res.ok) {
    let j: any = {}; try { j = JSON.parse(text); } catch { /* */ }
    return { ok: false, error: `微信返回 ${res.status}：${j.message || j.code || text.slice(0, 160)}` };
  }
  let j: any; try { j = JSON.parse(text); } catch { return { ok: false, error: '微信返回非 JSON' }; }
  if (!j.download_url) return { ok: false, error: '未返回下载地址（该日期可能无账单，或当日账单次日10点后才生成）' };
  return { ok: true, downloadUrl: j.download_url, hashValue: j.hash_value };
}

/** 下载账单文件（gzip）→ 解压 → UTF-8 CSV 文本。 */
export async function downloadWechatBill(cfg: WechatConfig, downloadUrl: string, hashValue?: string): Promise<string> {
  const u = new URL(downloadUrl);
  const canonicalUrl = u.pathname + (u.search || '');
  const res = await fetch(downloadUrl, {
    method: 'GET',
    headers: { Authorization: authHeader(cfg, 'GET', canonicalUrl, ''), Accept: '*/*' },
  });
  if (!res.ok) throw new Error('下载账单失败：HTTP ' + res.status);
  let buf = Buffer.from(await res.arrayBuffer());
  // gzip 魔数 1f 8b → 解压
  if (buf.length > 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
    const zlib = await import('node:zlib');
    buf = zlib.gunzipSync(buf);
  }
  if (hashValue) {
    const h = crypto.createHash('sha256').update(buf).digest('hex').toUpperCase();
    if (h !== String(hashValue).toUpperCase()) throw new Error('账单文件哈希校验不一致，已中止');
  }
  return buf.toString('utf8');
}
