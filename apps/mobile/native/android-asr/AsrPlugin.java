package com.yanzhi.mobile.asr;

import android.Manifest;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ResolveInfo;
import android.content.pm.ServiceInfo;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.speech.RecognitionListener;
import android.speech.RecognitionService;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.util.Log;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.ArrayList;
import java.util.List;

/**
 * Android 系统原生语音识别（SpeechRecognizer）。
 *
 * ★ 为什么需要（2026-12-27 用户实报「任务语音说话没反应」）：
 *   移动端内嵌 Node 后端跑不了 whisper.cpp（ffmpeg/whisper 官方自动下载源均不含
 *   android 平台，466MB 模型也无法在手机上执行），而 WebView 里也没有可用的
 *   Web Speech API。系统 SpeechRecognizer 所有安卓机自带，支持中文离线/在线，
 *   零下载、零后端依赖，是移动端语音输入的正确落点。
 *
 * ★ 协议：transcribe({ lang }) → { ok, text?, reason? }。
 *   ok=true 时 text 为识别文本；ok=false 时 reason 为下面之一：
 *   NOT_AVAILABLE / PERMISSION_DENIED / NO_MATCH / NO_SPEECH / NETWORK_ERROR /
 *   BUSY / AUDIO_ERROR / CLIENT_ERROR / TIMEOUT / START_FAILED / ERROR_<code>。
 *
 * ★★ 两个真机必踩的坑（2026-12-27 实报 logcat 落锤）：
 *   ① 线程：Capacitor 插件方法跑在后台 HandlerThread，而 SpeechRecognizer 全部 API
 *      要求主线程；后台调用会抛
 *      "SpeechRecognizer should be used only from the application's main thread"。
 *      ⇒ 入口、权限回调、超时回调统一 main.post。
 *   ② 默认服务缺失：部分国产 ROM 装了 RecognitionService 但系统设置
 *      Settings.Secure."voice_recognition_service" 为 null，
 *      isRecognitionAvailable() 仍是 true，可 createSpeechRecognizer() 后立刻
 *      onError(5/ERROR_CLIENT)，logcat 为 "no selected voice recognition service"。
 *      ⇒ 显式解析已安装的 RecognitionService 组件，传给
 *      createSpeechRecognizer(ctx, component) 绕过系统默认设置。
 * ★ Android 11+ 包可见性：必须在 Manifest 里声明 RecognitionService 的 <queries>，
 *   否则 isRecognitionAvailable() 恒 false（apply-native-asr.cjs 幂等补齐）。
 * ★ 运行时权限：Capacitor 的 @Permission + @PermissionCallback 机制申请 RECORD_AUDIO
 *   （Plugin 基类没有 onRequestPermissionsResult，直接调 ActivityCompat 回调不会回来），
 *   授权后再启动识别。
 * ★ 全链路 Log 埋点（TAG=YZASR）：识别失败在 logcat 可见，不再只能靠猜。
 */
@CapacitorPlugin(
        name = "YzAsr",
        permissions = {
                @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO })
        }
)
public class AsrPlugin extends Plugin {

    private static final String TAG = "YZASR";
    /** 说话 + 识别的总超时闸；到点必释放麦克风与识别器，不挂死调用方。 */
    private static final long TOTAL_TIMEOUT_MS = 30000L;

    private SpeechRecognizer recognizer;
    private PluginCall activeCall;
    private String activeLang = "zh-CN";
    private boolean activePreferOffline = false;
    private Runnable timeoutTask;
    private final Handler main = new Handler(Looper.getMainLooper());

    /** 系统识别服务/输入面板诊断，供前端把「为什么不行」直接说明白。 */
    @PluginMethod
    public void status(final PluginCall call) {
        main.post(new Runnable() {
            @Override
            public void run() {
                Context ctx = getContext();
                JSObject out = new JSObject();
                ArrayList<String> services = listRecognitionServices(ctx);
                JSArray arr = new JSArray();
                for (String item : services) arr.put(item);
                ComponentName selected = resolveRecognitionService(ctx);
                out.put("available", ctx != null && SpeechRecognizer.isRecognitionAvailable(ctx));
                out.put("services", arr);
                out.put("selected", selected == null ? "" : selected.flattenToShortString());
                out.put("activityFallback", resolveSpeechActivityIntent(ctx, "zh-CN") != null);
                out.put("permission", getPermissionState("microphone").toString());
                call.resolve(out);
            }
        });
    }

