import ExpoModulesCore
import CryptoKit
import Foundation
import Security

public final class ISaveCloudCryptoModule: Module {
  private static let magic = Data("ISCENC01".utf8)
  private static let version: UInt8 = 1
  private static let headerSize = 29
  private static let tagSize = 16
  private static let minChunk = 64 * 1024
  private static let maxChunk = 16 * 1024 * 1024
  private static let defaultChunk = 1024 * 1024

  public func definition() -> ModuleDefinition {
    Name("ISaveCloudCrypto")

    AsyncFunction("encryptFile") { (sourceUri: String, destinationUri: String,
      keyBase64: String, requestedChunkSize: Int) async throws -> [String: Any] in
      try Self.encryptFile(sourceUri: sourceUri, destinationUri: destinationUri,
        keyBase64: keyBase64, chunkSize: try Self.normalizeChunkSize(requestedChunkSize))
    }

    AsyncFunction("decryptFile") { (sourceUri: String, destinationUri: String,
      keyBase64: String) async throws -> [String: Any] in
      try Self.decryptFile(sourceUri: sourceUri, destinationUri: destinationUri,
        keyBase64: keyBase64)
    }

    AsyncFunction("encryptText") { (plaintext: String, keyBase64: String) throws -> String in
      try Self.encryptText(plaintext: plaintext, keyBase64: keyBase64)
    }

    AsyncFunction("decryptText") { (ciphertextBase64: String, keyBase64: String) throws -> String in
      try Self.decryptText(ciphertextBase64: ciphertextBase64, keyBase64: keyBase64)
    }
  }

  private static func encryptText(plaintext: String, keyBase64: String) throws -> String {
    let key = SymmetricKey(data: try decodeKey(keyBase64))
    let nonce = AES.GCM.Nonce(data: try randomBytes(count: 12))
    let sealed = try AES.GCM.seal(Data(plaintext.utf8), using: key, nonce: nonce,
      authenticating: Data("ISCQ01".utf8))
    var output = Data(nonce)
    output.append(sealed.ciphertext)
    output.append(sealed.tag)
    return output.base64EncodedString()
  }

  private static func decryptText(ciphertextBase64: String, keyBase64: String) throws -> String {
    guard let data = Data(base64Encoded: ciphertextBase64), data.count >= 28 else {
      throw CryptoError.invalidKey
    }
    let nonce = try AES.GCM.Nonce(data: data.prefix(12))
    let ciphertext = data.dropFirst(12).dropLast(16)
    let tag = data.suffix(16)
    let box = try AES.GCM.SealedBox(nonce: nonce, ciphertext: ciphertext, tag: tag)
    let key = SymmetricKey(data: try decodeKey(keyBase64))
    let plaintext = try AES.GCM.open(box, using: key, authenticating: Data("ISCQ01".utf8))
    guard let value = String(data: plaintext, encoding: .utf8) else { throw CryptoError.invalidKey }
    return value
  }

