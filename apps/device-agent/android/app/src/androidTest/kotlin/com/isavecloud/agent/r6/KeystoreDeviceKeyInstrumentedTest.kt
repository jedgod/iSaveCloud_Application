package com.isavecloud.agent.r6

import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.security.KeyFactory
import java.security.KeyStore
import java.security.Signature
import java.security.spec.X509EncodedKeySpec
import java.util.Base64

/**
 * Runs against the real Android Keystore on the selected device. It proves what can be proved anywhere: the key is P-256, the private key is
 * not extractable, signatures verify with the public key, and the reported protection is consistent. Whether the key is in secure hardware
 * is REPORTED, not asserted: an emulator has no secure hardware and must say so.
 */
@RunWith(AndroidJUnit4::class)
class KeystoreDeviceKeyInstrumentedTest {
    private val context = ApplicationProvider.getApplicationContext<android.content.Context>()
    private val keys = KeystoreDeviceKey(context)
    private val alias = KeystoreDeviceKey.aliasFor("instrumented-test-device")

    @After fun cleanUp() { keys.delete(alias) }

    @Test fun generatesAP256KeyThatSignsAndVerifiesAndCannotBeExported() {
        val attested = keys.generate(alias, "instrumented-challenge")
        assertTrue(keys.has(alias))
        assertTrue(attested.publicKeyPem.startsWith("-----BEGIN PUBLIC KEY-----"))
        assertTrue(attested.chain.isNotEmpty())

        val spki = Base64.getMimeDecoder().decode(attested.publicKeyPem.lines().filter { !it.startsWith("-----") }.joinToString(""))
        val publicKey = KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(spki))
        val message = "R6-V2\nPOST\n/api/v1/r7/agent/commands/pull\ndev\n1\nn\n00".toByteArray()
        val signature = keys.signingKey(alias).sign(message)
        assertTrue(signature.size in 8..80)
        assertTrue(Signature.getInstance("SHA256withECDSA").apply { initVerify(publicKey); update(message) }.verify(signature))
        assertFalse(Signature.getInstance("SHA256withECDSA").apply { initVerify(publicKey); update(message + 1) }.verify(signature))

        // The private key never leaves the Keystore: it has no encoded form.
        val private = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }.getKey(alias, null)
        assertNull(private.encoded)
        assertEquals("EC", private.algorithm)
    }

    @Test fun reportsWhereTheKeyLivesConsistentlyAndNeverOverstatesIt() {
        val attested = keys.generate(alias, "instrumented-challenge")
        val p = attested.protection
        println("KEY PROTECTION: $p")
        assertEquals(p, keys.protection(alias))
        if (p.strongBoxBacked) assertTrue("StrongBox implies secure hardware", p.insideSecureHardware)
        assertEquals("a SOFTWARE key is not hardware-backed", p.securityLevel == "SOFTWARE", !p.insideSecureHardware)
        // StrongBox availability and this key's StrongBox backing are different facts.
        if (p.strongBoxBacked) assertTrue(p.strongBoxAvailable)
    }
}
