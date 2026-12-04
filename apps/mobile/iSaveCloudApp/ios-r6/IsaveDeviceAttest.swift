import Foundation
import DeviceCheck
import CryptoKit

/// React Native native module for Apple App Attest (R6). SOURCE ONLY: this repository has no ios/ project yet, and this file has
/// never been compiled or run on a device. See README.md in this folder for how to add it to the Xcode target.
///
/// Contract with the server (apps/api/src/r6/appleAppAttest.cjs):
///   attest:    clientDataHash = SHA-256( UTF-8 bytes of the server challenge )
///   assertion: clientDataHash = SHA-256( UTF-8 bytes of the canonical request string )  -> assertion returned base64url (no padding)
@objc(IsaveDeviceAttest)
final class IsaveDeviceAttest: NSObject {
    private let service = DCAppAttestService.shared

    @objc static func requiresMainQueueSetup() -> Bool { false }

    @objc(isSupported:rejecter:)
    func isSupported(_ resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        resolve(service.isSupported)
    }

    /// Creates a new App Attest key in the Secure Enclave and returns its key identifier. The key itself is never exportable.
    @objc(generateKey:rejecter:)
    func generateKey(_ resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        guard service.isSupported else {
            reject("UNSUPPORTED", "App Attest is not supported on this device.", nil)
            return
        }
        service.generateKey { keyId, error in
            if let error = error { reject("KEY_GENERATION_FAILED", error.localizedDescription, error) }
            else if let keyId = keyId { resolve(keyId) }
            else { reject("KEY_GENERATION_FAILED", "App Attest returned no key.", nil) }
        }
    }

    /// Returns the base64 CBOR attestation object for `keyId`, bound to the server challenge.
    @objc(attestKey:challenge:resolver:rejecter:)
    func attestKey(_ keyId: String, challenge: String, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        let clientDataHash = Data(SHA256.hash(data: Data(challenge.utf8)))
        service.attestKey(keyId, clientDataHash: clientDataHash) { attestation, error in
            if let error = error { reject("ATTEST_FAILED", error.localizedDescription, error) }
            else if let attestation = attestation { resolve(attestation.base64EncodedString()) }
            else { reject("ATTEST_FAILED", "App Attest returned no attestation.", nil) }
        }
    }

    /// Signs one request: returns the base64url CBOR assertion over the canonical request string. Each call increments Apple's counter.
    @objc(generateAssertion:message:resolver:rejecter:)
    func generateAssertion(_ keyId: String, message: String, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        let clientDataHash = Data(SHA256.hash(data: Data(message.utf8)))
        service.generateAssertion(keyId, clientDataHash: clientDataHash) { assertion, error in
            if let error = error {
                // DCError.invalidKey (for example after a reinstall) means this key no longer exists on the device: the app must re-enroll.
                let code = (error as? DCError)?.code == .invalidKey ? "INVALID_KEY" : "ASSERTION_FAILED"
                reject(code, error.localizedDescription, error)
            } else if let assertion = assertion {
                let encoded = assertion.base64EncodedString()
                    .replacingOccurrences(of: "+", with: "-")
                    .replacingOccurrences(of: "/", with: "_")
                    .replacingOccurrences(of: "=", with: "")
                resolve(encoded)
            } else {
                reject("ASSERTION_FAILED", "App Attest returned no assertion.", nil)
            }
        }
    }
}
