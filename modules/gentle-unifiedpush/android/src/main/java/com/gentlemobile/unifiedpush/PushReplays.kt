// Which push messages were already handled: the distributor may deliver one again, and only its own
// salt tells it from a later message with the same words.

package com.gentlemobile.unifiedpush

object PushReplays {
  const val LIMIT = 200

  /** A message's random salt (RFC 8188), in hex. */
  fun idOf(body: ByteArray): String = body.take(WebPushDecrypt.SALT).joinToString("") { "%02x".format(java.util.Locale.ROOT, it) }

  fun handled(ids: List<String>, id: String): Boolean = id in ids

  /** `ids` (newest first) with `id`, at most [LIMIT]. */
  fun with(ids: List<String>, id: String): List<String> = (listOf(id) + ids).take(LIMIT)
}
