package com.yanzhi.mobile.screenhost;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * 开机自启 / 覆盖安装自愈（手机被控端 P0）：
 * - 重启后拉起言智主界面，让被控信令/中继常驻在线，并补回被 ROM 清掉的无障碍开关；
 * - 覆盖安装（MY_PACKAGE_REPLACED）后立即补回无障碍 + 拉起常驻待命服务，
 *   不必等用户手动打开 App。
 * 不自动开始投屏（MediaProjection 仍需系统授权），只恢复应用进程、信令连接与无障碍。
 */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        String action = intent.getAction();
        boolean boot = Intent.ACTION_BOOT_COMPLETED.equals(action)
                || "android.intent.action.QUICKBOOT_POWERON".equals(action);
        boolean replaced = Intent.ACTION_MY_PACKAGE_REPLACED.equals(action);
        if (!boot && !replaced) return;

        // 先补无障碍开关（需 WRITE_SECURE_SETTINGS；没有权限时静默失败）
        try {
            RcKeepAliveService.ensureAccessibility(context);
        } catch (Exception ignored) { }

        // 拉起常驻待命前台服务（部分 ROM 限制后台启动 FGS，失败不影响后面拉起界面）
        try {
            RcKeepAliveService.start(context);
        } catch (Exception ignored) { }

        // 覆盖安装后无需强拉界面也能保活；开机场景拉起界面恢复 WS 与用户状态
        if (boot) {
            try {
                Intent launch = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
                if (launch != null) {
                    launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    context.startActivity(launch);
                }
            } catch (Exception ignored) {
                // 部分 ROM 禁止后台启动 Activity：静默失败，不崩溃
            }
        }
    }
}
