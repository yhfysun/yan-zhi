package com.yanzhi.mobile.notifications;

import android.content.Context;
import android.content.Intent;
import android.provider.Settings;

import androidx.core.app.NotificationManagerCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.List;

/**
 * 通知镜像插件（Android，2026-12-11，P1）。
 *
 * 通知使用权是「系统设置里手动授权」型权限 —— 没有运行时弹窗，所以这里：
 *   · checkPermission 返回结构化状态 + **明确 reason 文案**（不静默失败）；
 *   · openSettings 负责把用户送到正确的系统页（审批式引导，UI 侧据此显性化「未授权」）；
 *   · list() / drain() 暴露采集结果，onNotification 事件做实时推送。
 */
@CapacitorPlugin(name = "YzNotifications")
public class NotificationsPlugin extends Plugin {

    private boolean listening = false;

    private boolean isEnabled() {
        try {
            Context ctx = getContext();
            return NotificationManagerCompat.getEnabledListenerPackages(ctx).contains(ctx.getPackageName());
        } catch (Exception e) {
            return false;
        }
    }

    @PluginMethod
    public void checkPermission(PluginCall call) {
        boolean granted = isEnabled();
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        ret.put("state", granted ? "granted" : "denied");
        ret.put("reason", granted
                ? "已获得通知使用权"
                : "需要在系统设置中手动开启：设置 → 应用与通知 → 特殊应用权限 → 通知使用权 → 言智");
        call.resolve(ret);
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("opened", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("无法打开通知使用权设置页: " + e.getMessage());
        }
    }

    /** 开始监听（已授权才生效；未授权直接 reject，UI 侧据此提示去设置）。 */
    @PluginMethod
    public void start(PluginCall call) {
        if (!isEnabled()) {
            call.reject("尚未获得通知使用权，请先在系统设置中授权");
            return;
        }
        YzNotificationListenerService.setListener(new YzNotificationListenerService.Listener() {
            @Override
            public void onNotification(YzNotificationListenerService.NotificationItem item) {
                notifyListeners("notification", toJs(item));
            }
        });
        listening = true;
        JSObject ret = new JSObject();
        ret.put("listening", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        YzNotificationListenerService.setListener(null);
        listening = false;
        JSObject ret = new JSObject();
        ret.put("listening", false);
        call.resolve(ret);
    }

    /** 只看不取（设置页展示最近同步了什么）。 */
    @PluginMethod
    public void list(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("items", toJsArray(YzNotificationListenerService.peek()));
        call.resolve(ret);
    }

    /** 取走并清空（批量上报用）。 */
    @PluginMethod
    public void drain(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("items", toJsArray(YzNotificationListenerService.drain()));
        call.resolve(ret);
    }

    @PluginMethod
    public void clear(PluginCall call) {
        YzNotificationListenerService.clear();
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void isListening(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("listening", listening);
        call.resolve(ret);
    }

    private JSObject toJs(YzNotificationListenerService.NotificationItem it) {
        JSObject o = new JSObject();
        o.put("key", it.key);
        o.put("packageName", it.packageName);
        o.put("appName", it.appName);
        o.put("title", it.title);
        o.put("body", it.body);
        o.put("postedAt", it.postedAt);
        o.put("replyable", it.replyable);
        return o;
    }

    private JSArray toJsArray(List<YzNotificationListenerService.NotificationItem> items) {
        JSArray arr = new JSArray();
        for (YzNotificationListenerService.NotificationItem it : items) {
            arr.put(toJs(it));
        }
        return arr;
    }
}
