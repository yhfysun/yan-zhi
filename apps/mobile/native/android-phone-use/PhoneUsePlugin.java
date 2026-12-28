package com.yanzhi.mobile.phoneuse;

import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ResolveInfo;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Android 手机操作的 Capacitor 插口。
 *
 * 执行面在 YzAccessibilityService；本插件只负责状态、审批式引导、限流和把动作切到主线程。
 * 急停状态持久化，模型只能 stop，不能自行 resume。
 */
@CapacitorPlugin(name = "PhoneUse")
public class PhoneUsePlugin extends Plugin {
    private static final String PREFS = "yz_phone_use";
    private static final String PAUSED_KEY = "paused";
    private static final String PAIRED_GUID = "paired_guid";
    private static final String PAIRED_PUBLIC_KEY = "paired_public_key";
    private static final String WIRELESS_HOST = "wireless_host";
    private static final String WIRELESS_CONNECT_PORT = "wireless_connect_port";
    private static final String WIRELESS_PAIRED_AT = "wireless_paired_at";
    private static final int MAX_ACTIONS = 120;
    private static final long WINDOW_MS = 10L * 60L * 1000L;
    private static final long MIN_ACTION_GAP_MS = 120L;

    private final List<Long> actionTimes = new ArrayList<>();
    private final ExecutorService background = Executors.newSingleThreadExecutor();
    private final BackgroundDisplayManager backgroundDisplay = new BackgroundDisplayManager();
    private long lastActionAt = 0L;
    private volatile boolean pairingInProgress = false;
    private volatile boolean adbConnected = false;
    private volatile String shellUid = "";
    private volatile String wirelessError = "";
    private AdbNsdDiscovery discovery;

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private synchronized AdbNsdDiscovery discovery() {
        if (discovery == null) discovery = new AdbNsdDiscovery(getContext());
        return discovery;
    }

    private boolean isPaused() {
        return prefs().getBoolean(PAUSED_KEY, false);
    }

    private void setPaused(boolean paused) {
        prefs().edit().putBoolean(PAUSED_KEY, paused).apply();
    }

    private YzAccessibilityService requireService(PluginCall call) {
        if (isPaused()) {
            call.reject("手机自动操作已急停，请由用户在设置页恢复");
            return null;
        }
        YzAccessibilityService service = YzAccessibilityService.getInstance();
        if (service == null) {
            call.reject("无障碍服务未连接，请在系统设置中开启「言智手机操作」");
            return null;
        }
        return service;
    }

    private boolean consumeActionBudget(PluginCall call) {
        long now = System.currentTimeMillis();
        if (now - lastActionAt < MIN_ACTION_GAP_MS) {
            call.reject("动作过快，请先重新观察页面");
            return false;
        }
        actionTimes.removeIf((t) -> now - t > WINDOW_MS);
        if (actionTimes.size() >= MAX_ACTIONS) {
            call.reject("10 分钟内手机操作已达上限，请检查任务是否循环");
            return false;
        }
        actionTimes.add(now);
        lastActionAt = now;
        return true;
    }

    private void onMain(PluginCall call, MainAction action) {
        getActivity().runOnUiThread(() -> {
            try {
                action.run();
            } catch (Exception error) {
                call.reject(error.getMessage() == null ? "手机操作失败" : error.getMessage());
            }
        });
    }

    private void resolveJson(PluginCall call, JSONObject value) {
        try {
            call.resolve(JSObject.fromJSONObject(value));
        } catch (Exception error) {
            call.reject("手机操作返回失败");
        }
    }

