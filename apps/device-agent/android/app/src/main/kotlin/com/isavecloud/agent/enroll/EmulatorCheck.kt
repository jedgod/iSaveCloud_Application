package com.isavecloud.agent.enroll

import android.os.Build

/** True on the Android emulator (goldfish / ranchu virtual hardware). Used only to scope the debug-only emulator test switch. */
object EmulatorCheck {
    fun isEmulator(): Boolean =
        Build.HARDWARE == "ranchu" || Build.HARDWARE == "goldfish" || Build.PRODUCT.startsWith("sdk_gphone") || Build.FINGERPRINT.startsWith("generic")
}
