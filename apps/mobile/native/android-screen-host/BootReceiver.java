package com.yanzhi.mobile.screenhost;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * 开机自启（手机被控端 P0）：设备重启后拉起言智主界面，让被控信令/中继常驻在线。
 * 不自动开始投屏（MediaProjection 仍需用户授权），只恢复应用进程与信令连接。
 */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        String action = intent.getAction();
        if (!Intent.ACTION_BOOT_COMPLETED.equals(action)
                && !"android.intent.action.QUICKBOOT_POWERON".equals(action)) {
            return;
        }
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
