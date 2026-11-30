package com.yanzhi.mobile.phoneuse;

import android.content.Context;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;

import java.net.InetAddress;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Discovers Android wireless-debug pairing and connect endpoints.
 */
final class AdbNsdDiscovery {
    static final String PAIRING = "_adb-tls-pairing._tcp";
    static final String CONNECT = "_adb-tls-connect._tcp";

    static final class Service {
        final String name;
        final String host;
        final int port;
        final String kind;

        Service(String name, String host, int port, String kind) {
            this.name = name;
            this.host = host;
            this.port = port;
            this.kind = kind;
        }
    }

    private final Context context;
    private final NsdManager nsdManager;
    private final Map<String, Service> services = new LinkedHashMap<>();
    private final Map<String, NsdManager.DiscoveryListener> listeners = new LinkedHashMap<>();
    private WifiManager.MulticastLock multicastLock;
    private volatile String lastError = "";

    AdbNsdDiscovery(Context context) {
        this.context = context.getApplicationContext();
        this.nsdManager = (NsdManager) this.context.getSystemService(Context.NSD_SERVICE);
    }

    synchronized void start() {
        stop();
        services.clear();
        lastError = "";
        if (nsdManager == null) {
            lastError = "系统不支持局域网服务发现";
            return;
        }
        try {
            WifiManager wifi = (WifiManager) context.getApplicationContext()
                .getSystemService(Context.WIFI_SERVICE);
            if (wifi != null) {
                multicastLock = wifi.createMulticastLock("yanzhi-adb-discovery");
                multicastLock.setReferenceCounted(false);
                multicastLock.acquire();
            }
        } catch (Exception ignored) {
            // NSD still works on many devices without an explicit multicast lock.
        }
        discover(PAIRING, "pairing");
        discover(CONNECT, "connect");
    }

    synchronized void stop() {
        for (NsdManager.DiscoveryListener listener : new ArrayList<>(listeners.values())) {
            try {
                nsdManager.stopServiceDiscovery(listener);
            } catch (Exception ignored) {
                // Listener may already have stopped.
            }
        }
        listeners.clear();
        if (multicastLock != null) {
            try {
                if (multicastLock.isHeld()) multicastLock.release();
            } catch (Exception ignored) {
                // Best-effort cleanup.
            }
            multicastLock = null;
        }
    }

    synchronized List<Service> services() {
        return new ArrayList<>(services.values());
    }

    synchronized boolean isActive() {
        return !listeners.isEmpty();
    }

    synchronized String lastError() {
        return lastError;
    }

    private void discover(String type, String kind) {
        NsdManager.DiscoveryListener listener = new NsdManager.DiscoveryListener() {
            @Override
            public void onStartDiscoveryFailed(String serviceType, int errorCode) {
                fail(serviceType, errorCode);
            }

            @Override
            public void onStopDiscoveryFailed(String serviceType, int errorCode) {
                fail(serviceType, errorCode);
            }

            @Override
            public void onDiscoveryStarted(String serviceType) {}

            @Override
            public void onDiscoveryStopped(String serviceType) {}

            @Override
            public void onServiceFound(NsdServiceInfo serviceInfo) {
                resolve(serviceInfo, kind);
            }

            @Override
            public void onServiceLost(NsdServiceInfo serviceInfo) {
                synchronized (AdbNsdDiscovery.this) {
                    services.remove(key(kind, serviceInfo.getServiceName()));
                }
            }
        };
        listeners.put(type, listener);
        try {
            nsdManager.discoverServices(type, NsdManager.PROTOCOL_DNS_SD, listener);
        } catch (Exception error) {
            lastError = "无线调试服务发现启动失败";
        }
    }

    private void resolve(NsdServiceInfo info, String kind) {
        try {
            nsdManager.resolveService(info, new NsdManager.ResolveListener() {
                @Override
                public void onResolveFailed(NsdServiceInfo serviceInfo, int errorCode) {
                    synchronized (AdbNsdDiscovery.this) {
                        lastError = "无线调试服务解析失败（" + errorCode + "）";
                    }
                }

                @Override
                public void onServiceResolved(NsdServiceInfo resolved) {
                    String host = hostOf(resolved);
                    if (host.isEmpty() || resolved.getPort() <= 0) return;
                    Service service = new Service(
                        resolved.getServiceName(),
                        host,
                        resolved.getPort(),
                        kind);
                    synchronized (AdbNsdDiscovery.this) {
                        services.put(key(kind, service.name), service);
                    }
                }
            });
        } catch (Exception error) {
            synchronized (this) {
                lastError = "无线调试服务解析失败";
            }
        }
    }

    private static String hostOf(NsdServiceInfo info) {
        try {
            if (Build.VERSION.SDK_INT >= 34) {
                java.util.List<InetAddress> addresses = info.getHostAddresses();
                if (addresses != null && !addresses.isEmpty()) return addresses.get(0).getHostAddress();
            }
        } catch (Exception ignored) {
            // Fall back to the compatibility API.
        }
        try {
            InetAddress address = info.getHost();
            return address == null ? "" : address.getHostAddress();
        } catch (Exception ignored) {
            return "";
        }
    }

    private synchronized void fail(String type, int errorCode) {
        lastError = String.format(Locale.ROOT, "无线调试服务发现失败：%s (%d)", type, errorCode);
    }

    private static String key(String kind, String name) {
        return kind + ":" + name;
    }
}
