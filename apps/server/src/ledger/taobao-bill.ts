// 淘宝开放平台 TOP · 卖家已卖出交易（taobao.trades.sold.get）
//
// 面向有「淘宝/天猫店铺」的用户：拉自己店铺卖出的订单（卖家收入）。
// 需要：app_key、app_secret、session（店铺授权后的 access_token）。
// 签名（sign_method=md5）：系统参数+业务参数（除 sign）按 key ASCII 排序，
//   拼接 key+value，前后加 secret，MD5 转大写。
// 返回是 JSON（不是 CSV），这里直接映射成与 parseBill 同形的草稿，交给 service 去重入库。
import crypto from 'node:crypto';
import { toCents, dayKey } from './model.js';

export interface TaobaoConfig {
  appKey: string;
  appSecret: string;
  session: string; // 店铺授权 access_token
}

const ENDPOINT = 'https://eco.taobao.com/router/rest';

function md5Sign(params: Record<string, string>, secret: string): string {
  const str = Object.keys(params)
    .filter((k) => k !== 'sign' && params[k] !== '' && params[k] != null)
    .sort()
    .map((k) => `${k}${params[k]}`)
    .join('');
  return crypto.createHash('md5').update(secret + str + secret, 'utf8').digest('hex').toUpperCase();
}

function ts(): string {
  const d = new Date(); const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

async function call(cfg: TaobaoConfig, method: string, biz: Record<string, string>): Promise<any> {
  const params: Record<string, string> = {
    app_key: cfg.appKey, method, session: cfg.session, timestamp: ts(),
    format: 'json', v: '2.0', sign_method: 'md5', ...biz,
  };
  params.sign = md5Sign(params, cfg.appSecret);
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8' },
    body: new URLSearchParams(params).toString(),
  });
  const text = await res.text();
  try { return JSON.parse(text); } catch { throw new Error('淘宝返回非 JSON：' + text.slice(0, 160)); }
}

/** 拉取指定时间区间已卖出订单，映射成收入草稿。 */
export async function fetchTaobaoTrades(
  cfg: TaobaoConfig,
  from: string,
  to: string,
  opts: { max?: number } = {},
): Promise<{ ok: boolean; records: any[]; error?: string; total?: number }> {
  if (!cfg.appKey || !cfg.appSecret || !cfg.session) return { ok: false, error: '未配置 app_key/app_secret/session', records: [] };
  const max = Math.min(opts.max || 500, 2000);
  const records: any[] = [];
  let pageNo = 1; const pageSize = 100; let total = 0;
  try {
    for (;;) {
      const resp = await call(cfg, 'taobao.trades.sold.get', {
        fields: 'tid,status,payment,created,pay_time,seller_nick,buyer_nick,title,num',
        start_created: from, end_created: to,
        page_no: String(pageNo), page_size: String(pageSize),
      });
      const err = resp?.error_response;
      if (err) return { ok: false, error: `淘宝接口错误 ${err.code}：${err.sub_msg || err.msg}`, records };
      const node = resp?.trades_sold_get_response;
      const list: any[] = node?.trades?.trade || [];
      total = Number(node?.total_results || 0);
      for (const t of list) {
        const pay = Number(t.payment);
        if (!Number.isFinite(pay) || pay <= 0) continue;
        const tsMs = Date.parse(String(t.pay_time || t.created || '').replace(' ', 'T'));
        if (Number.isNaN(tsMs)) continue;
        const tid = String(t.tid || '');
        records.push({
          key: `tb-${tid}`,
          type: 'income',
          cents: toCents(pay),
          ts: tsMs,
          day: dayKey(tsMs),
          category: '',
          account: '',
          note: (String(t.title || '') || '淘宝订单 ' + tid).slice(0, 200),
          txnId: tid,
        });
      }
      if (records.length >= max || list.length < pageSize || pageNo * pageSize >= total) break;
      pageNo++;
    }
  } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e), records }; }
  return { ok: true, records: records.slice(0, max), total };
}
