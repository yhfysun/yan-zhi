package com.yanzhi.mobile.phoneuse;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.graphics.Path;
import android.graphics.Rect;
import android.os.Bundle;
import android.util.DisplayMetrics;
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
