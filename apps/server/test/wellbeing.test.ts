import { describe, expect, it } from 'vitest';
import {
  createBreakReminder,
  createAppNotification,
  getWellbeingPreferences,
  listAppNotifications,
  markAllAppNotificationsRead,
  saveWellbeingPreferences,
} from '../src/services/wellbeing-notifications';
import {
  addWeatherLocation,
  deriveWeatherAlerts,
  listWeatherLocations,
  parseBigDataCloudLocation,
  parseIpApiLocation,
  parseIpWhoLocation,
  parseNominatimLocation,
  removeWeatherLocation,
  setPrimaryWeatherLocation,
} from '../src/services/weather';
import {
  createManualTimeEntry,
  deleteTimeEntry,
  getTimeOverview,
  startTimeEntry,
  stopTimeEntry,
  updateTimeEntry,
} from '../src/services/time-tracking';

const seed = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
const userA = `wellbeing-a-${seed}`;
const userB = `wellbeing-b-${seed}`;

function dayBounds(base: number) {
  const start = new Date(base);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { from: start.getTime(), to: end.getTime() };
}

function payload(options: {
  id: string;
  max: number;
  min: number;
  rain?: number;
}) {
  return {
    location: {
      id: options.id,
      name: '杭州',
      admin1: '浙江',
      country: '中国',
      latitude: 30.29,
      longitude: 120.16,
      timezone: 'Asia/Shanghai',
      isPrimary: true,
    },
    current: {
      time: '2026-12-18T09:00',
      temperature: options.min + 2,
      apparentTemperature: options.min + 1,
      humidity: 60,
      windSpeed: 8,
      precipitation: 0,
      weatherCode: 0,
      condition: { label: '晴', icon: 'sunny' },
      isDay: true,
    },
    hourly: [],
    daily: [
      {
        date: '2026-12-18',
        temperatureMax: options.max,
        temperatureMin: options.min,
        weatherCode: 0,
        condition: { label: '晴', icon: 'sunny' },
        precipitationProbabilityMax: options.rain ?? 10,
        sunrise: '',
        sunset: '',
        windSpeedMax: 10,
      },
      {
        date: '2026-12-19',
        temperatureMax: options.max + 1,
        temperatureMin: options.min - (options.min > 0 ? 7 : 0),
        weatherCode: 2,
        condition: { label: '多云', icon: 'partly-cloudy' },
        precipitationProbabilityMax: 30,
        sunrise: '',
        sunset: '',
        windSpeedMax: 12,
      },
    ],
    fetchedAt: 1000,
    timezone: 'Asia/Shanghai',
  } as any;
}

describe('天气关注城市与温差提醒', () => {
  it('按用户保存多个城市，并保持一个主城市', () => {
    const first = addWeatherLocation(userA, {
      name: '杭州',
      admin1: '浙江',
      country: '中国',
      latitude: 30.29365,
      longitude: 120.16142,
      timezone: 'Asia/Shanghai',
    });
    const second = addWeatherLocation(userA, {
      name: '成都',
      admin1: '四川',
      country: '中国',
      latitude: 30.5728,
      longitude: 104.0668,
      timezone: 'Asia/Shanghai',
    });
    expect(first.isPrimary).toBe(true);
    expect(second.isPrimary).toBe(false);
    expect(setPrimaryWeatherLocation(userA, second.id)).toBe(true);
    expect(listWeatherLocations(userA).find((item) => item.id === second.id)?.isPrimary).toBe(true);
    expect(listWeatherLocations(userB)).toHaveLength(0);
    expect(removeWeatherLocation(userA, second.id)).toBe(true);
    expect(listWeatherLocations(userA)[0]?.isPrimary).toBe(true);
  });

  it('预报变化超过阈值时生成降温和升温提醒，并严格区分用户', () => {
    const previous = payload({ id: 'loc-1', max: 20, min: 12 });
    const colder = payload({ id: 'loc-1', max: 14, min: 7 });
    const alerts = deriveWeatherAlerts(previous, colder);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].kind).toBe('cool');
    expect(alerts[0].dedupeKey).toContain('2026-12-18');

    const warmer = deriveWeatherAlerts(
      payload({ id: 'loc-2', max: 12, min: 4 }),
      payload({ id: 'loc-2', max: 19, min: 10 }),
    );
    expect(warmer[0].kind).toBe('warm');
  });

  it('第一次拿到预报时也会比较明天与今天，提前提醒明显降温', () => {
    const alerts = deriveWeatherAlerts(
      null,
      payload({ id: 'loc-first', max: 18, min: 12 }),
    );
    expect(alerts).toHaveLength(1);
    expect(alerts[0].kind).toBe('cool');
    expect(alerts[0].body).toContain('比今天低');
  });
});

