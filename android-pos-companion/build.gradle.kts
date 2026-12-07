// Visa requires Kotlin 2.1+ and Android Gradle Plugin 8.2+. The SDK's own
// dependencies (AndroidX lifecycle 2.11) need AGP 9.1+, which has Kotlin built in.
plugins {
    id("com.android.application") version "9.1.0" apply false
    id("org.jetbrains.kotlin.plugin.compose") version "2.4.0" apply false
}
