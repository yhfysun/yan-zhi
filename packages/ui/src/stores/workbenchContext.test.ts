import { beforeEach, describe, expect, it } from 'vitest';
import { clearWorkbenchContext, setWorkbenchContext, workbenchContextOf } from './workbenchContext';

describe('工作台上下文隔离（模式 / 会话）', () => {
  beforeEach(() => clearWorkbenchContext());

  it('按会话严格读取，旧会话上下文不串入新会话', () => {
    setWorkbenchContext('sec', { label: '目标', value: '授权 A' }, 'conv_a');
    setWorkbenchContext('sec', { label: '目标', value: '授权 B' }, 'conv_b');
    expect(workbenchContextOf('sec', 'conv_a')).toEqual({ label: '目标', value: '授权 A' });
    expect(workbenchContextOf('sec', 'conv_b')).toEqual({ label: '目标', value: '授权 B' });
    expect(workbenchContextOf('sec', 'conv_c')).toBeNull();
    expect(workbenchContextOf('qa', 'conv_a')).toBeNull();
  });

  it('切模式清理旧模式，切会话清理该模式全部分桶', () => {
    setWorkbenchContext('clip', { label: '项目', value: '剪辑 A' }, 'conv_1');
    setWorkbenchContext('sec', { label: '目标', value: '授权 1' }, 'conv_2');
    clearWorkbenchContext('clip');
    expect(workbenchContextOf('clip', 'conv_1')).toBeNull();
    expect(workbenchContextOf('sec', 'conv_2')).toEqual({ label: '目标', value: '授权 1' });
    clearWorkbenchContext('sec');
    expect(workbenchContextOf('sec')).toBeNull();
  });

  it('兼容旧 mode 级写入签名', () => {
    setWorkbenchContext('shop', { label: '项目', value: '家居店铺' });
    expect(workbenchContextOf('shop')).toEqual({ label: '项目', value: '家居店铺' });
    expect(workbenchContextOf('shop', 'conv_1')).toBeNull();
  });
});