  private static func encryptFile(sourceUri: String, destinationUri: String,
    keyBase64: String, chunkSize: Int) throws -> [String: Any] {
    let source = try fileURL(sourceUri)
    let destination = try fileURL(destinationUri)
    let key = SymmetricKey(data: try decodeKey(keyBase64))
    let attributes = try FileManager.default.attributesOfItem(atPath: source.path)
    guard let size = attributes[.size] as? NSNumber else { throw CryptoError.invalidFileSize }
    let originalSize = size.uint64Value

    try FileManager.default.createDirectory(at: destination.deletingLastPathComponent(),
      withIntermediateDirectories: true)
    FileManager.default.createFile(atPath: destination.path, contents: nil)
    var completed = false
    defer { if !completed { try? FileManager.default.removeItem(at: destination) } }

    let input = try FileHandle(forReadingFrom: source)
    let output = try FileHandle(forWritingTo: destination)
    defer { try? input.close(); try? output.close() }

    let noncePrefix = try randomBytes(count: 8)
    var plainHasher = SHA256()
    var encryptedHasher = SHA256()
    var plainBytes: UInt64 = 0
    var encryptedBytes: UInt64 = 0
    var chunkIndex: UInt32 = 0

    var header = Data()
    header.append(magic)
    header.append(version)
    header.appendBE(UInt32(chunkSize))
    header.append(noncePrefix)
    header.appendBE(originalSize)
    try output.write(contentsOf: header)
    encryptedHasher.update(data: header)
    encryptedBytes += UInt64(header.count)

    while true {
      let plaintext = try input.read(upToCount: chunkSize) ?? Data()
      if plaintext.isEmpty { break }
      plainHasher.update(data: plaintext)
      var nonceData = Data()
      nonceData.append(noncePrefix)
      nonceData.appendBE(chunkIndex)
      var aad = Data()
      aad.append(magic)
      aad.append(version)
      aad.appendBE(chunkIndex)
      aad.appendBE(UInt32(plaintext.count))
      aad.appendBE(originalSize)

      let sealed = try AES.GCM.seal(plaintext, using: key,
        nonce: AES.GCM.Nonce(data: nonceData), authenticating: aad)
      let ciphertextAndTag = sealed.ciphertext + sealed.tag
      guard ciphertextAndTag.count == plaintext.count + tagSize else {
        throw CryptoError.invalidSealedLength
      }
      var record = Data()
      record.appendBE(chunkIndex)
      record.appendBE(UInt32(plaintext.count))
      record.appendBE(UInt32(ciphertextAndTag.count))
      record.append(ciphertextAndTag)
      try output.write(contentsOf: record)
      encryptedHasher.update(data: record)
      plainBytes += UInt64(plaintext.count)
      encryptedBytes += UInt64(record.count)
      guard chunkIndex < UInt32.max else { throw CryptoError.tooManyChunks }
      chunkIndex += 1
    }

    guard plainBytes == originalSize else { throw CryptoError.sourceChanged }
    try output.synchronize()
    completed = true
    return [
      "outputUri": destinationUri,
      "plaintextSha256": plainHasher.finalize().hex,
      "encryptedSha256": encryptedHasher.finalize().hex,
      "plaintextBytes": Double(plainBytes),
      "encryptedBytes": Double(encryptedBytes),
      "noncePrefixBase64": noncePrefix.base64EncodedString(),
      "chunkSize": chunkSize,
      "format": "ISCENC01"
    ]
  }

  private static func decryptFile(sourceUri: String, destinationUri: String,
    keyBase64: String) throws -> [String: Any] {
    let source = try fileURL(sourceUri)
    let destination = try fileURL(destinationUri)
    let key = SymmetricKey(data: try decodeKey(keyBase64))
    try FileManager.default.createDirectory(at: destination.deletingLastPathComponent(),
      withIntermediateDirectories: true)
    FileManager.default.createFile(atPath: destination.path, contents: nil)
    var completed = false
    defer { if !completed { try? FileManager.default.removeItem(at: destination) } }

    let input = try FileHandle(forReadingFrom: source)
    let output = try FileHandle(forWritingTo: destination)
    defer { try? input.close(); try? output.close() }
    var plainHasher = SHA256()
    var encryptedHasher = SHA256()
    let header = try readExactly(input, count: headerSize)
    encryptedHasher.update(data: header)
    var reader = DataReader(header)
    guard try reader.readData(count: 8) == magic else { throw CryptoError.invalidMagic }
    guard try reader.readUInt8() == version else { throw CryptoError.unsupportedVersion }
    let chunkSize = Int(try reader.readUInt32())
    guard chunkSize >= minChunk && chunkSize <= maxChunk else { throw CryptoError.invalidChunkSize }
    let noncePrefix = try reader.readData(count: 8)
    let originalSize = try reader.readUInt64()
    var plainBytes: UInt64 = 0
    var encryptedBytes = UInt64(header.count)
    var expectedIndex: UInt32 = 0

    while plainBytes < originalSize {
      let recordHeader = try readExactly(input, count: 12)
      encryptedHasher.update(data: recordHeader)
      var recordReader = DataReader(recordHeader)
      let index = try recordReader.readUInt32()
      let plainLength = Int(try recordReader.readUInt32())
      let sealedLength = Int(try recordReader.readUInt32())
      guard index == expectedIndex else { throw CryptoError.chunkOrderInvalid }
      guard plainLength > 0 && plainLength <= chunkSize else { throw CryptoError.invalidPlainLength }
      guard sealedLength == plainLength + tagSize else { throw CryptoError.invalidSealedLength }
      guard plainBytes + UInt64(plainLength) <= originalSize else { throw CryptoError.declaredSizeExceeded }

      let sealedData = try readExactly(input, count: sealedLength)
      encryptedHasher.update(data: sealedData)
      var nonceData = Data()
      nonceData.append(noncePrefix)
      nonceData.appendBE(index)
      var aad = Data()
      aad.append(magic)
      aad.append(version)
      aad.appendBE(index)
      aad.appendBE(UInt32(plainLength))
      aad.appendBE(originalSize)
      let box = try AES.GCM.SealedBox(nonce: AES.GCM.Nonce(data: nonceData),
        ciphertext: sealedData.prefix(plainLength), tag: sealedData.suffix(tagSize))
      let plaintext: Data
      do { plaintext = try AES.GCM.open(box, using: key, authenticating: aad) }
      catch { throw CryptoError.authenticationFailed }
      guard plaintext.count == plainLength else { throw CryptoError.invalidPlainLength }
      try output.write(contentsOf: plaintext)
      plainHasher.update(data: plaintext)
      plainBytes += UInt64(plaintext.count)
      encryptedBytes += UInt64(recordHeader.count + sealedData.count)
      guard expectedIndex < UInt32.max else { throw CryptoError.tooManyChunks }
      expectedIndex += 1
    }

    guard plainBytes == originalSize else { throw CryptoError.restoredSizeMismatch }
    guard (try input.read(upToCount: 1) ?? Data()).isEmpty else { throw CryptoError.trailingData }
    try output.synchronize()
    completed = true
    return [
      "outputUri": destinationUri,
      "plaintextSha256": plainHasher.finalize().hex,
      "encryptedSha256": encryptedHasher.finalize().hex,
      "plaintextBytes": Double(plainBytes),
      "encryptedBytes": Double(encryptedBytes),
      "format": "ISCENC01"
    ]
  }

