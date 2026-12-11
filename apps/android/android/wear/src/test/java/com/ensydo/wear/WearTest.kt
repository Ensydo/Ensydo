package com.ensydo.wear

import android.content.Context
import android.os.Looper
import androidx.test.core.app.ApplicationProvider
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Before
import org.robolectric.Shadows.shadowOf
import java.time.Duration

/** Robolectric tests with the watch app's context; nothing is sent and no tile is updated. */
abstract class WearTest {
    protected val c: Context get() = ApplicationProvider.getApplicationContext()
    protected var sends = 0
    protected var changes = 0

    @Before
    fun setUpWear() {
        c.getSharedPreferences(Repo.PREFS, Context.MODE_PRIVATE).edit().clear().commit()
        Repo.send = { sends++ }
        Repo.changed = { changes++ }
        Repo.reset()
        Repo.load(c)
    }

    /** Lets `ms` pass on the main thread's clock (the undo windows) */
    protected fun elapse(ms: Long) {
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(ms))
    }

    protected fun task(id: String, title: String, occ: String = "", date: String = "", priority: Int = 0) =
        JSONObject().put("id", id).put("title", title).put("due", "").put("late", false).put("priority", priority).put("occ", occ)
            .also { if (date.isNotEmpty()) it.put("date", date) }

    /** A view as the phone's WatchView.of makes one */
    protected fun view(today: List<JSONObject> = emptyList(), upcoming: List<JSONObject> = emptyList(), ready: Boolean = true, inbox: List<JSONObject>? = null) =
        JSONObject()
            .put("v", 1)
            .put("ready", ready)
            .put("today", JSONArray(today))
            .put("upcoming", JSONArray(upcoming))
            .also { if (inbox != null) it.put("inbox", JSONArray(inbox)) }
            .put(
                "lists",
                JSONArray()
                    .put(JSONObject().put("id", "in").put("name", "Inbox").put("inbox", true))
                    .put(JSONObject().put("id", "g").put("name", "Home › Groceries").put("inbox", false)),
            )
            .toString()
}
