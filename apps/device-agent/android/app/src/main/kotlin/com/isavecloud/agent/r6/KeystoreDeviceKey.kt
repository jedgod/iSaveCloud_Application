package com.isavecloud.agent.r6

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyInfo
import android.security.keystore.KeyProperties
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.util.Base64

/** Where the key actually lives. Hardware backing and StrongBox are reported separately and never assumed. */
data class KeyProtection(
    /** The key is in secure hardware (TEE or StrongBox) according to Android's own KeyInfo. */
    val insideSecureHardware: Boolean,
    /** SOFTWARE, TRUSTED_ENVIRONMENT, STRONGBOX, or UNKNOWN_SECURE (secure, but the level is not reported below API 31). */
    val securityLevel: String,
    /** This key was created in StrongBox. */
    val strongBoxBacked: Boolean,
    /** This device advertises a StrongBox keystore at all (a device can have one and still not hold this key in it). */
    val strongBoxAvailable: Boolean,
)

/** A freshly generated key: the public half, the platform attestation chain for the server, and where the private half lives. */
data class AttestedKey(val publicKeyPem: String, val chain: List<String>, val protection: KeyProtection)

/**
 * The device's R6 signing key in the Android Keystore: P-256, SHA-256 with ECDSA, never exportable. The private key is never read by
 * this code; it only asks the Keystore to sign. Mirrors the key creation of the existing R6 client
 * (apps/mobile/.../devicecontrol/DeviceControlModule.kt generateAttestedKey) so the server's attestation verification applies unchanged.
 */
/** What enrollment needs from a key store; the real one is the Android Keystore, tests substitute a fake. */
interface AttestingKeyGenerator {
    fun generate(alias: String, challenge: String): AttestedKey
    fun delete(alias: String)
}

class KeystoreDeviceKey(private val context: Context) : AttestingKeyGenerator {
    private fun keyStore(): KeyStore = KeyStore.getInstance(PROVIDER).apply { load(null) }

    fun has(alias: String): Boolean = keyStore().containsAlias(alias)

    override fun delete(alias: String) {
        val ks = keyStore()
        if (ks.containsAlias(alias)) ks.deleteEntry(alias)
    }

    /** Creates (replacing any old key with the alias) a key whose attestation names [challenge], the single-use challenge from the server. */
    override fun generate(alias: String, challenge: String): AttestedKey {
        delete(alias)
        // Try StrongBox first, then the TEE: the same order as the existing client. Which one succeeded is reported, not assumed.
        try { create(alias, challenge, strongBox = true) } catch (e: Exception) { delete(alias); create(alias, challenge, strongBox = false) }
        val ks = keyStore()
        val chain = ks.getCertificateChain(alias) ?: throw IllegalStateException("Android did not return an attestation certificate chain")
        val publicKey = chain[0].publicKey
        return AttestedKey(R6Pem.fromSpki(publicKey.encoded), chain.map { Base64.getEncoder().encodeToString(it.encoded) }, protection(alias))
    }

    fun signingKey(alias: String): SigningKey {
        val key = keyStore().getKey(alias, null) as? PrivateKey ?: throw IllegalStateException("The device key is not available")
        return object : SigningKey {
            override fun sign(message: ByteArray): ByteArray = Signature.getInstance("SHA256withECDSA").apply { initSign(key); update(message) }.sign()
        }
    }

    fun publicKeyPem(alias: String): String = R6Pem.fromSpki((keyStore().getCertificate(alias) ?: throw IllegalStateException("No key")).publicKey.encoded)

    fun protection(alias: String): KeyProtection {
        val key = keyStore().getKey(alias, null) as PrivateKey
        val info = KeyFactory.getInstance(key.algorithm, PROVIDER).getKeySpec(key, KeyInfo::class.java)
        @Suppress("DEPRECATION")
        val insideHardware = info.isInsideSecureHardware
        val level = if (Build.VERSION.SDK_INT >= 31) {
            when (info.securityLevel) {
                KeyProperties.SECURITY_LEVEL_STRONGBOX -> "STRONGBOX"
                KeyProperties.SECURITY_LEVEL_TRUSTED_ENVIRONMENT -> "TRUSTED_ENVIRONMENT"
                KeyProperties.SECURITY_LEVEL_SOFTWARE -> "SOFTWARE"
                else -> "UNKNOWN_SECURE"
            }
        } else if (insideHardware) "UNKNOWN_SECURE" else "SOFTWARE"
        val hardware = if (Build.VERSION.SDK_INT >= 31) level == "STRONGBOX" || level == "TRUSTED_ENVIRONMENT" else insideHardware
        return KeyProtection(hardware, level, level == "STRONGBOX", context.packageManager.hasSystemFeature(PackageManager.FEATURE_STRONGBOX_KEYSTORE))
    }

    private fun create(alias: String, challenge: String, strongBox: Boolean) {
        val spec = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
            .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
            .setDigests(KeyProperties.DIGEST_SHA256)
            .setAttestationChallenge(challenge.toByteArray(Charsets.UTF_8))
            // Explicit validity for the key's own certificate. Left unset, some keystores (seen on an Android 10 LG) stamp 1970-01-01 .. 1969-12-31,
            // which a verifier rightly refuses. These dates describe the certificate only; they do not limit the key.
            .setCertificateNotBefore(java.util.Date(System.currentTimeMillis() - CERT_BACKDATE_MS))
            .setCertificateNotAfter(java.util.Date(System.currentTimeMillis() + CERT_VALIDITY_MS))
            .apply { if (strongBox && Build.VERSION.SDK_INT >= 28) setIsStrongBoxBacked(true) }
            .build()
        KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, PROVIDER).apply { initialize(spec) }.generateKeyPair()
    }

    companion object {
        private const val PROVIDER = "AndroidKeyStore"
        private const val CERT_BACKDATE_MS = 24L * 3600 * 1000 // tolerate a device clock that is slightly behind the server
        private const val CERT_VALIDITY_MS = 20L * 365 * 24 * 3600 * 1000

        /** The key alias for this device, the same derivation as the existing R6 client. */
        fun aliasFor(deviceId: String): String = "isavecloud_r6_" + deviceId.replace(Regex("[^A-Za-z0-9_-]"), "_").take(80)
    }
}