  private static func normalizeChunkSize(_ value: Int) throws -> Int {
    if value == 0 { return defaultChunk }
    guard value >= minChunk && value <= maxChunk else { throw CryptoError.invalidChunkSize }
    return value
  }

  private static func decodeKey(_ value: String) throws -> Data {
    guard let key = Data(base64Encoded: value) else { throw CryptoError.invalidKey }
    guard key.count == 32 else { throw CryptoError.invalidKeyLength }
    return key
  }

  private static func randomBytes(count: Int) throws -> Data {
    var bytes = [UInt8](repeating: 0, count: count)
    guard SecRandomCopyBytes(kSecRandomDefault, count, &bytes) == errSecSuccess else {
      throw CryptoError.randomFailure
    }
    return Data(bytes)
  }

  private static func readExactly(_ handle: FileHandle, count: Int) throws -> Data {
    var result = Data()
    while result.count < count {
      let next = try handle.read(upToCount: count - result.count) ?? Data()
      guard !next.isEmpty else { throw CryptoError.unexpectedEnd }
      result.append(next)
    }
    return result
  }

  private static func fileURL(_ uri: String) throws -> URL {
    guard let url = URL(string: uri), url.isFileURL else { throw CryptoError.fileURLRequired }
    return url
  }
}

private enum CryptoError: Error {
  case invalidFileSize, invalidMagic, unsupportedVersion, invalidChunkSize
  case invalidPlainLength, invalidSealedLength, invalidKey, invalidKeyLength
  case chunkOrderInvalid, declaredSizeExceeded, authenticationFailed
  case restoredSizeMismatch, trailingData, unexpectedEnd, sourceChanged
  case randomFailure, fileURLRequired, tooManyChunks
}

private struct DataReader {
  private let data: Data
  private var offset = 0
  init(_ data: Data) { self.data = data }
  mutating func readData(count: Int) throws -> Data {
    guard offset + count <= data.count else { throw CryptoError.unexpectedEnd }
    defer { offset += count }
    return data.subdata(in: offset..<(offset + count))
  }
  mutating func readUInt8() throws -> UInt8 { try readData(count: 1).first! }
  mutating func readUInt32() throws -> UInt32 {
    try readData(count: 4).reduce(0) { ($0 << 8) | UInt32($1) }
  }
  mutating func readUInt64() throws -> UInt64 {
    try readData(count: 8).reduce(0) { ($0 << 8) | UInt64($1) }
  }
}

private extension Data {
  mutating func appendBE(_ value: UInt32) {
    var copy = value.bigEndian
    Swift.withUnsafeBytes(of: &copy) { append(contentsOf: $0) }
  }
  mutating func appendBE(_ value: UInt64) {
    var copy = value.bigEndian
    Swift.withUnsafeBytes(of: &copy) { append(contentsOf: $0) }
  }
}

private extension SHA256.Digest {
  var hex: String { map { String(format: "%02x", $0) }.joined() }
}
