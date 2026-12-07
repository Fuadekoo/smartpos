# Visa Acceptance Devices: Tap to Pay on Android SDK (rules from Visa's integration guide).
-keep class io.mpos.** { *; }
-dontwarn io.mpos.**
-keep class com.visa.vac.tc.** {*;}
-keep class com.nimbusds.jose.** {*;}
-keep class org.bouncycastle.** {*;}
-keep class retrofit2.** { *; }
-keep class com.visa.auth.** { *; }
-dontwarn com.visa.auth.**
-keep class androidx.** { *; }
-keep class com.visa.SensoryBrandingView
-keep class com.mastercard.sonic.BuildConfig {*;}

# OkHttp
-keepattributes Signature
-keepattributes *Annotation*
-dontwarn com.squareup.okhttp.**
-keep class com.squareup.okhttp.* { *; }
-dontwarn okio.**
