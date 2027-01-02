// 推广中心转化漏斗（2027-01-02；口径来自真实状态字段，不造「到达」数）
// 只用真实存在的对象计数，避免首屏假数据。
export interface PromoFunnelStage {
  key: string;
  label: string;
  count: number;
  /** 相对上一阶段的转化率（%），首阶段为 null */
  conversion: number | null;
}

export interface PromoFunnelInput {
  chats: Array<{ status?: string }>;
  requests: Array<{ status?: string }>;
}

export function buildPromoFunnel(input: PromoFunnelInput): PromoFunnelStage[] {
  const chats = input.chats || [];
  const requests = input.requests || [];
  const raw: Array<{ key: string; label: string; count: number }> = [
    { key: 'chats', label: '咨询会话', count: chats.length },
    { key: 'qualified', label: '有效线索', count: chats.filter((c) => c.status === 'qualified').length },
    { key: 'requests', label: '定制表单', count: requests.length },
    { key: 'contacted', label: '已联系', count: requests.filter((r) => r.status === 'contacted' || r.status === 'proposal' || r.status === 'closed').length },
    { key: 'proposal', label: '方案沟通', count: requests.filter((r) => r.status === 'proposal' || r.status === 'closed').length },
    { key: 'closed', label: '已结束', count: requests.filter((r) => r.status === 'closed').length },
  ];
  return raw.map((stage, i) => {
    const prev = i === 0 ? 0 : raw[i - 1].count;
    return {
      ...stage,
      conversion: i === 0 || prev === 0 ? null : Math.round((stage.count / prev) * 1000) / 10,
    };
  });
}
