package com.yanzhi.mobile.screenhost;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.PowerManager;
import android.provider.Settings;
import android.text.TextUtils;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * 被控端常驻保活 + 权限自愈桥（2026-12-27）。
 * - start/stop：启停 RcKeepAliveService（息屏后保持 host WS 在线）
 * - ensureAccessibility：用 WRITE_SECURE_SETTINGS（adb 授予）自动写回无障碍服务开关，
 *   避免系统更新/清后台后「无障碍又变成未连接」
 * - requestBatteryExempt：引导加入电池优化白名单
 */
@CapacitorPlugin(name = "RcKeepAlive")
public class RcKeepAlivePlugin extends Plugin {

    private static final String ACC_SERVICE_CLASS = "com.yanzhi.mobile.phoneuse.YzAccessibilityService";

    @PluginMethod
    public void start(PluginCall call) {
        RcKeepAliveService.start(getContext());
        JSObject out = new JSObject();
        out.put("ok", true);
        out.put("running", RcKeepAliveService.isRunning());
        call.resolve(out);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        RcKeepAliveService.stop(getContext());
        JSObject out = new JSObject();
        out.put("ok", true);
        call.resolve(out);
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject out = new JSObject();
        out.put("running", RcKeepAliveService.isRunning());
        out.put("batteryExempt", isIgnoringBattery(getContext()));
        out.put("accessibility", accessibilityEnabled(getContext()));
        call.resolve(out);
    }

    /** 申请忽略电池优化（系统弹窗，一次授权后息屏/后台不被省电冻结） */
    @PluginMethod
    public void requestBatteryExempt(PluginCall call) {
        JSObject out = new JSObject();
        try {
            if (isIgnoringBattery(getContext())) {
                out.put("ok", true);
                out.put("already", true);
                call.resolve(out);
                return;
            }
            Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
            i.setData(Uri.parse("package:" + getContext().getPackageName()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            out.put("ok", true);
            out.put("opened", true);
        } catch (Exception e) {
            try {
                Intent fb = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:" + getContext().getPackageName()));
                fb.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(fb);
                out.put("ok", true);
                out.put("fallback", true);
            } catch (Exception ex) {
                out.put("ok", false);
                out.put("message", String.valueOf(ex.getMessage()));
            }
        }
        call.resolve(out);
    }

    /**
     * 自动开启/修复无障碍服务（需 adb 授予 WRITE_SECURE_SETTINGS）。
     * 返回 enabled=true 表示当前已开启（无需用户再进设置手动点）。
     */
    @PluginMethod
    public void ensureAccessibility(PluginCall call) {
        JSObject out = new JSObject();
        Context ctx = getContext();
        boolean ok = RcKeepAliveService.ensureAccessibility(ctx);
        out.put("ok", ok);
        out.put("enabled", RcKeepAliveService.isAccessibilityEnabled(ctx));
        if (!ok) out.put("message", "系统拒绝写入无障碍设置（缺少 WRITE_SECURE_SETTINGS）");
        call.resolve(out);
    }

    private static boolean isIgnoringBattery(Context ctx) {
        try {
            PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
            return pm != null && pm.isIgnoringBatteryOptimizations(ctx.getPackageName());
        } catch (Exception e) {
            return false;
        }
    }

    private static boolean accessibilityEnabled(Context ctx) {
        try {
            ComponentName cn = new ComponentName(ctx.getPackageName(), ACC_SERVICE_CLASS);
            String cur = Settings.Secure.getString(ctx.getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
            return cur != null && (cur.contains(cn.flattenToString()) || cur.contains(cn.flattenToShortString()));
        } catch (Exception e) {
            return false;
        }
    }
}
