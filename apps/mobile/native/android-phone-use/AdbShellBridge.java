package com.yanzhi.mobile.phoneuse;

import android.content.Context;
import android.content.SharedPreferences;

/**
 * 远程控制 · ADB 截图通道（方案 B，2026-12-28）。
 * ------------------------------------------------------------------
 * 复用「手机操作 → 无线调试安全配对」得到的 App 自带 ADB 身份与配对凭据，
 * 通过已配对的无线调试端口执行 `screencap -p` 取原图字节流：
 *   - 不走 MediaProjection ⇒ 无系统投屏授权弹窗；
 *   - 不依赖无障碍服务 ⇒ 无障碍被 ROM 清掉时仍能出画面；
 *   - 前提：设置页完成过无线配对并连接（端口重启后可能变化，失败由调用方回退无障碍截图）。
 * 只允许固定命令 screencap，不接受外部传入命令。
 */
public final class AdbShellBridge {
    private static final String PREFS = "yz_phone_use";
    private static final String PAIRED_PUBLIC_KEY = "paired_public_key";
    private static final String WIRELESS_HOST = "wireless_host";
    private static final String WIRELESS_CONNECT_PORT = "wireless_connect_port";
    private static final int MAX_PNG_BYTES = 12 * 1024 * 1024;

    private AdbShellBridge() {}

    /** 是否已保存无线配对凭据（地址 + 端口 + 配对公钥）。连接是否仍有效以 screencap 实际成功为准 */
    public static boolean isReady(Context ctx) {
        try {
            SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            return !p.getString(PAIRED_PUBLIC_KEY, "").isEmpty()
                && !p.getString(WIRELESS_HOST, "").isEmpty()
                && portOf(p) > 0;
        } catch (Exception e) {
            return false;
        }
    }

    /** 执行 screencap -p，返回 PNG 字节；失败抛异常（调用方回退无障碍截图或停采集） */
    public static byte[] screencapPng(Context ctx) throws Exception {
        SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String pin = p.getString(PAIRED_PUBLIC_KEY, "");
        String host = p.getString(WIRELESS_HOST, "");
        int port = portOf(p);
        if (pin.isEmpty() || host.isEmpty() || port < 1) {
            throw new IllegalStateException("无线调试尚未完成配对");
        }
        AdbIdentity identity = AdbIdentity.loadOrCreate(ctx);
        return AdbWirelessClient.runShellBytes(host, port, identity, pin, "screencap -p", MAX_PNG_BYTES);
    }

    private static int portOf(SharedPreferences p) {
        try {
            return Integer.parseInt(p.getString(WIRELESS_CONNECT_PORT, "0").trim());
        } catch (Exception e) {
            return 0;
        }
    }
}
