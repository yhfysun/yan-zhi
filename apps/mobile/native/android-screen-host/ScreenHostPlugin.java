package com.yanzhi.mobile.screenhost;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.media.projection.MediaProjectionConfig;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import android.widget.Toast;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.yanzhi.mobile.phoneuse.AdbShellBridge;
import com.yanzhi.mobile.phoneuse.YzAccessibilityService;

/**
 * 手机被控端 · 屏幕采集桥（2026-12-26 手机控手机）。
 * ------------------------------------------------------------------
 * 被控角色原先只有桌面端（Electron getDisplayMedia / C# 代理）。本插件把
 * MediaProjection 采集搬进言智 App：start() 走系统投屏授权 → ScreenHostService
 * 前台服务持续出 JPEG 帧 → 'frame' 事件推给 JS 桥接层（useRcHostSignaling 的
 * android 分支）→ 原样走 remote-control 的 host WS 二进制帧通道发给控制端。
 *
 * ★ 授权语义（安卓硬规则，不可绕过）：每一次 MediaProjection token 都对应
 *   一次系统「立即开始共享？」弹窗；会话结束即作废，重连必须重新弹。
 *   JS 侧的「允许配对」确认弹窗在应用内先行，系统授权是第二道闸，两道都存在。
 * ★ 帧率/画质档由控制端 set.quality 透传（start/config），服务内自限流。
 */
@CapacitorPlugin(name = "ScreenHost")
public class ScreenHostPlugin extends Plugin {

    /** 系统授权结果：进程内有效（Activity 被杀即失效），只在本插件与 Service 间传递 */
    private Intent pendingResult;
    private PluginCall pendingStart;

    @PluginMethod
    public void status(PluginCall call) {
        JSObject out = new JSObject();
        out.put("api", Build.VERSION.SDK_INT);
        out.put("capturing", ScreenHostService.isRunning());
        out.put("a11y", canUseA11y());
        out.put("adb", canUseAdb());
        out.put("authorized", pendingResult != null || canUseAdb() || canUseA11y());
        call.resolve(out);
    }

    /** 无障碍通道能不能直接截图（Android 11+ 且无障碍服务已连接）——能就不用走 MediaProjection 弹窗 */
    private boolean canUseA11y() {
        if (Build.VERSION.SDK_INT < 30) return false;
        YzAccessibilityService acc = YzAccessibilityService.getInstance();
        return acc != null && acc.supportsScreenShot();
    }

    /** 是否已完成无线调试安全配对（ADB 截图通道就绪；实际连通性由采集失败自动回退兜底） */
    private boolean canUseAdb() {
        try {
            return AdbShellBridge.isReady(getContext());
        } catch (Exception e) {
            return false;
        }
    }

    /**
     * start({ fps?, quality?, maxWidth? })
     * ① 已在采集 → 只调档；
     * ② 无线调试已配对 → ADB screencap（无系统弹窗、不依赖无障碍）；
     * ③ 无障碍在线 → 无障碍截图（无系统弹窗、无单应用/整屏选择）；
     * ④ 否则 → 拉起系统投屏授权；已授权（同一被控会话内）→ 直接起服务。
     */
    @PluginMethod
    public void start(PluginCall call) {
        int fps = clamp(call.getInt("fps", 10), 1, 30);
        int quality = clamp(call.getInt("quality", 60), 20, 95);
        int maxWidth = clamp(call.getInt("maxWidth", 1280), 320, 3840);
        if (ScreenHostService.isRunning()) {
            ScreenHostService.startAccessibility(getContext(), fps, quality, maxWidth);
            JSObject out = new JSObject();
            out.put("ok", true);
            out.put("fps", fps);
            out.put("quality", quality);
            out.put("maxWidth", maxWidth);
            call.resolve(out);
            return;
        }
        if (canUseAdb()) {
            prepareWakeUnlock(call.getString("pin", ""), call.getString("pattern", ""));
            launchCaptureService(call, "adb", fps, quality, maxWidth);
            return;
        }
        if (canUseA11y()) {
            prepareWakeUnlock(call.getString("pin", ""), call.getString("pattern", ""));
            launchCaptureService(call, "a11y", fps, quality, maxWidth);
            return;
        }
        if (pendingResult == null) {
            if (pendingStart != null && pendingStart.getCallbackId() != null) {
                pendingStart.reject("上一次投屏授权还没完成", "BUSY");
            }
            pendingStart = call;
            // 暂存本次请求的画质档，授权回来后生效
            pendingFps = fps;
            pendingQuality = quality;
            pendingMaxWidth = maxWidth;
            Boolean auto = call.getBoolean("autoApprove", Boolean.TRUE);
            pendingAutoApprove = auto == null || auto;
            requestProjectionConsent(call, call.getString("pin", ""), call.getString("pattern", ""));
            return;
        }
        launchService(call, fps, quality, maxWidth);
    }

