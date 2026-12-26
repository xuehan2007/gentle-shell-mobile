package com.gentlemobile.unifiedpush

import org.junit.Assert.*
import org.junit.Test

class PushReplaysTest {
  private val labels = LiveLabels()
  private val minute = 60_000L

  private class Message(val body: ByteArray, val payload: PushPayload)

  private fun message(salt: Int, state: String, question: String? = null) =
    Message(
      ByteArray(120) { if (it < 16) (salt + it).toByte() else 7 },
      PushPayload(title = "Fix login", body = "x · mac", state = state, machine = "this", session = "s1", question = question),
    )

  private class Phone(val labels: LiveLabels) {
    var ids = emptyList<String>()
    var entry: LiveEntry? = null

    fun receive(message: Message, now: Long) {
      val id = PushReplays.idOf(message.body)
      if (PushReplays.handled(ids, id)) return
      val next = LiveModel.fromPush(message.payload, "m1", labels, listOfNotNull(entry), now)!!
      entry = LiveModel.merge(entry, next)
      ids = PushReplays.with(ids, id)
    }
  }

  @Test fun aRedeliveredWorkingDoesNotBringAFinishedSessionBack() {
    val phone = Phone(labels)
    val working = message(1, "working")
    phone.receive(working, minute)
    phone.receive(message(2, "idle"), 2 * minute)
    val finished = phone.entry
    phone.receive(working, 3 * minute)
    assertEquals(LiveState.DONE, phone.entry!!.state)
    assertEquals(finished, phone.entry)
  }

  @Test fun aRedeliveredQuestionDoesNotReplaceTheNewerOne() {
    val phone = Phone(labels)
    val first = message(1, "waiting", "q1")
    phone.receive(first, minute)
    phone.receive(message(2, "waiting", "q2"), 2 * minute)
    phone.receive(first, 3 * minute)
    assertEquals("q2", phone.entry!!.question)
  }

  @Test fun aRedeliveredWorkingDoesNotRenewItsLimit() {
    val phone = Phone(labels)
    val working = message(1, "working")
    phone.receive(working, minute)
    phone.receive(working, 60 * minute)
    assertEquals(minute + LiveModel.ONGOING_TIMEOUT_MS, LiveModel.endsAt(phone.entry!!))
  }

  @Test fun aNewMessageWithTheSameWordsStillUpdatesTheLiveState() {
    val phone = Phone(labels)
    phone.receive(message(1, "working"), minute)
    phone.receive(message(2, "working"), 60 * minute)
    assertEquals(60 * minute, phone.entry!!.at)
  }

  @Test fun theOldestIdsGoFirst() {
    var ids = emptyList<String>()
    for (n in 0..PushReplays.LIMIT) ids = PushReplays.with(ids, "m$n")
    assertEquals(PushReplays.LIMIT, ids.size)
    assertFalse(PushReplays.handled(ids, "m0"))
    assertTrue(PushReplays.handled(ids, "m1"))
    assertTrue(PushReplays.handled(ids, "m${PushReplays.LIMIT}"))
  }

  @Test fun aMessagesIdIsItsSalt() {
    assertEquals("0102030405060708090a0b0c0d0e0f10", PushReplays.idOf(message(1, "working").body))
  }
}
