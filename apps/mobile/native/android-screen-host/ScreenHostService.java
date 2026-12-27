package com.yanzhi.mobile.screenhost;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Bitmap;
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
        void onFrame(String base64Jpeg, int width, int height, long ts);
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
    private final Runnable captureTick = new Runnable() {
        @Override
        public void run() {
            grabFrame();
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
        if (running) {
            // 二次 start（新会话/调档）：只更新参数，不重建 projection（token 已被消费）
            if (intent != null) {
                fps = Math.max(1, Math.min(30, intent.getIntExtra("fps", fps)));
                jpegQuality = Math.max(20, Math.min(95, intent.getIntExtra("quality", jpegQuality)));
                captureMaxWidth = Math.max(320, Math.min(MAX_WIDTH, intent.getIntExtra("maxWidth", captureMaxWidth)));
                intervalMs = 1000L / Math.max(1, fps);
            }
            return START_NOT_STICKY;
        }
        final Intent resultData = intent == null ? null : intent.getParcelableExtra("resultData");
        if (resultData == null) {
            stopSelf();
            return START_NOT_STICKY;
        }
        fps = Math.max(1, Math.min(30, intent.getIntExtra("fps", 10)));
        jpegQuality = Math.max(20, Math.min(95, intent.getIntExtra("quality", 60)));
        captureMaxWidth = Math.max(320, Math.min(MAX_WIDTH, intent.getIntExtra("maxWidth", 1280)));
        intervalMs = 1000L / Math.max(1, fps);

        createNotificationChannel();
        Notification notification = new Notification.Builder(this, CHANNEL_ID)
            .setContentTitle("言智正在共享屏幕")
            .setContentText("远程控制进行中，下拉通知可随时停止")
            .setSmallIcon(android.R.drawable.stat_sys_warning)
            .setOngoing(true)
            .build();
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, notification,
                    android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION);
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
        } catch (Exception e) {
            stopSelf();
            return START_NOT_STICKY;
        }

        MediaProjectionManager mgr = (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);
        projection = mgr.getMediaProjection(Activity.RESULT_OK, resultData);
        if (projection == null) {
            stopSelf();
            return START_NOT_STICKY;
        }
        thread = new HandlerThread("yz-screen-host");
        thread.start();
        handler = new Handler(thread.getLooper());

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
            Bitmap out = full;
            if (full.getWidth() > captureMaxWidth) {
                int nw = captureMaxWidth;
                int nh = Math.max(1, Math.round(full.getHeight() * (captureMaxWidth / (float) full.getWidth())));
                out = Bitmap.createScaledBitmap(full, nw, nh, true);
                if (out != full) full.recycle();
            }
            ByteArrayOutputStream bos = new ByteArrayOutputStream(96 * 1024);
            out.compress(Bitmap.CompressFormat.JPEG, jpegQuality, bos);
            if (out != full) out.recycle();
            byte[] bytes = bos.toByteArray();
            sink.onFrame(Base64.encodeToString(bytes, Base64.NO_WRAP), out.getWidth(), out.getHeight(),
                System.currentTimeMillis());
        } catch (Exception ignored) {
            // 单帧失败不拖垮循环（SurfaceFlinger 偶发脏帧）
        } finally {
            busy.set(false);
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
