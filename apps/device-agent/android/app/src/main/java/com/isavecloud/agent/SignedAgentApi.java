package com.isavecloud.agent;

import org.json.JSONObject;

/**
 * The agent's connection to the iSaveCloud R7 agent API (mounted at /api/v1/r7).
 *
 * Every call MUST be signed with the device's hardware-attested key (R6): headers x-r6-device-id, x-r6-key-id, x-r6-nonce,
 * x-r6-timestamp and x-r6-signature over the canonical request. The server refuses unsigned or replayed calls. The implementation of
 * this interface (Android Keystore P-256 signing) belongs with the R6 enrollment code and is deliberately not duplicated here.
 */
public interface SignedAgentApi {
    /** POSTs a JSON body and returns the JSON response. Throws if the request could not be signed or the server refused it. */
    JSONObject post(String path, JSONObject body) throws Exception;
}
