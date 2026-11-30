package com.yanzhi.mobile.phoneuse;

import android.content.Context;
import android.util.Base64;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Owns the shell-side virtual display used for background app execution.
 *
 * Commands are constructed from validated values in native code. No arbitrary
 * shell command or model-provided command string reaches adbd.
 */
final class BackgroundDisplayManager {
    private static final String REMOTE_DEX = "/data/local/tmp/yz-display-helper.dex";
    private static final String HELPER_CLASS = "com.yanzhi.mobile.phoneuse.helper.YzDisplayHelper";
    private static final Pattern DISPLAY_ID = Pattern.compile("YZ_DISPLAY_ID=(\\d+)");

    private String token = "";
    private int displayId = -1;
    private String packageName = "";

    synchronized boolean isRunning() {
        return displayId >= 0;
    }

    synchronized int displayId() {
        return displayId;
    }

    synchronized String packageName() {
        return packageName;
    }

    synchronized int start(
        Context context,
        String host,
        int port,
        AdbIdentity identity,
        String pin
    ) throws Exception {
        if (displayId >= 0) return displayId;
        String uid = AdbWirelessClient.runShell(host, port, identity, pin, "id -u").trim();
        if (!uid.equals("2000") && !uid.equals("0")) {
            throw new IllegalStateException("background display requires an authenticated ADB shell");
        }
        ensureHelper(context, host, port, identity, pin);
        String nextToken = randomToken();
        String base = remoteBase(nextToken);
        String command = "for f in /data/local/tmp/yz-display-*.out; do "
            + "[ -e \"$f\" ] && touch \"${f%.out}.stop\"; done; sleep 1; "
            + "rm -f " + base + ".stop " + base + ".out; "
            + "CLASSPATH=" + REMOTE_DEX + " nohup app_process /system/bin " + HELPER_CLASS
            + " " + nextToken + " 1080 1920 420 14400 > " + base + ".out 2>&1 </dev/null &";
        AdbWirelessClient.runShell(host, port, identity, pin, command);

        for (int i = 0; i < 12; i++) {
            Thread.sleep(250);
            String output = AdbWirelessClient.runShell(
                host,
                port,
                identity,
                pin,
                "cat " + base + ".out 2>/dev/null || true");
            Matcher matcher = DISPLAY_ID.matcher(output);
            if (matcher.find()) {
                int nextDisplay = Integer.parseInt(matcher.group(1));
                if (nextDisplay < 1) throw new IllegalStateException("invalid virtual display id");
                token = nextToken;
                displayId = nextDisplay;
                packageName = "";
                return displayId;
            }
            if (output.contains("Exception") || output.contains("SecurityException")) {
                throw new IllegalStateException(output.trim());
            }
        }
        throw new IllegalStateException("background display helper did not become ready");
    }

    synchronized String launchApp(
        String host,
        int port,
        AdbIdentity identity,
        String pin,
        String requestedPackage
    ) throws Exception {
        if (displayId < 1) throw new IllegalStateException("background display is not running");
        if (!requestedPackage.matches("[A-Za-z0-9_]+(?:\\.[A-Za-z0-9_]+)+")) {
            throw new IllegalArgumentException("invalid Android package name");
        }
        if (YzAccessibilityService.isBlockedPackage(requestedPackage)) {
            throw new IllegalArgumentException("sensitive package cannot be opened in background");
        }
        String resolved = AdbWirelessClient.runShell(
            host,
            port,
            identity,
            pin,
            "cmd package resolve-activity --brief " + requestedPackage).trim();
        String component = "";
        String[] lines = resolved.split("\\r?\\n");
        for (int i = lines.length - 1; i >= 0; i--) {
            String candidate = lines[i].trim();
            if (candidate.matches(requestedPackage + "/[A-Za-z0-9_.$]+")) {
                component = candidate;
                break;
            }
        }
        if (component.isEmpty()) throw new IllegalStateException("App has no launchable activity");
        String command = "am start --display " + displayId
            + " -a android.intent.action.MAIN"
            + " -c android.intent.category.LAUNCHER"
            + " -n " + component;
        String output = AdbWirelessClient.runShell(host, port, identity, pin, command);
        if (output.contains("Error:") || output.contains("Exception")) {
            throw new IllegalStateException(output.trim());
        }
        packageName = requestedPackage;
        return component;
    }

