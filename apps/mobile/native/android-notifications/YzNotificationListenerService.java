package com.yanzhi.mobile.notifications;

import android.app.Notification;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

import java.util.ArrayList;
import java.util.List;

/**
 * 系统通知采集服务（NotificationListenerService，2026-12-11，P1）。
 *
 * ★ 为什么必须原生：通知内容只有 NotificationListenerService 能拿到，WebView 无任何 API。
 * ★ 为什么只缓存不外发：后端地址 / 配对令牌由 JS 侧配置（可能随局域网切换），
 *   原生再存一份必然与 JS 漂移 —— 与 SmsForwardPlugin 同一取舍：原生只「拿」，网络交给 JS。
 * ★ 隐私：内容只在内存环形缓存里过一遍，不落盘、不写日志。
 */
public class YzNotificationListenerService extends NotificationListenerService {

    /** 环形缓存上限：JS 侧晚启动 / 上报失败时的兜底 */
    private static final int MAX_CACHE = 200;

    private static final ArrayList<NotificationItem> CACHE = new ArrayList<NotificationItem>();
    private static Listener listener;

    public interface Listener {
        void onNotification(NotificationItem item);
    }

    public static class NotificationItem {
        public String key = "";
        public String packageName = "";
        public String appName = "";
        public String title = "";
        public String body = "";
        public long postedAt;
        public boolean replyable;
    }

    public static synchronized void setListener(Listener l) {
        listener = l;
    }

    /** 取走并清空缓存（JS 侧批量上报用）。 */
    public static synchronized List<NotificationItem> drain() {
        List<NotificationItem> out = new ArrayList<NotificationItem>(CACHE);
        CACHE.clear();
        return out;
    }

    /** 只看不取（设置页展示「最近同步了什么」）。 */
    public static synchronized List<NotificationItem> peek() {
        return new ArrayList<NotificationItem>(CACHE);
    }

    public static synchronized void clear() {
        CACHE.clear();
    }

    @Override
    public void onListenerConnected() {
        super.onListenerConnected();
        // 连接建立后把当前在屏通知补一遍（服务重启 / 授权刚生效时不至于空着）
        try {
            StatusBarNotification[] active = getActiveNotifications();
            if (active != null) {
                for (StatusBarNotification sbn : active) {
                    handle(sbn);
                }
            }
        } catch (Exception ignored) {
            // 某些 ROM 在 onListenerConnected 早期会抛异常：忽略，等下一次 onNotificationPosted
        }
    }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        handle(sbn);
    }

    @Override
    public void onNotificationRemoved(StatusBarNotification sbn) {
        // 不处理：移除事件对「镜像到桌面」没有价值
    }

    private void handle(StatusBarNotification sbn) {
        if (sbn == null) return;
        Notification n = sbn.getNotification();
        if (n == null) return;

        NotificationItem item = new NotificationItem();
        item.key = sbn.getKey() == null ? "" : sbn.getKey();
        item.packageName = sbn.getPackageName() == null ? "" : sbn.getPackageName();
        item.postedAt = sbn.getPostTime();

        Bundle extras = n.extras;
        if (extras != null) {
            CharSequence t = extras.getCharSequence(Notification.EXTRA_TITLE);
            CharSequence b = extras.getCharSequence(Notification.EXTRA_TEXT);
            CharSequence big = extras.getCharSequence(Notification.EXTRA_BIG_TEXT);
            item.title = t == null ? "" : t.toString();
            // 大文本通知（长消息）EXTRA_TEXT 会被截断，优先用 EXTRA_BIG_TEXT
            item.body = (big != null && big.length() > 0) ? big.toString() : (b == null ? "" : b.toString());
        }
        item.replyable = hasRemoteInput(n);
        item.appName = resolveAppName(item.packageName);

        // 标题正文都空的（常驻进度条 / 音乐控制条）没有镜像价值
        if (item.title.length() == 0 && item.body.length() == 0) return;

        Listener l;
        synchronized (YzNotificationListenerService.class) {
            CACHE.add(item);
            while (CACHE.size() > MAX_CACHE) {
                CACHE.remove(0);
            }
            l = listener;
        }
        if (l != null) {
            try {
                l.onNotification(item);
            } catch (Exception ignored) {
                // JS 侧监听器异常不影响采集
            }
        }
    }

    /** 是否可回复：任一 action 带 RemoteInput 即视为可回复。 */
    private boolean hasRemoteInput(Notification n) {
        try {
            Notification.Action[] actions = n.actions;
            if (actions == null) return false;
            for (Notification.Action a : actions) {
                if (a != null && a.getRemoteInputs() != null && a.getRemoteInputs().length > 0) return true;
            }
        } catch (Exception ignored) {
            // 部分 ROM 的 action 反射取不到：按不可回复处理
        }
        return false;
    }

    private String resolveAppName(String pkg) {
        try {
            PackageManager pm = getPackageManager();
            ApplicationInfo ai = pm.getApplicationInfo(pkg, 0);
            CharSequence label = pm.getApplicationLabel(ai);
            return label == null ? pkg : label.toString();
        } catch (Exception e) {
            return pkg;
        }
    }
}
