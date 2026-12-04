package com.isavecloud.crypto

import android.net.Uri
import android.util.Base64
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.EOFException
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.InputStream
import java.io.OutputStream
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

class ISaveCloudCryptoModule : Module() {
  companion object {
    private val MAGIC = "ISCENC01".toByteArray(Charsets.US_ASCII)
    private const val VERSION: Byte = 1
    private const val HEADER_SIZE = 29
    private const val TAG_BITS = 128
    private const val TAG_BYTES = 16
    private const val MIN_CHUNK = 64 * 1024
    private const val MAX_CHUNK = 16 * 1024 * 1024
    private const val DEFAULT_CHUNK = 1024 * 1024
  }

  override fun definition() = ModuleDefinition {
    Name("ISaveCloudCrypto")

    AsyncFunction("encryptFile") { sourceUri: String, destinationUri: String,
      keyBase64: String, requestedChunkSize: Int ->
      try {
        encryptFile(sourceUri, destinationUri, keyBase64,
          normalizeChunkSize(requestedChunkSize))
      } catch (error: Throwable) {
        deleteDestinationSilently(destinationUri)
        throw error
      }
    }

    AsyncFunction("decryptFile") { sourceUri: String, destinationUri: String,
      keyBase64: String ->
      try {
        decryptFile(sourceUri, destinationUri, keyBase64)
      } catch (error: Throwable) {
        deleteDestinationSilently(destinationUri)
        throw error
      }
    }

    AsyncFunction("encryptText") { plaintext: String, keyBase64: String ->
      encryptText(plaintext, keyBase64)
    }

    AsyncFunction("decryptText") { ciphertextBase64: String, keyBase64: String ->
      decryptText(ciphertextBase64, keyBase64)
    }
  }

