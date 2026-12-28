package com.yanzhi.mobile.screenhost;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.PixelFormat;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.Looper;
import android.util.Base64;
import android.util.DisplayMetrics;
import android.view.WindowManager;

import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.util.concurrent.atomic.AtomicBoolean;

import com.yanzhi.mobile.phoneuse.AdbShellBridge;
import com.yanzhi.mobile.phoneuse.YzAccessibilityService;

/**
 * 手机被控端 · 投屏采集前台服务。
 * ------------------------------------------------------------------
 * MediaProjection token 由授权 Activity 结果传入（ScreenHostPlugin），本服务持有
 * VirtualDisplay + ImageReader，按档期出 JPEG 帧回调给插件的 'frame' 事件。
 *
 * ★ 护栏（明示原则）：常驻「正在共享屏幕」通知，不可静默采集；系统弹条停止 →
 *   MediaProjection.Callback.onStop 立即自毁并作废授权（stoppedSink）。
 * ★ Android 14（U）硬性时序：必须先 projection.registerCallback 再
 *   createVirtualDisplay，否则 SecurityException（12 实测踩坑点，勿动顺序）。
 */
public class ScreenHostService extends Service {

    public interface FrameSink {
        void onFrame(String base64Jpeg, int width, int height, int screenW, int screenH, long ts);
    }

    /** 插件挂接的帧出口（进程内单例；服务重启覆盖） */
    public static volatile FrameSink frameSink;
    public static volatile Runnable stoppedSink;
    public static volatile int fps = 10;
    public static volatile int jpegQuality = 60;

    private static final String CHANNEL_ID = "yz_screen_host";
    private static final int NOTIFICATION_ID = 0x5C4E01;
    private static final int MAX_WIDTH = 3840;

    private static volatile boolean running = false;

    public static boolean isRunning() {
        return running;
    }

    public static void config(int nextFps, int nextQuality) {
        fps = Math.max(1, Math.min(30, nextFps));
        jpegQuality = Math.max(20, Math.min(95, nextQuality));
    }