describe('天气自动定位解析', () => {
  it('兼容网络出口定位的两个提供方', () => {
    expect(parseIpWhoLocation({
      success: true,
      city: '杭州',
      region: '浙江',
      country: '中国',
      latitude: 30.29,
      longitude: 120.16,
      timezone: { id: 'Asia/Shanghai' },
    })).toMatchObject({
      name: '杭州',
      admin1: '浙江',
      country: '中国',
      latitude: 30.29,
      longitude: 120.16,
      timezone: 'Asia/Shanghai',
    });
    expect(parseIpApiLocation({
      city: '成都',
      region: '四川',
      country_name: '中国',
      latitude: 30.57,
      longitude: 104.07,
      timezone: 'Asia/Shanghai',
    })).toMatchObject({ name: '成都', admin1: '四川' });
    expect(parseIpWhoLocation({ success: false })).toBeNull();
  });

  it('设备授权坐标反查城市并保留请求坐标', () => {
    expect(parseBigDataCloudLocation({
      city: '上海',
      principalSubdivision: '上海市',
      countryName: '中国',
    }, 31.23, 121.47)).toMatchObject({
      name: '上海',
      admin1: '上海市',
      latitude: 31.23,
      longitude: 121.47,
    });
    expect(parseNominatimLocation({
      address: { town: '苏州', state: '江苏省', country: '中国' },
    }, 31.3, 120.6)).toMatchObject({
      name: '苏州',
      admin1: '江苏省',
    });
  });
});

