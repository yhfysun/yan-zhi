package com.yanzhi.mobile.devicesignal;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationManager;
import android.os.BatteryManager;
import android.os.Build;
import android.telephony.CellIdentityGsm;
import android.telephony.CellIdentityLte;
import android.telephony.CellInfo;
import android.telephony.CellInfoGsm;
import android.telephony.CellInfoLte;
import android.telephony.CellSignalStrength;
import android.telephony.SignalStrength;
import android.telephony.TelephonyManager;

import androidx.core.app.ActivityCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.List;

/**
 * 设备最近信号/位置读取（2026-12-27）。
 *
 * 定位来自本机 GPS/基站/Wi-Fi（不是号段库）：读取最近一次系统已知位置、
 * 运营商/网络类型/信号强度 dBm/服务小区 Cell-ID/电量，供通讯录位置共享上报。
 * 需要 ACCESS_FINE_LOCATION / ACCESS_COARSE_LOCATION 运行时权限；未授权时只返回信号不含基站/位置。
 */
@CapacitorPlugin(name = "YzDeviceSignal")
public class YzDeviceSignalPlugin extends Plugin {

    private boolean hasLocationPermission() {
        Context ctx = getContext();
        return ctx.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || ctx.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    @PluginMethod
    public void requestLocationPermission(PluginCall call) {
        if (hasLocationPermission()) {
            call.resolve();
            return;
        }
        if (getActivity() != null) {
            try {
                ActivityCompat.requestPermissions(getActivity(), new String[]{
                        Manifest.permission.ACCESS_FINE_LOCATION,
                        Manifest.permission.ACCESS_COARSE_LOCATION
                }, 43127);
            } catch (Throwable ignored) { /* 交由系统/用户处理 */ }
        }
        call.resolve();
    }

    @PluginMethod
    public void getSignal(PluginCall call) {
        JSObject out = new JSObject();
        try {
            TelephonyManager tm = (TelephonyManager) getContext().getSystemService(Context.TELEPHONY_SERVICE);
            if (tm != null) {
                try {
                    String carrier = tm.getNetworkOperatorName();
                    if (carrier != null) out.put("carrier", carrier);
                } catch (Throwable ignored) { /* 需要 READ_PHONE_STATE 时忽略 */ }
                try {
                    int nt = Build.VERSION.SDK_INT >= 24 ? tm.getDataNetworkType() : tm.getNetworkType();
                    out.put("networkType", networkTypeName(nt));
                } catch (Throwable ignored) { /* 无权限或双卡异常时忽略 */ }
                try {
                    SignalStrength ss = tm.getSignalStrength();
                    if (ss != null && Build.VERSION.SDK_INT >= 29) {
                        List<CellSignalStrength> list = ss.getCellSignalStrengths();
                        if (list != null && !list.isEmpty()) {
                            int dbm = list.get(0).getDbm();
                            if (dbm != CellInfo.UNAVAILABLE) out.put("signalDbm", dbm);
                        }
                    }
                } catch (Throwable ignored) { /* 旧系统/权限不足 */ }
                if (hasLocationPermission()) {
                    try {
                        List<CellInfo> infos = tm.getAllCellInfo();
                        if (infos != null) {
                            for (CellInfo info : infos) {
                                if (!info.isRegistered()) continue;
                                String cid = cellIdOf(info);
                                if (cid != null && !cid.isEmpty()) {
                                    out.put("cellId", cid);
                                    break;
                                }
                            }
                        }
                    } catch (Throwable ignored) { /* 厂商限制 */ }
                } else {
                    out.put("permissionDenied", true);
                }
            }
            LocationManager lm = (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
            if (lm != null && hasLocationPermission()) {
                Location best = null;
                try {
                    for (String provider : lm.getProviders(true)) {
                        Location loc = lm.getLastKnownLocation(provider);
                        if (loc != null && (best == null || loc.getTime() > best.getTime())) best = loc;
                    }
                } catch (Throwable ignored) { /* 权限/厂商异常 */ }
                if (best != null) {
                    out.put("lat", best.getLatitude());
                    out.put("lng", best.getLongitude());
                    out.put("accuracy", best.getAccuracy());
                }
            }
            BatteryManager bm = (BatteryManager) getContext().getSystemService(Context.BATTERY_SERVICE);
            if (bm != null) {
                int pct = bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY);
                if (pct >= 0 && pct <= 100) out.put("battery", pct);
            }
        } catch (Throwable ignored) { /* 任何设备差异都不应让插件崩溃 */ }
        call.resolve(out);
    }

    private static String cellIdOf(CellInfo info) {
        try {
            if (info instanceof CellInfoLte) {
                CellIdentityLte ci = ((CellInfoLte) info).getCellIdentity();
                return "lte:ci=" + ci.getCi() + ",tac=" + ci.getTac() + ",pci=" + ci.getPci();
            }
            if (info instanceof CellInfoGsm) {
                CellIdentityGsm ci = ((CellInfoGsm) info).getCellIdentity();
                return "gsm:cid=" + ci.getCid() + ",lac=" + ci.getLac();
            }
        } catch (Throwable ignored) { /* 权限/厂商字段不可用 */ }
        return null;
    }

    private static String networkTypeName(int type) {
        switch (type) {
            case TelephonyManager.NETWORK_TYPE_LTE: return "4G";
            case TelephonyManager.NETWORK_TYPE_NR: return "5G";
            case TelephonyManager.NETWORK_TYPE_UMTS:
            case TelephonyManager.NETWORK_TYPE_HSDPA:
            case TelephonyManager.NETWORK_TYPE_HSUPA:
            case TelephonyManager.NETWORK_TYPE_HSPA:
            case TelephonyManager.NETWORK_TYPE_HSPAP:
            case TelephonyManager.NETWORK_TYPE_EVDO_0:
            case TelephonyManager.NETWORK_TYPE_EVDO_A:
            case TelephonyManager.NETWORK_TYPE_EVDO_B:
                return "3G";
            case TelephonyManager.NETWORK_TYPE_GPRS:
            case TelephonyManager.NETWORK_TYPE_EDGE:
            case TelephonyManager.NETWORK_TYPE_CDMA:
            case TelephonyManager.NETWORK_TYPE_1xRTT:
                return "2G";
            case TelephonyManager.NETWORK_TYPE_IWLAN: return "WIFI";
            default: return "UNKNOWN";
        }
    }
}
