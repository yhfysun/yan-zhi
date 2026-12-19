import { Router, type Request } from 'express';
import { authMiddleware } from '../auth.js';
import {
  addWeatherLocation,
  checkWeatherAlerts,
  detectNetworkLocation,
  getWeatherOverview,
  listWeatherLocations,
  removeWeatherLocation,
  resolveWeatherLocationByCoords,
  searchWeatherLocations,
  setPrimaryWeatherLocation,
} from '../services/weather.js';
import {
  createManualTimeEntry,
  deleteTimeEntry,
  getTimeOverview,
  startTimeEntry,
  stopTimeEntry,
  updateTimeEntry,
} from '../services/time-tracking.js';
import {
  countUnreadAppNotifications,
  createBreakReminder,
  getWellbeingPreferences,
  listAppNotifications,
  markAllAppNotificationsRead,
  markAppNotificationRead,
  saveWellbeingPreferences,
} from '../services/wellbeing-notifications.js';

const router = Router();
router.use(authMiddleware);

function userIdOf(req: Request): string {
  const uid = req.user?.userId;
  if (!uid) throw new Error('未登录');
  return uid;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function sendError(res: any, error: unknown, status = 400): void {
  res.status(status).json({ ok: false, error: errorText(error) });
}

router.get('/weather/search', async (req, res) => {
  try {
    const q = String(req.query.q || '');
    const items = await searchWeatherLocations(q);
    res.json({ ok: true, data: { items } });
  } catch (error) {
    sendError(res, error, 502);
  }
});

router.get('/weather/locations', (req, res) => {
  try {
    res.json({ ok: true, data: { items: listWeatherLocations(userIdOf(req)) } });
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/weather/locate', async (req, res) => {
  try {
    const hasCoords = req.query.lat !== undefined || req.query.lon !== undefined;
    const location = hasCoords
      ? await resolveWeatherLocationByCoords(Number(req.query.lat), Number(req.query.lon))
      : await detectNetworkLocation();
    res.json({
      ok: true,
      data: {
        location,
        source: hasCoords ? 'device' : 'network',
      },
    });
  } catch (error) {
    sendError(res, error, 502);
  }
});

router.post('/weather/locations', (req, res) => {
  try {
    const item = addWeatherLocation(userIdOf(req), req.body || {});
    res.json({ ok: true, data: { item, items: listWeatherLocations(userIdOf(req)) } });
  } catch (error) {
    sendError(res, error);
  }
});

router.patch('/weather/locations/:id', (req, res) => {
  try {
    const ok = setPrimaryWeatherLocation(userIdOf(req), String(req.params.id || ''));
    if (!ok) {
      res.status(404).json({ ok: false, error: '城市不存在' });
      return;
    }
    res.json({ ok: true, data: { items: listWeatherLocations(userIdOf(req)) } });
  } catch (error) {
    sendError(res, error);
  }
});

router.delete('/weather/locations/:id', (req, res) => {
  try {
    const ok = removeWeatherLocation(userIdOf(req), String(req.params.id || ''));
    if (!ok) {
      res.status(404).json({ ok: false, error: '城市不存在' });
      return;
    }
    res.json({ ok: true, data: { items: listWeatherLocations(userIdOf(req)) } });
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/weather/overview', async (req, res) => {
  try {
    const payload = await getWeatherOverview(
      userIdOf(req),
      String(req.query.locationId || '') || undefined,
      { force: req.query.force === '1' },
    );
    res.json({ ok: true, data: payload });
  } catch (error) {
    sendError(res, error, 502);
  }
});

router.post('/weather/check', async (req, res) => {
  try {
    const result = await checkWeatherAlerts(userIdOf(req), {
      force: req.body?.force === true,
    });
    res.json({ ok: true, data: result });
  } catch (error) {
    sendError(res, error, 502);
  }
});

router.get('/notifications', (req, res) => {
  try {
    const userId = userIdOf(req);
    res.json({
      ok: true,
      data: {
        items: listAppNotifications(userId, Number(req.query.limit) || 40),
        unreadCount: countUnreadAppNotifications(userId),
      },
    });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/notifications/read-all', (req, res) => {
  try {
    const userId = userIdOf(req);
    const changed = markAllAppNotificationsRead(userId);
    res.json({ ok: true, data: { changed, unreadCount: 0 } });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/notifications/:id/read', (req, res) => {
  try {
    const userId = userIdOf(req);
    const changed = markAppNotificationRead(userId, String(req.params.id || ''));
    res.json({
      ok: true,
      data: {
        changed,
        unreadCount: countUnreadAppNotifications(userId),
      },
    });
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/preferences', (req, res) => {
  try {
    res.json({ ok: true, data: getWellbeingPreferences(userIdOf(req)) });
  } catch (error) {
    sendError(res, error);
  }
});

router.put('/preferences', (req, res) => {
  try {
    res.json({
      ok: true,
      data: saveWellbeingPreferences(userIdOf(req), req.body || {}),
    });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/break-reminder', async (req, res) => {
  try {
    const item = await createBreakReminder(userIdOf(req), req.body || {});
    res.json({ ok: true, data: { item } });
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/time/overview', (req, res) => {
  try {
    res.json({
      ok: true,
      data: getTimeOverview(userIdOf(req), {
        from: req.query.from,
        to: req.query.to,
        weekFrom: req.query.weekFrom,
        weekTo: req.query.weekTo,
        now: req.query.now,
      }),
    });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/time/start', (req, res) => {
  try {
    res.json({ ok: true, data: { item: startTimeEntry(userIdOf(req), req.body || {}) } });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/time/stop', (req, res) => {
  try {
    res.json({ ok: true, data: { item: stopTimeEntry(userIdOf(req)) } });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/time/entries', (req, res) => {
  try {
    res.json({ ok: true, data: { item: createManualTimeEntry(userIdOf(req), req.body || {}) } });
  } catch (error) {
    sendError(res, error);
  }
});

router.patch('/time/entries/:id', (req, res) => {
  try {
    res.json({
      ok: true,
      data: {
        item: updateTimeEntry(userIdOf(req), String(req.params.id || ''), req.body || {}),
      },
    });
  } catch (error) {
    sendError(res, error);
  }
});

router.delete('/time/entries/:id', (req, res) => {
  try {
    const ok = deleteTimeEntry(userIdOf(req), String(req.params.id || ''));
    if (!ok) {
      res.status(404).json({ ok: false, error: '时间记录不存在' });
      return;
    }
    res.json({ ok: true, data: { ok: true } });
  } catch (error) {
    sendError(res, error);
  }
});

export default router;