    synchronized void tap(
        String host,
        int port,
        AdbIdentity identity,
        String pin,
        int x,
        int y
    ) throws Exception {
        requireRunning();
        if (x < 0 || y < 0 || x > 20_000 || y > 20_000) {
            throw new IllegalArgumentException("invalid background display coordinates");
        }
        AdbWirelessClient.runShell(
            host,
            port,
            identity,
            pin,
            "input -d " + displayId + " tap " + x + " " + y);
    }

    synchronized void typeText(
        String host,
        int port,
        AdbIdentity identity,
        String pin,
        String text
    ) throws Exception {
        requireRunning();
        if (text == null || text.isEmpty() || text.length() > 20_000) {
            throw new IllegalArgumentException("invalid background display text");
        }
        String encoded = Base64.encodeToString(text.getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP);
        String command = "printf '%s' '" + encoded + "' | base64 -d > /data/local/tmp/yz-bg-input.txt; "
            + "input -d " + displayId + " text \"$(cat /data/local/tmp/yz-bg-input.txt)\"";
        AdbWirelessClient.runShell(host, port, identity, pin, command);
    }

    synchronized void back(String host, int port, AdbIdentity identity, String pin) throws Exception {
        requireRunning();
        AdbWirelessClient.runShell(
            host,
            port,
            identity,
            pin,
            "input -d " + displayId + " keyevent 4");
    }

    synchronized void stop(String host, int port, AdbIdentity identity, String pin) {
        if (displayId < 1 || token.isEmpty()) {
            try {
                AdbWirelessClient.runShell(
                    host,
                    port,
                    identity,
                    pin,
                    "for f in /data/local/tmp/yz-display-*.out; do "
                        + "[ -e \"$f\" ] && touch \"${f%.out}.stop\"; done");
            } catch (Exception ignored) {
                // Best-effort cleanup when no live manager state is available.
            }
            reset();
            return;
        }
        try {
            AdbWirelessClient.runShell(
                host,
                port,
                identity,
                pin,
                "touch " + remoteBase(token) + ".stop");
        } catch (Exception ignored) {
            // Local state is still cleared; a dead helper releases its display.
        } finally {
            reset();
        }
    }

    private synchronized void reset() {
        token = "";
        displayId = -1;
        packageName = "";
    }

    private void requireRunning() {
        if (displayId < 1) throw new IllegalStateException("background display is not running");
    }

    private static void ensureHelper(
        Context context,
        String host,
        int port,
        AdbIdentity identity,
        String pin
    ) throws Exception {
        byte[] dex;
        try (InputStream input = context.getAssets().open("yz-display-helper.dex")) {
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            byte[] buffer = new byte[4096];
            int read;
            while ((read = input.read(buffer)) != -1) output.write(buffer, 0, read);
            dex = output.toByteArray();
        }
        String expected = sha256(dex);
        String remote = AdbWirelessClient.runShell(
            host,
            port,
            identity,
            pin,
            "sha256sum " + REMOTE_DEX + " 2>/dev/null || true").trim();
        if (remote.startsWith(expected)) return;
        String encoded = Base64.encodeToString(dex, Base64.NO_WRAP);
        AdbWirelessClient.runShell(
            host,
            port,
            identity,
            pin,
            "printf '%s' '" + encoded + "' | base64 -d > " + REMOTE_DEX
                + " && chmod 644 " + REMOTE_DEX);
    }

    private static String remoteBase(String token) {
        return "/data/local/tmp/yz-display-" + token;
    }

    private static String randomToken() {
        byte[] bytes = new byte[12];
        new SecureRandom().nextBytes(bytes);
        StringBuilder out = new StringBuilder(24);
        for (byte value : bytes) out.append(String.format("%02x", value & 0xff));
        return out.toString();
    }

    private static String sha256(byte[] data) throws Exception {
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(data);
        StringBuilder out = new StringBuilder(digest.length * 2);
        for (byte value : digest) out.append(String.format("%02x", value & 0xff));
        return out.toString();
    }
}
