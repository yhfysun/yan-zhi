package com.yanzhi.mobile.phoneuse;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.app.KeyguardManager;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Path;
import android.graphics.Rect;
import android.hardware.HardwareBuffer;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.util.DisplayMetrics;
import android.view.Display;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * 言智手机操作的无障碍执行面。
 *
 * 只观察当前活动窗口，按需保存一份控件 ref。所有动作都在原生层重新校验敏感目标，
 * 不信任模型参数。系统权限/安装器/设置和言智自身页面直接阻断。
 */
public class YzAccessibilityService extends AccessibilityService {
    private static volatile YzAccessibilityService instance;

    private static final Set<String> BLOCKED_PACKAGES = new HashSet<>(Arrays.asList(
        "com.yanzhi.mobile",
        "com.android.systemui",
        "com.android.settings",
        "com.google.android.settings",
        "com.android.permissioncontroller",
        "com.google.android.permissioncontroller",
        "com.android.packageinstaller",
        "com.google.android.packageinstaller",
        "com.android.intentresolver",
        "com.google.android.documentsui",
        "android"
    ));

    private static final String[] SENSITIVE_TERMS = new String[] {
        "支付", "付款", "确认支付", "立即支付", "提交订单", "下单", "转账", "汇款",
        "红包", "密码", "验证码", "登录", "注册", "授权", "面容", "指纹", "银行卡",
        "余额", "扣款", "免密",
        "password", "passcode", "verification", "one-time", "otp", "pay now",
        "payment", "purchase", "checkout", "transfer", "login", "sign in",
        "authorize", "bank card", "credit card"
    };

    private final Map<String, AccessibilityNodeInfo> nodes = new LinkedHashMap<>();
    private long revisionCounter = 0;
    private String revision = "";
    private volatile String lastPackage = "";
    private volatile String lastTitle = "";

    public static YzAccessibilityService getInstance() {
        return instance;
    }

    // ---- 无障碍截图（Android 11+ takeScreenshot）：免 MediaProjection 系统授权弹窗 ----
    public interface ShotCallback {
        void onShot(Bitmap bmp, String error);
    }

    /** 系统最低间隔约 333ms，这里留 10ms 余量避免踩 ERROR_TAKE_SCREENSHOT_INTERVAL_TIME_SHORT */
    private static final long SHOT_MIN_INTERVAL_MS = 345L;
    private final Object shotLock = new Object();
    private boolean shotInFlight = false;
    private long lastShotStartAt = 0L;

    public boolean supportsScreenShot() {
        return Build.VERSION.SDK_INT >= 30;
    }

    /**
     * 异步截一帧整屏（无障碍通道，无需用户确认）。回调可能在主线程触发。
     * 失败（过频/正在截/版本低/系统拒绝）时 bmp 为 null，error 给出原因。
     */
    public void captureScreen(final ShotCallback cb) {
        if (cb == null) return;
        if (Build.VERSION.SDK_INT < 30) {
            cb.onShot(null, "unsupported");
            return;
        }
        synchronized (shotLock) {
            if (shotInFlight) {
                cb.onShot(null, "busy");
                return;
            }
            long now = System.currentTimeMillis();
            if (now - lastShotStartAt < SHOT_MIN_INTERVAL_MS) {
                cb.onShot(null, "interval");
                return;
            }
            shotInFlight = true;
            lastShotStartAt = now;
        }
        Runnable request = new Runnable() {
            @Override
            public void run() {
                try {
                    takeScreenshot(Display.DEFAULT_DISPLAY, getMainExecutor(),
                        new TakeScreenshotCallback() {
                            @Override
                            public void onSuccess(ScreenshotResult result) {
                                Bitmap copy = null;
                                HardwareBuffer hb = result.getHardwareBuffer();
                                try {
                                    Bitmap hw = Bitmap.wrapHardwareBuffer(hb, result.getColorSpace());
                                    if (hw != null) copy = hw.copy(Bitmap.Config.ARGB_8888, false);
                                } catch (Exception ignored) {
                                } finally {
                                    try {
                                        if (hb != null) hb.close();
                                    } catch (Exception ignored) {
                                    }
                                    synchronized (shotLock) { shotInFlight = false; }
                                }
                                cb.onShot(copy, copy == null ? "empty" : null);
                            }

                            @Override
                            public void onFailure(int errorCode) {
                                synchronized (shotLock) { shotInFlight = false; }
                                cb.onShot(null, "err" + errorCode);
                            }
                        });
                } catch (Exception e) {
                    synchronized (shotLock) { shotInFlight = false; }
                    cb.onShot(null, String.valueOf(e.getMessage()));
                }
            }
        };
        if (Looper.myLooper() == Looper.getMainLooper()) {
            request.run();
        } else {
            new Handler(Looper.getMainLooper()).post(request);
        }
    }

    public static boolean isBlockedPackage(String packageName) {
        if (packageName == null) return false;
        for (String blocked : BLOCKED_PACKAGES) {
            if (packageName.equals(blocked) || packageName.startsWith(blocked + ".")) return true;
        }
        return false;
    }

    public String getLastPackage() {
        return lastPackage;
    }

    public String getLastTitle() {
        return lastTitle;
    }

    @Override
    protected void onServiceConnected() {
        super.onServiceConnected();
        instance = this;
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (event == null) return;
        CharSequence pkg = event.getPackageName();
        if (pkg != null) lastPackage = pkg.toString();
        CharSequence cls = event.getClassName();
        if (cls != null) lastTitle = cls.toString();
    }

    @Override
    public void onInterrupt() {
        clearSnapshot();
    }

    @Override
    public void onDestroy() {
        clearSnapshot();
        if (instance == this) instance = null;
        super.onDestroy();
    }

    public void clearSnapshot() {
        nodes.clear();
        revisionCounter += 1;
        revision = lastPackage + ":" + revisionCounter + ":cleared";
    }

    public JSONObject observe(int maxNodes) {
        return observe(maxNodes, -1);
    }

