package com.ensydo.nativeapp.screens.updates

import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.reminders.MissedReminder
import com.ensydo.nativeapp.screens.reminders.ReminderRow
import com.ensydo.nativeapp.screens.reminders.sendDone
import com.ensydo.nativeapp.screens.reminders.sendSeen
import com.ensydo.nativeapp.screens.reminders.sendSnooze
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import org.json.JSONException
import org.json.JSONObject

/**
 * Updates › For you over the core's `updates` screen. What's seen is taken as it opens: the key
 * carries when ([opened]), and a new one, when the app comes back to it ([show]), takes it again,
 * so lines don't change while they're read. What shows as new counts as seen [LOOK_MS] after it's
 * in view, or when it's left ([hide]): the core's `look` moves the looked and seen marks of its
 * lists, so the dots go on every device. "Show more" is the same key with a larger limit.
 */
class UpdatesViewModel(
    private val screens: ScreenSource,
    private val clock: () -> Long = System::currentTimeMillis,
) : ViewModel() {
    private data class Key(val opened: Long, val limit: Int)

    private val key = MutableStateFlow(Key(clock(), 0))
    private val _state = MutableStateFlow<ScreenState<UpdatesModel>>(ScreenState.Loading)
    val state: StateFlow<ScreenState<UpdatesModel>> = _state.asStateFlow()
    private var look: Job? = null
    private var showing = false

    init {
        tick()
        viewModelScope.launch(Dispatchers.Default) {
            key.collectLatest { follow(updatesKey(it.opened, it.limit)) }
        }
    }

    /** In view (opened, or the app back in front): what's seen is taken anew, and looked at in a moment. */
    // @feature:updates.for-you
    fun show() {
        if (showing) return
        showing = true
        val now = clock()
        if (now - key.value.opened > FRESH_MS) {
            key.value = key.value.copy(opened = now)
            tick()
        }
        look = viewModelScope.launch {
            delay(LOOK_MS)
            lookNow()
        }
    }

    /** Out of view (left, or the app hidden): what it showed is looked at now. */
    fun hide() {
        if (!showing) return
        showing = false
        look?.cancel()
        look = null
        lookNow()
    }

    /** "Show more": the next [STEP] of others' changes. */
    fun more() {
        key.value = key.value.copy(limit = maxOf(key.value.limit, STEP) + STEP)
    }

    /** Missed ones marked seen. */
    fun seen(missed: List<MissedReminder>) = sendSeen(screens, missed)

    /** A missed one's box. */
    fun done(r: ReminderRow) = sendDone(screens, r)

    /** A missed one snoozed. */
    fun snooze(r: ReminderRow) = sendSnooze(screens, r)

    private fun lookNow() {
        val spaces = (state.value as? ScreenState.Ready)?.model?.look.orEmpty()
        if (spaces.isEmpty()) return
        val now = clock()
        screens.send { lookEvent(now, spaces) }
    }

    /** What came due while it was away moves to Missed. */
    private fun tick() {
        val now = clock()
        screens.send { JSONObject().put("feature", "screens").put("event", "tick").put("now", now) }
    }

    /** Watches [key] until a newer one replaces it, reading its model on each change. */
    private suspend fun follow(key: String) {
        val changes = Channel<Unit>(Channel.CONFLATED)
        val watch = screens.watch(key) { changes.trySend(Unit) }
        try {
            for (ignored in changes) {
                // Null or loading: the last model stays until this key's arrives.
                val json = screens.read(key)?.let(::JSONObject) ?: continue
                if (json.optString("screen") != "updates") continue
                _state.value = try {
                    ScreenState.Ready(UpdatesModel.parse(json))
                } catch (e: JSONException) {
                    Log.w(TAG, "For you's model didn't parse: ${e::class.simpleName}")
                    ScreenState.Failed
                }
            }
        } finally {
            watch.close()
        }
    }

    override fun onCleared() {
        hide()
    }

    internal companion object {
        const val TAG = "EnsydoUpdates"

        /** How long news is in view before it counts as seen (the web's `LOOK_MS`). */
        const val LOOK_MS = 3_000L

        /** How many more changes "Show more" adds (the core's `STEP`). */
        const val STEP = 40

        /** Back within this long: what's seen isn't taken again (a rotation, a glance away). */
        const val FRESH_MS = 1_000L
    }
}
