package com.yanzhi.mobile.share;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.OpenableColumns;
import android.util.Base64;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;

/**
 * Android 系统分享收件箱。
 *
 * 只做三件事：从 SEND / SEND_MULTIPLE / PROCESS_TEXT 提取文字和受限图片、暂存在内存、交给 JS 侧清洗。
 * 不访问网络、不落盘、不记录正文或文件名。附件字节以 base64 交给现有聊天上传链路，
 * 因此沿用用户“先检查再发送”的交互，不自动创建任务。
 */
@CapacitorPlugin(name = "ShareInbox")
public class ShareInboxPlugin extends Plugin {
    private static final int MAX_TEXT_CHARS = 200_000;
    private static final int MAX_ATTACHMENTS = 3;
    private static final long MAX_ATTACHMENT_BYTES = 6L * 1024L * 1024L;
    private static final String EXTRA_CONSUMED = "com.yanzhi.mobile.share.CONSUMED";

    private JSObject pending;

    @Override
    public void load() {
        Context context = getContext();
        Intent intent = getActivity() == null ? null : getActivity().getIntent();
        if (intent == null || intent.getBooleanExtra(EXTRA_CONSUMED, false)) return;
        pending = extractShare(context, intent);
        intent.putExtra(EXTRA_CONSUMED, true);
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        JSObject share = extractShare(getContext(), intent);
        if (share == null) return;
        pending = share;
        // retainUntilConsumed 覆盖 WebView 尚未挂好监听的冷启动窗口。
        notifyListeners("shareReceived", share, true);
    }

    @PluginMethod
    public void consume(PluginCall call) {
        JSObject result = new JSObject();
        result.put("share", pending == null ? JSONObject.NULL : pending);
        pending = null;
        call.resolve(result);
    }

    private static JSObject extractShare(Context context, Intent intent) {
        if (context == null || intent == null) return null;
        String action = intent.getAction();
        boolean processText = Intent.ACTION_PROCESS_TEXT.equals(action);
        if (!processText && !Intent.ACTION_SEND.equals(action) && !Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            return null;
        }

        String originalText = cleanText(charSequence(intent.getCharSequenceExtra(
            processText ? Intent.EXTRA_PROCESS_TEXT : Intent.EXTRA_TEXT
        )));
        boolean truncatedText = originalText.length() > MAX_TEXT_CHARS;
        String text = truncatedText ? originalText.substring(0, MAX_TEXT_CHARS) : originalText;
        String subject = processText
            ? ""
            : cleanText(charSequence(intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT)));
        if (subject.length() > 500) subject = subject.substring(0, 500);

        List<Uri> uris = collectUris(intent);
        JSArray attachments = new JSArray();
        int ignoredCount = 0;
        Set<String> seenUris = new LinkedHashSet<>();

        for (Uri uri : uris) {
            String key = String.valueOf(uri);
            if (!seenUris.add(key)) continue;
            if (attachments.length() >= MAX_ATTACHMENTS) {
                ignoredCount += 1;
                continue;
            }
            JSObject attachment = readImageAttachment(context, intent, uri);
            if (attachment == null) ignoredCount += 1;
            else attachments.put(attachment);
        }

        if (text.isEmpty() && subject.isEmpty() && attachments.length() == 0) return null;
        JSObject out = new JSObject();
        String signature = String.valueOf(action) + "\n" + text + "\n" + subject + "\n" + uris;
        out.put("id", UUID.nameUUIDFromBytes(signature.getBytes(StandardCharsets.UTF_8)).toString());
        out.put("text", text);
        out.put("subject", subject);
        out.put("receivedAt", System.currentTimeMillis());
        out.put("ignoredCount", Math.min(99, ignoredCount));
        out.put("truncatedText", truncatedText);
        out.put("attachments", attachments);
        return out;
    }

    @SuppressWarnings("deprecation")
    private static List<Uri> collectUris(Intent intent) {
        List<Uri> out = new ArrayList<>();
        if (Intent.ACTION_SEND.equals(intent.getAction())) {
            Uri single = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                ? intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class)
                : intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (single != null) out.add(single);
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction())) {
            ArrayList<Uri> many = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                ? intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri.class)
                : intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (many != null) out.addAll(many);
        }
        if (out.isEmpty() && intent.getClipData() != null) {
            for (int i = 0; i < intent.getClipData().getItemCount(); i++) {
                Uri uri = intent.getClipData().getItemAt(i).getUri();
                if (uri != null) out.add(uri);
            }
        }
        return out;
    }

    private static JSObject readImageAttachment(Context context, Intent intent, Uri uri) {
        ContentResolver resolver = context.getContentResolver();
        String type = resolver.getType(uri);
        if (type == null) type = intent.getType();
        type = type == null ? "" : type.toLowerCase(Locale.ROOT).split(";")[0].trim();
        if (!isAllowedImageType(type)) return null;

        byte[] bytes = readCapped(resolver, uri, MAX_ATTACHMENT_BYTES);
        if (bytes == null || bytes.length == 0) return null;

        String ext = type.equals("image/jpeg") ? "jpg" : type.substring("image/".length());
        String fallback = "shared-" + UUID.randomUUID().toString().substring(0, 8) + "." + ext;
        JSObject out = new JSObject();
        out.put("name", safeFileName(displayName(context, uri), fallback));
        out.put("size", bytes.length);
        out.put("type", type);
        out.put("dataUrl", "data:" + type + ";base64," + Base64.encodeToString(bytes, Base64.NO_WRAP));
        return out;
    }

    private static boolean isAllowedImageType(String type) {
        return "image/png".equals(type)
            || "image/jpeg".equals(type)
            || "image/webp".equals(type)
            || "image/gif".equals(type)
            || "image/bmp".equals(type);
    }

    private static byte[] readCapped(ContentResolver resolver, Uri uri, long maxBytes) {
        try (InputStream input = resolver.openInputStream(uri)) {
            if (input == null) return null;
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[16 * 1024];
            long total = 0;
            int read;
            while ((read = input.read(buffer)) != -1) {
                total += read;
                if (total > maxBytes) return null;
                out.write(buffer, 0, read);
            }
            return out.toByteArray();
        } catch (Exception ignored) {
            return null;
        }
    }

    private static String displayName(Context context, Uri uri) {
        try (Cursor cursor = context.getContentResolver().query(
            uri,
            new String[]{OpenableColumns.DISPLAY_NAME},
            null,
            null,
            null
        )) {
            if (cursor != null && cursor.moveToFirst()) {
                int index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (index >= 0) return cursor.getString(index);
            }
        } catch (Exception ignored) {
            // 查询失败时使用调用方生成的通用文件名。
        }
        return "";
    }

    private static String safeFileName(String candidate, String fallback) {
        String name = candidate == null ? "" : candidate.trim();
        int slash = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'));
        if (slash >= 0) name = name.substring(slash + 1);
        name = name.replaceAll("[\\p{Cntrl}]", "").trim();
        if (name.isEmpty()) name = fallback;
        return name.length() > 120 ? name.substring(0, 120) : name;
    }

    private static String charSequence(CharSequence value) {
        return value == null ? "" : value.toString();
    }

    private static String cleanText(String value) {
        if (value == null) return "";
        return value
            .replace("\u0000", "")
            .replace("\r\n", "\n")
            .replace('\r', '\n')
            .trim();
    }
}
