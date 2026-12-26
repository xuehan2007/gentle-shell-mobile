// Receives distributor broadcasts; Android starts the app's process for them even when it is
// closed.

package com.gentlemobile.unifiedpush

import android.content.Context
import org.unifiedpush.android.connector.MessagingReceiver

class PushReceiver : MessagingReceiver() {
  override fun onNewEndpoint(context: Context, endpoint: String, instance: String) {
    val store = PushStore(context)
    store.endpoint = endpoint
    GentleUnifiedPushModule.emit("onEndpoint", mapOf("endpoint" to endpoint))
  }

  override fun onRegistrationFailed(context: Context, instance: String) {
    GentleUnifiedPushModule.emit("onFailed", emptyMap())
  }

  override fun onUnregistered(context: Context, instance: String) {
    val store = PushStore(context)
    store.endpoint = null
    store.registered = false
    GentleUnifiedPushModule.emit("onUnregistered", emptyMap())
  }

  override fun onMessage(context: Context, message: ByteArray, instance: String) {
    if (message.size > WebPushDecrypt.MAX_BODY) return
    val store = PushStore(context)
    if (!store.registered) return
    val keys = PushKeys.load(context) ?: return
    val plain = WebPushDecrypt.decrypt(message, keys.privateKey, keys.publicKey, keys.auth) ?: return
    val payload = PushPayload.parse(plain) ?: return
    val id = PushReplays.idOf(message)
    if (store.wasHandled(id)) return
    deliver(context, payload, store)
    // Marked last: the distributor delivers again what the process died handling.
    store.markHandled(id)
  }

  private fun deliver(context: Context, payload: PushPayload, store: PushStore) {
    try {
      LiveNotifier.fromPush(context, payload, store)?.let { GentleUnifiedPushModule.emit("onLivePush", mapOf("key" to it)) }
    } catch (_: Exception) {
    }
    payload.dedupeKey?.let { key ->
      if (store.wasShown(key)) return
      store.markShown(key)
    }
    PushNotifier.show(context, payload, store)
  }
}
