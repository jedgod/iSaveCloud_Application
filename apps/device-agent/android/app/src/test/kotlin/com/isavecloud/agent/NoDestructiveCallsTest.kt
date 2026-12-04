package com.isavecloud.agent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * The agent must never be able to reset the owner's PIN or erase the device. Android lets a Device Owner call some of these without declaring a policy, so
 * the manifest alone is not enough: this test scans the agent's own sources for the calls, and checks that the declared device-admin policies are only force-lock.
 */
class NoDestructiveCallsTest {
    private val moduleDir = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "src/main").isDirectory }

    private val forbidden = listOf(
        "resetPassword", "resetPasswordWithToken", "setResetPasswordToken", "wipeData", "wipeDevice", "setPasswordQuality",
        "setPasswordMinimumLength", "setRequiredPasswordComplexity", "clearResetPasswordToken", "reboot(", "setUserRestriction(", "setKeyguardDisabled",
    )

    private fun sources(): List<File> = File(moduleDir, "src/main").walkTopDown().filter { it.isFile && (it.extension == "kt" || it.extension == "java") }.toList()

    @Test fun noSourceCallsAPinResetOrAnEraseOperation() {
        val files = sources()
        assertTrue("sources must be found", files.size > 10)
        val hits = files.flatMap { f -> f.readLines().mapIndexedNotNull { i, line ->
            val code = line.substringBefore("//").trim()
            if (code.startsWith("*") || code.startsWith("/*")) null else forbidden.firstOrNull { code.contains(it) }?.let { "${f.name}:${i + 1} $it" }
        } }
        assertEquals("forbidden calls found", emptyList<String>(), hits)
    }

    @Test fun theDeclaredAdminPoliciesAreOnlyForceLock() {
        val xml = File(moduleDir, "src/main/res/xml/device_admin.xml").readText()
        val policies = Regex("<([a-z-]+)[ ]*/>").findAll(xml.substringAfter("<uses-policies>").substringBefore("</uses-policies>")).map { it.groupValues[1] }.toList()
        assertEquals(listOf("force-lock"), policies)
    }
}
