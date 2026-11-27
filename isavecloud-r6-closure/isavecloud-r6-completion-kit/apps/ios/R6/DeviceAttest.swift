import Foundation
import DeviceCheck
import CryptoKit

// Integrate with your existing iOS URLSession client and server enrollment routes.
// App Attest is available only on supported real devices, not every simulator.
@available(iOS 14.0, *)
final class DeviceAttest {
    private let service = DCAppAttestService.shared
    func createKey() async throws -> String {
        guard service.isSupported else { throw NSError(domain: "R6", code: 1) }
        return try await withCheckedThrowingContinuation { continuation in
            service.generateKey { keyId, error in
                if let error = error { continuation.resume(throwing: error) }
                else if let keyId = keyId { continuation.resume(returning: keyId) }
                else { continuation.resume(throwing: NSError(domain: "R6", code: 2)) }
            }
        }
    }
    func attest(keyId: String, serverNonce: Data) async throws -> Data {
        let hash = Data(SHA256.hash(data: serverNonce))
        return try await withCheckedThrowingContinuation { continuation in
            service.attestKey(keyId, clientDataHash: hash) { data, error in
                if let error = error { continuation.resume(throwing: error) }
                else if let data = data { continuation.resume(returning: data) }
                else { continuation.resume(throwing: NSError(domain: "R6", code: 3)) }
            }
        }
    }
    func assertion(keyId: String, canonicalRequest: Data) async throws -> Data {
        let hash = Data(SHA256.hash(data: canonicalRequest))
        return try await withCheckedThrowingContinuation { continuation in
            service.generateAssertion(keyId, clientDataHash: hash) { data, error in
                if let error = error { continuation.resume(throwing: error) }
                else if let data = data { continuation.resume(returning: data) }
                else { continuation.resume(throwing: NSError(domain: "R6", code: 4)) }
            }
        }
    }
}