    /**
     * 非投屏通道启动前：熄屏/锁屏时唤醒并用本机保存的锁屏密码/图案解锁。
     * 原理与林林一致：无障碍手势上滑 + 输入保存的密码，不需要用户在手机上确认。
     */
    private void prepareWakeUnlock(String pin, String pattern) {
        wakeScreenForConsent();
        try {
            KeyguardManager km = (KeyguardManager) getContext().getSystemService(Context.KEYGUARD_SERVICE);
            YzAccessibilityService acc = YzAccessibilityService.getInstance();
            if (km != null && km.isKeyguardLocked() && acc != null) {
                final String pwd = pin == null ? "" : pin;
                final String pat = pattern == null ? "" : pattern;
                new Thread(() -> {
                    try { acc.unlock(pwd, pat); } catch (Exception ignored) { }
                }, "yz-rc-unlock").start();
            }
        } catch (Exception ignored) { }
    }

    /** 无障碍截图 / ADB 截图模式启动：免系统授权弹窗，直接出帧 */
    private void launchCaptureService(PluginCall call, String mode, int fps, int quality, int maxWidth) {
        if ("adb".equals(mode)) {
            ScreenHostService.startAdb(getContext(), fps, quality, maxWidth);
        } else {
            ScreenHostService.startAccessibility(getContext(), fps, quality, maxWidth);
        }
        attachSinks();
        JSObject out = new JSObject();
        out.put("ok", true);
        out.put("fps", fps);
        out.put("quality", quality);
        out.put("maxWidth", maxWidth);
        out.put("mode", mode);
        call.resolve(out);
    }

    /** 帧出口挂接：Service 通过静态回调把 JPEG base64 递回来 */
    private void attachSinks() {
        ScreenHostService.frameSink = (b64, w, h, screenW, screenH, ts) -> {
            JSObject ev = new JSObject();
            ev.put("b64", b64);
            ev.put("w", w);
            ev.put("h", h);
            ev.put("screenW", screenW);
            ev.put("screenH", screenH);
            ev.put("ts", ts);
            notifyListeners("frame", ev);
        };
        ScreenHostService.stoppedSink = () -> {
            // 系统弹条「停止共享」/ 无障碍断开 / 服务被杀：授权作废，下次重连重新选择采集通道
            pendingResult = null;
            JSObject ev = new JSObject();
            ev.put("reason", "projection-stopped");
            notifyListeners("stopped", ev);
        };
    }

    /** 是否自动通过系统投屏授权弹窗（被连·本机页可关；默认开） */
    private boolean pendingAutoApprove = true;

    /**
     * 拉起系统投屏授权弹窗前先处理熄屏/锁屏：
     * 熄屏时系统授权 Activity 虽然会被拉起，但屏幕是黑的，用户看不到弹窗，控制端一直黑屏；
     * 锁屏时先用无障碍层自动上滑 / 输入被控端本机保存的锁屏密码解锁，再弹授权。
     */
    private void requestProjectionConsent(PluginCall call, String pin, String pattern) {
        wakeScreenForConsent();
        KeyguardManager km = (KeyguardManager) getContext().getSystemService(Context.KEYGUARD_SERVICE);
        YzAccessibilityService acc = YzAccessibilityService.getInstance();
        if (km != null && km.isKeyguardLocked() && acc != null) {
            final String pwd = pin == null ? "" : pin;
            final String pat = pattern == null ? "" : pattern;
            new Thread(() -> {
                try {
                    acc.unlock(pwd, pat);
                } catch (Exception ignored) { }
                if (getActivity() != null) {
                    getActivity().runOnUiThread(() -> launchProjectionConsent(call));
                }
            }, "yz-rc-wake-unlock").start();
            return;
        }
        launchProjectionConsent(call);
    }

