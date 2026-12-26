// Web Push decryption: RFC 8291 with the aes128gcm content coding of RFC 8188.

package com.gentlemobile.unifiedpush

import java.math.BigInteger
import java.nio.ByteBuffer
import java.security.AlgorithmParameters
import java.security.GeneralSecurityException
import java.security.KeyFactory
import java.security.interfaces.ECPrivateKey
import java.security.interfaces.ECPublicKey
import java.security.spec.ECFieldFp
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPublicKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

object WebPushDecrypt {
  /** The largest body taken: the server's one 4096-byte record and its header, with room to spare. */
  const val MAX_BODY = 8192
  const val MAX_PAYLOAD = 4096
  const val SALT = 16

  private const val HEADER = SALT + 4 + 1
  private const val KEY = 65
  private const val TAG = 16
  private const val AUTH = 16

  fun p256(): ECParameterSpec {
    val parameters = AlgorithmParameters.getInstance("EC")
    parameters.init(ECGenParameterSpec("secp256r1"))
    return parameters.getParameterSpec(ECParameterSpec::class.java)
  }

  /** `key`'s public point, uncompressed (0x04 | x | y, 65 bytes). */
  fun uncompressed(key: ECPublicKey): ByteArray {
    fun fixed(n: BigInteger): ByteArray {
      val bytes = n.toByteArray()
      return when {
        bytes.size == 32 -> bytes
        bytes.size > 32 -> bytes.copyOfRange(bytes.size - 32, bytes.size)
        else -> ByteArray(32 - bytes.size) + bytes
      }
    }
    return byteArrayOf(4) + fixed(key.w.affineX) + fixed(key.w.affineY)
  }

  /** The P-256 public key in `bytes` (65 bytes, uncompressed), when it is a point on the curve. */
  fun publicKey(bytes: ByteArray, params: ECParameterSpec = p256()): ECPublicKey? {
    if (bytes.size != KEY || bytes[0] != 4.toByte()) return null
    val x = BigInteger(1, bytes.copyOfRange(1, 33))
    val y = BigInteger(1, bytes.copyOfRange(33, 65))
    val field = params.curve.field as? ECFieldFp ?: return null
    val p = field.p
    if (x >= p || y >= p) return null
    val right = x.pow(3).add(params.curve.a.multiply(x)).add(params.curve.b).mod(p)
    if (y.pow(2).mod(p) != right) return null
    return try {
      KeyFactory.getInstance("EC").generatePublic(ECPublicKeySpec(ECPoint(x, y), params)) as ECPublicKey
    } catch (_: GeneralSecurityException) {
      null
    }
  }

  fun decrypt(body: ByteArray, privateKey: ECPrivateKey, uaPublic: ByteArray, auth: ByteArray): ByteArray? {
    val header = Header.of(body) ?: return null
    val sender = publicKey(header.keyId, privateKey.params) ?: return null
    val shared = try {
      val agreement = KeyAgreement.getInstance("ECDH")
      agreement.init(privateKey)
      agreement.doPhase(sender, true)
      agreement.generateSecret()
    } catch (_: GeneralSecurityException) {
      return null
    }
    return decryptShared(body, shared, uaPublic, auth)
  }

  fun decryptShared(body: ByteArray, shared: ByteArray, uaPublic: ByteArray, auth: ByteArray): ByteArray? {
    if (uaPublic.size != KEY || auth.size != AUTH) return null
    val header = Header.of(body) ?: return null
    return try {
      val info = "WebPush: info".toByteArray(Charsets.US_ASCII) + byteArrayOf(0) + uaPublic + header.keyId
      val ikm = hkdf(auth, shared, info, 32)
      val cek = hkdf(header.salt, ikm, "Content-Encoding: aes128gcm".toByteArray(Charsets.US_ASCII) + byteArrayOf(0), 16)
      val nonce = hkdf(header.salt, ikm, "Content-Encoding: nonce".toByteArray(Charsets.US_ASCII) + byteArrayOf(0), 12)
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(cek, "AES"), GCMParameterSpec(TAG * 8, nonce))
      unpad(cipher.doFinal(header.record))
    } catch (_: GeneralSecurityException) {
      null
    }
  }

  /** The content before the last record's delimiter (0x02), after any zero padding; null for anything else. */
  private fun unpad(plain: ByteArray): ByteArray? {
    var end = plain.size - 1
    while (end >= 0 && plain[end] == 0.toByte()) end--
    if (end < 0 || plain[end] != 2.toByte()) return null
    if (end > MAX_PAYLOAD) return null
    return plain.copyOfRange(0, end)
  }

  /** HKDF-SHA256 (RFC 5869) for at most one block of output. */
  private fun hkdf(salt: ByteArray, ikm: ByteArray, info: ByteArray, length: Int): ByteArray {
    val extract = Mac.getInstance("HmacSHA256")
    extract.init(SecretKeySpec(salt, "HmacSHA256"))
    val prk = extract.doFinal(ikm)
    val expand = Mac.getInstance("HmacSHA256")
    expand.init(SecretKeySpec(prk, "HmacSHA256"))
    expand.update(info)
    expand.update(1.toByte())
    return expand.doFinal().copyOf(length)
  }

  private class Header(val salt: ByteArray, val keyId: ByteArray, val record: ByteArray) {
    companion object {
      fun of(body: ByteArray): Header? {
        if (body.size > MAX_BODY || body.size < HEADER + KEY + TAG + 1) return null
        val buffer = ByteBuffer.wrap(body)
        val salt = ByteArray(SALT).also { buffer.get(it) }
        val recordSize = buffer.int.toLong() and 0xffffffffL
        val idLength = buffer.get().toInt() and 0xff
        if (idLength != KEY || body.size < HEADER + idLength + TAG + 1) return null
        val keyId = ByteArray(idLength).also { buffer.get(it) }
        val record = ByteArray(buffer.remaining()).also { buffer.get(it) }
        // One record only: it fits the size the header declares (RFC 8188: at least 18).
        if (recordSize < 18 || record.size > recordSize) return null
        return Header(salt, keyId, record)
      }
    }
  }
}
