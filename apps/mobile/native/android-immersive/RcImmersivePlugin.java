package com.yanzhi.mobile.immersive;

import android.app.Activity;
import android.graphics.drawable.ColorDrawable;
import android.os.Build;
import android.util.TypedValue;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;

import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * 远控全屏（沉浸式）：隐藏状态栏与导航栏，边缘滑动可临时唤出。
 *
 * 为什么不用 @capacitor/status-bar：它只能隐藏状态栏，且为了一个开关多一个 npm 原生依赖；
 * 这里用本地插件（与短信插件同一套 apply-native-* 铺法，重建工程也不会丢）。
 *
 * 2026-10-27 追加（用户实测「横屏最右侧有白条、画面显示不全」）：
 *  - windowLayoutInDisplayCutoutMode=shortEdges：横屏时挖孔摄像头落在短边（左右），
 *    默认 DEFAULT 模式下系统会把窗口 letterbox 缩开 → 露出一条系统底色（白条）。
 *    shortEdges 允许内容延伸进短边挖孔区，窗口恢复满屏。
 *  - 边到边 + 窗口背景纯黑：远控画面是视频流，全屏黑底就是正确底色。
 *
 * 2026-12-27 追加（用户实测控制端「底部有黑条」）：
 *  - Capacitor 8 内置 SystemBars 插件会在 decor 上按 systemBars|displayCutout 设 padding，
 *    即使状态栏/导航栏已隐藏，挖孔区（顶部 128px）仍会作为 padding 留着 → WebView 永远少一截，
 *    远控画面被压扁并露出黑条。这里接管 decor 的 insets 监听：沉浸时 padding 归零，
 *    退出沉浸时按 Capacitor 原逻辑恢复安全区 padding。
 */
@CapacitorPlugin(name = "RcImmersive")
public class RcImmersivePlugin extends Plugin {
    private boolean immersiveOn = false;
    private boolean listenerInstalled = false;

    @PluginMethod
    public void set(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", Boolean.TRUE));
        final Activity activity = getActivity();
        if (activity == null) {
            call.resolve();
            return;
        }
        activity.runOnUiThread(() -> {
            Window window = activity.getWindow();
            View decor = window.getDecorView();
            if (!listenerInstalled) {
                installInsetsListener(decor);
                listenerInstalled = true;
            }
            // 挖孔屏：允许内容画进短边 cutout 区（横屏时挖孔在左右短边）
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                WindowManager.LayoutParams lp = window.getAttributes();
                lp.layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
                window.setAttributes(lp);
            }
            WindowCompat.setDecorFitsSystemWindows(window, false);
            WindowInsetsControllerCompat c = WindowCompat.getInsetsController(window, decor);
            if (c == null) return;
            immersiveOn = on;
            if (on) {
                window.setBackgroundDrawableResource(android.R.color.black);
                decor.setPadding(0, 0, 0, 0);
                c.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                c.hide(WindowInsetsCompat.Type.systemBars());
            } else {
                // 退出沉浸：恢复主题窗口底色（否则系统栏区域露出纯黑底、黑条）与浅色栏图标
                restoreWindowBackground(activity, window);
                c.show(WindowInsetsCompat.Type.systemBars());
                c.setAppearanceLightStatusBars(true);
                c.setAppearanceLightNavigationBars(true);
            }
            decor.requestApplyInsets();
        });
        call.resolve();
    }

    private void restoreWindowBackground(Activity activity, Window window) {
        TypedValue tv = new TypedValue();
        if (activity.getTheme().resolveAttribute(android.R.attr.windowBackground, tv, true)) {
            if (tv.type >= TypedValue.TYPE_FIRST_COLOR_INT && tv.type <= TypedValue.TYPE_LAST_COLOR_INT) {
                window.setBackgroundDrawable(new ColorDrawable(tv.data));
                return;
            }
            if (tv.resourceId != 0) {
                window.setBackgroundDrawableResource(tv.resourceId);
                return;
            }
        }
        window.setBackgroundDrawableResource(android.R.color.transparent);
    }

    private void installInsetsListener(View decor) {
        ViewCompat.setOnApplyWindowInsetsListener(decor, (v, insets) -> {
            Insets bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
            Activity activity = getActivity();
            WindowManager.LayoutParams attrs = activity != null
                ? activity.getWindow().getAttributes()
                : null;
            boolean keyboardOverlaysWebView = attrs != null
                && (attrs.softInputMode & WindowManager.LayoutParams.SOFT_INPUT_MASK_ADJUST)
                    == WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING;
            boolean keyboardVisible = !keyboardOverlaysWebView
                && insets.isVisible(WindowInsetsCompat.Type.ime());
            if (immersiveOn) {
                // 沉浸远控：四边都不留安全区（挖孔/系统栏都隐藏），仅键盘弹出时让出底部
                v.setPadding(0, 0, 0, keyboardVisible ? ime.bottom : 0);
            } else {
                v.setPadding(bars.left, bars.top, bars.right,
                    keyboardVisible ? ime.bottom : bars.bottom);
            }
            // 与 Capacitor SystemBars(css 模式) 一致：安全区交给 decor padding，WebView 侧清零
            WindowInsetsCompat.Builder b = new WindowInsetsCompat.Builder(insets)
                .setInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout(),
                    Insets.of(0, 0, 0, 0));
            if (keyboardOverlaysWebView) {
                b.setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE)
                    .setVisible(WindowInsetsCompat.Type.ime(), false);
            }
            return b.build();
        });
    }
}
