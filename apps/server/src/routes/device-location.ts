// 设备最近位置/信号上报与通讯录按手机号查位置（2026-12-27）。
// 只保存最近一次快照；仅共享开启且属于当前用户/通讯录联系人的设备可查。
import { Router } from 'express';
import { authMiddleware } from '../auth.js';
import {
  listMyDevices,
  lookupDeviceById,
  lookupDeviceByPhone,
  reportDeviceLocation,
  setDeviceShareEnabled,
} from '../services/device-location.js';

const router = Router();
router.use(authMiddleware);

function uid(req: { user?: { userId?: string } }): string {
  return req.user?.userId || 'local';
}

router.post('/report', (req, res) => {
  const r = reportDeviceLocation(uid(req), req.body || {});
  if (!r.ok) { res.status(400).json({ ok: false, error: r.error }); return; }
  res.json({ ok: true, data: r.data });
});

router.get('/devices', (req, res) => {
  res.json({ ok: true, data: listMyDevices(uid(req)) });
});

router.post('/share', (req, res) => {
  const body = req.body || {};
  const deviceId = String(body.deviceId || '');
  const enabled = body.enabled !== false;
  const r = setDeviceShareEnabled(uid(req), deviceId, enabled);
  if (!r.ok) { res.status(400).json({ ok: false, error: r.error }); return; }
  res.json({ ok: true, data: r.data });
});

router.get('/lookup', (req, res) => {
  const phone = String(req.query.phone || '').trim();
  const deviceId = String(req.query.deviceId || '').trim();
  if (!phone && !deviceId) {
    res.status(400).json({ ok: false, error: '请提供 phone 或 deviceId' });
    return;
  }
  const r = phone ? lookupDeviceByPhone(uid(req), phone) : lookupDeviceById(uid(req), deviceId);
  res.json({ ok: true, data: r });
});

export default router;