    public JSONObject observe(int maxNodes, int displayId) {
        int limit = Math.max(20, Math.min(400, maxNodes));
        AccessibilityNodeInfo root = displayId >= 0 ? getDisplayRoot(displayId) : getRootInActiveWindow();
        if (root == null) {
            return snapshotBlocked(displayId >= 0
                ? "后台虚拟屏没有可读取窗口，请先确认 App 已打开"
                : "无法读取当前窗口，请确认手机已解锁并重试");
        }

        String packageName = text(root.getPackageName());
        String title = text(root.getClassName());
        lastPackage = packageName;
        lastTitle = title;
        if (isBlockedPackage(packageName)) {
            return snapshotBlocked("当前页面属于系统敏感页面或言智自身，禁止自动操作");
        }

        clearNodesOnly();
        JSONArray outNodes = new JSONArray();
        ArrayDeque<NodeDepth> queue = new ArrayDeque<>();
        queue.add(new NodeDepth(root, 0));
        boolean truncated = false;
        int visited = 0;
        while (!queue.isEmpty()) {
            NodeDepth current = queue.removeFirst();
            if (current.depth > 24 || visited >= 1200) {
                truncated = true;
                break;
            }
            AccessibilityNodeInfo node = current.node;
            visited += 1;
            if (isUseful(node) && node.isVisibleToUser()) {
                String ref = "n" + (outNodes.length() + 1);
                nodes.put(ref, node);
                outNodes.put(toJsonNode(ref, node));
                if (outNodes.length() >= limit) {
                    truncated = true;
                    break;
                }
            }
            for (int i = 0; i < node.getChildCount(); i++) {
                AccessibilityNodeInfo child = node.getChild(i);
                if (child != null) queue.add(new NodeDepth(child, current.depth + 1));
            }
        }

        revisionCounter += 1;
        revision = packageName + ":" + revisionCounter;
        JSONObject out = new JSONObject();
        try {
            out.put("packageName", packageName);
            out.put("windowTitle", title);
            out.put("revision", revision);
            out.put("capturedAt", System.currentTimeMillis());
            out.put("blocked", false);
            out.put("blockedReason", "");
            out.put("nodes", outNodes);
            out.put("truncated", truncated);
        } catch (Exception ignored) {
            return snapshotBlocked("读取页面结构失败");
        }
        return out;
    }

    public JSONObject tap(String ref, Double x, Double y) {
        return tap(ref, x, y, -1);
    }

    public JSONObject tap(String ref, Double x, Double y, int displayId) {
        AccessibilityNodeInfo root = displayId >= 0 ? getDisplayRoot(displayId) : getRootInActiveWindow();
        if (root == null) return fail("当前没有可操作窗口");
        String packageName = text(root.getPackageName());
        if (isBlockedPackage(packageName)) return fail("当前页面禁止自动点击");

        if (ref != null && !ref.trim().isEmpty()) {
            AccessibilityNodeInfo node = nodes.get(ref.trim());
            if (node == null) return fail("控件 ref 已失效，请重新 phone_observe");
            if (isSensitiveNode(node)) return fail("目标属于密码、登录、验证码或支付等敏感操作，请交还用户");
            if (node.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
                return ok("已点击 " + ref.trim());
            }
            Rect bounds = new Rect();
            node.getBoundsInScreen(bounds);
            if (tapAt(bounds.centerX(), bounds.centerY())) return ok("已在控件中心点击");
            return fail("点击动作未被系统接受");
        }

        if (x == null || y == null) return fail("需要 ref 或 x/y 坐标");
        int ix = (int) Math.round(x);
        int iy = (int) Math.round(y);
        AccessibilityNodeInfo covering = sensitiveNodeAt(ix, iy);
        if (covering != null) return fail("坐标命中了敏感控件，请交还用户");
        if (hasSensitiveNodes()) {
            return fail("当前页面含密码、登录、验证码或支付类控件，禁止坐标盲点；如确需继续，请使用明确 ref");
        }
        return tapAt(ix, iy) ? ok("已点击坐标") : fail("点击手势未被系统接受");
    }

    public JSONObject typeText(String ref, String value) {
        return typeText(ref, value, -1);
    }

