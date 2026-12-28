// 设备最近位置/信号上报与通讯录查位置（2026-12-27）：
// 手机号不是离线号段库定位——必须设备端授权上报最近 GPS/基站信号；
// 仅共享开启且属于本人/通讯录联系人的设备可查。
import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  listMyDevices,
  lookupDeviceByPhone,
  normalizePhone,
  reportDeviceLocation,
  setDeviceShareEnabled,
} from '../src/services/device-location.js';
import { contactsService } from '../src/contacts/service.js';

function uid(prefix: string): string {
  return `${prefix}_${randomUUID().slice(0, 8)}`;
}

describe('设备最近位置/信号上报', () => {
  it('手机号归一化：去空格/横线/中国区号', () => {
    expect(normalizePhone('+86 138-0000-1234')).toBe('13800001234');
    expect(normalizePhone('0086 13800001234')).toBe('13800001234');
    expect(normalizePhone('13800001234')).toBe('13800001234');
  });

  it('上报后自己的设备可查；非法坐标/缺少 deviceId 拒绝', () => {
    const user = uid('dl_self');
    const phone = '13800001234';
    expect(reportDeviceLocation(user, { deviceId: '', lat: 30, lng: 120 }).ok).toBe(false);
    expect(reportDeviceLocation(user, { deviceId: 'd1', lat: 999, lng: 120 }).ok).toBe(false);
    const ok = reportDeviceLocation(user, {
      deviceId: 'd1', deviceName: '我的手机', phone,
      lat: 30.2741, lng: 120.1551, accuracy: 35, source: 'gps',
      carrier: '中国移动', networkType: '5G', signalDbm: -78, cellId: 'lte:ci=123,tac=45', battery: 88,
    });
    expect(ok.ok).toBe(true);
    expect(listMyDevices(user).length).toBe(1);
    const found = lookupDeviceByPhone(user, phone);
    expect(found.found).toBe(true);
    if (found.found) {
      expect(found.location.source).toBe('gps');
      expect(found.location.signalDbm).toBe(-78);
      expect(found.location.carrier).toBe('中国移动');
      expect(found.location.lat).toBeCloseTo(30.2741, 3);
    }
  });

  it('非通讯录手机号拒绝查询；通讯录联系人可查已共享设备', () => {
    const owner = uid('dl_owner');
    const viewer = uid('dl_viewer');
    const stranger = uid('dl_stranger');
    const phone = '13900005678';
    reportDeviceLocation(owner, {
      deviceId: 'owner-phone', deviceName: '机主手机', phone,
      lat: 31.2304, lng: 121.4737, accuracy: 20, source: 'cell', carrier: '中国联通', signalDbm: -85,
    });
    const denied = lookupDeviceByPhone(stranger, phone);
    expect(denied.found).toBe(false);
    if (!denied.found) expect(denied.reason).toBe('not_contact');

    contactsService.add(viewer, { name: '机主', phones: [phone] });
    const allowed = lookupDeviceByPhone(viewer, phone);
    expect(allowed.found).toBe(true);
    if (allowed.found) expect(allowed.location.deviceName).toBe('机主手机');
  });

  it('关闭共享后不可查；设备不存在/无效手机号返回明确原因', () => {
    const owner = uid('dl_off');
    const viewer = uid('dl_off_viewer');
    const phone = '13700009999';
    reportDeviceLocation(owner, { deviceId: 'd2', phone, lat: 22.5, lng: 114.0, source: 'wifi' });
    contactsService.add(viewer, { name: '朋友', phones: [phone] });
    expect(lookupDeviceByPhone(viewer, phone).found).toBe(true);
    const off = setDeviceShareEnabled(owner, 'd2', false);
    expect(off.ok).toBe(true);
    const after = lookupDeviceByPhone(viewer, phone);
    expect(after.found).toBe(false);
    if (!after.found) expect(after.reason).toBe('not_shared');
    expect(setDeviceShareEnabled(owner, 'missing', false).ok).toBe(false);
    const bad = lookupDeviceByPhone(viewer, 'abc');
    expect(bad.found).toBe(false);
    if (!bad.found) expect(bad.reason).toBe('invalid_phone');
  });
});
