import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}

// Release signing comes from keystore.properties (not in git). See README.
val signing = Properties().apply {
    val file = rootProject.file("keystore.properties")
    if (file.exists()) file.inputStream().use { load(it) }
}

android {
    namespace = "com.smartpos.tap"
    compileSdk {
        version = release(37) { minorApiLevel = 0 }
    }

    defaultConfig {
        applicationId = "com.smartpos.tap"
        // Tap to Pay on Android needs Android 12 (API 31) or later.
        minSdk = 31
        targetSdk = 36
        versionCode = 1
        versionName = "1.0.0"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        // Default server for the emulator (the host machine); changeable on the sign-in screen.
        buildConfigField("String", "DEFAULT_SERVER", "\"http://10.0.2.2:4000/api/v1\"")
    }

    // mock: simulated taps, no Visa SDK (any phone or emulator, no real card).
    // visa: the Visa Acceptance Devices Tap to Pay SDK (real NFC, eligible phones only).
    // Which one charges is decided by the server (TAP_TO_PHONE_MODE): a visa build
    // still simulates when the server says "mock".
    flavorDimensions += "reader"
    productFlavors {
        create("mock") {
            dimension = "reader"
            applicationIdSuffix = ".mock"
            versionNameSuffix = "-mock"
            buildConfigField("boolean", "HAS_VISA_SDK", "false")
            manifestPlaceholders["cleartext"] = "true"
        }
        create("visa") {
            dimension = "reader"
            buildConfigField("boolean", "HAS_VISA_SDK", "true")
            // Real card payments: HTTPS only.
            manifestPlaceholders["cleartext"] = "false"
        }
    }

    signingConfigs {
        create("release") {
            if (signing.isNotEmpty()) {
                storeFile = rootProject.file(signing.getProperty("storeFile"))
                storePassword = signing.getProperty("storePassword")
                keyAlias = signing.getProperty("keyAlias")
                keyPassword = signing.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            if (signing.isNotEmpty()) signingConfig = signingConfigs.getByName("release")
        }
        debug {
            // The Visa SDK publishes a release build type only.
            matchingFallbacks.apply {
                clear()
                add("release")
            }
        }
    }

    packaging {
        resources {
            excludes.add("META-INF/*")
            excludes.add("LICENSE.txt")
            excludes.add("asm-license.txt")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    testOptions {
        unitTests.isReturnDefaultValues = true
    }
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2026.06.01")
    implementation(composeBom)
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.activity:activity-compose:1.11.0")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.11.0")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.11.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")

    // Visa Acceptance Devices: Tap to Pay on Android (version per the current SDK release).
    "visaImplementation"("io.payworks:paybutton-android:2.119.0") // Default UI
    "visaImplementation"("io.payworks:mpos.android.taptophone:2.119.0") // Tap to Pay

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.10.2")
}
