# YAN-ZHI Android release hardening rules.
#
# Android 生成目录会被 cap sync 重铺，本文件由
# apps/mobile/scripts/apply-native-release.cjs 在每次正式构建前复制到
# android/app/proguard-rules.pro。

-keepattributes RuntimeVisibleAnnotations,RuntimeInvisibleAnnotations,AnnotationDefault,Signature,InnerClasses,EnclosingMethod

# Local Capacitor plugins are registered by class name via reflection.
-keep class com.yanzhi.mobile.** { *; }

# Capacitor bridge and third-party plugins are discovered dynamically.
-keep class com.getcapacitor.** { *; }
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keep class com.capacitorjs.** { *; }
-keep class com.getcapacitor.community.database.sqlite.** { *; }
-keep class io.capawesome.capacitorjs.plugins.nodejs.** { *; }

# Keep JNI entry points and JavaScript bridge methods.
-keepclasseswithmembernames class * {
    native <methods>;
}
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
    @com.getcapacitor.annotation.PluginMethod <methods>;
}

# SQLCipher and BouncyCastle are used through native/JCA lookups.
-keep class net.sqlcipher.** { *; }
-keep class net.zetetic.** { *; }
-dontwarn org.bouncycastle.**
-dontwarn com.google.errorprone.annotations.**
-dontwarn javax.annotation.**
