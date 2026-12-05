plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Push wake-ups need the Firebase project's config for com.isavecloud.agent (and the matching signing certificate registered in Firebase).
// Put it at app/google-services.json; it is kept out of git. Without it the build still works: the agent checks in every ~15 minutes, with no push.
if (file("google-services.json").exists()) {
    apply(plugin = "com.google.gms.google-services")
} else {
    logger.lifecycle("app/google-services.json not found: building without Firebase push wake-ups (periodic check-ins still run).")
}

android {
    namespace = "com.isavecloud.agent"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.isavecloud.agent"
        // java.time and the hardware-backed Keystore APIs used by the agent need API 26.
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "0.1.0"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    buildFeatures {
        buildConfig = true
    }

    buildTypes {
        debug {
            isMinifyEnabled = false
            // TEST ONLY: lets a debug build enroll on an Android EMULATOR with a software key, for the disposable remote-lock test server
            // (whose own guard accepts the emulator only for a *_remote_test database). Off unless built with -PemulatorTestAttestation=true.
            buildConfigField("boolean", "EMULATOR_TEST_ATTESTATION", (project.findProperty("emulatorTestAttestation") == "true").toString())
        }
        release {
            buildConfigField("boolean", "EMULATOR_TEST_ATTESTATION", "false") // never in a release build
            isMinifyEnabled = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    testOptions {
        unitTests.isReturnDefaultValues = false
    }
    // Test vectors generated from the server's R6 code (apps/device-agent/test-vectors) are shared with the server tests.
    sourceSets.getByName("test").resources.srcDir("../../test-vectors")
}

// Safeguard: instrumentation tests install apps and run code on a device, so the target must be named and checked first.
// With several devices attached Gradle would run on all of them (that once included a physical phone), so ANDROID_SERIAL is mandatory.
// A physical device additionally needs -PallowPhysicalDevice=true.
tasks.matching { it.name.startsWith("connected") && it.name.endsWith("AndroidTest") }.configureEach {
    doFirst {
        val serial = System.getenv("ANDROID_SERIAL")?.takeIf { it.isNotBlank() }
            ?: throw GradleException("Set ANDROID_SERIAL to the one device to test on. Attached devices: run `adb devices`.")
        val adb = File(System.getenv("ANDROID_HOME") ?: throw GradleException("ANDROID_HOME is not set"), "platform-tools/adb" + if (org.gradle.internal.os.OperatingSystem.current().isWindows) ".exe" else "")
        fun prop(name: String): String = ProcessBuilder(adb.path, "-s", serial, "shell", "getprop", name).redirectErrorStream(true).start().inputStream.bufferedReader().readText().trim()
        val model = prop("ro.product.model")
        val emulator = prop("ro.kernel.qemu") == "1" || serial.startsWith("emulator-")
        if (model.isEmpty()) throw GradleException("Device $serial is not attached or not authorized")
        println("Instrumentation target: $serial ($model, ${if (emulator) "emulator" else "PHYSICAL DEVICE"})")
        if (!emulator && project.findProperty("allowPhysicalDevice") != "true") {
            throw GradleException("$serial is a physical device. Re-run with -PallowPhysicalDevice=true if you mean to install and run tests on it.")
        }
    }
}

dependencies {
    // Only used to wake the agent. Commands are never read from a push message: they are pulled over the signed R7 API.
    implementation("com.google.firebase:firebase-messaging:24.1.0")
    // Background check-ins: every ~15 minutes, after a push wake-up and after a restart (sync/AgentSyncAndroid.kt).
    implementation("androidx.work:work-runtime:2.9.1")

    testImplementation("junit:junit:4.13.2")
    // Android's org.json is a stub in local unit tests; use the real implementation there.
    testImplementation("org.json:json:20240303")

    androidTestImplementation("androidx.test:runner:1.6.2")
    androidTestImplementation("androidx.test.ext:junit:1.2.1")
    androidTestImplementation("androidx.test:core:1.6.1")
}
