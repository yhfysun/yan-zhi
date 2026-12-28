package com.yanzhi.mobile.webviewer;

import android.app.Activity;
import android.content.Intent;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * 应用内网页查看（2026-12-27）：学习档案「查看原文」等链接不再跳外部浏览器，
 * 而是在 App 内部打开 YzWebActivity（自带返回键 + 标题栏），返回后原页面状态不丢。
 */
@CapacitorPlugin(name = "YzWebViewer")
public class YzWebViewerPlugin extends Plugin {
    @PluginMethod
    public void open(PluginCall call) {
        String url = call.getString("url", "");
        String title = call.getString("title", "");
        String u = url == null ? "" : url.trim();
        if (u.isEmpty()) {
            call.reject("缺少链接地址");
            return;
        }
        if (!(u.startsWith("http://") || u.startsWith("https://"))) {
            call.reject("仅支持打开 http/https 网页");
            return;
        }
        try {
            Intent intent = new Intent(getContext(), YzWebActivity.class);
            intent.putExtra("url", u);
            intent.putExtra("title", title == null ? "" : title);
            Activity activity = getActivity();
            if (activity != null) {
                activity.startActivity(intent);
            } else {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(intent);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("打开应用内网页失败：" + (e.getMessage() == null ? "未知错误" : e.getMessage()));
        }
    }
}
