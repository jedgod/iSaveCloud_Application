import SwiftUI
import DeviceCheck
import CryptoKit

@main struct ISaveCloudR6App: App {
 var body: some Scene { WindowGroup { EnrollmentView() } }
}

struct EnrollmentView: View {
 @State private var message = "Not enrolled"
 var body: some View {
  VStack(spacing: 18) {
   Image(systemName: "lock.shield").font(.system(size: 52))
   Text("iSaveCloud Device Enrollment").font(.title2)
   Text(message).multilineTextAlignment(.center)
   Button("Check App Attest Availability") {
    message = DCAppAttestService.shared.isSupported ? "App Attest supported. Server enrollment required." : "App Attest unavailable; device not trusted."
   }
  }.padding()
 }
}

actor AppAttestEnrollment {
 private let service = DCAppAttestService.shared
 func generateKey() async throws -> String {
  guard service.isSupported else { throw AttestError.unsupported }
  return try await withCheckedThrowingContinuation { continuation in
   service.generateKey { key, error in
    if let error = error { continuation.resume(throwing: error) }
    else if let key = key { continuation.resume(returning: key) }
    else { continuation.resume(throwing: AttestError.missingResult) }
   }
  }
 }
 func attest(keyId: String, serverChallenge: Data) async throws -> Data {
  // Challenge must be single-use, short-lived and bound to owner/device/session on server.
  let digest = Data(SHA256.hash(data: serverChallenge))
  return try await withCheckedThrowingContinuation { continuation in
   service.attestKey(keyId, clientDataHash: digest) { result, error in
    if let error = error { continuation.resume(throwing: error) }
    else if let result = result { continuation.resume(returning: result) }
    else { continuation.resume(throwing: AttestError.missingResult) }
   }
  }
 }
 func assertion(keyId: String, canonicalRequest: Data) async throws -> Data {
  let digest = Data(SHA256.hash(data: canonicalRequest))
  return try await withCheckedThrowingContinuation { continuation in
   service.generateAssertion(keyId, clientDataHash: digest) { result, error in
    if let error = error { continuation.resume(throwing: error) }
    else if let result = result { continuation.resume(returning: result) }
    else { continuation.resume(throwing: AttestError.missingResult) }
   }
  }
 }
 enum AttestError: Error { case unsupported, missingResult }
}
