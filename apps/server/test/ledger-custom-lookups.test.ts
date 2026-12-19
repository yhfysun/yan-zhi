import { describe, expect, it } from 'vitest';
import { ledgerService } from '../src/ledger/service';

const uid = `ledger-custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

describe('随手记自定义分类与账户', () => {
  it('手动填写的分类与账户自动回写字典，下次可直接选择', () => {
    const added = ledgerService.add(uid, {
      type: 'expense',
      amount: 35,
      category: '宠物',
      account: '宠物专卡',
      note: '猫粮',
    });
    expect(added.ok).toBe(true);

    const state = ledgerService.getState(uid) as any;
    expect(state.categories.some((item: any) => item.name === '宠物')).toBe(true);
    expect(state.accounts.some((item: any) => item.name === '宠物专卡')).toBe(true);
  });

  it('转账两侧的新账户同样进入账户字典', () => {
    const added = ledgerService.add(uid, {
      type: 'transfer',
      amount: 100,
      category: '内部调拨',
      account: '新账户A',
      toAccount: '新账户B',
      note: '归集',
    });
    expect(added.ok).toBe(true);

    const state = ledgerService.getState(uid) as any;
    expect(state.accounts.some((item: any) => item.name === '新账户A')).toBe(true);
    expect(state.accounts.some((item: any) => item.name === '新账户B')).toBe(true);
  });
});
