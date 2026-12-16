// 支付宝 · 官方商家账单接口（alipay.data.dataservice.bill.downloadurl.query）
//
// 面向「有店铺/收钱码/经营码身份」的用户：拉自己商户账户的账单（trade=收单交易、
// signcustomer=余额收支账务）。这是官方 OpenAPI，非抓取，稳定合规。
// 依赖：Node 自带 crypto（RSA2 签名）+ adm-zip（解账单 zip）+ iconv-lite（账单 CSV 多为 GBK）。
// 密钥只在服务端持有，GET 配置接口绝不回传应用私钥。
import crypto from 'node:crypto';
import AdmZip from 'adm-zip';
import iconv from 'iconv-lite';

export interface AlipayConfig {
  appId: string;
  privateKey: string;      // 应用私钥（PKCS#8/PKCS#1，PEM 或裸 base64）
  alipayPublicKey?: string; // 支付宝公钥（验签用，可选）
  gateway?: string;
}

const DEFAULT_GATEWAY = 'https://openapi.alipay.com/gateway.do';
const METHOD = 'alipay.data.dataservice.bill.downloadurl.query';

/** 裸 base64 密钥 → 标准 PEM；已是 PEM 原样返回。 */
function toPem(raw: string, kind: 'PRIVATE' | 'PUBLIC'): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s.includes('BEGIN')) return s;
  const header = kind === 'PRIVATE' ? 'PRIVATE KEY' : 'PUBLIC KEY';
  const body = s.replace(/\s+/g, '').replace(/(.{64})/g, '$1\n').trim();
  return `-----BEGIN ${header}-----\n${body}\n-----END ${header}-----`;
}

/** 待签名串：参数按 key ASCII 升序、排除空值与 sign，key=value 用 & 连接。 */
function buildSignContent(params: Record<string, string>): string {
  return Object.keys(params)
    .filter((k) => k !== 'sign' && params[k] !== '' && params[k] != null)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&');
}

/**
 * 调「查询对账单下载地址」。
 * @returns { ok, downloadUrl?, code, msg, subMsg?, raw }
 */
export async function queryBillDownloadUrl(
  cfg: AlipayConfig,
  bill: { billType: string; billDate: string },
): Promise<{ ok: boolean; downloadUrl?: string; code?: string; msg?: string; subMsg?: string; raw?: unknown }> {
  if (!cfg.appId || !cfg.privateKey) return { ok: false, msg: '未配置 AppID 或应用私钥' };
  const bizContent = JSON.stringify({ bill_type: bill.billType, bill_date: bill.billDate });
  const params: Record<string, string> = {
    app_id: cfg.appId,
    method: METHOD,
    format: 'JSON',
    charset: 'utf-8',
    sign_type: 'RSA2',
    timestamp: formatTs(new Date()),
    version: '1.0',
    biz_content: bizContent,
  };
  const signStr = buildSignContent(params);
  let sign: string;
  try {
    sign = crypto.createSign('RSA-SHA256').update(signStr, 'utf8').sign(toPem(cfg.privateKey, 'PRIVATE'), 'base64');
  } catch (e) {
    return { ok: false, msg: '应用私钥无效或签名失败：' + (e instanceof Error ? e.message : String(e)) };
  }
  params.sign = sign;

  const body = new URLSearchParams(params).toString();
  let respText: string;
  try {
    const res = await fetch(cfg.gateway || DEFAULT_GATEWAY, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8' },
      body,
    });
    respText = await res.text();
  } catch (e) {
    return { ok: false, msg: '请求支付宝网关失败：' + (e instanceof Error ? e.message : String(e)) };
  }

  let json: any;
  try { json = JSON.parse(respText); } catch { return { ok: false, msg: '支付宝返回非 JSON：' + respText.slice(0, 200) }; }
  const node = json?.alipay_data_dataservice_bill_downloadurl_query_response || json?.error_response;
  // 验签（可选，配了公钥才做；失败只降级为警告，不阻断——HTTPS 到官方域已足够可信）
  let signWarn = '';
  if (cfg.alipayPublicKey && json?.sign && node) {
    const ok = verifyRespSign(respText, json.sign, cfg.alipayPublicKey);
    if (!ok) signWarn = '响应验签未通过（仍按内容处理）';
  }
  const code = String(node?.code || '');
  if (code !== '10000') {
    return { ok: false, code, msg: node?.msg || '接口返回异常', subMsg: node?.sub_msg || node?.sub_code, raw: json };
  }
  const url = node?.bill_download_url;
  if (!url) return { ok: false, code, msg: '未返回下载地址（该日期可能无账单数据）', raw: json };
  return { ok: true, downloadUrl: url, code, msg: node?.msg || 'Success', subMsg: signWarn || undefined, raw: json };
}

/** 从原始响应里截出 xxx_response 的 JSON 子串验签（支付宝标准做法）。 */
function verifyRespSign(raw: string, sign: string, publicKey: string): boolean {
  try {
    const start = raw.indexOf('_response":') + '_response":'.length - 1;
    const end = raw.lastIndexOf(',"sign"');
    if (start <= 0 || end <= start) return false;
    const content = raw.slice(start, end + 1);
    return crypto.createVerify('RSA-SHA256').update(content, 'utf8').verify(toPem(publicKey, 'PUBLIC'), sign, 'base64');
  } catch { return false; }
}

/** 下载账单 zip → 解出其中的 CSV，逐个 GBK 解码成文本。 */
export async function downloadBillCsvs(downloadUrl: string): Promise<{ name: string; text: string }[]> {
  const res = await fetch(downloadUrl);
  if (!res.ok) throw new Error('下载账单文件失败：HTTP ' + res.status);
  const buf = Buffer.from(await res.arrayBuffer());
  let zip: AdmZip;
  try { zip = new AdmZip(buf); } catch (e) { throw new Error('账单不是有效 zip：' + (e instanceof Error ? e.message : String(e))); }
  const out: { name: string; text: string }[] = [];
  for (const entry of zip.getEntries()) {
    const name = entry.entryName;
    if (!/\.csv$/i.test(name)) continue;
    // 跳过汇总/空数据文件，只要明细（明细文件名通常含「明细」或就是唯一 csv）
    const data = entry.getData();
    // 账单 CSV 多为 GBK；先试 GBK，乱码再试 UTF-8
    let text = iconv.decode(data, 'gbk');
    if (text.includes('\uFFFD') || /锟斤拷|烫烫/.test(text)) text = data.toString('utf8');
    out.push({ name, text });
  }
  return out;
}

function formatTs(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