describe('时间管理', () => {
  it('计时开始会结束上一段；停止后保留真实记录', () => {
    const base = new Date(2026, 11, 18, 9, 0).getTime();
    const first = startTimeEntry(userA, {
      activity: '写方案',
      category: 'focus-work',
      now: base,
    });
    const second = startTimeEntry(userA, {
      activity: '开会',
      category: 'business',
      now: base + 30 * 60_000,
    });
    const stopped = stopTimeEntry(userA, base + 50 * 60_000)!;
    expect(stopped.id).toBe(second.id);
    expect(stopped.durationMs).toBe(20 * 60_000);
    const overview = getTimeOverview(userA, {
      ...dayBounds(base),
      now: base + 50 * 60_000,
    });
    expect(overview.entries).toHaveLength(2);
    expect(overview.entries.find((item) => item.id === first.id)?.durationMs).toBe(30 * 60_000);
    expect(overview.totals.dayMs).toBe(50 * 60_000);
    expect(overview.active).toBeNull();
  });

  it('事后补记、编辑、删除与用户隔离', () => {
    const start = new Date(2026, 11, 18, 14, 0).getTime();
    const created = createManualTimeEntry(userA, {
      activity: '阅读',
      category: 'study',
      startedAt: start,
      durationMinutes: 45,
      note: '产品资料',
    });
    expect(created.endedAt).toBe(start + 45 * 60_000);
    const updated = updateTimeEntry(userA, created.id, {
      activity: '整理学习笔记',
      category: 'study',
      endedAt: start + 60 * 60_000,
    });
    expect(updated.durationMs).toBe(60 * 60_000);
    expect(getTimeOverview(userB, dayBounds(start)).entries).toHaveLength(0);
    expect(deleteTimeEntry(userB, created.id)).toBe(false);
    expect(deleteTimeEntry(userA, created.id)).toBe(true);
  });

  it('跨午夜记录按开始日期归属，不会在当天汇总里少算', () => {
    const crossUser = `wellbeing-cross-${seed}`;
    const start = new Date(2026, 11, 18, 23, 30).getTime();
    const created = createManualTimeEntry(crossUser, {
      activity: '收尾工作',
      category: 'focus-work',
      startedAt: start,
      durationMinutes: 45,
    });
    const day18 = getTimeOverview(crossUser, dayBounds(start));
    expect(day18.totals.dayMs).toBe(45 * 60_000);
    expect(day18.entries.some((item) => item.id === created.id)).toBe(true);
    const day19 = getTimeOverview(crossUser, dayBounds(start + 86_400_000));
    expect(day19.entries.some((item) => item.id === created.id)).toBe(false);
  });

  it('自定义分类原样保存并进入当天分类汇总', () => {
    const customUser = `wellbeing-custom-category-${seed}`;
    const base = new Date(2026, 11, 18, 10, 0).getTime();
    const started = startTimeEntry(customUser, {
      activity: '剪辑片头',
      category: '剪辑',
      now: base,
    });
    expect(started.category).toBe('剪辑');
    stopTimeEntry(customUser, base + 25 * 60_000);
    const overview = getTimeOverview(customUser, {
      ...dayBounds(base),
      now: base + 25 * 60_000,
    });
    expect(overview.entries[0]?.category).toBe('剪辑');
    expect(overview.totals.byCategory).toEqual([{ category: '剪辑', ms: 25 * 60_000 }]);
  });
});

describe('应用通知与休息提醒', () => {
  it('同一去重键只生成一次，全部已读按用户隔离', () => {
    const first = createAppNotification(userA, {
      kind: 'weather',
      title: '降温提醒',
      body: '明天降温 7°C。',
      dedupeKey: `weather:${seed}`,
    });
    const duplicate = createAppNotification(userA, {
      kind: 'weather',
      title: '降温提醒',
      body: '重复消息',
      dedupeKey: `weather:${seed}`,
    });
    expect(first).not.toBeNull();
    expect(duplicate).toBeNull();
    expect(markAllAppNotificationsRead(userA)).toBeGreaterThan(0);
    expect(listAppNotifications(userA).every((item) => item.readAt != null)).toBe(true);
    expect(listAppNotifications(userB)).toHaveLength(0);
  });

  it('关闭 AI 口吻时走本地文案，同一轮连续使用只提醒一次', async () => {
    saveWellbeingPreferences(userA, {
      enabled: true,
      remindAfterMinutes: 45,
      aiVariety: false,
    });
    expect(getWellbeingPreferences(userA).remindAfterMinutes).toBe(45);
    const first = await createBreakReminder(userA, {
      sessionId: `session-${seed}`,
      cycle: 0,
      activeMinutes: 45,
    });
    const duplicate = await createBreakReminder(userA, {
      sessionId: `session-${seed}`,
      cycle: 0,
      activeMinutes: 45,
    });
    expect(first?.kind).toBe('break');
    expect(first?.metadata.ai).toBe(false);
    expect(first?.actionQuery.tab).toBe('time');
    expect(duplicate).toBeNull();
  });

  it('自定义时间分类随偏好持久化并去重', () => {
    const saved = saveWellbeingPreferences(userA, {
      timeCategories: [
        { key: '剪辑', label: '剪辑', color: '#8b5cf6' },
        { key: '剪辑', label: '重复项', color: '#000000' },
        { key: 'bad', label: '', color: 'bad' },
      ],
    });
    expect(saved.timeCategories).toEqual([
      { key: '剪辑', label: '剪辑', color: '#8b5cf6' },
    ]);
    expect(getWellbeingPreferences(userA).timeCategories).toEqual(saved.timeCategories);
  });
});
