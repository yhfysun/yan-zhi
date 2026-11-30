package com.yanzhi.mobile.phoneuse.helper;

import android.content.Context;
import android.graphics.PixelFormat;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.Looper;

import java.io.File;

/**
 * Shell-side display owner used only after ADB shell authentication succeeds.
 * The app process never asks for arbitrary shell commands.
 */
public final class YzDisplayHelper {
    private YzDisplayHelper() {}

    public static void main(String[] args) throws Exception {
        Looper.prepareMainLooper();
        Class<?> activityThread = Class.forName("android.app.ActivityThread");
        Object thread = activityThread.getMethod("currentActivityThread").invoke(null);
        if (thread == null) thread = activityThread.getMethod("systemMain").invoke(null);
        Context systemContext = (Context) activityThread.getMethod("getSystemContext").invoke(thread);
        Context context = systemContext.createPackageContext(
            "com.android.shell",
            Context.CONTEXT_IGNORE_SECURITY);
        DisplayManager displays = (DisplayManager) context.getSystemService(Context.DISPLAY_SERVICE);
        if (displays == null) throw new IllegalStateException("display service unavailable");

        String token = args.length > 0 ? args[0] : "";
        if (!token.matches("[a-f0-9]{24,64}")) throw new IllegalArgumentException("invalid helper token");
        int width = args.length > 1 ? Integer.parseInt(args[1]) : 1080;
        int height = args.length > 2 ? Integer.parseInt(args[2]) : 1920;
        int density = args.length > 3 ? Integer.parseInt(args[3]) : 420;
        int lifetimeSeconds = args.length > 4 ? Integer.parseInt(args[4]) : 14_400;
        ImageReader reader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 3);
        HandlerThread imageThread = new HandlerThread("YanZhiDisplayImages");
        imageThread.start();
        Handler handler = new Handler(imageThread.getLooper());
        reader.setOnImageAvailableListener((source) -> {
            Image image = source.acquireLatestImage();
            if (image != null) image.close();
        }, handler);
        VirtualDisplay display = displays.createVirtualDisplay(
            "YanZhiBackground",
            width,
            height,
            density,
            reader.getSurface(),
            DisplayManager.VIRTUAL_DISPLAY_FLAG_PUBLIC
                | 512
                | 1024);
        if (display == null) throw new IllegalStateException("virtual display was rejected");

        System.out.println("YZ_DISPLAY_ID=" + display.getDisplay().getDisplayId());
        System.out.flush();
        File stop = new File("/data/local/tmp/yz-display-" + token + ".stop");
        long deadline = System.currentTimeMillis() + Math.max(60, lifetimeSeconds) * 1000L;
        while (!stop.exists() && System.currentTimeMillis() < deadline) {
            Thread.sleep(500);
        }
        display.release();
        reader.close();
        imageThread.quitSafely();
    }
}