    public static void start(Context ctx, Intent resultData, int fpsArg, int qualityArg, int maxWidthArg) {
        Intent intent = new Intent(ctx, ScreenHostService.class);
        intent.putExtra("resultData", resultData);
        intent.putExtra("fps", fpsArg);
        intent.putExtra("quality", qualityArg);
        intent.putExtra("maxWidth", maxWidthArg);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            ctx.startForegroundService(intent);
        } else {
            ctx.startService(intent);
        }
    }

    /**
     * 无障碍截图模式启动（Android 11+）：不申请 MediaProjection，不需要系统授权弹窗，
     * 直接由已连接的 YzAccessibilityService.takeScreenshot 持续出帧。系统限频约 3fps。
     */
    public static void startAccessibility(Context ctx, int fpsArg, int qualityArg, int maxWidthArg) {
        Intent intent = new Intent(ctx, ScreenHostService.class);
        intent.putExtra("mode", "a11y");
        intent.putExtra("fps", fpsArg);
        intent.putExtra("quality", qualityArg);
        intent.putExtra("maxWidth", maxWidthArg);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            ctx.startForegroundService(intent);
        } else {
            ctx.startService(intent);
        }
    }

    /** ADB shell 截图模式启动：用无线配对好的调试端口执行 screencap -p（无投屏弹窗，不依赖无障碍） */
    public static void startAdb(Context ctx, int fpsArg, int qualityArg, int maxWidthArg) {
        Intent intent = new Intent(ctx, ScreenHostService.class);
        intent.putExtra("mode", "adb");
        intent.putExtra("fps", fpsArg);
        intent.putExtra("quality", qualityArg);
        intent.putExtra("maxWidth", maxWidthArg);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            ctx.startForegroundService(intent);
        } else {
            ctx.startService(intent);
        }
    }

    public static void stop(Context ctx) {
        ctx.stopService(new Intent(ctx, ScreenHostService.class));
    }

    private MediaProjection projection;
    private MediaProjection.Callback callback;
    private VirtualDisplay virtualDisplay;
    private ImageReader reader;
    private HandlerThread thread;
    private Handler handler;
    private final AtomicBoolean busy = new AtomicBoolean(false);
    private int captureMaxWidth = 1280;
    private long intervalMs = 100;
    /** 采集通道：media=MediaProjection（系统授权弹窗） / a11y=无障碍截图 / adb=无线调试 shell screencap */
    private volatile String captureMode = "media";
    private final Runnable captureTick = new Runnable() {
        @Override
        public void run() {
            if ("a11y".equals(captureMode)) {
                grabA11yFrame();
            } else if ("adb".equals(captureMode)) {
                grabAdbFrame();
            } else {
                grabFrame();
            }
            if (handler != null) handler.postDelayed(this, intervalMs);
        }
    };

    private final DisplayManager.DisplayListener displayListener = new DisplayManager.DisplayListener() {
        @Override
        public void onDisplayAdded(int displayId) {
        }

        @Override
        public void onDisplayRemoved(int displayId) {
        }

        @Override
        public void onDisplayChanged(int displayId) {
            // 旋转/分辨率变化：按新尺寸重建采集面（旧 reader 若留着，帧会拉伸错位）
            if (displayId != android.view.Display.DEFAULT_DISPLAY || projection == null) return;
            handler.post(() -> recreateDisplaySurface());
        }
    };

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String wantMode = intent == null ? null : intent.getStringExtra("mode");
        boolean wantProjection = wantMode == null || "media".equals(wantMode);
        if (running) {
            // 二次 start（新会话/调档）：只更新参数，不重建 projection（token 已被消费）
            if (intent != null) {
                fps = Math.max(1, Math.min(30, intent.getIntExtra("fps", fps)));
                jpegQuality = Math.max(20, Math.min(95, intent.getIntExtra("quality", jpegQuality)));
                captureMaxWidth = Math.max(320, Math.min(MAX_WIDTH, intent.getIntExtra("maxWidth", captureMaxWidth)));
                intervalMs = "media".equals(captureMode)
                    ? 1000L / Math.max(1, fps)
                    : Math.max(380L, 1000L / Math.max(1, fps));
            }
            return START_NOT_STICKY;
        }
        final Intent resultData = wantProjection && intent != null ? intent.getParcelableExtra("resultData") : null;
        if (wantProjection && resultData == null) {
            stopSelf();
            return START_NOT_STICKY;
        }
        fps = Math.max(1, Math.min(30, intent.getIntExtra("fps", 10)));
        jpegQuality = Math.max(20, Math.min(95, intent.getIntExtra("quality", 60)));
        captureMaxWidth = Math.max(320, Math.min(MAX_WIDTH, intent.getIntExtra("maxWidth", 1280)));
        captureMode = wantProjection ? "media" : ("adb".equals(wantMode) ? "adb" : "a11y");
        intervalMs = "media".equals(captureMode)
            ? 1000L / Math.max(1, fps)
            : Math.max(380L, 1000L / Math.max(1, fps));

        createNotificationChannel();
        Notification notification = new Notification.Builder(this, CHANNEL_ID)
            .setContentTitle("言智正在共享屏幕")
            .setContentText("远程控制进行中，点按返回言智可断开")
            .setSmallIcon(android.R.drawable.stat_sys_warning)
            .setOngoing(true)
            .setContentIntent(openAppPendingIntent())
            .build();
        try {
            if (!"media".equals(captureMode)) {
                // 无障碍截图 / ADB 截图不需要 mediaProjection 前台类型（没有 projection 令牌，用它会抛 SecurityException）
                if (Build.VERSION.SDK_INT >= 34) {
                    startForeground(NOTIFICATION_ID, notification,
                        android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
                } else {
                    startForeground(NOTIFICATION_ID, notification);
                }
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, notification,
                    android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION);
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
        } catch (Exception e) {
            captureMode = "media";
            stopSelf();
            return START_NOT_STICKY;
        }

        thread = new HandlerThread("yz-screen-host");
        thread.start();
        handler = new Handler(thread.getLooper());

        if (!"media".equals(captureMode)) {
            running = true;
            handler.postDelayed(captureTick, intervalMs);
            return START_NOT_STICKY;
        }

        MediaProjectionManager mgr = (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);
        projection = mgr.getMediaProjection(Activity.RESULT_OK, resultData);
        if (projection == null) {
            stopSelf();
            return START_NOT_STICKY;
        }

        // ★ Android 14 硬性要求：registerCallback 必须先于 createVirtualDisplay
        callback = new MediaProjection.Callback() {
            @Override
            public void onStop() {
                handler.post(ScreenHostService.this::stopSelf);
            }
        };
        projection.registerCallback(callback, handler);

        recreateDisplaySurface();
        DisplayManager dm = (DisplayManager) getSystemService(Context.DISPLAY_SERVICE);
        dm.registerDisplayListener(displayListener, handler);
        handler.postDelayed(captureTick, intervalMs);
        running = true;
        return START_NOT_STICKY;
    }

    private int[] currentDisplaySize() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowManager wm = (WindowManager) getSystemService(Context.WINDOW_SERVICE);
            android.graphics.Rect bounds = wm.getCurrentWindowMetrics().getBounds();
            return new int[] { bounds.width(), bounds.height() };
        }
        DisplayMetrics dm = new DisplayMetrics();
        @SuppressWarnings("deprecation")
        android.view.Display display = ((WindowManager) getSystemService(Context.WINDOW_SERVICE)).getDefaultDisplay();
        display.getRealMetrics(dm);
        return new int[] { dm.widthPixels, dm.heightPixels };
    }

    private int currentDpi() {
        DisplayMetrics dm = getResources().getDisplayMetrics();
        return Math.max(120, dm.densityDpi);
    }

    private int surfaceW = 0;
    private int surfaceH = 0;
    private int surfaceDpi = 0;

    /**
     * 建立/更新采集面。
     * Android 14 起同一个 MediaProjection 只允许 createVirtualDisplay 一次（重复调用直接
     * SecurityException 崩进程）；熄屏/旋转触发的 onDisplayChanged 以前会重建 VirtualDisplay，
     * 导致锁屏瞬间整个 App 进程被杀。现在只在尺寸真变化时用 resize + setSurface 换采集面，
     * 失败也只停服务不崩溃。
     */
    private void recreateDisplaySurface() {
        if (projection == null) return;
        int[] size = currentDisplaySize();
        int w = size[0];
        int h = size[1];
        if (w <= 0 || h <= 0) return;
        int dpi = currentDpi();
        try {
            if (virtualDisplay == null) {
                reader = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 2);
                virtualDisplay = projection.createVirtualDisplay(
                    "yz-rc-display", w, h, dpi,
                    DisplayManager.VIRTUAL_DISPLAY_FLAG_PUBLIC,
                    reader.getSurface(), null, handler);
                surfaceW = w;
                surfaceH = h;
                surfaceDpi = dpi;
                return;
            }
            if (w == surfaceW && h == surfaceH && dpi == surfaceDpi) return;
            ImageReader nextReader = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 2);
            ImageReader oldReader = reader;
            reader = nextReader;
            virtualDisplay.resize(w, h, dpi);
            virtualDisplay.setSurface(nextReader.getSurface());
            surfaceW = w;
            surfaceH = h;
            surfaceDpi = dpi;
            if (oldReader != null) oldReader.close();
        } catch (Exception e) {
            // 系统收回授权/重建失败：不崩溃，停掉服务由控制端重连时重新走系统授权
            stopSelf();
        }
    }

    private void grabFrame() {
        FrameSink sink = frameSink;
        ImageReader r = reader;
        if (sink == null || r == null || busy.get()) return;
        busy.set(true);
        try {
            Image image = r.acquireLatestImage();
            if (image == null) return;
            Bitmap full = toBitmap(image);
            image.close();
            if (full == null) return;
            emitBitmap(full);
        } catch (Exception ignored) {
            // 单帧失败不拖垮循环（SurfaceFlinger 偶发脏帧）
        } finally {
            busy.set(false);
        }
    }

    /**
     * 无障碍截图取一帧（免投屏授权弹窗）。失败/过频直接跳过本 tick，下一轮再取。
     */
    private void grabA11yFrame() {
        final FrameSink sink = frameSink;
        final YzAccessibilityService acc = YzAccessibilityService.getInstance();
        if (sink == null) return;
        if (acc == null || !acc.supportsScreenShot()) {
            // 无障碍服务断开（被 ROM 清掉/被杀）：立即收尾，控制端会看到 stopped 并回落到投屏授权流程
            Handler h = handler;
            if (h != null) h.post(ScreenHostService.this::stopSelf);
            return;
        }
        if (busy.get()) return;
        busy.set(true);
        acc.captureScreen((bmp, error) -> {
            if (bmp == null) {
                busy.set(false);
                return;
            }
            Handler h = handler;
            if (h == null) {
                busy.set(false);
                try { bmp.recycle(); } catch (Exception ignored) { }
                return;
            }
            h.post(() -> {
                try {
                    emitBitmap(bmp);
                } finally {
                    busy.set(false);
                }
            });
        });
    }

    private int adbFailCount = 0;

    /**
     * ADB shell 截图取一帧：通过无线调试已配对端口执行 screencap -p。
     * 连续 3 次失败（端口变化/配对失效）→ 自动回退无障碍截图；无障碍也不可用则停采集。
     */
    private void grabAdbFrame() {
        if (frameSink == null || busy.get()) return;
        busy.set(true);
        try {
            byte[] png;
            try {
                png = AdbShellBridge.screencapPng(getApplicationContext());
            } catch (Exception e) {
                adbFailCount++;
                if (adbFailCount >= 3) {
                    YzAccessibilityService acc = YzAccessibilityService.getInstance();
                    if (acc != null && acc.supportsScreenShot()) {
                        captureMode = "a11y";
                        intervalMs = Math.max(380L, 1000L / Math.max(1, fps));
                        adbFailCount = 0;
                    } else {
                        Handler h = handler;
                        if (h != null) h.post(ScreenHostService.this::stopSelf);
                        else stopSelf();
                    }
                }
                return;
            }
            adbFailCount = 0;
            if (png == null || png.length == 0) return;
            Bitmap bmp = BitmapFactory.decodeByteArray(png, 0, png.length);
            if (bmp != null) emitBitmap(bmp);
        } catch (Exception ignored) {
        } finally {
            busy.set(false);
        }
    }

    /** 统一出帧：超宽缩放 → JPEG → base64 交给插件 frameSink */
    private void emitBitmap(Bitmap full) {
        FrameSink sink = frameSink;
        if (full == null || sink == null) return;
        int screenW = full.getWidth();
        int screenH = full.getHeight();
        Bitmap out = full;
        int maxEdge = Math.max(screenW, screenH);
        if (maxEdge > captureMaxWidth) {
            float ratio = captureMaxWidth / (float) maxEdge;
            int nw = Math.max(1, Math.round(screenW * ratio));
            int nh = Math.max(1, Math.round(screenH * ratio));
            out = Bitmap.createScaledBitmap(full, nw, nh, true);
            if (out != full) full.recycle();
        }
        ByteArrayOutputStream bos = new ByteArrayOutputStream(96 * 1024);
        out.compress(Bitmap.CompressFormat.JPEG, jpegQuality, bos);
        int ow = out.getWidth();
        int oh = out.getHeight();
        if (out != full) out.recycle();
        byte[] bytes = bos.toByteArray();
        sink.onFrame(Base64.encodeToString(bytes, Base64.NO_WRAP), ow, oh, screenW, screenH,
            System.currentTimeMillis());
    }

    private PendingIntent openAppPendingIntent() {
        try {
            Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
            if (launch == null) return null;
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
            return PendingIntent.getActivity(this, 0x5C4E01, launch, flags);
        } catch (Exception e) {
            return null;
        }
    }

    /** RGBA_8888 → Bitmap：stride 含行尾 padding，必须逐行拷贝，否则斜纹/错色 */
    private static Bitmap toBitmap(Image image) {
        Image.Plane plane = image.getPlanes()[0];
        ByteBuffer buffer = plane.getBuffer();
        int pixelStride = plane.getPixelStride();
        int rowStride = plane.getRowStride();
        int rowPadding = rowStride - pixelStride * image.getWidth();
        Bitmap padded = Bitmap.createBitmap(image.getWidth() + rowPadding / pixelStride, image.getHeight(),
            Bitmap.Config.ARGB_8888);
        padded.copyPixelsFromBuffer(buffer);
        if (rowPadding == 0) return padded;
        Bitmap cropped = Bitmap.createBitmap(padded, 0, 0, image.getWidth(), image.getHeight());
        padded.recycle();
        return cropped;
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        NotificationChannel existing = nm.getNotificationChannel(CHANNEL_ID);
        if (existing != null) return;
        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID, "屏幕共享（远程控制）", NotificationManager.IMPORTANCE_LOW);
        channel.setDescription("言智手机被控端正在被远程控制时显示");
        nm.createNotificationChannel(channel);
    }

    @Override
    public void onDestroy() {
        running = false;
        captureMode = "media";
        if (handler != null) {
            handler.removeCallbacks(captureTick);
            DisplayManager dm = (DisplayManager) getSystemService(Context.DISPLAY_SERVICE);
            try {
                dm.unregisterDisplayListener(displayListener);
            } catch (Exception ignored) {
            }
        }
        if (virtualDisplay != null) {
            virtualDisplay.release();
            virtualDisplay = null;
        }
        if (reader != null) {
            reader.close();
            reader = null;
        }
        if (projection != null) {
            if (callback != null) {
                try {
                    projection.unregisterCallback(callback);
                } catch (Exception ignored) {
                }
            }
            try {
                projection.stop();
            } catch (Exception ignored) {
            }
            projection = null;
        }
        if (thread != null) {
            thread.quitSafely();
            thread = null;
        }
        handler = null;
        FrameSink sink = frameSink;
        frameSink = null;
        Runnable stopped = stoppedSink;
        stoppedSink = null;
        if (stopped != null) stopped.run();
        super.onDestroy();
    }
}
