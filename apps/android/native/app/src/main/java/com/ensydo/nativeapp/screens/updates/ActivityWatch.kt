package com.ensydo.nativeapp.screens.updates

import android.content.Context
import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.reminders.ActivityNotices
import java.util.concurrent.Executor
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.json.JSONArray
import org.json.JSONObject

/** Others' news on the card: one notice, or several as one ([summary]); [id] is a new card each time. */
@Immutable
data class OthersCard(val id: Long, val events: List<Notice>, val summary: NoticeSummary?)

/**
 * Tells the user what a sync just brought in (the web's `ActivityWatch.svelte`), from the core's
 * notices screen ([NoticesModel]), for as long as the app's core is open: while the app is in
 * view ([shown]), others' news as a card ([others]) and the user's own edits on another device as
 * theirs ([own]); while it isn't, others' news as notifications ([ActivityNotices]) and the own
 * edits dropped (in view only, as the web's). Either way it says so to the core (`noticesTold`,
 * `ownGone`), which decides what's told and keeps each event told once. Reads on [work].
 */
// @feature:updates.shared-notices @feature:updates.own-devices
class ActivityWatch(
    private val context: Context,
    private val screens: ScreenSource,
    private val shown: () -> Boolean,
    private val work: Executor,
) : AutoCloseable {
    private val _others = MutableStateFlow<OthersCard?>(null)
    val others: StateFlow<OthersCard?> = _others.asStateFlow()

    private val _own = MutableStateFlow<OwnCard?>(null)
    val own: StateFlow<OwnCard?> = _own.asStateFlow()

    private val dirty = AtomicBoolean()
    private val ids = AtomicLong()
    private val watch = screens.watch(NoticesModel.KEY) { changed() }

    private fun changed() {
        if (!dirty.compareAndSet(false, true)) return
        runCatching {
            work.execute {
                dirty.set(false)
                val model = screens.read(NoticesModel.KEY)?.let { NoticesModel.parse(JSONObject(it)) } ?: return@execute
                take(model, shown())
            }
        }
    }

    /** What the model says to tell, as the app is ([inView]) now. */
    internal fun take(model: NoticesModel, inView: Boolean) {
        // (The web's `retractSeen`: seen since, here or on another device.)
        for (task in model.retract) runCatching { ActivityNotices.cancel(context, task) }
        if (model.events.isNotEmpty()) {
            if (inView) {
                _others.value = OthersCard(ids.incrementAndGet(), model.events, model.summary)
            } else {
                runCatching { ActivityNotices.post(context, model.events) }
            }
            val keys = JSONArray(model.events.map { it.key })
            screens.send { JSONObject().put("feature", "screens").put("event", "noticesTold").put("keys", keys) }
        }
        val own = model.own
        if (own == null) {
            _own.value = null
        } else if (inView) {
            _own.value = own
        } else {
            ownGone()
        }
    }

    /** The others' card went (its time, a swipe, its ×, a tap). */
    fun othersGone() {
        _others.value = null
    }

    /** The own card went: what's on it is forgotten. */
    fun ownGone() {
        _own.value = null
        screens.send { JSONObject().put("feature", "screens").put("event", "ownGone") }
    }

    override fun close() {
        watch.close()
    }
}