  private fun encryptText(plaintext: String, keyBase64: String): String {
    val nonce = ByteArray(12).also { SecureRandom().nextBytes(it) }
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(decodeKey(keyBase64), "AES"), GCMParameterSpec(TAG_BITS, nonce))
    cipher.updateAAD("ISCQ01".toByteArray(Charsets.US_ASCII))
    val sealed = cipher.doFinal(plaintext.toByteArray(Charsets.UTF_8))
    return Base64.encodeToString(nonce + sealed, Base64.NO_WRAP)
  }

  private fun decryptText(ciphertextBase64: String, keyBase64: String): String {
    val sealed = Base64.decode(ciphertextBase64, Base64.DEFAULT)
    require(sealed.size >= 12 + TAG_BYTES) { "Invalid encrypted queue payload." }
    val nonce = sealed.copyOfRange(0, 12)
    val ciphertext = sealed.copyOfRange(12, sealed.size)
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(decodeKey(keyBase64), "AES"), GCMParameterSpec(TAG_BITS, nonce))
    cipher.updateAAD("ISCQ01".toByteArray(Charsets.US_ASCII))
    return cipher.doFinal(ciphertext).toString(Charsets.UTF_8)
  }

  private fun encryptFile(sourceUri: String, destinationUri: String,
    keyBase64: String, chunkSize: Int): Map<String, Any> {
    val key = decodeKey(keyBase64)
    val sourceLength = determineLength(sourceUri)
    require(sourceLength >= 0L) { "Unable to determine source file size." }
    ensureDestinationParent(destinationUri)

    val noncePrefix = ByteArray(8).also { SecureRandom().nextBytes(it) }
    val plainDigest = MessageDigest.getInstance("SHA-256")
    val encryptedDigest = MessageDigest.getInstance("SHA-256")
    var plainBytes = 0L
    var encryptedBytes = 0L
    var chunkIndex = 0

    openInput(sourceUri).use { rawInput ->
      BufferedInputStream(rawInput, chunkSize).use { input ->
        openOutput(destinationUri).use { rawOutput ->
          DigestingOutputStream(BufferedOutputStream(rawOutput, chunkSize),
            encryptedDigest).use { digestOutput ->
            DataOutputStream(digestOutput).use { output ->
              output.write(MAGIC)
              output.writeByte(VERSION.toInt())
              output.writeInt(chunkSize)
              output.write(noncePrefix)
              output.writeLong(sourceLength)
              encryptedBytes += HEADER_SIZE

              val buffer = ByteArray(chunkSize)
              while (true) {
                val read = readChunk(input, buffer)
                if (read == 0) break
                plainDigest.update(buffer, 0, read)

                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"),
                  GCMParameterSpec(TAG_BITS, buildNonce(noncePrefix, chunkIndex)))
                cipher.updateAAD(buildAad(chunkIndex, read, sourceLength))
                val sealed = cipher.doFinal(buffer, 0, read)
                require(sealed.size == read + TAG_BYTES) {
                  "Unexpected sealed chunk length."
                }

                output.writeInt(chunkIndex)
                output.writeInt(read)
                output.writeInt(sealed.size)
                output.write(sealed)
                plainBytes += read.toLong()
                encryptedBytes += 12L + sealed.size.toLong()
                require(chunkIndex != Int.MAX_VALUE) { "Encrypted file has too many chunks." }
                chunkIndex += 1
              }
              output.flush()
            }
          }
        }
      }
    }

    require(plainBytes == sourceLength) { "Source file changed during encryption." }
    return mapOf(
      "outputUri" to destinationUri,
      "plaintextSha256" to plainDigest.digest().toHex(),
      "encryptedSha256" to encryptedDigest.digest().toHex(),
      "plaintextBytes" to plainBytes.toDouble(),
      "encryptedBytes" to encryptedBytes.toDouble(),
      "noncePrefixBase64" to Base64.encodeToString(noncePrefix, Base64.NO_WRAP),
      "chunkSize" to chunkSize,
      "format" to "ISCENC01"
    )
  }

  private fun decryptFile(sourceUri: String, destinationUri: String,
    keyBase64: String): Map<String, Any> {
    val key = decodeKey(keyBase64)
    ensureDestinationParent(destinationUri)
    val plainDigest = MessageDigest.getInstance("SHA-256")
    val encryptedDigest = MessageDigest.getInstance("SHA-256")
    var plainBytes = 0L
    var encryptedBytes = 0L
    var expectedChunkIndex = 0

    openInput(sourceUri).use { rawInput ->
      DigestingInputStream(BufferedInputStream(rawInput), encryptedDigest).use { digestInput ->
        DataInputStream(digestInput).use { input ->
          val magic = ByteArray(8)
          input.readFully(magic)
          require(magic.contentEquals(MAGIC)) { "Invalid encrypted file magic." }
          require(input.readUnsignedByte() == VERSION.toInt()) {
            "Unsupported encrypted file version."
          }
          val chunkSize = input.readInt()
          require(chunkSize in MIN_CHUNK..MAX_CHUNK) { "Invalid encrypted file chunk size." }
          val noncePrefix = ByteArray(8)
          input.readFully(noncePrefix)
          val originalSize = input.readLong()
          require(originalSize >= 0L) { "Invalid original file size." }
          encryptedBytes += HEADER_SIZE

          openOutput(destinationUri).use { rawOutput ->
            BufferedOutputStream(rawOutput, chunkSize).use { output ->
              while (plainBytes < originalSize) {
                val chunkIndex = try { input.readInt() } catch (error: EOFException) {
                  throw IllegalArgumentException("Encrypted file ended before restore completed.")
                }
                val plainLength = input.readInt()
                val sealedLength = input.readInt()
                require(chunkIndex == expectedChunkIndex) {
                  "Encrypted chunks are missing or out of order."
                }
                require(plainLength in 1..chunkSize) { "Invalid plaintext chunk length." }
                require(sealedLength == plainLength + TAG_BYTES) { "Invalid sealed chunk length." }
                require(plainBytes + plainLength.toLong() <= originalSize) {
                  "Encrypted content exceeds declared size."
                }

                val sealed = ByteArray(sealedLength)
                input.readFully(sealed)
                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"),
                  GCMParameterSpec(TAG_BITS, buildNonce(noncePrefix, chunkIndex)))
                cipher.updateAAD(buildAad(chunkIndex, plainLength, originalSize))
                val plaintext = try { cipher.doFinal(sealed) } catch (error: AEADBadTagException) {
                  throw SecurityException("Encrypted file authentication failed.", error)
                }
                require(plaintext.size == plainLength) { "Invalid restored chunk length." }
                output.write(plaintext)
                plainDigest.update(plaintext)
                plainBytes += plaintext.size.toLong()
                encryptedBytes += 12L + sealedLength.toLong()
                require(expectedChunkIndex != Int.MAX_VALUE) { "Encrypted file has too many chunks." }
                expectedChunkIndex += 1
              }
              output.flush()
            }
          }

          require(plainBytes == originalSize) { "Restored file size mismatch." }
          require(input.read() == -1) { "Unexpected trailing encrypted data." }
        }
      }
    }

    return mapOf(
      "outputUri" to destinationUri,
      "plaintextSha256" to plainDigest.digest().toHex(),
      "encryptedSha256" to encryptedDigest.digest().toHex(),
      "plaintextBytes" to plainBytes.toDouble(),
      "encryptedBytes" to encryptedBytes.toDouble(),
      "format" to "ISCENC01"
    )
  }

  private fun normalizeChunkSize(value: Int): Int {
    if (value == 0) return DEFAULT_CHUNK
    require(value in MIN_CHUNK..MAX_CHUNK) { "Invalid encryption chunk size." }
    return value
  }

  private fun decodeKey(keyBase64: String): ByteArray {
    val key = try { Base64.decode(keyBase64, Base64.NO_WRAP) } catch (error: IllegalArgumentException) {
      throw IllegalArgumentException("Invalid backup encryption key.", error)
    }
    require(key.size == 32) { "AES-256-GCM requires exactly 32 key bytes." }
    return key
  }

  private fun buildNonce(prefix: ByteArray, index: Int): ByteArray =
    ByteArray(12).also { nonce ->
      System.arraycopy(prefix, 0, nonce, 0, 8)
      writeInt(nonce, 8, index)
    }

  private fun buildAad(index: Int, length: Int, originalSize: Long): ByteArray =
    ByteArrayOutputStream(25).also { bytes ->
      DataOutputStream(bytes).use { output ->
        output.write(MAGIC)
        output.writeByte(VERSION.toInt())
        output.writeInt(index)
        output.writeInt(length)
        output.writeLong(originalSize)
      }
    }.toByteArray()

  private fun writeInt(target: ByteArray, offset: Int, value: Int) {
    target[offset] = (value ushr 24).toByte()
    target[offset + 1] = (value ushr 16).toByte()
    target[offset + 2] = (value ushr 8).toByte()
    target[offset + 3] = value.toByte()
  }

  private fun readChunk(input: InputStream, buffer: ByteArray): Int {
    var total = 0
    while (total < buffer.size) {
      val read = input.read(buffer, total, buffer.size - total)
      if (read == -1) break
      if (read > 0) total += read
    }
    return total
  }

  private fun determineLength(uriString: String): Long {
    val uri = Uri.parse(uriString)
    return if (uri.scheme == "content") {
      appContext.reactContext?.contentResolver?.openAssetFileDescriptor(uri, "r")
        ?.use { it.length } ?: -1L
    } else File(uri.path ?: uriString).length()
  }

  private fun openInput(uriString: String): InputStream {
    val uri = Uri.parse(uriString)
    return if (uri.scheme == "content") {
      appContext.reactContext?.contentResolver?.openInputStream(uri)
        ?: throw IllegalArgumentException("Unable to open source URI.")
    } else FileInputStream(File(uri.path ?: uriString))
  }

  private fun openOutput(uriString: String): OutputStream {
    val uri = Uri.parse(uriString)
    return if (uri.scheme == "content") {
      appContext.reactContext?.contentResolver?.openOutputStream(uri, "w")
        ?: throw IllegalArgumentException("Unable to open destination URI.")
    } else FileOutputStream(File(uri.path ?: uriString))
  }

  private fun ensureDestinationParent(uriString: String) {
    val uri = Uri.parse(uriString)
    if (uri.scheme != "content") File(uri.path ?: uriString).parentFile?.mkdirs()
  }

  private fun deleteDestinationSilently(uriString: String) {
    runCatching {
      val uri = Uri.parse(uriString)
      if (uri.scheme == "content") appContext.reactContext?.contentResolver?.delete(uri, null, null)
      else File(uri.path ?: uriString).delete()
    }
  }

  private fun ByteArray.toHex(): String = joinToString("") { "%02x".format(it) }

  private class DigestingOutputStream(private val delegate: OutputStream,
    private val digest: MessageDigest) : OutputStream() {
    override fun write(value: Int) { delegate.write(value); digest.update(value.toByte()) }
    override fun write(buffer: ByteArray, offset: Int, length: Int) {
      delegate.write(buffer, offset, length); digest.update(buffer, offset, length)
    }
    override fun flush() = delegate.flush()
    override fun close() = delegate.close()
  }

  private class DigestingInputStream(private val delegate: InputStream,
    private val digest: MessageDigest) : InputStream() {
    override fun read(): Int = delegate.read().also { if (it >= 0) digest.update(it.toByte()) }
    override fun read(buffer: ByteArray, offset: Int, length: Int): Int =
      delegate.read(buffer, offset, length).also { if (it > 0) digest.update(buffer, offset, it) }
    override fun close() = delegate.close()
  }
}
