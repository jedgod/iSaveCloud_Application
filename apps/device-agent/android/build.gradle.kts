// Plugin versions are pinned here. The app module applies them.
plugins {
    id("com.android.application") version "8.9.2" apply false
    id("org.jetbrains.kotlin.android") version "2.0.21" apply false
    // Firebase config for push wake-ups; the app applies it only when app/google-services.json is present (that file is not committed).
    id("com.google.gms.google-services") version "4.4.2" apply false
}
