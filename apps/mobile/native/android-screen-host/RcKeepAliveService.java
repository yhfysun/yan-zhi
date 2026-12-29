package com.yanzhi.mobile.screenhost;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.ConnectivityManager;
import android.net.NetworkRequest;
import android.net.NetworkCapabilities;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import android.text.TextUtils;

/**
 * 被控端常驻待命前台服务（2026-12-27）。
 * ------------------------------------------------------------------
 * 息屏/锁屏/切后台后，没有前台服务的进程会被系统冻结甚至杀掉，JS 层的 host WS
 * 随之失联 —— 表象就是「手机一息屏远程控制就断开」。
 * 常驻一个 specialUse 前台服务 + 持有 PARTIAL_WAKE_LOCK：进程保持活跃，
 * WebSocket 息屏后仍能收到控制端的 stream.start，并拉起投屏采集。
 * 对齐主流远控工具（Samsung/林林同类做法：「常驻后台用于接收远程连接」specialUse FGS）。
 */
public class RcKeepAliveService extends Service {

    private static final String CHANNEL_ID = "yz_rc_keepalive";
    private static final int NOTIFICATION_ID = 0x5C4E02;
    private static final String ACC_SERVICE_CLASS = "com.yanzhi.mobile.phoneuse.YzAccessibilityService";
    private static final long ACC_HEAL_INTERVAL_MS = 15_000L;
    private static volatile boolean running = false;
    private PowerManager.WakeLock wakeLock;
    private WifiManager.WifiLock wifiLock;
    private ConnectivityManager connectivityManager;
    private ConnectivityManager.NetworkCallback cellularCallback;
    private Handler healHandler;
    private Runnable healRunnable;
    /** 无 WRITE_SECURE_SETTINGS（如无 SIM 的 MIUI）时只读检测，不每 15 秒反复写失败 */
    private boolean accessibilityWriteUnavailable = false;

    public static boolean isRunning() {
        return running;
    }

