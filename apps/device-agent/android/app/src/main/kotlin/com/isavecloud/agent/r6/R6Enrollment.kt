package com.isavecloud.agent.r6

import org.json.JSONArray
import org.json.JSONObject
import java.util.Base64

/** SPKI to the PEM the server parses with crypto.createPublicKey (the same layout as the existing R6 client). */
object R6Pem {
    fun fromSpki(spki: ByteArray): String =
        "-----BEGIN PUBLIC KEY-----\n" + Base64.getEncoder().encodeToString(spki).chunked(64).joinToString("\n") + "\n-----END PUBLIC KEY-----\n"
}

/** The enrollment body the server expects (apps/api/src/r6/router.cjs /attestation/enroll): evidence is JSON {"chain":[...]}. */
object R6Enrollment {
    fun body(deviceId: String, challenge: String, key: AttestedKey): String = JSONObject()
        .put("platform", "android")
        .put("deviceId", deviceId)
        .put("challenge", challenge)
        .put("publicKeyPem", key.publicKeyPem)
        .put("evidence", JSONObject().put("chain", JSONArray(key.chain)).toString())
        .toString()
}