    @PluginMethod
    public void status(PluginCall call) {
        YzAccessibilityService service = YzAccessibilityService.getInstance();
        JSObject out = new JSObject();
        out.put("supported", true);
        out.put("connected", service != null);
        out.put("paused", isPaused());
        out.put("packageName", service == null ? "" : service.getLastPackage());
        out.put("windowTitle", service == null ? "" : service.getLastTitle());
        out.put("reason", service == null
            ? "请在系统设置的无障碍服务中开启「言智手机操作」"
            : (isPaused() ? "已急停；仅用户可在本页恢复" : ""));
        call.resolve(out);
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        try {
            Intent intent = new Intent("android.settings.ACCESSIBILITY_DETAILS_SETTINGS");
            intent.putExtra(
                "android.intent.extra.COMPONENT_NAME",
                new android.content.ComponentName(
                    getContext().getPackageName(),
                    "com.yanzhi.mobile.phoneuse.YzAccessibilityService"
                ).flattenToString()
            );
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception error) {
            try {
                Intent fallback = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(fallback);
                call.resolve();
            } catch (Exception ex) {
                call.reject("无法打开无障碍设置");
            }
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        setPaused(true);
        YzAccessibilityService service = YzAccessibilityService.getInstance();
        if (service != null) service.clearSnapshot();
        stopBackgroundBestEffort();
        call.resolve();
    }

    @PluginMethod
    public void resume(PluginCall call) {
        setPaused(false);
        call.resolve();
    }

    @PluginMethod
    public void wirelessDebugStatus(PluginCall call) {
        JSObject out = new JSObject();
        Integer developerValue = readGlobalInt("development_settings_enabled");
        Integer usbValue = readGlobalInt(Settings.Global.ADB_ENABLED);
        Integer wifiValue = readGlobalInt("adb_wifi_enabled");
        int developer = developerValue == null ? 0 : developerValue;
        int usb = usbValue == null ? 0 : usbValue;
        int wifi = wifiValue == null ? 0 : wifiValue;
        boolean readable = developerValue != null && wifiValue != null;
        String port = readGlobalString("adb_wifi_port");
        boolean wireless = wifi == 1;
        out.put("supported", true);
        out.put("stateReadable", readable);
        out.put("developerOptionsEnabled", developer == 1);
        out.put("usbDebuggingEnabled", usb == 1);
        out.put("wirelessDebuggingEnabled", wireless);
        out.put("wirelessPort", port);
        out.put("androidVersion", Build.VERSION.RELEASE == null ? "" : Build.VERSION.RELEASE);
        out.put("pairingSupported", Build.VERSION.SDK_INT >= 30);
        out.put("pairingInProgress", pairingInProgress);
        out.put("paired", !prefs().getString(PAIRED_GUID, "").isEmpty());
        out.put("adbConnected", adbConnected);
        out.put("shellUid", shellUid);
        out.put("deviceGuid", prefs().getString(PAIRED_GUID, ""));
        out.put("wirelessHost", prefs().getString(WIRELESS_HOST, ""));
        out.put("wirelessConnectPort", prefs().getString(WIRELESS_CONNECT_PORT, ""));
        out.put("discoveryActive", discovery().isActive());
        out.put("discoveredServices", servicesJson());
        out.put("helperConnected", backgroundDisplay.isRunning());
        out.put("helperDisplayId", backgroundDisplay.displayId());
        out.put("backgroundPackage", backgroundDisplay.packageName());
        if (pairingInProgress) {
            out.put("reason", "正在与手机无线调试服务完成加密配对");
        } else if (!wirelessError.isEmpty()) {
            out.put("reason", wirelessError);
        } else if (adbConnected) {
            out.put("reason", "ADB 已通过 shell 身份验证；后台虚拟屏 Helper 尚未接入");
        } else if (!prefs().getString(PAIRED_GUID, "").isEmpty()) {
            out.put("reason", "配对凭据已保存，请连接调试端口并验证 shell 身份");
        } else if (!readable) {
            out.put("reason", "系统限制读取无线调试状态，请以系统设置页显示为准");
        } else if (!wireless) {
            out.put("reason", "无线调试尚未开启");
        } else {
            out.put("reason", "无线调试已开启，可发现设备或手动输入配对端口与 6 位配对码");
        }
        call.resolve(out);
    }

    @PluginMethod
    public void startWirelessDebugDiscovery(PluginCall call) {
        wirelessError = "";
        discovery().start();
        resolveDiscovery(call);
    }

    @PluginMethod
    public void stopWirelessDebugDiscovery(PluginCall call) {
        discovery().stop();
        resolveDiscovery(call);
    }

    @PluginMethod
    public void pairWirelessDebug(PluginCall call) {
        if (Build.VERSION.SDK_INT < 30) {
            call.reject("无线配对需要 Android 11 或更高版本");
            return;
        }
        if (pairingInProgress) {
            call.reject("已有无线配对正在进行");
            return;
        }
        String host = call.getString("host", "").trim();
        int pairPort = call.getInt("port", 0);
        int connectPort = call.getInt("connectPort", 0);
        String code = call.getString("code", "").trim();
        if (host.isEmpty() || host.length() > 255 || host.matches(".*\\s+.*")) {
            call.reject("请输入手机 IP 或局域网地址");
            return;
        }
        if (pairPort < 1 || pairPort > 65535
            || (connectPort != 0 && (connectPort < 1 || connectPort > 65535))) {
            call.reject("无线调试端口不合法");
            return;
        }
        if (!code.matches("\\d{6}")) {
            call.reject("配对码必须是 6 位数字");
            return;
        }
        pairingInProgress = true;
        wirelessError = "";
        background.execute(() -> {
            try {
                AdbIdentity identity = AdbIdentity.loadOrCreate(getContext());
                AdbPairingClient.Result result = AdbPairingClient.pair(host, pairPort, code, identity);
                SharedPreferences.Editor editor = prefs().edit()
                    .putString(PAIRED_GUID, result.deviceGuid)
                    .putString(PAIRED_PUBLIC_KEY, result.publicKeySha256)
                    .putString(WIRELESS_HOST, host)
                    .putLong(WIRELESS_PAIRED_AT, System.currentTimeMillis());
                if (connectPort > 0) {
                    editor.putString(WIRELESS_CONNECT_PORT, String.valueOf(connectPort));
                }
                editor.apply();
                adbConnected = false;
                shellUid = "";
                JSObject out = new JSObject();
                out.put("ok", true);
                out.put("deviceGuid", result.deviceGuid);
                out.put("message", "配对成功，下一步连接调试端口并验证 shell 身份");
                call.resolve(out);
            } catch (Exception error) {
                wirelessError = safeMessage(error, "无线配对失败，请核对配对端口和 6 位配对码");
                call.reject(wirelessError);
            } finally {
                pairingInProgress = false;
            }
        });
    }

    @PluginMethod
    public void connectWirelessDebug(PluginCall call) {
        if (pairingInProgress) {
            call.reject("无线配对尚未完成");
            return;
        }
        String pin = prefs().getString(PAIRED_PUBLIC_KEY, "");
        if (pin.isEmpty()) {
            call.reject("请先完成无线配对");
            return;
        }
        String host = call.getString("host", prefs().getString(WIRELESS_HOST, "")).trim();
        int port = call.getInt(
            "port",
            Integer.parseInt(prefs().getString(WIRELESS_CONNECT_PORT, "0")));
        if (host.isEmpty() || host.length() > 255 || host.matches(".*\\s+.*")) {
            call.reject("请输入手机 IP 或局域网地址");
            return;
        }
        if (port < 1 || port > 65535) {
            call.reject("调试端口不合法");
            return;
        }
        background.execute(() -> {
            try {
                AdbIdentity identity = AdbIdentity.loadOrCreate(getContext());
                AdbWirelessClient.Result result = AdbWirelessClient.verifyShell(host, port, identity, pin);
                adbConnected = true;
                shellUid = result.shellUid;
                wirelessError = "";
                prefs().edit()
                    .putString(WIRELESS_HOST, host)
                    .putString(WIRELESS_CONNECT_PORT, String.valueOf(port))
                    .apply();
                JSObject out = new JSObject();
                out.put("ok", true);
                out.put("shellUid", result.shellUid);
                out.put("message", "ADB shell 已验证，可继续接入后台屏 Helper");
                call.resolve(out);
            } catch (Exception error) {
                adbConnected = false;
                shellUid = "";
                wirelessError = safeMessage(error, "无线连接或 shell 验证失败");
                call.reject(wirelessError);
            }
        });
    }

    @PluginMethod
    public void forgetWirelessDebugPairing(PluginCall call) {
        stopBackgroundBestEffort();
        discovery().stop();
        prefs().edit()
            .remove(PAIRED_GUID)
            .remove(PAIRED_PUBLIC_KEY)
            .remove(WIRELESS_HOST)
            .remove(WIRELESS_CONNECT_PORT)
            .remove(WIRELESS_PAIRED_AT)
            .apply();
        AdbIdentity.clear(getContext());
        adbConnected = false;
        shellUid = "";
        wirelessError = "";
        call.resolve();
    }

    @PluginMethod
    public void startBackgroundDisplay(PluginCall call) {
        if (pairingInProgress) {
            call.reject("无线配对尚未完成");
            return;
        }
        String pin = prefs().getString(PAIRED_PUBLIC_KEY, "");
        if (pin.isEmpty()) {
            call.reject("请先完成无线配对和 shell 验证");
            return;
        }
        String host = call.getString("host", prefs().getString(WIRELESS_HOST, "")).trim();
        int port = call.getInt(
            "port",
            Integer.parseInt(prefs().getString(WIRELESS_CONNECT_PORT, "0")));
        if (host.isEmpty() || port < 1 || port > 65535) {
            call.reject("请先填写有效的无线调试地址和端口");
            return;
        }
        background.execute(() -> {
            try {
                AdbIdentity identity = AdbIdentity.loadOrCreate(getContext());
                AdbWirelessClient.Result shell = AdbWirelessClient.verifyShell(host, port, identity, pin);
                adbConnected = true;
                shellUid = shell.shellUid;
                int id = backgroundDisplay.start(getContext(), host, port, identity, pin);
                JSObject out = new JSObject();
                out.put("ok", true);
                out.put("displayId", id);
                out.put("message", "后台虚拟屏已启动");
                call.resolve(out);
            } catch (Exception error) {
                wirelessError = safeMessage(error, "后台虚拟屏启动失败");
                call.reject(wirelessError);
            }
        });
    }

    @PluginMethod
    public void openBackgroundApp(PluginCall call) {
        YzAccessibilityService service = requireService(call);
        if (service == null || !consumeActionBudget(call)) return;
        String packageName = call.getString("packageName", "").trim();
        if (!packageName.matches("[A-Za-z0-9_]+(?:\\.[A-Za-z0-9_]+)+")) {
            call.reject("Android 包名不合法");
            return;
        }
        if (!backgroundDisplay.isRunning()) {
            call.reject("请先启动后台虚拟屏");
            return;
        }
        String pin = prefs().getString(PAIRED_PUBLIC_KEY, "");
        String host = prefs().getString(WIRELESS_HOST, "");
        int port = Integer.parseInt(prefs().getString(WIRELESS_CONNECT_PORT, "0"));
        if (pin.isEmpty() || host.isEmpty() || port < 1) {
            call.reject("无线调试连接信息不完整");
            return;
        }
        background.execute(() -> {
            try {
                AdbIdentity identity = AdbIdentity.loadOrCreate(getContext());
                String component = backgroundDisplay.launchApp(
                    host, port, identity, pin, packageName);
                JSObject out = new JSObject();
                out.put("ok", true);
                out.put("component", component);
                out.put("message", "已在后台虚拟屏打开 " + packageName);
                call.resolve(out);
            } catch (Exception error) {
                call.reject(safeMessage(error, "后台打开 App 失败"));
            }
        });
    }

    @PluginMethod
    public void tapBackgroundDisplay(PluginCall call) {
        YzAccessibilityService service = requireService(call);
        if (service == null || !consumeActionBudget(call)) return;
        if (!backgroundDisplay.isRunning()) {
            call.reject("后台虚拟屏尚未启动");
            return;
        }
        String ref = call.getString("ref", "").trim();
        if (ref.isEmpty()) {
            call.reject("后台屏点击必须先观察并使用 ref，禁止坐标盲点");
            return;
        }
        int displayId = backgroundDisplay.displayId();
        onMain(call, () -> resolveJson(call, service.tap(ref, null, null, displayId)));
    }

    @PluginMethod
    public void typeBackgroundDisplay(PluginCall call) {
        String text = call.getString("text", "");
        YzAccessibilityService service = requireService(call);
        if (service == null || !consumeActionBudget(call)) return;
        if (!backgroundDisplay.isRunning()) {
            call.reject("后台虚拟屏尚未启动");
            return;
        }
        if (text.isEmpty() || text.length() > 20_000) {
            call.reject("输入文本为空或过长");
            return;
        }
        String ref = call.getString("ref", "").trim();
        if (ref.isEmpty()) {
            call.reject("后台屏输入必须先观察并使用 ref，禁止向未知焦点盲写");
            return;
        }
        int displayId = backgroundDisplay.displayId();
        onMain(call, () -> resolveJson(call, service.typeText(ref, text, displayId)));
    }

    @PluginMethod
    public void observeBackgroundDisplay(PluginCall call) {
        YzAccessibilityService service = requireService(call);
        if (service == null) return;
        if (!backgroundDisplay.isRunning()) {
            call.reject("后台虚拟屏尚未启动");
            return;
        }
        int maxNodes = call.getInt("maxNodes", 220);
        int displayId = backgroundDisplay.displayId();
        onMain(call, () -> resolveJson(call, service.observe(maxNodes, displayId)));
    }

    @PluginMethod
    public void scrollBackgroundDisplay(PluginCall call) {
        YzAccessibilityService service = requireService(call);
        if (service == null || !consumeActionBudget(call)) return;
        if (!backgroundDisplay.isRunning()) {
            call.reject("后台虚拟屏尚未启动");
            return;
        }
        String ref = call.getString("ref", "").trim();
        String direction = call.getString("direction", "down");
        int displayId = backgroundDisplay.displayId();
        onMain(call, () -> resolveJson(call, service.scroll(
            ref.isEmpty() ? null : ref, direction, displayId)));
    }

    @PluginMethod
    public void backBackgroundDisplay(PluginCall call) {
        YzAccessibilityService service = requireService(call);
        if (service == null || !consumeActionBudget(call)) return;
        runBackgroundAction(call, (identity, host, port, pin) -> {
            backgroundDisplay.back(host, port, identity, pin);
            return "后台屏已返回";
        });
    }

    @PluginMethod
    public void stopBackgroundDisplay(PluginCall call) {
        String pin = prefs().getString(PAIRED_PUBLIC_KEY, "");
        String host = prefs().getString(WIRELESS_HOST, "");
        int port = Integer.parseInt(prefs().getString(WIRELESS_CONNECT_PORT, "0"));
        background.execute(() -> {
            if (!pin.isEmpty() && !host.isEmpty() && port > 0) {
                try {
                    backgroundDisplay.stop(
                        host, port, AdbIdentity.loadOrCreate(getContext()), pin);
                } catch (Exception ignored) {
                    // Local helper state is still reset by the manager.
                }
            } else {
                backgroundDisplay.stop("", 0, null, "");
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void openDeveloperOptions(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception error) {
            call.reject("无法打开开发者选项");
        }
    }

    @PluginMethod
    public void openWirelessDebugging(PluginCall call) {
        try {
            Intent intent = new Intent("android.settings.WIRELESS_DEBUGGING_SETTINGS");
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception error) {
            openDeveloperOptions(call);
        }
    }

    @PluginMethod
    public void observe(PluginCall call) {
        YzAccessibilityService service = requireService(call);
        if (service == null) return;
        int maxNodes = call.getInt("maxNodes", 220);
        onMain(call, () -> resolveJson(call, service.observe(maxNodes)));
    }

    @PluginMethod
    public void tap(PluginCall call) {
        YzAccessibilityService service = requireService(call);
        if (service == null || !consumeActionBudget(call)) return;
        String ref = call.getString("ref");
        Double x = call.getDouble("x");
        Double y = call.getDouble("y");
        onMain(call, () -> resolveJson(call, service.tap(ref, x, y)));
    }

    @PluginMethod
    public void typeText(PluginCall call) {
        YzAccessibilityService service = requireService(call);
        if (service == null || !consumeActionBudget(call)) return;
        String text = call.getString("text", "");
        if (text.isEmpty() || text.length() > 20_000) {
            call.reject("输入文本为空或过长");
            return;
        }
        String ref = call.getString("ref");
        onMain(call, () -> resolveJson(call, service.typeText(ref, text)));
    }

    @PluginMethod
    public void scroll(PluginCall call) {
        YzAccessibilityService service = requireService(call);
        if (service == null || !consumeActionBudget(call)) return;
        String ref = call.getString("ref");
        String direction = call.getString("direction", "down");
        onMain(call, () -> resolveJson(call, service.scroll(ref, direction)));
    }

    @PluginMethod
    public void back(PluginCall call) {
        YzAccessibilityService service = requireService(call);
        if (service == null || !consumeActionBudget(call)) return;
        onMain(call, () -> resolveJson(call, service.back()));
    }

    @PluginMethod
    public void home(PluginCall call) {
        YzAccessibilityService service = requireService(call);
        if (service == null || !consumeActionBudget(call)) return;
        onMain(call, () -> resolveJson(call, service.home()));
    }

    // ===== 远程触控手势（手机被控端桥接层专用，语义同 tap 的守卫）=====

    @PluginMethod
    public void doubleTap(PluginCall call) {
        YzAccessibilityService service = requireService(call);
        if (service == null || !consumeActionBudget(call)) return;
        Double x = call.getDouble("x");
        Double y = call.getDouble("y");
        onMain(call, () -> resolveJson(call, service.doubleTap(x, y)));
    }

    @PluginMethod
    public void longPress(PluginCall call) {
        YzAccessibilityService service = requireService(call);
        if (service == null || !consumeActionBudget(call)) return;
        Double x = call.getDouble("x");
        Double y = call.getDouble("y");
        onMain(call, () -> resolveJson(call, service.longPress(x, y)));
    }

    @PluginMethod
    public void swipe(PluginCall call) {
        YzAccessibilityService service = requireService(call);
        if (service == null || !consumeActionBudget(call)) return;
        Double x1 = call.getDouble("x1");
        Double y1 = call.getDouble("y1");
        Double x2 = call.getDouble("x2");
        Double y2 = call.getDouble("y2");
        Integer duration = call.getInt("duration");
        onMain(call, () -> resolveJson(call, service.swipe(x1, y1, x2, y2, duration)));
    }

    // ===== 锁屏解锁（手机被控端 2026-12-27）：自动上滑手势 + 输入锁屏密码 =====

    @PluginMethod
    public void unlock(PluginCall call) {
        YzAccessibilityService service = requireService(call);
        if (service == null) return;
        // 解锁包含唤醒等待、自动上滑与逐位点击，属于一次组合动作，不占用普通动作预算；
        // 放到后台线程执行，避免主线程长时间 sleep 阻塞 WebView/界面。
        String pin = call.getString("pin", "");
        String pattern = call.getString("pattern", "");
        background.execute(() -> {
            JSONObject result = service.unlock(pin, pattern);
            if (getActivity() == null) {
                resolveJson(call, result);
                return;
            }
            getActivity().runOnUiThread(() -> resolveJson(call, result));
        });
    }

    /**
     * 远控专用输入（手机被控端）：账号本人用另一台设备手动远控整机，不套用 AI 自动操作的
     * 黑名单包/敏感控件护栏（言智自身页面、系统设置、桌面、输入框都要能操作）。
     * op: tap / doubleTap / longPress / swipe / text / key
     */
    @PluginMethod
    public void remoteInput(PluginCall call) {
        YzAccessibilityService service = YzAccessibilityService.getInstance();
        if (service == null) {
            call.reject("无障碍服务未连接，请在系统设置中开启「言智手机操作」");
            return;
        }
        String op = call.getString("op", "");
        final String action = op == null ? "" : op;
        onMain(call, () -> {
            switch (action) {
                case "tap":
                    resolveJson(call, service.remoteTap(intArg(call, "x"), intArg(call, "y")));
                    break;
                case "doubleTap":
                    resolveJson(call, service.remoteDoubleTap(intArg(call, "x"), intArg(call, "y")));
                    break;
                case "longPress":
                    resolveJson(call, service.remoteLongPress(intArg(call, "x"), intArg(call, "y")));
                    break;
                case "swipe":
                    resolveJson(call, service.remoteSwipe(intArg(call, "x1"), intArg(call, "y1"),
                        intArg(call, "x2"), intArg(call, "y2"), intArg(call, "duration", 300)));
                    break;
                case "text":
                    resolveJson(call, service.remoteType(call.getString("text", "")));
                    break;
                case "key":
                    resolveJson(call, service.remoteKey(call.getString("key", "")));
                    break;
                default:
                    call.reject("不支持的远控动作：" + action);
            }
        });
    }

    private static int intArg(PluginCall call, String key) {
        return intArg(call, key, 0);
    }

    private static int intArg(PluginCall call, String key, int def) {
        Integer v = call.getInt(key, def);
        return v == null ? def : v;
    }

    @PluginMethod
    public void lockDebug(PluginCall call) {
        YzAccessibilityService service = YzAccessibilityService.getInstance();
        if (service == null) {
            call.reject("无障碍服务未连接");
            return;
        }
        background.execute(() -> {
            JSONObject result = service.lockDebug();
            if (getActivity() == null) {
                resolveJson(call, result);
                return;
            }
            getActivity().runOnUiThread(() -> resolveJson(call, result));
        });
    }

    @PluginMethod
    public void lockState(PluginCall call) {
        JSObject out = new JSObject();
        try {
            KeyguardManager km = (KeyguardManager) getContext().getSystemService(Context.KEYGUARD_SERVICE);
            PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
            out.put("locked", km != null && km.isKeyguardLocked());
            out.put("secure", km != null && km.isDeviceSecure());
            out.put("interactive", pm != null && pm.isInteractive());
        } catch (Exception e) {
            out.put("locked", false);
            out.put("secure", false);
            out.put("interactive", true);
        }
        call.resolve(out);
    }

    @PluginMethod
    public void openApp(PluginCall call) {
        if (isPaused()) {
            call.reject("手机自动操作已急停，请由用户在设置页恢复");
            return;
        }
        if (YzAccessibilityService.getInstance() == null) {
            call.reject("无障碍服务未连接，请先在系统设置中开启「言智手机操作」");
            return;
        }
        if (!consumeActionBudget(call)) return;
        String packageName = call.getString("packageName", "").trim();
        if (!packageName.matches("[A-Za-z0-9_]+(?:\\.[A-Za-z0-9_]+)+")) {
            call.reject("Android 包名不合法");
            return;
        }
        if (YzAccessibilityService.isBlockedPackage(packageName)) {
            call.reject("该 App 属于系统敏感页面，禁止自动打开");
            return;
        }
        try {
            Intent launch = getContext().getPackageManager().getLaunchIntentForPackage(packageName);
            if (launch == null) {
                call.reject("没有找到该 App 的启动入口");
                return;
            }
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(launch);
            JSObject out = new JSObject();
            out.put("ok", true);
            out.put("message", "已请求打开 " + packageName);
            call.resolve(out);
        } catch (Exception error) {
            call.reject("打开 App 失败");
        }
    }

    @PluginMethod
    @SuppressWarnings("deprecation")
    public void listApps(PluginCall call) {
        if (YzAccessibilityService.getInstance() == null) {
            call.reject("无障碍服务未连接");
            return;
        }
        try {
            Intent launch = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
            List<ResolveInfo> resolved = getContext().getPackageManager().queryIntentActivities(launch, 0);
            List<JSObject> apps = new ArrayList<>();
            for (ResolveInfo info : resolved) {
                if (info.activityInfo == null) continue;
                String pkg = info.activityInfo.packageName;
                if (YzAccessibilityService.isBlockedPackage(pkg)) continue;
                String name = String.valueOf(info.loadLabel(getContext().getPackageManager())).trim();
                if (name.isEmpty()) name = pkg;
                JSObject app = new JSObject();
                app.put("name", name);
                app.put("packageName", pkg);
                apps.add(app);
            }
            apps.sort(Comparator.comparing(
                (JSObject app) -> String.valueOf(app.optString("name", "")).toLowerCase(Locale.ROOT)
            ));
            JSArray outApps = new JSArray();
            for (int i = 0; i < Math.min(300, apps.size()); i++) outApps.put(apps.get(i));
            JSObject out = new JSObject();
            out.put("apps", outApps);
            call.resolve(out);
        } catch (Exception error) {
            call.reject("读取应用列表失败");
        }
    }

    private JSArray servicesJson() {
        JSArray services = new JSArray();
        for (AdbNsdDiscovery.Service service : discovery().services()) {
            JSObject item = new JSObject();
            item.put("name", service.name);
            item.put("host", service.host);
            item.put("port", service.port);
            item.put("kind", service.kind);
            services.put(item);
        }
        return services;
    }

    private void resolveDiscovery(PluginCall call) {
        JSObject out = new JSObject();
        out.put("ok", true);
        out.put("services", servicesJson());
        out.put("reason", discovery().lastError());
        call.resolve(out);
    }

    private static String safeMessage(Exception error, String fallback) {
        String message = error == null ? "" : error.getMessage();
        return message == null || message.trim().isEmpty() ? fallback : message.trim();
    }

    private void runBackgroundAction(PluginCall call, BackgroundAction action) {
        if (!backgroundDisplay.isRunning()) {
            call.reject("后台虚拟屏尚未启动");
            return;
        }
        String pin = prefs().getString(PAIRED_PUBLIC_KEY, "");
        String host = prefs().getString(WIRELESS_HOST, "");
        int port = Integer.parseInt(prefs().getString(WIRELESS_CONNECT_PORT, "0"));
        if (pin.isEmpty() || host.isEmpty() || port < 1) {
            call.reject("无线调试连接信息不完整");
            return;
        }
        background.execute(() -> {
            try {
                String message = action.run(
                    AdbIdentity.loadOrCreate(getContext()), host, port, pin);
                JSObject out = new JSObject();
                out.put("ok", true);
                out.put("message", message);
                call.resolve(out);
            } catch (Exception error) {
                call.reject(safeMessage(error, "后台屏操作失败"));
            }
        });
    }

    private void stopBackgroundBestEffort() {
        String pin = prefs().getString(PAIRED_PUBLIC_KEY, "");
        String host = prefs().getString(WIRELESS_HOST, "");
        int port = Integer.parseInt(prefs().getString(WIRELESS_CONNECT_PORT, "0"));
        if (pin.isEmpty() || host.isEmpty() || port < 1) {
            backgroundDisplay.stop("", 0, null, "");
            return;
        }
        try {
            background.execute(() -> {
                try {
                    backgroundDisplay.stop(
                        host, port, AdbIdentity.loadOrCreate(getContext()), pin);
                } catch (Exception ignored) {
                    // Emergency stop must still clear local display state.
                }
            });
        } catch (Exception ignored) {
            backgroundDisplay.stop("", 0, null, "");
        }
    }

    private Integer readGlobalInt(String key) {
        try {
            return Settings.Global.getInt(getContext().getContentResolver(), key);
        } catch (Exception ignored) {
            return null;
        }
    }

    private String readGlobalString(String key) {
        try {
            String value = Settings.Global.getString(getContext().getContentResolver(), key);
            return value == null ? "" : value;
        } catch (Exception ignored) {
            return "";
        }
    }

    private interface MainAction {
        void run() throws Exception;
    }

    private interface BackgroundAction {
        String run(AdbIdentity identity, String host, int port, String pin) throws Exception;
    }

    @Override
    protected void handleOnDestroy() {
        if (discovery != null) discovery.stop();
        background.shutdownNow();
        super.handleOnDestroy();
    }
}