    /** 当前是否已开启我们的无障碍服务（仅读取，不需要写权限） */
    public static boolean isAccessibilityEnabled(Context ctx) {
        try {
            ComponentName cn = new ComponentName(ctx.getPackageName(), ACC_SERVICE_CLASS);
            String cur = Settings.Secure.getString(
                ctx.getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
            return cur != null && (cur.contains(cn.flattenToString()) || cur.contains(cn.flattenToShortString()));
        } catch (Exception e) {
            return false;
        }
    }

    /**
     * 写回无障碍服务开关（需 WRITE_SECURE_SETTINGS，adb 授予）。
     * ROM 在强停/更新/重启后会清掉无障碍绑定：只要宿主进程还活着，这里就把开关补回去，
     * 系统监听到 secure 设置变更会重新绑定 YzAccessibilityService。
     */
    public static boolean ensureAccessibility(Context ctx) {
        if (ctx == null) return false;
        try {
            ComponentName cn = new ComponentName(ctx.getPackageName(), ACC_SERVICE_CLASS);
            String flat = cn.flattenToString();
            String cur = Settings.Secure.getString(
                ctx.getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
            boolean listed = cur != null && (cur.contains(flat) || cur.contains(cn.flattenToShortString()));
            if (!listed) {
                String next = TextUtils.isEmpty(cur) ? flat : (cur + ":" + flat);
                boolean wrote = Settings.Secure.putString(
                    ctx.getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES, next);
                if (!wrote) return false;
            }
            int enabled = Settings.Secure.getInt(
                ctx.getContentResolver(), Settings.Secure.ACCESSIBILITY_ENABLED, 0);
            if (enabled != 1) {
                Settings.Secure.putInt(ctx.getContentResolver(), Settings.Secure.ACCESSIBILITY_ENABLED, 1);
            }
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    public static void start(Context ctx) {
        Intent intent = new Intent(ctx, RcKeepAliveService.class);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            ctx.startForegroundService(intent);
        } else {
            ctx.startService(intent);
        }
    }

    public static void stop(Context ctx) {
        ctx.stopService(new Intent(ctx, RcKeepAliveService.class));
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (running) return START_STICKY;
        try {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm != null) {
                NotificationChannel ch = new NotificationChannel(
                    CHANNEL_ID, "远程被控待命", NotificationManager.IMPORTANCE_LOW);
                ch.setShowBadge(false);
                ch.setDescription("保持后台连接，等待同账号设备发起远程控制");
                nm.createNotificationChannel(ch);
            }
            Notification notification = new Notification.Builder(this, CHANNEL_ID)
                .setContentTitle("言智远程被控待命中")
                .setContentText("保持后台连接，可被同账号设备远程控制；点按返回言智")
                .setSmallIcon(android.R.drawable.stat_sys_warning)
                .setOngoing(true)
                .setContentIntent(openAppPendingIntent())
                .build();
            if (Build.VERSION.SDK_INT >= 34) {
                startForeground(NOTIFICATION_ID, notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
        } catch (Exception e) {
            stopSelf();
            return START_NOT_STICKY;
        }
        running = true;
        accessibilityWriteUnavailable = false;
        startAccessibilityHeal();
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                PowerManager.WakeLock wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "yz:rc-keepalive");
                wl.setReferenceCounted(false);
                wl.acquire();
                wakeLock = wl;
                // ★ 只持 PARTIAL_WAKE_LOCK 保 CPU 不够：息屏后 ROM 会休眠 Wi-Fi，
                //   host WS（跑在 WebView JS 线程）随之断连 ⇒ 同账号设备列表显示离线。
                //   WIFI_MODE_FULL_LOW_LATENCY 让 Wi-Fi 在息屏待命期间保持连接；
                //   移动数据无公开 WifiLock 等价物，靠 specialUse 前台服务 + PARTIAL_WAKE_LOCK
                //   + 电池优化白名单/后台数据放行（见「允许后台运行 / 后台数据」）共同保活。
                int wifiLevel = Build.VERSION.SDK_INT >= 29
                    ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                    : WifiManager.WIFI_MODE_FULL;
                WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                if (wm != null) {
                    WifiManager.WifiLock wwl = wm.createWifiLock(wifiLevel, "yz:rc-keepalive-wifi");
                    wwl.setReferenceCounted(false);
                    wwl.acquire();
                    wifiLock = wwl;
                }
            }
        } catch (Exception ignored) { }
        // ★ 移动数据没有 WifiLock 等价物：申请一条常驻蜂窝 INTERNET 网络请求，
        //   避免 ROM 息屏后回收蜂窝数据连接（配合前台服务 + 电池优化/后台数据白名单）。
        try {
            connectivityManager = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (connectivityManager != null) {
                NetworkRequest cellularReq = new NetworkRequest.Builder()
                    .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    .addTransportType(NetworkCapabilities.TRANSPORT_CELLULAR)
                    .build();
                cellularCallback = new ConnectivityManager.NetworkCallback() { };
                connectivityManager.requestNetwork(cellularReq, cellularCallback);
            }
        } catch (Exception ignored) { }
        return START_STICKY;
    }

    private PendingIntent openAppPendingIntent() {
        try {
            Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
            if (launch == null) return null;
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
            return PendingIntent.getActivity(this, 0x5C4E02, launch, flags);
        } catch (Exception e) {
            return null;
        }
    }

    /** 常驻期间每 15 秒巡检一次无障碍开关：ROM 重置/强停后无需用户操作自动补回 */
    private void startAccessibilityHeal() {
        if (healHandler != null) return;
        healHandler = new Handler(Looper.getMainLooper());
        healRunnable = new Runnable() {
            @Override
            public void run() {
                try {
                    if (!isAccessibilityEnabled(RcKeepAliveService.this) && !accessibilityWriteUnavailable) {
                        if (!ensureAccessibility(RcKeepAliveService.this)) {
                            accessibilityWriteUnavailable = true;
                        }
                    }
                } catch (Exception ignored) { }
                if (healHandler != null) healHandler.postDelayed(this, ACC_HEAL_INTERVAL_MS);
            }
        };
        healHandler.post(healRunnable);
    }

    private void stopAccessibilityHeal() {
        if (healHandler != null) {
            try { healHandler.removeCallbacksAndMessages(null); } catch (Exception ignored) { }
            healHandler = null;
        }
        healRunnable = null;
    }

    @Override
    public void onDestroy() {
        running = false;
        stopAccessibilityHeal();
        try {
            if (connectivityManager != null && cellularCallback != null) {
                connectivityManager.unregisterNetworkCallback(cellularCallback);
            }
        } catch (Exception ignored) { }
        connectivityManager = null;
        cellularCallback = null;
        try {
            if (wifiLock != null && wifiLock.isHeld()) wifiLock.release();
        } catch (Exception ignored) { }
        wifiLock = null;
        try {
            if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        } catch (Exception ignored) { }
        wakeLock = null;
        super.onDestroy();
    }
}