    @PluginMethod
    public void transcribe(final PluginCall call) {
        // ★ 必须在主线程调用 SpeechRecognizer（Capacitor 插件方法在后台线程）
        main.post(new Runnable() {
            @Override
            public void run() {
                transcribeOnMain(call);
            }
        });
    }

    private void transcribeOnMain(final PluginCall call) {
        if (activeCall != null) {
            call.reject("BUSY", "已有语音识别在进行中");
            return;
        }
        final String lang = call.getString("lang", "zh-CN");
        activePreferOffline = Boolean.TRUE.equals(call.getBoolean("preferOffline", Boolean.FALSE));
        final Context ctx = getContext();
        if (ctx == null) {
            call.resolve(result(false, "", "NO_CONTEXT"));
            return;
        }
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            if (getActivity() == null) {
                call.resolve(result(false, "", "PERMISSION_DENIED"));
                return;
            }
            activeCall = call;
            activeLang = lang;
            Log.i(TAG, "申请 RECORD_AUDIO 权限");
            requestPermissionForAlias("microphone", call, "micPermissionCallback");
            return;
        }
        startRecognition(call, lang, activePreferOffline);
    }

    @PermissionCallback
    private void micPermissionCallback(final PluginCall call) {
        main.post(new Runnable() {
            @Override
            public void run() {
                if (getPermissionState("microphone") != PermissionState.GRANTED) {
                    activeCall = null;
                    Log.w(TAG, "RECORD_AUDIO 被拒绝");
                    call.resolve(result(false, "", "PERMISSION_DENIED"));
                    return;
                }
                Log.i(TAG, "RECORD_AUDIO 已授权");
                startRecognition(call, activeLang, activePreferOffline);
            }
        });
    }

    /** 松手/点击停止：让系统识别器做最后结果回调，不直接销毁。 */
    @PluginMethod
    public void stop(final PluginCall call) {
        main.post(new Runnable() {
            @Override
            public void run() {
                if (Boolean.TRUE.equals(call.getBoolean("cancel", Boolean.FALSE))) {
                    finish(false, "", "CANCELLED");
                    call.resolve(result(true, "", ""));
                    return;
                }
                if (recognizer != null) {
                    try {
                        recognizer.stopListening();
                    } catch (Exception ignored) { /* 已结束 */ }
                }
                call.resolve(result(true, "", ""));
            }
        });
    }

    /** 上滑/取消：丢弃当前结果并释放麦克风。 */
    @PluginMethod
    public void cancel(final PluginCall call) {
        main.post(new Runnable() {
            @Override
            public void run() {
                finish(false, "", "CANCELLED");
                call.resolve(result(true, "", ""));
            }
        });
    }

    /**
     * 解析可用的 RecognitionService 组件。
     * 1) 系统设置显式指定了默认识别服务 → 用它；
     * 2) 否则（国产 ROM 常见 null）枚举已启用的 RecognitionService 组件，默认标记优先；
     *    返回的 ComponentName 直接传给 createSpeechRecognizer(ctx, component)，
     *    避免 "no selected voice recognition service" → onError(5)。
     */
    private ComponentName resolveRecognitionService(Context ctx) {
        if (ctx == null) return null;
        String selected = null;
        try {
            selected = Settings.Secure.getString(
                    ctx.getContentResolver(), "voice_recognition_service");
        } catch (Throwable e) {
            Log.w(TAG, "读取 voice_recognition_service 失败: " + e.getMessage());
        }
        ComponentName fromSetting = parseComponent(selected);
        if (fromSetting != null) {
            Log.i(TAG, "识别服务(系统设置)=" + fromSetting.flattenToShortString());
            return fromSetting;
        }
        try {
            Intent intent = new Intent(RecognitionService.SERVICE_INTERFACE);
            List<ResolveInfo> list = ctx.getPackageManager().queryIntentServices(intent, 0);
            ResolveInfo best = null;
            if (list != null) {
                for (int i = 0; i < list.size(); i++) {
                    ResolveInfo ri = list.get(i);
                    ServiceInfo si = ri.serviceInfo;
                    if (si == null || !si.enabled) continue;
                    if (best == null || preferResolveInfo(ri, best)) best = ri;
                }
            }
            if (best != null && best.serviceInfo != null) {
                ComponentName cn = new ComponentName(
                        best.serviceInfo.packageName, best.serviceInfo.name);
                Log.i(TAG, "识别服务(自动选择)=" + cn.flattenToShortString());
                return cn;
            }
        } catch (Throwable e) {
            Log.w(TAG, "枚举 RecognitionService 失败: " + e.getMessage());
        }
        Log.w(TAG, "未发现可用的 RecognitionService 组件");
        return null;
    }

    private static ArrayList<String> listRecognitionServices(Context ctx) {
        ArrayList<String> out = new ArrayList<>();
        if (ctx == null) return out;
        try {
            Intent intent = new Intent(RecognitionService.SERVICE_INTERFACE);
            List<ResolveInfo> list = ctx.getPackageManager().queryIntentServices(intent, 0);
            if (list != null) {
                for (ResolveInfo ri : list) {
                    ServiceInfo si = ri.serviceInfo;
                    if (si == null || !si.enabled) continue;
                    out.add(new ComponentName(si.packageName, si.name).flattenToShortString());
                }
            }
        } catch (Throwable ignored) { }
        return out;
    }

    private static Intent buildSpeechActivityIntent(Context ctx, String lang) {
        if (ctx == null) return null;
        Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
        intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false);
        if (lang != null && !lang.trim().isEmpty()) {
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang.trim());
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, lang.trim());
        }
        return intent;
    }

    private static Intent resolveSpeechActivityIntent(Context ctx, String lang) {
        Intent intent = buildSpeechActivityIntent(ctx, lang);
        if (intent == null) return null;
        try {
            return intent.resolveActivity(ctx.getPackageManager()) != null ? intent : null;
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static ComponentName parseComponent(String value) {
        if (value == null) return null;
        String v = value.trim();
        if (v.isEmpty()) return null;
        int slash = v.indexOf('/');
        if (slash <= 0 || slash >= v.length() - 1) return null;
        String pkg = v.substring(0, slash);
        String cls = v.substring(slash + 1);
        if (cls.startsWith(".")) cls = pkg + cls;
        return new ComponentName(pkg, cls);
    }

    private static boolean preferResolveInfo(ResolveInfo a, ResolveInfo b) {
        if (a.isDefault != b.isDefault) return a.isDefault;
        return a.priority > b.priority;
    }

    private void startRecognition(final PluginCall call, final String lang, final boolean preferOffline) {
        final Context ctx = getContext();
        try {
            destroyRecognizer();
            activeCall = call;
            activeLang = lang;
            if (!SpeechRecognizer.isRecognitionAvailable(ctx)) {
                Log.w(TAG, "SpeechRecognizer 不可用，尝试回退系统语音输入面板");
                if (startFallbackActivity(call, lang)) return;
                finish(false, "", "NOT_AVAILABLE");
                return;
            }
            ComponentName service = resolveRecognitionService(ctx);
            try {
                recognizer = service != null
                        ? SpeechRecognizer.createSpeechRecognizer(ctx, service)
                        : SpeechRecognizer.createSpeechRecognizer(ctx);
            } catch (Throwable createError) {
                Log.w(TAG, "createSpeechRecognizer 失败，尝试系统语音输入面板", createError);
                if (startFallbackActivity(call, lang)) return;
                finish(false, "", "START_FAILED");
                return;
            }
            recognizer.setRecognitionListener(new RecognitionListener() {
                @Override
                public void onReadyForSpeech(Bundle params) {
                    Log.i(TAG, "onReadyForSpeech lang=" + activeLang);
                }

                @Override
                public void onBeginningOfSpeech() { /* noop */ }

                @Override
                public void onRmsChanged(float rmsdB) { /* noop */ }

                @Override
                public void onBufferReceived(byte[] buffer) { /* noop */ }

                @Override
                public void onEndOfSpeech() {
                    Log.i(TAG, "onEndOfSpeech");
                }

                @Override
                public void onError(int error) {
                    Log.w(TAG, "onError=" + error + " (" + mapError(error) + ")");
                    finish(false, "", mapError(error));
                }

                @Override
                public void onResults(Bundle results) {
                    ArrayList<String> matches = results != null
                            ? results.getStringArrayList(RecognizerIntent.EXTRA_RESULTS)
                            : null;
                    String text = (matches != null && !matches.isEmpty()) ? matches.get(0).trim() : "";
                    Log.i(TAG, "onResults len=" + text.length());
                    if (text.isEmpty()) finish(false, "", "NO_MATCH");
                    else finish(true, text, "");
                }

                @Override
                public void onPartialResults(Bundle partialResults) { /* noop */ }

                @Override
                public void onEvent(int eventType, Bundle params) { /* noop */ }
            });
            Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            if (lang != null && !lang.trim().isEmpty()) {
                intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang.trim());
                intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, lang.trim());
            }
            if (preferOffline) intent.putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true);
            intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
            intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false);
            Log.i(TAG, "startListening lang=" + lang + " service="
                    + (service == null ? "default" : service.flattenToShortString()));
            recognizer.startListening(intent);
            armTimeout();
        } catch (Throwable e) {
            Log.e(TAG, "startRecognition 异常", e);
            if (startFallbackActivity(call, lang)) return;
            finish(false, "", "START_FAILED");
        }
    }

    /** 没有 RecognitionService 时的保底：调起厂商系统语音输入面板（返回文本经 ActivityResult 回传）。 */
    private boolean startFallbackActivity(final PluginCall call, final String lang) {
        if (getActivity() == null) return false;
        final Context ctx = getContext();
        Intent intent = resolveSpeechActivityIntent(ctx, lang);
        if (intent == null) {
            Log.w(TAG, "系统语音输入面板也不可用");
            return false;
        }
        try {
            destroyRecognizer();
            activeCall = call;
            activeLang = lang;
            armTimeout();
            startActivityForResult(call, intent, "speechActivityResult");
            Log.i(TAG, "启动系统语音输入面板 lang=" + lang);
            return true;
        } catch (Throwable e) {
            Log.w(TAG, "启动系统语音输入面板失败", e);
            clearTimeout();
            return false;
        }
    }

    @ActivityCallback
    private void speechActivityResult(final PluginCall call, ActivityResult activityResult) {
        if (activeCall == null) return;
        try {
            if (activityResult.getResultCode() != android.app.Activity.RESULT_OK) {
                finish(false, "", "CANCELLED");
                return;
            }
            android.content.Intent data = activityResult.getData();
            ArrayList<String> matches = data != null
                    ? data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)
                    : null;
            String text = (matches != null && !matches.isEmpty()) ? matches.get(0).trim() : "";
            if (text.isEmpty()) finish(false, "", "NO_MATCH");
            else finish(true, text, "");
        } catch (Throwable e) {
            finish(false, "", "START_FAILED");
        }
    }

    private void armTimeout() {
        clearTimeout();
        timeoutTask = new Runnable() {
            @Override
            public void run() {
                Log.w(TAG, "识别超时 " + TOTAL_TIMEOUT_MS + "ms");
                finish(false, "", "TIMEOUT");
            }
        };
        main.postDelayed(timeoutTask, TOTAL_TIMEOUT_MS);
    }

    private void clearTimeout() {
        if (timeoutTask != null) {
            main.removeCallbacks(timeoutTask);
            timeoutTask = null;
        }
    }

    private void finish(boolean ok, String text, String reason) {
        clearTimeout();
        PluginCall call = activeCall;
        activeCall = null;
        destroyRecognizer();
        if (call == null) return;
        call.resolve(result(ok, text, reason));
    }

    private void destroyRecognizer() {
        if (recognizer != null) {
            try { recognizer.stopListening(); } catch (Exception ignored) { /* noop */ }
            try { recognizer.destroy(); } catch (Exception ignored) { /* noop */ }
            recognizer = null;
        }
    }

    private static JSObject result(boolean ok, String text, String reason) {
        JSObject out = new JSObject();
        out.put("ok", ok);
        if (ok) out.put("text", text);
        if (reason != null && !reason.isEmpty()) out.put("reason", reason);
        return out;
    }

    private static String mapError(int error) {
        switch (error) {
            case SpeechRecognizer.ERROR_NO_MATCH: return "NO_MATCH";
            case SpeechRecognizer.ERROR_SPEECH_TIMEOUT: return "NO_SPEECH";
            case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS: return "PERMISSION_DENIED";
            case SpeechRecognizer.ERROR_NETWORK:
            case SpeechRecognizer.ERROR_NETWORK_TIMEOUT: return "NETWORK_ERROR";
            case SpeechRecognizer.ERROR_RECOGNIZER_BUSY: return "BUSY";
            case SpeechRecognizer.ERROR_AUDIO: return "AUDIO_ERROR";
            case SpeechRecognizer.ERROR_CLIENT: return "CLIENT_ERROR";
            default: return "ERROR_" + error;
        }
    }
}
