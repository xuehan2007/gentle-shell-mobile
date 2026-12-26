package com.gentlemobile.unifiedpush

import android.content.Context
import org.json.JSONObject

class PushStore(context: Context) {
  private val prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  var registered: Boolean
    get() = prefs.getBoolean("registered", false)
    set(value) {
      prefs.edit().putBoolean("registered", value).commit()
    }

  var endpoint: String?
    get() = prefs.getString("endpoint", null)
    set(value) {
      prefs.edit().putString("endpoint", value).commit()
    }

  var via: String?
    get() = prefs.getString("via", null)
    set(value) {
      prefs.edit().putString("via", value).commit()
    }

  val color: String? get() = prefs.getString("color", null)
  val accent: String? get() = prefs.getString("accent", null)
  val channelName: String get() = prefs.getString("channel", null) ?: "Sessions"
  val channelDescription: String? get() = prefs.getString("channelDescription", null)
  val scheme: String get() = prefs.getString("scheme", null) ?: DEFAULT_SCHEME

  /** Whether a colour changed. */
  fun setLook(color: String, accent: String, channel: String, description: String, scheme: String): Boolean {
    val before = this.color to this.accent
    val edit = prefs.edit()
    if (COLOR.matches(color)) edit.putString("color", color)
    if (COLOR.matches(accent)) edit.putString("accent", accent)
    if (channel.isNotBlank()) edit.putString("channel", channel.take(TEXT_LIMIT))
    edit.putString("channelDescription", description.take(TEXT_LIMIT))
    if (SCHEME.matches(scheme)) edit.putString("scheme", scheme)
    edit.commit()
    return (this.color to this.accent) != before
  }

  @Synchronized
  fun wasShown(key: String, now: Long = System.currentTimeMillis()): Boolean {
    val at = shown().optLong(key, -1L)
    return at >= 0 && now - at in 0..WINDOW_MS
  }

  @Synchronized
  fun markShown(key: String, now: Long = System.currentTimeMillis()) {
    if (key.isEmpty() || key.length > KEY_LIMIT) return
    val old = shown()
    val kept = mutableListOf<Pair<String, Long>>()
    for (name in old.keys()) {
      val at = old.optLong(name, -1L)
      if (name != key && at >= 0 && now - at in 0..WINDOW_MS) kept.add(name to at)
    }
    kept.sortByDescending { it.second }
    val next = JSONObject()
    next.put(key, now)
    for ((name, at) in kept.take(LEDGER_LIMIT - 1)) next.put(name, at)
    prefs.edit().putString("shown", next.toString()).commit()
  }

  @Synchronized
  fun wasHandled(message: String): Boolean = PushReplays.handled(handled(), message)

  @Synchronized
  fun markHandled(message: String) {
    prefs.edit().putString("handled", PushReplays.with(handled(), message).joinToString(",")).commit()
  }

  private fun handled(): List<String> = prefs.getString("handled", null)?.split(",") ?: emptyList()

  private fun shown(): JSONObject =
    try {
      JSONObject(prefs.getString("shown", null) ?: "{}")
    } catch (_: org.json.JSONException) {
      JSONObject()
    }

  companion object {
    private const val PREFS = "gentle_unifiedpush"
    const val DEFAULT_SCHEME = "gentlemobile"
    /** How long a shown notification keeps the other side from showing it again. */
    const val WINDOW_MS = 10L * 60 * 1000
    private const val LEDGER_LIMIT = 200
    private const val KEY_LIMIT = 1100
    private const val TEXT_LIMIT = 200
    private val COLOR = Regex("^#[0-9a-fA-F]{6}$")
    private val SCHEME = Regex("^[a-z][a-z0-9+.-]{0,31}$")
  }
}