    public JSONObject typeText(String ref, String value, int displayId) {
        AccessibilityNodeInfo root = displayId >= 0 ? getDisplayRoot(displayId) : getRootInActiveWindow();
        if (root == null) return fail("当前没有可操作窗口");
        if (isBlockedPackage(text(root.getPackageName()))) return fail("当前页面禁止自动输入");
        AccessibilityNodeInfo target = ref != null && !ref.trim().isEmpty()
            ? nodes.get(ref.trim())
            : root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
        if (target == null) return fail("没有找到输入框，请先 phone_observe 并传 ref");
        if (target.isPassword() || isSensitiveNode(target)) {
            return fail("密码、登录、验证码等输入必须由用户完成");
        }
        if (!target.isEditable()) {
            return fail("目标控件不可编辑");
        }
        Bundle args = new Bundle();
        args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, value);
        boolean done = target.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args);
        return done ? ok("文字已写入，请重新 phone_observe 复核") : fail("输入框拒绝写入");
    }

    public JSONObject scroll(String ref, String direction) {
        return scroll(ref, direction, -1);
    }

    public JSONObject scroll(String ref, String direction, int displayId) {
        AccessibilityNodeInfo root = displayId >= 0 ? getDisplayRoot(displayId) : getRootInActiveWindow();
        if (root == null) return fail("当前没有可操作窗口");
        if (isBlockedPackage(text(root.getPackageName()))) return fail("当前页面禁止自动滚动");
        AccessibilityNodeInfo target = ref != null && !ref.trim().isEmpty()
            ? nodes.get(ref.trim())
            : root;
        if (target == null) return fail("滚动控件 ref 已失效，请重新 phone_observe");
        if (isSensitiveNode(target)) return fail("目标控件属于敏感操作，请交还用户");

        String dir = direction == null ? "down" : direction.toLowerCase(Locale.ROOT);
        int action = 0;
        if (("down".equals(dir) || "right".equals(dir)) && target.isScrollable()) {
            action = AccessibilityNodeInfo.ACTION_SCROLL_FORWARD;
        } else if (("up".equals(dir) || "left".equals(dir)) && target.isScrollable()) {
            action = AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD;
        }
        if (action != 0 && target.performAction(action)) return ok("已滚动");
        return swipeForDirection(dir) ? ok("已滚动") : fail("滚动动作未被系统接受");
    }

    public JSONObject back() {
        return performGlobalAction(GLOBAL_ACTION_BACK) ? ok("已返回") : fail("返回动作失败");
    }

    public JSONObject home() {
        return performGlobalAction(GLOBAL_ACTION_HOME) ? ok("已回到桌面") : fail("回桌面动作失败");
    }

    private boolean tapAt(int x, int y) {
        Path path = new Path();
        path.moveTo(x, y);
        GestureDescription gesture = new GestureDescription.Builder()
            .addStroke(new GestureDescription.StrokeDescription(path, 0, 80))
            .build();
        return dispatchGesture(gesture, null, null);
    }

    // ===== 远程触控手势（手机被控端，2026-12-26）=====
    // 与 tap 坐标盲点同一套护栏：黑名单包、敏感控件覆盖、页面含敏感控件即拒。
    // 语义对齐服务端 toMobileInputOp：doubleTap/longPress/swipe/fling。

    /** 坐标注入统一前置守卫：通过返回 null，否则返回失败原因对象 */
    private JSONObject coordinateGuard(Double x, Double y) {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return fail("当前没有可操作窗口");
        if (isBlockedPackage(text(root.getPackageName()))) return fail("当前页面禁止自动操作");
        if (x == null || y == null) return fail("需要 x/y 坐标");
        int ix = (int) Math.round(x);
        int iy = (int) Math.round(y);
        if (sensitiveNodeAt(ix, iy) != null) return fail("坐标命中了敏感控件，请交还用户");
        if (hasSensitiveNodes()) return fail("当前页面含密码、登录、验证码或支付类控件，禁止坐标盲点");
        return null;
    }

    public JSONObject doubleTap(Double x, Double y) {
        JSONObject bad = coordinateGuard(x, y);
        if (bad != null) return bad;
        Path path = new Path();
        path.moveTo(x.floatValue(), y.floatValue());
        GestureDescription gesture = new GestureDescription.Builder()
            .addStroke(new GestureDescription.StrokeDescription(path, 0, 80))
            .addStroke(new GestureDescription.StrokeDescription(path, 220, 80))
            .build();
        return dispatchGesture(gesture, null, null) ? ok("已双击") : fail("双击手势未被系统接受");
    }

    public JSONObject longPress(Double x, Double y) {
        JSONObject bad = coordinateGuard(x, y);
        if (bad != null) return bad;
        Path path = new Path();
        path.moveTo(x.floatValue(), y.floatValue());
        GestureDescription gesture = new GestureDescription.Builder()
            .addStroke(new GestureDescription.StrokeDescription(path, 0, 700))
            .build();
        return dispatchGesture(gesture, null, null) ? ok("已长按") : fail("长按手势未被系统接受");
    }

    /** 任意两点滑动（远控拖拽/自定义滚动距离）；时长钳制在 120–1500ms */
    public JSONObject swipe(Double x1, Double y1, Double x2, Double y2, Integer durationMs) {
        JSONObject bad = coordinateGuard(x1, y1);
        if (bad != null) return bad;
        if (x2 == null || y2 == null) return fail("滑动需要起止两组坐标");
        int duration = durationMs == null ? 300 : Math.max(120, Math.min(1500, durationMs));
        Path path = new Path();
        path.moveTo(x1.floatValue(), y1.floatValue());
        path.lineTo(x2.floatValue(), y2.floatValue());
        GestureDescription gesture = new GestureDescription.Builder()
            .addStroke(new GestureDescription.StrokeDescription(path, 0, duration))
            .build();
        return dispatchGesture(gesture, null, null) ? ok("已滑动") : fail("滑动手势未被系统接受");
    }

    // ===== 远程控制输入（手机被控端，2026-12-27）=====
    // 与上面 PhoneUse 的「AI 自动操作」护栏分开：远控是账号本人用另一台设备手动操作本机
    // （同账号/协助码 + 本机确认 + 系统投屏授权三道授权），必须能操作整机——包括言智自身页面、
    // 系统设置、桌面与输入框，因此不再套用黑名单包 / 敏感控件拦截；AI 侧 tap/observe 护栏不变。

    public JSONObject remoteTap(int x, int y) {
        return tapAt(x, y) ? ok("已点击") : fail("点击手势未被系统接受");
    }

    public JSONObject remoteDoubleTap(int x, int y) {
        Path path = new Path();
        path.moveTo(x, y);
        GestureDescription gesture = new GestureDescription.Builder()
            .addStroke(new GestureDescription.StrokeDescription(path, 0, 80))
            .addStroke(new GestureDescription.StrokeDescription(path, 220, 80))
            .build();
        return dispatchGesture(gesture, null, null) ? ok("已双击") : fail("双击手势未被系统接受");
    }

    public JSONObject remoteLongPress(int x, int y) {
        Path path = new Path();
        path.moveTo(x, y);
        GestureDescription gesture = new GestureDescription.Builder()
            .addStroke(new GestureDescription.StrokeDescription(path, 0, 700))
            .build();
        return dispatchGesture(gesture, null, null) ? ok("已长按") : fail("长按手势未被系统接受");
    }

    public JSONObject remoteSwipe(int x1, int y1, int x2, int y2, int durationMs) {
        int duration = Math.max(80, Math.min(2000, durationMs));
        Path path = new Path();
        path.moveTo(x1, y1);
        path.lineTo(x2, y2);
        GestureDescription gesture = new GestureDescription.Builder()
            .addStroke(new GestureDescription.StrokeDescription(path, 0, duration))
            .build();
        return dispatchGesture(gesture, null, null) ? ok("已滑动") : fail("滑动手势未被系统接受");
    }

    private AccessibilityNodeInfo findRemoteInputTarget() {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return null;
        AccessibilityNodeInfo target = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
        if (target == null) {
            List<AccessibilityNodeInfo> all = new ArrayList<>();
            collectTree(root, all, 0);
            for (AccessibilityNodeInfo n : all) {
                if (n != null && n.isEditable() && n.isVisibleToUser()) { target = n; break; }
            }
        }
        return target;
    }

    public JSONObject remoteType(String value) {
        AccessibilityNodeInfo target = findRemoteInputTarget();
        if (target == null) return fail("没有找到输入框");
        String text = value == null ? "" : value;
        if (text.isEmpty()) return ok("没有需要写入的文字");
        // 优先剪贴板粘贴：保留光标/选区位置，连续输入不会把前文覆盖掉
        try {
            android.content.ClipboardManager cm = (android.content.ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm != null) {
                cm.setPrimaryClip(android.content.ClipData.newPlainText("yanzhi-remote", text));
                if (target.performAction(AccessibilityNodeInfo.ACTION_FOCUS)) {
                    if (target.performAction(AccessibilityNodeInfo.ACTION_PASTE)) return ok("文字已粘贴写入");
                }
            }
        } catch (Exception ignored) { }
        // 兜底：追加到现有文本末尾（密码框不可读原文，不能用覆盖式写入破坏已有内容）
        if (target.isPassword()) return fail("密码输入框无法安全追加文字，请先切到普通输入框");
        String existing = text(target.getText());
        String merged = existing + text;
        Bundle args = new Bundle();
        args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, merged);
        args.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, merged.length());
        args.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, merged.length());
        if (target.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) {
            return ok(existing.isEmpty() ? "文字已写入" : "文字已追加写入");
        }
        return fail("输入框拒绝写入（已尝试剪贴板粘贴与追加）");
    }

    private JSONObject remoteEnter() {
        AccessibilityNodeInfo target = findRemoteInputTarget();
        if (target == null) return fail("没有找到输入框");
        if (Build.VERSION.SDK_INT >= 30
            && target.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.getId())) {
            return ok("已提交输入");
        }
        return fail("当前输入框不支持回车提交（Android 11 以下或自定义输入框）");
    }

    private JSONObject remoteBackspace() {
        AccessibilityNodeInfo target = findRemoteInputTarget();
        if (target == null) return fail("没有找到输入框");
        String cur = text(target.getText());
        if (cur.isEmpty()) return ok("输入框已为空");
        int cut = Character.charCount(cur.codePointBefore(cur.length()));
        String next = cur.substring(0, cur.length() - cut);
        Bundle args = new Bundle();
        args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, next);
        args.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, next.length());
        args.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, next.length());
        if (target.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) return ok("已退格");
        return fail("该输入框不支持退格（可尝试在控制端重新点选输入框）");
    }

    /**
     * 自动通过系统投屏授权弹窗（手机被控端，2026-12-27）：
     * Android 强制每次 MediaProjection 都要弹系统「开始录制或投射」授权，普通 App 无法绕过；
     * 同账号直控时由被控端已开启的无障碍服务自动点击「Start now / 立即开始」，
     * 让本人从另一台手机发起控制时无需再碰被控手机。仅由 ScreenHostPlugin 在收到控制请求时调用，
     * 普通 AI 操作的系统弹窗护栏不受影响。
     */
    public boolean autoApproveProjectionDialog(long timeoutMs) {
        long end = System.currentTimeMillis() + Math.max(1000, Math.min(12000, timeoutMs));
        String[] labels = new String[]{
            "start now", "start recording", "start casting", "allow",
            "立即开始", "开始", "开始录制", "开始投射", "立即开始共享", "立即共享", "允许"
        };
        long dialogSeenAt = 0;
        boolean pressedEntireScreen = false;
        while (System.currentTimeMillis() < end) {
            try {
                AccessibilityNodeInfo root = getRootInActiveWindow();
                if (root != null) {
                    String pkg = text(root.getPackageName());
                    // 系统投屏授权弹窗的宿主包在 AOSP 是 com.android.systemui，国产 ROM（MIUI/HyperOS 等）
                    // 可能是安全中心/权限控制器等其它系统包 —— 只排除言智自己，靠下面的弹窗文案精确判定。
                    if (!"com.yanzhi.mobile".equals(pkg)) {
                        List<AccessibilityNodeInfo> all = new ArrayList<>();
                        collectTree(root, all, 0);
                        boolean projectionDialog = false;
                        for (AccessibilityNodeInfo n : all) {
                            if (n == null) continue;
                            String t = (text(n.getText()) + " " + text(n.getContentDescription())).toLowerCase(Locale.ROOT);
                            if (t.contains("recording or casting") || t.contains("record or cast") || t.contains("screen capture")
                                || t.contains("开始录制") || t.contains("开始投射") || t.contains("投射或录制")
                                || t.contains("录制或投射") || t.contains("共享屏幕") || t.contains("屏幕录制")
                                || t.contains("start now") || t.contains("screen recording")) {
                                projectionDialog = true;
                                break;
                            }
                        }
                        if (projectionDialog) {
                            if (dialogSeenAt == 0) dialogSeenAt = System.currentTimeMillis();
                            // Android 14+ 应用选择器兜底：若仍出现「单个应用 / 整个屏幕」单选，先切到「整个屏幕」
                            // （新版本已改用 DefaultDisplay 授权配置，系统直接弹整屏授权，不再出现此步）
                            if (!pressedEntireScreen) {
                                for (AccessibilityNodeInfo n : all) {
                                    if (n == null) continue;
                                    String t = text(n.getText()).trim().toLowerCase(Locale.ROOT);
                                    String d = text(n.getContentDescription()).trim().toLowerCase(Locale.ROOT);
                                    if ("整个屏幕".equals(t) || "整个荧幕".equals(t) || "entire screen".equals(t)
                                        || "full screen".equals(t) || "整个屏幕".equals(d) || "entire screen".equals(d)) {
                                        if (pressNode(n)) {
                                            pressedEntireScreen = true;
                                            sleepQuietly(300);
                                            break;
                                        }
                                    }
                                }
                                if (pressedEntireScreen) continue;
                            }
                            AccessibilityNodeInfo cancelNode = null;
                            for (AccessibilityNodeInfo n : all) {
                                if (n == null) continue;
                                // 正向按钮直接按资源 id 识别：部分 ROM（Android 14 模拟器实测）的
                                // 「Start now」节点 isVisibleToUser=false，按可见性过滤会漏掉。
                                String id = text(n.getViewIdResourceName());
                                if (id.endsWith("/button1")) {
                                    if (pressNode(n)) return true;
                                    continue;
                                }
                                String t = text(n.getText()).trim();
                                String tl = t.toLowerCase(Locale.ROOT);
                                String dl = text(n.getContentDescription()).trim().toLowerCase(Locale.ROOT);
                                boolean positive = false;
                                for (String label : labels) {
                                    if (label.equals(tl) || label.equals(dl)) { positive = true; break; }
                                }
                                // 中文 ROM 按钮文案常带后缀（如「开始录制或投射内容」「立即开始共享」），按前缀词兜底
                                if (!positive && !tl.contains("取消") && !tl.isEmpty() && tl.length() <= 14
                                    && (tl.contains("立即开始") || tl.contains("开始录制") || tl.contains("开始投射")
                                        || tl.contains("开始共享") || tl.contains("立即共享") || tl.contains("开始屏幕"))) {
                                    positive = true;
                                }
                                if (positive && pressNode(n)) return true;
                                if ("cancel".equals(tl) || "取消".equals(tl) || id.endsWith("/button3")) cancelNode = n;
                            }
                            // 兜底：正向按钮不在无障碍树里时，按对话框几何位置点右侧确认键（与 Cancel 同一行）
                            if (dialogSeenAt > 0 && System.currentTimeMillis() - dialogSeenAt > 1500 && cancelNode != null) {
                                Rect rb = new Rect();
                                root.getBoundsInScreen(rb);
                                Rect cb = new Rect();
                                cancelNode.getBoundsInScreen(cb);
                                if (cb.width() > 0 && rb.width() > 0 && cb.height() > 0) {
                                    int x = rb.right - Math.max(60, Math.round(rb.width() * 0.16f));
                                    int y = cb.centerY();
                                    if (tapAt(x, y)) return true;
                                }
                            }
                        }
                    }
                }
            } catch (Exception ignored) { }
            sleepQuietly(180);
        }
        return false;
    }

    /** 手机按键：back/home/recents/volume_up/volume_down/enter/backspace/delete */
    public JSONObject remoteKey(String key) {
        String k = key == null ? "" : key.toLowerCase(Locale.ROOT);
        switch (k) {
            case "back":
                return performGlobalAction(GLOBAL_ACTION_BACK) ? ok("已返回") : fail("返回动作失败");
            case "home":
                return performGlobalAction(GLOBAL_ACTION_HOME) ? ok("已回到桌面") : fail("回桌面动作失败");
            case "recents":
                return performGlobalAction(GLOBAL_ACTION_RECENTS) ? ok("已打开最近任务") : fail("最近任务动作失败");
            case "enter":
                return remoteEnter();
            case "backspace":
            case "delete":
                return remoteBackspace();
            case "volume_up":
            case "volume_down": {
                try {
                    android.media.AudioManager am = (android.media.AudioManager) getSystemService(Context.AUDIO_SERVICE);
                    if (am == null) return fail("音量服务不可用");
                    am.adjustStreamVolume(android.media.AudioManager.STREAM_MUSIC,
                        "volume_up".equals(k) ? android.media.AudioManager.ADJUST_RAISE : android.media.AudioManager.ADJUST_LOWER, 0);
                    return ok("音量已调整");
                } catch (Exception e) {
                    return fail("音量调整失败");
                }
            }
            default:
                return fail("不支持的手机按键：" + key);
        }
    }

    // ===== 锁屏解锁（手机被控端，2026-12-27）=====
    // 目标：被控手机锁屏时，控制端可一键「自动上滑手势」或「输入锁屏密码」解锁。
    // 安全边界：仅在系统确认 keyguard 锁屏（KeyguardManager.isKeyguardLocked）时启用；
    // 只读取/操作 com.android.systemui 的锁屏窗口；系统设置、权限弹窗等其它敏感页仍被
    // BLOCKED_PACKAGES 阻断，绝不放宽普通操作面的敏感页/密码控件护栏。
    public JSONObject lockState() {
        JSONObject out = new JSONObject();
        try {
            KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            out.put("ok", true);
            out.put("locked", km != null && km.isKeyguardLocked());
            out.put("secure", km != null && km.isDeviceSecure());
            out.put("interactive", pm != null && pm.isInteractive());
        } catch (Exception e) {
            return fail("读取锁屏状态失败");
        }
        return out;
    }

    private volatile String lastUnlockDebug = "";

    /** 锁屏界面诊断（只读）：返回当前活动窗口包名与可见节点摘要，用于验证解锁链路 */
    public JSONObject lockDebug() {
        JSONObject out = new JSONObject();
        try {
            AccessibilityNodeInfo root = getRootInActiveWindow();
            out.put("ok", true);
            out.put("hasRoot", root != null);
            if (root != null) {
                out.put("package", text(root.getPackageName()));
                out.put("class", text(root.getClassName()));
                List<AccessibilityNodeInfo> all = new ArrayList<>();
                collectTree(root, all, 0);
                JSONArray arr = new JSONArray();
                int count = 0;
                for (AccessibilityNodeInfo n : all) {
                    if (n == null || !n.isVisibleToUser()) continue;
                    JSONObject item = new JSONObject();
                    item.put("cls", text(n.getClassName()));
                    item.put("text", text(n.getText()));
                    item.put("desc", text(n.getContentDescription()));
                    item.put("id", text(n.getViewIdResourceName()));
                    item.put("clickable", n.isClickable());
                    item.put("editable", n.isEditable());
                    Rect b = new Rect();
                    n.getBoundsInScreen(b);
                    item.put("bounds", b.toShortString());
                    arr.put(item);
                    if (++count >= 120) break;
                }
                out.put("nodes", arr);
            }
            JSONArray wins = new JSONArray();
            if (getWindows() != null) {
                for (android.view.accessibility.AccessibilityWindowInfo w : getWindows()) {
                    JSONObject wi = new JSONObject();
                    wi.put("type", w.getType());
                    wi.put("active", w.isActive());
                    wi.put("focused", w.isFocused());
                    AccessibilityNodeInfo r = w.getRoot();
                    wi.put("pkg", r == null ? "" : text(r.getPackageName()));
                    wins.put(wi);
                }
            }
            out.put("windows", wins);
            out.put("debug", lastUnlockDebug == null ? "" : lastUnlockDebug);
        } catch (Exception e) {
            return fail("读取锁屏调试信息失败");
        }
        return out;
    }

    public JSONObject unlock(String pin) {
        return unlock(pin, "");
    }

    /**
     * 锁屏解锁（2026-12-27 扩展）：自动上滑 → 有图案锁配置则绘制九宫格图案 → 仍有数字/字母密码配置则输入密码。
     * pattern：1-9 顺序（如 12369），至少 4 位；仅由远控解锁链路传入，普通 AI 操作面不受影响。
     */
    public JSONObject unlock(String pin, String pattern) {
        KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
        if (km == null) return fail("系统不支持锁屏状态查询");
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        boolean interactiveNow = pm != null && pm.isInteractive();
        // 无密码且未锁屏时只需点亮屏幕；熄屏也要唤醒（自动手势/密码解锁统一入口）
        if (!km.isKeyguardLocked() && interactiveNow) return ok("屏幕已是解锁状态");
        PowerManager.WakeLock wake = null;
        try {
            // 熄屏时先唤醒并等屏幕真正点亮，再执行上滑/密码
            if (pm != null && !pm.isInteractive()) {
                wake = acquireWakeForUnlock(pm);
                long end = System.currentTimeMillis() + 2500;
                while (!pm.isInteractive() && System.currentTimeMillis() < end) sleepQuietly(80);
                sleepQuietly(350);
            }
            if (!km.isKeyguardLocked()) return ok("屏幕已唤醒并解锁");

            // 1) 自动执行上滑手势：无密码锁屏直接解锁；有密码锁屏拉起密码输入界面
            dispatchSwipeUpForUnlock();
            if (waitForKeyguardGone(km, 1000)) {
                clearSnapshot();
                return ok("已自动上滑解锁");
            }
            if (!km.isDeviceSecure()) {
                // 部分 ROM 首次上滑只展开通知面板，再滑一次
                dispatchSwipeUpForUnlock();
                if (waitForKeyguardGone(km, 1000)) {
                    clearSnapshot();
                    return ok("已自动上滑解锁");
                }
                return fail("已自动上滑，但锁屏未解除");
            }

            String pwd = pin == null ? "" : pin.trim();
            String pat = pattern == null ? "" : pattern.replaceAll("[^1-9]", "");
            // 图案锁优先：按九宫格顺序绘制连线；失败且本机另配了密码时回落密码
            if (pat.length() >= 4) {
                if (drawUnlockPattern(km, pat)) {
                    if (waitForKeyguardGone(km, 1800)) {
                        clearSnapshot();
                        return ok("已绘制图案并解锁");
                    }
                    if (pwd.isEmpty()) {
                        return fail("已绘制图案但锁屏仍未解除，请检查图案是否正确");
                    }
                } else if (pwd.isEmpty()) {
                    return fail("未能在锁屏界面找到图案九宫格（当前锁屏方式可能不是图案锁）");
                }
            }
            if (pwd.isEmpty()) {
                return fail(pat.length() >= 4
                    ? "已绘制图案但锁屏仍未解除，请检查图案是否正确"
                    : "设备已锁屏并设置了密码/图案：请先在被控端「远程控制」页设置锁屏密码或图案，或在控制端输入密码");
            }
            if (pwd.length() > 64) return fail("解锁密码过长");
            if (!inputUnlockCredential(km, pwd)) {
                return fail("未能在锁屏界面输入密码（当前锁屏方式可能不是数字/字母密码）");
            }
            if (waitForKeyguardGone(km, 1600)) {
                clearSnapshot();
                return ok("已输入密码并解锁");
            }
            return fail("已输入密码但锁屏仍未解除，请检查密码是否正确");
        } finally {
            if (wake != null) {
                try { wake.release(); } catch (Exception ignored) { }
            }
        }
    }

    private PowerManager.WakeLock acquireWakeForUnlock(PowerManager pm) {
        try {
            PowerManager.WakeLock wl = pm.newWakeLock(
                PowerManager.SCREEN_BRIGHT_WAKE_LOCK | PowerManager.ACQUIRE_CAUSES_WAKEUP | PowerManager.ON_AFTER_RELEASE,
                "yz:rc-unlock");
            wl.setReferenceCounted(false);
            wl.acquire(12000);
            return wl;
        } catch (Exception ignored) {
            return null;
        }
    }

    private boolean waitForKeyguardGone(KeyguardManager km, long timeoutMs) {
        long end = System.currentTimeMillis() + timeoutMs;
        while (System.currentTimeMillis() < end) {
            if (!km.isKeyguardLocked()) return true;
            sleepQuietly(90);
        }
        return !km.isKeyguardLocked();
    }

    private void dispatchSwipeUpForUnlock() {
        DisplayMetrics dm = getResources().getDisplayMetrics();
        float cx = dm.widthPixels / 2f;
        Path path = new Path();
        path.moveTo(cx, dm.heightPixels * 0.82f);
        path.lineTo(cx, dm.heightPixels * 0.22f);
        GestureDescription gesture = new GestureDescription.Builder()
            .addStroke(new GestureDescription.StrokeDescription(path, 0, 260))
            .build();
        dispatchGesture(gesture, null, null);
    }

    /**
     * 在 keyguard 九宫格图案锁上按 1-9 顺序绘制连线（1 3 7 9 = 左上→右下）。
     * 图案节点：LockPatternView / id 含 lockPatternView / pattern；九宫格点中心按 3×3 均分其 bounds。
     */
    private boolean drawUnlockPattern(KeyguardManager km, String pattern) {
        long deadline = System.currentTimeMillis() + 2600;
        while (System.currentTimeMillis() < deadline) {
            if (!km.isKeyguardLocked()) return false;
            AccessibilityNodeInfo root = getRootInActiveWindow();
            if (root != null && "com.android.systemui".equals(text(root.getPackageName()))) {
                List<AccessibilityNodeInfo> all = new ArrayList<>();
                collectTree(root, all, 0);
                int screenW = getResources().getDisplayMetrics().widthPixels;
                for (AccessibilityNodeInfo n : all) {
                    if (n == null) continue;
                    String cls = text(n.getClassName());
                    String id = text(n.getViewIdResourceName());
                    String desc = text(n.getContentDescription()).toLowerCase(Locale.ROOT);
                    if (!(cls.contains("LockPatternView") || id.endsWith("lockPatternView")
                        || id.contains("pattern") || desc.contains("pattern") || desc.contains("图案"))) continue;
                    Rect b = new Rect();
                    n.getBoundsInScreen(b);
                    if (b.width() <= 0 || b.height() <= 0 || b.width() > screenW) continue;
                    Path path = new Path();
                    boolean started = false;
                    for (int i = 0; i < pattern.length(); i++) {
                        int d = pattern.charAt(i) - '0';
                        if (d < 1 || d > 9) continue;
                        int row = (d - 1) / 3;
                        int col = (d - 1) % 3;
                        float x = b.left + b.width() * (col + 0.5f) / 3f;
                        float y = b.top + b.height() * (row + 0.5f) / 3f;
                        if (!started) { path.moveTo(x, y); started = true; } else { path.lineTo(x, y); }
                    }
                    if (!started) return false;
                    long dur = Math.max(320, Math.min(1600, 110L * (pattern.length() - 1) + 160));
                    GestureDescription gesture = new GestureDescription.Builder()
                        .addStroke(new GestureDescription.StrokeDescription(path, 0, dur))
                        .build();
                    boolean dispatched = dispatchGesture(gesture, null, null);
                    lastUnlockDebug = "pattern-draw:" + pattern + ":" + b.toShortString() + ":" + dispatched;
                    if (dispatched) { sleepQuietly(260); return true; }
                    return false;
                }
            }
            sleepQuietly(200);
        }
        lastUnlockDebug = "pattern-view-not-found";
        return false;
    }

    /** 在 keyguard 窗口输入密码：优先数字键盘逐位点击；无数字键盘时对密码输入框 SET_TEXT */
    private boolean inputUnlockCredential(KeyguardManager km, String pwd) {
        StringBuilder debug = new StringBuilder();
        long deadline = System.currentTimeMillis() + 4500; // 等锁屏密码界面出现（慢设备留足时间）
        for (int attempt = 0; attempt < 10; attempt++) {
            if (!km.isKeyguardLocked()) return true;
            AccessibilityNodeInfo root = getRootInActiveWindow();
            if (root == null) {
                debug.append("root=null;");
                sleepQuietly(250);
                continue;
            }
            String pkg = text(root.getPackageName());
            if (!"com.android.systemui".equals(pkg)) {
                debug.append("pkg=").append(pkg).append(";");
                if (System.currentTimeMillis() >= deadline) break;
                sleepQuietly(250);
                continue;
            }
            List<AccessibilityNodeInfo> all = new ArrayList<>();
            collectTree(root, all, 0);
            // ① PIN 数字键盘：按位查找按键并点击（每按一位重新取根，节点不会因刷新失效）
            boolean hasKeypad = findKeypadKey(all, new String[]{"1"}) != null
                && findKeypadKey(all, new String[]{"2"}) != null;
            if (hasKeypad) {
                boolean typedAll = true;
                for (int i = 0; i < pwd.length(); i++) {
                    String ch = String.valueOf(pwd.charAt(i));
                    AccessibilityNodeInfo key = null;
                    for (int scan = 0; scan < 5 && key == null; scan++) {
                        AccessibilityNodeInfo r2 = getRootInActiveWindow();
                        if (r2 == null) { sleepQuietly(120); continue; }
                        List<AccessibilityNodeInfo> list2 = new ArrayList<>();
                        collectTree(r2, list2, 0);
                        key = findKeypadKey(list2, new String[]{ch});
                        if (key == null) sleepQuietly(120);
                    }
                    if (key == null) { typedAll = false; debug.append("missingKey=").append(ch).append(";"); break; }
                    pressNode(key);
                    sleepQuietly(90);
                }
                if (typedAll) {
                    // PIN 达到位数后系统通常自动提交；有确认键则再点一次
                    sleepQuietly(180);
                    AccessibilityNodeInfo r3 = getRootInActiveWindow();
                    if (r3 != null) {
                        List<AccessibilityNodeInfo> list3 = new ArrayList<>();
                        collectTree(r3, list3, 0);
                        AccessibilityNodeInfo enter = findKeypadKey(list3, new String[]{"enter", "ok", "done", "确定", "完成", "确认", "✓", "→"});
                        if (enter != null) pressNode(enter);
                    }
                    lastUnlockDebug = debug.append("keypad-typed;").toString();
                    return true;
                }
            }
            // ② 密码输入框（字母/数字密码模式）：可直接 SET_TEXT
            AccessibilityNodeInfo edit = null;
            for (AccessibilityNodeInfo n : all) {
                if (n.isEditable() && n.isVisibleToUser()) { edit = n; break; }
            }
            if (edit != null) {
                Bundle args = new Bundle();
                args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, pwd);
                if (edit.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) {
                    AccessibilityNodeInfo enter = findKeypadKey(all, new String[]{"enter", "ok", "done", "确定", "完成", "确认", "✓", "→"});
                    if (enter != null) pressNode(enter);
                    lastUnlockDebug = debug.append("edit-set-text;").toString();
                    return true;
                }
            }
            debug.append("nodes=").append(all.size()).append(";");
            if (System.currentTimeMillis() >= deadline) break;
            sleepQuietly(250);
        }
        lastUnlockDebug = debug.toString();
        return false;
    }

    private void collectTree(AccessibilityNodeInfo root, List<AccessibilityNodeInfo> out, int depth) {
        if (root == null || depth > 24 || out.size() > 800) return;
        out.add(root);
        for (int i = 0; i < root.getChildCount(); i++) {
            AccessibilityNodeInfo child = root.getChild(i);
            if (child != null) collectTree(child, out, depth + 1);
        }
    }

    private AccessibilityNodeInfo findKeypadKey(List<AccessibilityNodeInfo> all, String[] labels) {
        for (AccessibilityNodeInfo n : all) {
            if (n == null || !n.isVisibleToUser()) continue;
            String t = text(n.getText()).trim();
            String d = text(n.getContentDescription()).trim();
            String id = text(n.getViewIdResourceName());
            for (String label : labels) {
                if (label == null || label.isEmpty()) continue;
                if (label.equalsIgnoreCase(t) || label.equalsIgnoreCase(d)) return n;
                if (label.matches("\\d")) {
                    // 数字键文案可能形如「1」「数字 1」「Button 1」：仅当其中数字恰好等于该键时匹配
                    if (label.equals(t.replaceAll("[^0-9]", "")) && t.length() <= 6) return n;
                    if (label.equals(d.replaceAll("[^0-9]", "")) && d.length() <= 12) return n;
                } else if (label.length() > 1 && (t.contains(label) || d.contains(label))) {
                    if (t.length() <= label.length() + 6 && d.length() <= label.length() + 6) return n;
                }
            }
            if (id.endsWith("key_enter") || id.endsWith("pin_enter") || id.endsWith("key_done")) {
                for (String label : labels) {
                    if ("enter".equalsIgnoreCase(label) || "ok".equalsIgnoreCase(label)) return n;
                }
            }
        }
        return null;
    }

    private boolean pressNode(AccessibilityNodeInfo node) {
        if (node == null) return false;
        if (node.isClickable() && node.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return true;
        Rect b = new Rect();
        node.getBoundsInScreen(b);
        if (b.width() <= 0 || b.height() <= 0) return false;
        return tapAt(b.centerX(), b.centerY());
    }

    private static void sleepQuietly(long ms) {
        try { Thread.sleep(ms); } catch (InterruptedException ignored) { Thread.currentThread().interrupt(); }
    }

    private AccessibilityNodeInfo getDisplayRoot(int displayId) {
        if (displayId < 0 || getWindows() == null) return null;
        AccessibilityNodeInfo best = null;
        int bestLayer = Integer.MIN_VALUE;
        for (android.view.accessibility.AccessibilityWindowInfo window : getWindows()) {
            if (window == null || window.getDisplayId() != displayId) continue;
            AccessibilityNodeInfo root = window.getRoot();
            if (root == null) continue;
            int score = window.getLayer();
            if (window.isActive()) score += 10_000;
            if (window.isFocused()) score += 5_000;
            if (score > bestLayer) {
                bestLayer = score;
                best = root;
            }
        }
        return best;
    }

    private boolean swipeForDirection(String direction) {
        DisplayMetrics dm = getResources().getDisplayMetrics();
        int cx = dm.widthPixels / 2;
        int cy = dm.heightPixels / 2;
        int dx = dm.widthPixels / 3;
        int dy = dm.heightPixels / 3;
        Path path = new Path();
        switch (direction) {
            case "up":
                path.moveTo(cx, cy - dy);
                path.lineTo(cx, cy + dy);
                break;
            case "left":
                path.moveTo(cx - dx, cy);
                path.lineTo(cx + dx, cy);
                break;
            case "right":
                path.moveTo(cx + dx, cy);
                path.lineTo(cx - dx, cy);
                break;
            case "down":
            default:
                path.moveTo(cx, cy + dy);
                path.lineTo(cx, cy - dy);
                break;
        }
        GestureDescription gesture = new GestureDescription.Builder()
            .addStroke(new GestureDescription.StrokeDescription(path, 0, 320))
            .build();
        return dispatchGesture(gesture, null, null);
    }

    private void clearNodesOnly() {
        nodes.clear();
    }

    private JSONObject toJsonNode(String ref, AccessibilityNodeInfo node) {
        Rect bounds = new Rect();
        node.getBoundsInScreen(bounds);
        JSONObject out = new JSONObject();
        try {
            out.put("ref", ref);
            out.put("text", node.isPassword() ? "" : text(node.getText()));
            out.put("description", text(node.getContentDescription()));
            out.put("className", text(node.getClassName()));
            out.put("viewId", text(node.getViewIdResourceName()));
            out.put("clickable", node.isClickable());
            out.put("editable", node.isEditable());
            out.put("scrollable", node.isScrollable());
            out.put("enabled", node.isEnabled());
            out.put("focused", node.isFocused());
            out.put("password", node.isPassword());
            out.put("sensitive", isSensitiveNode(node));
            JSONObject b = new JSONObject();
            b.put("left", bounds.left);
            b.put("top", bounds.top);
            b.put("right", bounds.right);
            b.put("bottom", bounds.bottom);
            out.put("bounds", b);
            out.put("centerX", bounds.centerX());
            out.put("centerY", bounds.centerY());
        } catch (Exception ignored) {
            // 字段失败时保留 ref 让模型重新观察。
        }
        return out;
    }

    private JSONObject snapshotBlocked(String reason) {
        JSONObject out = new JSONObject();
        try {
            out.put("packageName", lastPackage);
            out.put("windowTitle", lastTitle);
            out.put("revision", lastPackage + ":" + (++revisionCounter) + ":blocked");
            out.put("capturedAt", System.currentTimeMillis());
            out.put("blocked", true);
            out.put("blockedReason", reason);
            out.put("nodes", new JSONArray());
            out.put("truncated", false);
        } catch (Exception ignored) {
            // JSONObject string keys do not fail in practice.
        }
        return out;
    }

    private AccessibilityNodeInfo sensitiveNodeAt(int x, int y) {
        for (AccessibilityNodeInfo node : nodes.values()) {
            if (!isSensitiveNode(node)) continue;
            Rect rect = new Rect();
            node.getBoundsInScreen(rect);
            if (rect.contains(x, y)) return node;
        }
        return null;
    }

    private boolean hasSensitiveNodes() {
        for (AccessibilityNodeInfo node : nodes.values()) {
            if (isSensitiveNode(node)) return true;
        }
        return false;
    }

    private boolean isUseful(AccessibilityNodeInfo node) {
        return node.isClickable()
            || node.isEditable()
            || node.isScrollable()
            || !text(node.getText()).isEmpty()
            || !text(node.getContentDescription()).isEmpty()
            || node.isFocused();
    }

    private boolean isSensitiveNode(AccessibilityNodeInfo node) {
        if (node == null) return false;
        if (node.isPassword()) return true;
        String hay = (
            text(node.getText()) + " " +
            text(node.getContentDescription()) + " " +
            text(node.getViewIdResourceName())
        ).toLowerCase(Locale.ROOT);
        for (String term : SENSITIVE_TERMS) {
            if (hay.contains(term.toLowerCase(Locale.ROOT))) return true;
        }
        return false;
    }

    private static String text(CharSequence value) {
        return value == null ? "" : value.toString().trim();
    }

    private static JSONObject ok(String message) {
        JSONObject out = new JSONObject();
        try {
            out.put("ok", true);
            out.put("message", message);
        } catch (Exception ignored) { }
        return out;
    }

    private static JSONObject fail(String message) {
        JSONObject out = new JSONObject();
        try {
            out.put("ok", false);
            out.put("message", message);
        } catch (Exception ignored) { }
        return out;
    }

    private static final class NodeDepth {
        final AccessibilityNodeInfo node;
        final int depth;

        NodeDepth(AccessibilityNodeInfo node, int depth) {
            this.node = node;
            this.depth = depth;
        }
    }
}