    private void launchProjectionConsent(PluginCall call) {
        MediaProjectionManager mgr =
            (MediaProjectionManager) getContext().getSystemService(Context.MEDIA_PROJECTION_SERVICE);
        // Android 14+ 默认弹「单个应用 / 整个屏幕」应用选择器：被控端只做整屏镜像，
        // 显式声明 DefaultDisplay 配置可让系统直接弹经典整屏授权弹窗（不再出现单选应用）。
        Intent consent = Build.VERSION.SDK_INT >= 34
            ? mgr.createScreenCaptureIntent(MediaProjectionConfig.createConfigForDefaultDisplay())
            : mgr.createScreenCaptureIntent();
        startActivityForResult(call, consent, "projectionResult");
        // 同账号直控免操作：由被控端已开启的无障碍服务自动点击系统授权弹窗的「Start now / 立即开始」
        if (pendingAutoApprove) {
            final YzAccessibilityService acc = YzAccessibilityService.getInstance();
            if (acc != null) {
                new Thread(() -> acc.autoApproveProjectionDialog(8000), "yz-rc-auto-approve").start();
            }
        }
        // 授权兜底引导：1.8s 后仍未通过（无无障碍/自动点击失败）→ Toast + consent-pending 事件
        new Handler(Looper.getMainLooper()).postDelayed(() -> {
            if (pendingStart == null || pendingResult != null) return;
            try {
                Toast.makeText(getContext(), "请在被控手机上点「立即开始 / 允许」完成投屏授权", Toast.LENGTH_LONG).show();
            } catch (Exception ignored) { }
            JSObject ev = new JSObject();
            ev.put("message", "请在被控手机上点「立即开始 / 允许」完成投屏授权");
            notifyListeners("consent-pending", ev);
        }, 1800);
    }

    /** 后台保活引导：打开系统「忽略电池优化」授权页（Android 原生不支持静默设置） */
    @PluginMethod
    public void openBatterySettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
            intent.setData(Uri.parse("package:" + getContext().getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject out = new JSObject();
            out.put("ok", true);
            call.resolve(out);
        } catch (Exception e) {
            try {
                Intent fallback = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                fallback.setData(Uri.parse("package:" + getContext().getPackageName()));
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(fallback);
                JSObject out = new JSObject();
                out.put("ok", true);
                out.put("fallback", true);
                call.resolve(out);
            } catch (Exception ex) {
                call.reject("无法打开电池优化设置：" + ex.getMessage());
            }
        }
    }

    private void wakeScreenForConsent() {
        try {
            PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
            if (pm == null || pm.isInteractive()) return;
            PowerManager.WakeLock wl = pm.newWakeLock(
                PowerManager.SCREEN_BRIGHT_WAKE_LOCK | PowerManager.ACQUIRE_CAUSES_WAKEUP, "yz:rc-consent");
            wl.setReferenceCounted(false);
            wl.acquire(10000);
        } catch (Exception ignored) { }
    }

    private int pendingFps = 10;
    private int pendingQuality = 60;
    private int pendingMaxWidth = 1280;

    @ActivityCallback
    private void projectionResult(PluginCall call, ActivityResult activityResult) {
        PluginCall pending = pendingStart;
        pendingStart = null;
        if (pending == null) return;
        if (activityResult.getResultCode() != Activity.RESULT_OK || activityResult.getData() == null) {
            pendingResult = null;
            pending.reject("用户取消了系统投屏授权", "DENIED");
            return;
        }
        pendingResult = activityResult.getData();
        launchService(pending, pendingFps, pendingQuality, pendingMaxWidth);
    }

    private void launchService(PluginCall call, int fps, int quality, int maxWidth) {
        if (pendingResult == null) {
            call.reject("尚未获得系统投屏授权", "DENIED");
            return;
        }
        ScreenHostService.start(getContext(), pendingResult, fps, quality, maxWidth);
        attachSinks();
        JSObject out = new JSObject();
        out.put("ok", true);
        out.put("fps", fps);
        out.put("quality", quality);
        out.put("maxWidth", maxWidth);
        call.resolve(out);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        ScreenHostService.stop(getContext());
        pendingResult = null;
        if (pendingStart != null) {
            pendingStart.reject("采集已取消", "STOPPED");
            pendingStart = null;
        }
        JSObject out = new JSObject();
        out.put("ok", true);
        call.resolve(out);
    }

    /** 会话中途调档（set.quality 降级/升档），不重新弹系统授权 */
    @PluginMethod
    public void config(PluginCall call) {
        int fps = clamp(call.getInt("fps", 10), 1, 30);
        int quality = clamp(call.getInt("quality", 60), 20, 95);
        ScreenHostService.config(fps, quality);
        JSObject out = new JSObject();
        out.put("ok", true);
        call.resolve(out);
    }

    private static int clamp(int v, int lo, int hi) {
        return Math.max(lo, Math.min(hi, v));
    }
}
